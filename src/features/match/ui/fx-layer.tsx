'use client';
/**
 * Phase 3C animation layer — renders the Presentation board's active effects INSIDE the board
 * element (pointer-events: none). Board effects are positioned in board-relative % (F10), so
 * layout shifts, scrolling, resizing and rotation never misplace them; the card flight reads
 * the hand / cell rectangles when it starts. Motion is CSS + Web Animations API on transform /
 * opacity only; the store is updated per step, never per frame. Every number shown is a field
 * of an engine event (see model/animation-timeline.ts).
 */
import {
  Component,
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type ReactNode,
} from 'react';
import type { Seat } from '../../../game/domain/unit';
import type { ViewUnit } from '../../../game/view/player-view';
import type { ViewerKey } from '../runtime/runtime-types';
import type { ActiveEffect, AnimationBoard } from '../store/presentation-store';
import { Piece } from './board';
import { CardFace } from './hand';
import type { AnimStep } from './model/animation-timeline';
import {
  angleDeg,
  arrowKeyframes,
  cellDelta,
  cellPercent,
  flightStillValid,
  flyVector,
  lungeKeyframes,
  slashDelayMs,
  toScreenRect,
} from './model/fx-geometry';
import { impactFraction } from './model/animation-director';
import { CARDS, REASON_TEXT } from './model/text';

const SIZE_PCT = 100 / 7;

const FINISH_STAMP: Record<string, string> = {
  KING_KILLED: '斬首',
  BASE_CAPTURED: '攻陷',
  LONE_KING_TIMEOUT: '孤王',
  SURRENDER: '降',
  AFK: '逾時',
  ARMY_ELIMINATED: '殲滅',
  DRAW_NO_PROGRESS: '和',
  DRAW_TURN_LIMIT: '和',
};

function cellStyle(at: { x: number; y: number }, viewer: ViewerKey, ms: number) {
  const p = cellPercent(at, viewer);
  return {
    left: `${String(p.left)}%`,
    top: `${String(p.top)}%`,
    width: `${String(SIZE_PCT)}%`,
    height: `${String(SIZE_PCT)}%`,
    ['--d' as string]: `${String(ms)}ms`,
  };
}

/**
 * Phase 3C.1 F03: render-layer failures (WAAPI missing or throwing, an FX component crashing)
 * are reported here; BattleScreen forwards them to the owning director (stream + owner checked
 * there), which skips to the official view. Nothing waits for `Animation.finished`.
 */
const FxErrorContext = createContext<(reason: string) => void>(() => undefined);

/** Start a WAAPI animation safely: null when unsupported or throwing (reported). */
function safeAnimate(
  el: HTMLElement,
  keyframes: Keyframe[],
  options: KeyframeAnimationOptions,
  report: (reason: string) => void,
): Animation | null {
  if (typeof el.animate !== 'function') {
    report('WAAPI_UNSUPPORTED');
    return null;
  }
  try {
    return el.animate(keyframes, options);
  } catch {
    report('WAAPI_THREW');
    return null;
  }
}

/** Run a WAAPI animation on mount; cancelled on unmount (no stray animation objects). */
function useAnimate(
  keyframes: Keyframe[] | null,
  options: KeyframeAnimationOptions,
): React.RefObject<HTMLDivElement | null> {
  const ref = useRef<HTMLDivElement>(null);
  const report = useContext(FxErrorContext);
  useLayoutEffect(() => {
    const el = ref.current;
    if (el === null || keyframes === null) return;
    const a = safeAnimate(el, keyframes, options, report);
    return () => {
      a?.cancel();
    };
    // the effect object is immutable for its lifetime: animate once per mount
  }, []);
  return ref;
}

/** Local error boundary: an FX crash never takes the BattleScreen down. */
class FxBoundary extends Component<
  { readonly onError: (reason: string) => void; readonly children: ReactNode },
  { readonly failed: boolean }
> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidCatch(): void {
    this.props.onError('FX_RENDER_ERROR');
  }
  override render(): ReactNode {
    return this.state.failed ? null : this.props.children;
  }
}

function Moving(p: {
  readonly step: Extract<AnimStep, { kind: 'MOVE' }>;
  readonly unit: ViewUnit | undefined;
  readonly viewer: ViewerKey;
  readonly ownSeat: Seat;
  readonly ms: number;
}) {
  const cells = [p.step.from, ...p.step.path];
  const frames = cells.map((c, i) => {
    const d = cellDelta(p.step.from, c, p.viewer);
    return {
      transform: `translate(${String(d.dx * 100)}%, ${String(d.dy * 100)}%)`,
      offset: cells.length === 1 ? 0 : i / (cells.length - 1),
    };
  });
  const ref = useAnimate(frames, {
    duration: p.ms,
    easing: p.step.fast ? 'cubic-bezier(.6,0,.2,1)' : 'ease-in-out',
    fill: 'forwards',
  });
  const trailRef = useAnimate(p.step.fast ? frames : null, {
    duration: p.ms,
    delay: 50,
    easing: 'cubic-bezier(.6,0,.2,1)',
    fill: 'forwards',
  });
  if (p.unit === undefined) return null;
  return (
    <>
      {p.step.fast ? (
        <div
          ref={trailRef}
          className="fx-cell fx-ghost"
          style={cellStyle(p.step.from, p.viewer, p.ms)}
          data-fx="trail"
        >
          <Piece unit={p.unit} own={p.unit.owner === p.ownSeat} />
        </div>
      ) : null}
      <div
        ref={ref}
        className={`fx-cell fx-move ${p.step.fast ? 'fx-fast' : ''}`}
        style={cellStyle(p.step.from, p.viewer, p.ms)}
        data-fx="move"
      >
        <Piece unit={p.unit} own={p.unit.owner === p.ownSeat} />
        {p.step.zoc ? <span className="fx-tag fx-zoc">阻擊</span> : null}
      </div>
    </>
  );
}

function Attack(p: {
  readonly step: Extract<AnimStep, { kind: 'ATTACK' }>;
  readonly unit: ViewUnit | undefined;
  readonly viewer: ViewerKey;
  readonly ownSeat: Seat;
  readonly ms: number;
}) {
  const d = cellDelta(p.step.from, p.step.to, p.viewer);
  const reach = p.step.style === 'CHARGE' ? 0.78 : 0.34;
  const charge = p.step.style === 'CHARGE';
  // F09: the blow lands exactly when the DAMAGE step starts (linear timing, eased segments)
  const impact = impactFraction(p.step.style);
  const lunge = p.step.style === 'ARROW' ? null : lungeKeyframes(d.dx, d.dy, reach, impact, charge);
  const lungeRef = useAnimate(lunge, { duration: p.ms, easing: 'linear' });
  const trailRef = useAnimate(charge ? lunge : null, {
    duration: p.ms,
    delay: 45,
    easing: 'linear',
  });
  const arrow = p.step.style === 'ARROW' ? arrowKeyframes(d.dx, d.dy, impact) : null;
  const arrowRef = useAnimate(arrow, { duration: p.ms, easing: 'linear', fill: 'forwards' });
  const own = p.unit?.owner === p.ownSeat;
  return (
    <>
      {p.step.style === 'ARROW' ? (
        <div
          ref={arrowRef}
          className="fx-cell"
          style={cellStyle(p.step.from, p.viewer, p.ms)}
          data-fx="arrow"
        >
          <span
            className="fx-arrow"
            style={{
              transform: `rotate(${String(angleDeg(p.step.from, p.step.to, p.viewer))}deg)`,
            }}
          />
        </div>
      ) : p.unit !== undefined ? (
        <>
          {p.step.style === 'CHARGE' ? (
            <div
              ref={trailRef}
              className="fx-cell fx-ghost"
              style={cellStyle(p.step.from, p.viewer, p.ms)}
              data-fx="trail"
            >
              <Piece unit={p.unit} own={own} />
            </div>
          ) : null}
          <div
            ref={lungeRef}
            className={`fx-cell fx-lunge ${p.step.style === 'CHARGE' ? 'fx-fast' : ''}`}
            style={cellStyle(p.step.from, p.viewer, p.ms)}
            data-fx={p.step.style === 'CHARGE' ? 'charge' : 'melee'}
          >
            <Piece unit={p.unit} own={own} />
          </div>
        </>
      ) : null}
      <div
        className={`fx-cell fx-slash ${own ? 'own' : 'enemy'} ${p.step.style === 'KING' ? 'king' : ''}`}
        style={{
          ...cellStyle(p.step.to, p.viewer, p.ms),
          ['--slash-delay' as string]: `${String(slashDelayMs(impact, p.ms))}ms`,
        }}
        data-fx="slash"
      />
    </>
  );
}

function Damage(p: {
  readonly step: Extract<AnimStep, { kind: 'DAMAGE' }>;
  readonly viewer: ViewerKey;
  readonly ms: number;
}) {
  const s = p.step;
  const main = s.hpLoss > 0 ? `−${String(s.hpLoss)}` : s.absorbed > 0 ? null : '0';
  return (
    <div
      className={`fx-cell fx-damage ${s.killed ? 'kill' : ''}`}
      style={cellStyle(s.at, p.viewer, p.ms)}
      data-fx="damage"
    >
      <span className="fx-hit" />
      {s.shieldBroken ? <span className="fx-shield-break" data-fx="shield-break" /> : null}
      <span className="fx-nums">
        {main !== null ? (
          <b className="fx-num" data-fx-hp={s.hpLoss}>
            {main}
          </b>
        ) : null}
        {s.absorbed > 0 ? (
          <b className="fx-num shd" data-fx-absorbed={s.absorbed}>
            擋 {s.absorbed}
          </b>
        ) : null}
        {s.counterBonus > 0 ? <i className="fx-tag ctr">相剋 +{s.counterBonus}</i> : null}
        {s.cardBonus > 0 ? (
          <i className={`fx-tag cardb ${s.cardBonus >= 2 ? 'heavy' : ''}`}>卡牌 +{s.cardBonus}</i>
        ) : null}
        {s.killed ? <i className="fx-tag kill">擊殺</i> : null}
      </span>
    </div>
  );
}

function CardCast(p: {
  readonly fx: ActiveEffect;
  readonly step: Extract<AnimStep, { kind: 'CAST' }>;
  readonly viewer: ViewerKey;
  readonly ownSeat: Seat;
  readonly boardRef: React.RefObject<HTMLElement | null>;
  readonly ms: number;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const report = useContext(FxErrorContext);
  // the flight reads BOTH rectangles now (F10): hand slot (saved at submit) → anchor cell
  useLayoutEffect(() => {
    const el = ref.current;
    const board = p.boardRef.current?.querySelector<HTMLElement>('.board') ?? null;
    const hide = () => {
      if (el !== null) el.style.display = 'none';
    };
    // F06: no board / changed layout since the card was submitted → no flight (stamp stays)
    const vpNow = {
      w: window.innerWidth,
      h: window.innerHeight,
      sx: window.scrollX,
      sy: window.scrollY,
    };
    if (el === null || board === null || !flightStillValid(p.fx.fromViewport, vpNow)) {
      hide();
      return;
    }
    const br = toScreenRect(board.getBoundingClientRect());
    const cellEl =
      p.step.anchor === null
        ? null
        : board.querySelector<HTMLElement>(
            `[data-cell][data-x="${String(p.step.anchor.x)}"][data-y="${String(p.step.anchor.y)}"]`,
          );
    const to = cellEl === null ? br : toScreenRect(cellEl.getBoundingClientRect());
    const from = p.fx.fromRect ??
      // opponent / AI: from the opponent's edge of the board (their hand is not on screen)
      { left: br.left + br.width / 2 - 40, top: br.top - 120, width: 80, height: 110 };
    const v = flyVector(from, to);
    el.style.left = `${String(v.startX)}px`;
    el.style.top = `${String(v.startY)}px`;
    const fly = Math.round(p.ms * 0.5);
    const at = (k: number, scale: number, lift = 0) =>
      `translate(calc(-50% + ${String(v.dx * k)}px), calc(-50% + ${String(v.dy * k - lift)}px)) scale(${String(scale)})`;
    // polish: a short pop (readable card face), the flight, a brief settle on the target
    const a = safeAnimate(
      el,
      [
        { transform: at(0, 1), opacity: 1 },
        { transform: at(0, 1.12, 14), opacity: 1, offset: 0.18 },
        { transform: at(1, 0.62), opacity: 1, offset: 0.72 },
        { transform: at(1, 0.58), opacity: 1, offset: 0.86 },
        { transform: at(1, 0.4), opacity: 0 },
      ],
      { duration: fly, easing: 'cubic-bezier(.2,.7,.3,1)', fill: 'forwards' },
      report,
    );
    if (a === null) {
      hide();
      return;
    }
    // F06 / Phase 3D F10: any layout change during the flight cancels it (the stamp and the
    // board effects stay). Event driven, no per-frame DOM reads: window resize / rotation, any
    // scroll (capture: hand strip, page), a <details> toggle (discard intel, battle log), and a
    // size change of the board or the page (ResizeObserver, first report ignored).
    const cancel = () => {
      a.cancel();
      hide();
    };
    window.addEventListener('resize', cancel);
    window.addEventListener('scroll', cancel, true);
    window.addEventListener('orientationchange', cancel);
    window.addEventListener('toggle', cancel, true);
    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver === 'function') {
      const seen = new Set<Element>();
      ro = new ResizeObserver((entries) => {
        for (const e of entries) {
          if (seen.has(e.target)) {
            cancel();
            return;
          }
          seen.add(e.target);
        }
      });
      ro.observe(board);
      ro.observe(document.body);
    }
    return () => {
      window.removeEventListener('resize', cancel);
      window.removeEventListener('scroll', cancel, true);
      window.removeEventListener('orientationchange', cancel);
      window.removeEventListener('toggle', cancel, true);
      ro?.disconnect();
      a.cancel();
    };
  }, []);
  const t = CARDS[p.step.definitionId];
  const own = p.step.seat === p.ownSeat;
  return (
    <>
      <div ref={ref} className="fx-fly" data-fx="card-fly">
        <CardFace card={{ id: 'fx', definitionId: p.step.definitionId }} />
      </div>
      {p.step.anchor !== null ? (
        <div
          className={`fx-cell fx-stamp ${own ? 'own' : 'enemy'}`}
          style={cellStyle(p.step.anchor, p.viewer, p.ms)}
          data-fx="stamp"
        >
          <span>{t.name.slice(0, 2)}</span>
        </div>
      ) : null}
      <div
        className={`fx-banner ${own ? 'own' : 'enemy'}`}
        style={{ ['--d' as string]: `${String(p.ms)}ms` }}
        data-fx="cast-banner"
      >
        {t.name}
        {p.step.mode === 'GENERIC' ? '・通用' : ''}
      </div>
    </>
  );
}

export function FxLayer(p: {
  readonly board: AnimationBoard;
  readonly viewer: ViewerKey;
  readonly boardRef: React.RefObject<HTMLElement | null>;
  readonly seatName: (s: Seat) => string;
  /** Units before the batch (for ghosts of units that are already gone). */
  readonly unitById: (id: string) => ViewUnit | undefined;
  /** F03: render failure of this layer (forwarded to the owning director). */
  readonly onError: (reason: string) => void;
}) {
  return (
    <FxErrorContext.Provider value={p.onError}>
      <FxBoundary onError={p.onError}>
        <FxEffects {...p} />
      </FxBoundary>
    </FxErrorContext.Provider>
  );
}

function FxEffects(p: Parameters<typeof FxLayer>[0]) {
  const ownSeat: Seat = p.viewer === 1 ? 1 : 0;
  return (
    <div className="fx-layer" aria-hidden data-fx-layer>
      {p.board.effects.map((fx) => {
        const s = fx.step;
        const ms = fx.durationMs;
        switch (s.kind) {
          case 'CAST':
            return (
              <CardCast
                key={fx.id}
                fx={fx}
                step={s}
                viewer={p.viewer}
                ownSeat={ownSeat}
                boardRef={p.boardRef}
                ms={ms}
              />
            );
          case 'MOVE':
            return (
              <Moving
                key={fx.id}
                step={s}
                unit={p.unitById(s.unitId)}
                viewer={p.viewer}
                ownSeat={ownSeat}
                ms={ms}
              />
            );
          case 'ATTACK':
            return (
              <Attack
                key={fx.id}
                step={s}
                unit={p.unitById(s.attackerId)}
                viewer={p.viewer}
                ownSeat={ownSeat}
                ms={ms}
              />
            );
          case 'DAMAGE':
            return <Damage key={fx.id} step={s} viewer={p.viewer} ms={ms} />;
          case 'DEATH':
            return (
              <div
                key={fx.id}
                className="fx-cell fx-death"
                style={cellStyle(s.at, p.viewer, ms)}
                data-fx="death"
              >
                <span className="fx-ink" />
                <Piece
                  unit={{
                    id: s.unitId,
                    owner: s.owner,
                    type: s.unitType,
                    position: s.at,
                    hp: 0,
                    maxHp: 0,
                    shield: 0,
                  }}
                  own={s.owner === ownSeat}
                />
              </div>
            );
          case 'SHIELD':
            return (
              <div
                key={fx.id}
                className="fx-cell fx-shield"
                style={cellStyle(s.at, p.viewer, ms)}
                data-fx="shield"
              >
                <span className="fx-ring" />
                <b className="fx-num shd">盾 {s.shield}</b>
              </div>
            );
          case 'DRAW':
            return (
              <div
                key={fx.id}
                className="fx-banner small"
                style={{ ['--d' as string]: `${String(ms)}ms` }}
                data-fx="draw"
              >
                {s.seat === ownSeat
                  ? `抽 ${String(s.count)} 張`
                  : `${p.seatName(s.seat)}抽 ${String(s.count)} 張`}
                <span className="fx-backs">
                  {Array.from({ length: Math.min(s.count, 4) }, (_, i) => (
                    <i key={i} />
                  ))}
                </span>
              </div>
            );
          case 'CONVERT':
            return (
              <div
                key={fx.id}
                className="fx-banner convert"
                style={{ ['--d' as string]: `${String(ms)}ms` }}
                data-fx="convert"
              >
                ⇄ 戰術轉換 0 AP：{CARDS[s.source].name}
                {s.replacement !== null ? ` → ${CARDS[s.replacement].name}` : ''}
              </div>
            );
          case 'DISCARD':
            return (
              <div
                key={fx.id}
                className="fx-banner small"
                style={{ ['--d' as string]: `${String(ms)}ms` }}
                data-fx="discard"
              >
                {p.seatName(s.seat)}棄牌：
                {s.definitionIds.map((d) => CARDS[d].name).join('、') ||
                  `${String(s.definitionIds.length)} 張`}
              </div>
            );
          case 'TURN':
            return (
              <div
                key={fx.id}
                className={`fx-turn ${s.seat === ownSeat ? 'own' : 'enemy'}`}
                style={{ ['--d' as string]: `${String(ms)}ms` }}
                data-fx="turn"
              >
                {s.seat === ownSeat ? '你的回合' : `${p.seatName(s.seat)}的回合`}・第 {s.turnNumber}{' '}
                回合
              </div>
            );
          case 'FINISH':
            return (
              <div
                key={fx.id}
                className={`fx-finish ${s.result.kind === 'DRAW' ? 'draw' : ''}`}
                style={{ ['--d' as string]: `${String(ms)}ms` }}
                data-fx="finish"
              >
                <span className="fx-finish-seal">{FINISH_STAMP[s.result.reason] ?? '終'}</span>
                <span className="fx-finish-text">{REASON_TEXT[s.result.reason].title}</span>
              </div>
            );
          case 'SHIELD_OFF':
            return null;
        }
      })}
    </div>
  );
}
