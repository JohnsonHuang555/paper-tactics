'use client';
/**
 * Battle screen (Phase 3B §8–§22; Phase 3B.1 F01–F07).
 *
 * Rule knowledge lives ONLY in the runtime / engine: legal actions, getNextCardChoices and the
 * dry-run preview decide every highlight, chip and submission.
 *
 * Operations (F01): every operation captures its ORIGIN (event stream, viewer, view version,
 * client action id) when it starts — unit / card selection (kept in the Interaction Store),
 * drag start (drag session), first discard pick, opening the surrender dialog, or the click on
 * a rendered one-click button — and submits with that origin. A changed view drops it.
 *
 * The component is keyed by event stream in MatchApp, so a new match or a new viewer starts
 * from a fresh component: no log, modal, hover, unit-type cache or selection survives.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useStore } from 'zustand';
import type { CardChoice } from '../../../game/cards/legal-card-actions';
import type { MatchAction } from '../../../game/domain/action';
import type { CardInstance } from '../../../game/domain/card';
import type { Position } from '../../../game/domain/position';
import type { Seat, UnitType } from '../../../game/domain/unit';
import type { BattleView, RevealView, ViewUnit } from '../../../game/view/player-view';
import { getLoneKingCountdowns } from '../../../game/view/lone-king-countdown';
import type { LocalMatchController } from '../runtime/local-match-controller';
import { rulesetOf } from '../runtime/match-settings';
import type { ActionPreview, ViewerKey } from '../runtime/runtime-types';
import type { InteractionStore } from '../store/interaction-store';
import type { MatchViewStore } from '../store/match-view-store';
import type { AnimationSpeed, PresentationStore } from '../store/presentation-store';
import { browserTimeSource } from '../browser/browser-time-source';
import { FxLayer } from './fx-layer';
import { AnimationDirector, effectiveSpeed } from './model/animation-director';
import { toScreenRect } from './model/fx-geometry';
import { Board, type CellMark } from './board';
import { CardFace, Hand } from './hand';
import { posKey, samePos } from './model/board-coords';
import {
  actingPosition,
  actionFor,
  canConvert,
  conversionStatus,
  finish,
  flowFrom,
  legalModes,
  pick,
  pickedUnits,
  stepOf,
  targetPreviews,
  type CardFlow,
  type CardFlowSource,
  type CardOutcome,
} from './model/card-flow';
import { describeEvent } from './model/event-text';
import {
  clearIfOwner,
  beginOperation,
  type IntentResult,
  type OperationOrigin,
  type ViewIdentity,
} from './model/intent';
import { cardSummary, chipsFor, targetSummary } from './model/preview-summary';
import { CARDS, cardHint, REASON_TEXT, UNIT_GLYPH, UNIT_NAME } from './model/text';
import {
  actionableUnits,
  apBlocked,
  attackOn,
  moveTo,
  unitAt,
  unitOptions,
  unitStatus,
} from './model/unit-flow';
import { usePointerDrag } from './use-pointer-drag';

export interface BattleScreenProps {
  readonly runtime: LocalMatchController;
  readonly view: MatchViewStore;
  readonly interaction: InteractionStore;
  readonly presentation: PresentationStore;
  /** Submit `action` for the operation that started with `origin` (F01). */
  readonly submit: (origin: OperationOrigin, action: MatchAction) => IntentResult;
  readonly nextId: () => string;
  readonly seatName: (s: Seat) => string;
  readonly hotSeat: boolean;
  readonly remainingMs: number | null;
  readonly onRestart: () => void;
  readonly onHome: () => void;
  /** Phase 3C: chosen animation speed and the reduce-motion preference. */
  readonly animationSpeed: AnimationSpeed;
  readonly reduceMotion: boolean;
  readonly onAnimationSpeed: (s: AnimationSpeed) => void;
}

const SPEED_LABEL: Record<AnimationSpeed, string> = {
  NORMAL: '正常',
  FAST: '快速',
  SIMPLE: '簡化',
  OFF: '關閉',
};
const SPEED_NEXT: Record<AnimationSpeed, AnimationSpeed> = {
  NORMAL: 'FAST',
  FAST: 'SIMPLE',
  SIMPLE: 'OFF',
  OFF: 'NORMAL',
};

const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

const winsFor = (p: ActionPreview | undefined, seat: Seat): boolean =>
  p?.ok === true && p.result?.kind === 'WIN' && p.result.winner === seat;

const UNIT_ORDER: readonly UnitType[] = ['KING', 'INFANTRY', 'ARCHER', 'CAVALRY'];

export function BattleScreen(props: BattleScreenProps) {
  const { runtime } = props;
  const s = useStore(props.view);
  const inter = useStore(props.interaction);
  const view = s.view as BattleView | RevealView | null;
  const viewer: ViewerKey = s.viewer;
  const seat: Seat | null = viewer === 'SPECTATOR' ? null : viewer;
  const identity: ViewIdentity = useMemo(
    () => ({ eventStream: s.eventStream, viewer: s.viewer, viewVersion: s.viewVersion }),
    [s.eventStream, s.viewer, s.viewVersion],
  );
  /** Start an operation now, bound to the view this component rendered. */
  const begin = useCallback(() => beginOperation(identity, props.nextId), [identity, props.nextId]);
  const [hover, setHover] = useState<Position | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [surrenderOrigin, setSurrenderOrigin] = useState<OperationOrigin | null>(null);
  const [detail, setDetail] = useState<CardInstance | null>(null);
  const [discard, setDiscard] = useState<{
    readonly origin: OperationOrigin;
    readonly chosen: ReadonlySet<string>;
  } | null>(null);
  const [log, setLog] = useState<readonly { seq: number; text: string; seat: Seat | null }[]>([]);
  const unitTypes = useRef(new Map<string, UnitType>());
  const rootRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  // mobile: the fixed bottom action bar can wrap; reserve exactly its height below the hand
  useEffect(() => {
    const bar = barRef.current;
    const root = rootRef.current;
    if (bar === null || root === null || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => {
      root.style.setProperty(
        '--bar-h',
        `${String(Math.ceil(bar.getBoundingClientRect().height))}px`,
      );
    });
    ro.observe(bar);
    return () => {
      ro.disconnect();
    };
  }, []);

  const battle =
    view !== null && (view.phase === 'BATTLE' || view.phase === 'FINISHED') ? view : null;
  const rules = s.settings === null ? null : rulesetOf(s.settings.rulesetId);
  const legal = useMemo<readonly MatchAction[]>(
    () => (seat === null || battle === null ? [] : runtime.getLegalActions(seat)),
    // the legal list changes exactly when the viewer's view version changes
    [runtime, seat, s.viewVersion, battle === null],
  );

  // remember unit types (removed units included) for the action log
  useEffect(() => {
    if (view === null) return;
    for (const u of view.units) unitTypes.current.set(u.id, u.type);
  }, [view]);

  // action log: its OWN cursor over the projected events (non-destructive; the animation
  // director consumes the Presentation queue independently — Phase 3C)
  const logCursor = useRef(0);
  useEffect(() => {
    const entries = runtime.getEvents(viewer, logCursor.current);
    const last = entries.at(-1);
    if (last === undefined) return;
    logCursor.current = last.seq;
    const lines: { seq: number; text: string; seat: Seat | null }[] = [];
    for (const e of entries) {
      const text = describeEvent(e.event, {
        viewer,
        unitTypes: unitTypes.current,
        seatName: props.seatName,
      });
      const evSeat = 'seat' in e.event ? e.event.seat : null;
      if (text !== null) lines.push({ seq: e.seq, text, seat: evSeat });
    }
    if (lines.length > 0) setLog((l) => [...l, ...lines].slice(-40));
  }, [s.eventStream, s.lastEventSeq, viewer, runtime, props.seatName]);

  // ---------------------------------------------------------------- Phase 3C animation director
  const pres = useStore(props.presentation);
  const directorRef = useRef<AnimationDirector | null>(null);
  useEffect(() => {
    const d = new AnimationDirector({
      time: browserTimeSource,
      view: props.view,
      presentation: props.presentation,
      events: (v, after) => runtime.getEvents(v, after),
      // F04: while the tab is hidden every new batch is applied at once (no queue, no replay)
      isHidden: () => document.visibilityState === 'hidden',
    });
    directorRef.current = d;
    // entering the background also ends what is playing right now
    const vis = () => {
      if (document.visibilityState === 'hidden') d.skip();
    };
    document.addEventListener('visibilitychange', vis);
    return () => {
      document.removeEventListener('visibilitychange', vis);
      d.dispose();
      if (directorRef.current === d) directorRef.current = null;
    };
  }, [runtime, props.view, props.presentation]);
  const [osReduced, setOsReduced] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return;
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)');
    setOsReduced(mq.matches);
    const on = () => {
      setOsReduced(mq.matches);
    };
    mq.addEventListener('change', on);
    return () => {
      mq.removeEventListener('change', on);
    };
  }, []);
  const speed = effectiveSpeed(props.animationSpeed, props.reduceMotion || osReduced);
  useEffect(() => {
    props.presentation.getState().setSpeed(speed);
  }, [speed, props.presentation]);
  /** F03: a render failure is reported to the director that owns the board being shown. */
  const fxError = useCallback(() => {
    const d = directorRef.current;
    if (d !== null) d.renderFailed(d.stream, d.owner);
  }, []);
  /** An animation is playing or waiting: board input pauses (skip is always available). */
  const animating = pres.board !== null || pres.queue.length > 0;
  const boardAreaRef = useRef<HTMLElement>(null);

  // a new view version (turn change, timeout, …) ends every operation of the old one
  useEffect(() => {
    setDiscard(null);
    setHover(null);
  }, [s.viewVersion]);

  useEffect(() => {
    if (toast === null) return;
    const id = window.setTimeout(() => {
      setToast(null);
    }, 2200);
    return () => {
      window.clearTimeout(id);
    };
  }, [toast]);

  const myTurn =
    battle !== null &&
    seat !== null &&
    battle.result === null &&
    battle.turn.activeSeat === seat &&
    s.awaiting.kind === 'HUMAN' &&
    s.awaiting.seats.includes(seat);
  const phase = battle?.turn.phase ?? null;
  const hand = battle?.own?.hand ?? [];

  const doSubmit = useCallback(
    (origin: OperationOrigin | null, action: MatchAction) => {
      if (origin === null) return;
      // F05 input policy: while animations play every game submission is locked, except
      // SURRENDER, which first skips the animation (the result then shows at once)
      const p = props.presentation.getState();
      const playing = p.board !== null || p.queue.length > 0;
      if (playing && action.type !== 'SURRENDER') {
        setToast('動畫播放中，請稍候或略過');
        return;
      }
      if (playing) directorRef.current?.skip();
      // Phase 3C: remember the card's hand slot before it leaves the hand (cast flight start)
      if (action.type === 'PLAY_CARD') {
        const el = document.querySelector<HTMLElement>(
          `[data-card-id="${CSS.escape(action.cardInstanceId)}"] .card`,
        );
        directorRef.current?.noteCast(
          action.cardInstanceId,
          el === null
            ? null
            : {
                rect: toScreenRect(el.getBoundingClientRect()),
                viewport: {
                  w: window.innerWidth,
                  h: window.innerHeight,
                  sx: window.scrollX,
                  sy: window.scrollY,
                },
              },
        );
      }
      const r = props.submit(origin, action);
      // F07: a refused card play leaves no unused origin behind
      if (r.status !== 'ACCEPTED' && action.type === 'PLAY_CARD')
        directorRef.current?.dropCast(action.cardInstanceId);
      // F09: re-read the store; only the selection THIS operation owned is cleared — an old
      // (refused) callback never clears a selection made in the meantime
      clearIfOwner(props.interaction, origin);
      if (r.status === 'ACCEPTED') return;
      setToast(
        r.status === 'DROPPED' || r.status === 'STALE'
          ? '畫面已更新，操作未送出'
          : r.status === 'TIMEOUT'
            ? '時間已到，操作未送出'
            : r.status === 'REJECTED'
              ? '這個操作目前不合法'
              : '現在不是你的操作時機',
      );
    },
    [props],
  );

  // ---------------------------------------------------------------- card flow (from the store)
  const card = hand.find((c) => c.id === inter.selectedCardId) ?? null;
  const src = useMemo<CardFlowSource | null>(
    () =>
      card === null || seat === null
        ? null
        : {
            next: (m, prefix) => runtime.getNextCardChoices(seat, card.id, m, prefix),
            preview: (a) => runtime.previewAction(seat, a),
          },
    [runtime, seat, card?.id, s.viewVersion],
  );
  const flow: CardFlow | null =
    card === null || src === null || !myTurn || inter.origin === null
      ? null
      : flowFrom(legal, card.id, card.definitionId, inter.pendingChoices, src);
  const step = flow !== null && src !== null ? stepOf(flow, src) : null;
  const modeOptions =
    inter.phase === 'CHOOSING_EFFECT' && flow !== null && src !== null
      ? finish(flow, src, legal)
      : null;
  /** Origin of the selection that is rendered right now (never a later one). */
  const selectionOrigin = inter.origin;

  const applyOutcome = (o: CardOutcome, from: CardFlow, origin: OperationOrigin | null) => {
    const st = props.interaction.getState();
    if (o.kind === 'SUBMIT') {
      doSubmit(origin, o.action);
    } else if (o.kind === 'CONTINUE') {
      for (const c of o.flow.prefix.slice(from.prefix.length)) st.pushChoice(c);
    } else if (o.kind === 'CHOOSE_MODE') {
      for (const c of o.flow.prefix.slice(from.prefix.length)) st.pushChoice(c);
      st.setPhase('CHOOSING_EFFECT');
    }
  };

  const pickChoice = (c: CardChoice) => {
    if (flow === null || src === null) return false;
    const o = pick(flow, c, src, legal);
    if (o.kind === 'INVALID') return false;
    applyOutcome(o, flow, selectionOrigin);
    return true;
  };

  const selectCard = (c: CardInstance) => {
    if (!myTurn || phase !== 'ACTION' || animating) return;
    const st = props.interaction.getState();
    if (st.selectedCardId === c.id) {
      st.clear();
      return;
    }
    if (legalModes(legal, c.id).length === 0) {
      setToast(canConvert(legal, c.id) ? '此卡目前只能戰術轉換（⇄）' : '此卡目前沒有可用的效果');
      return;
    }
    st.selectCard(c.id, null, s.viewVersion, begin());
  };

  // ---------------------------------------------------------------- unit selection
  const selectedUnit =
    inter.selectedUnitId === null || battle === null || inter.origin === null
      ? null
      : (battle.units.find((u) => u.id === inter.selectedUnitId) ?? null);
  const options = selectedUnit === null ? null : unitOptions(legal, selectedUnit.id);
  const actionable = useMemo(
    () => (myTurn && phase === 'ACTION' ? actionableUnits(legal) : new Set<string>()),
    [legal, myTurn, phase],
  );

  // ---------------------------------------------------------------- previews (engine dry-run)
  const unitPreviews = useMemo(() => {
    const m = new Map<string, ActionPreview>();
    if (options === null || seat === null || battle === null) return m;
    for (const a of options.attacks) m.set(a.targetId, runtime.previewAction(seat, a));
    const enemyBase = battle.bases[seat === 0 ? 1 : 0];
    for (const a of options.moves)
      if (samePos(a.destination, enemyBase))
        m.set(posKey(a.destination), runtime.previewAction(seat, a));
    return m;
  }, [runtime, seat, inter.selectedUnitId, s.viewVersion]);

  /** Engine preview of finishing the declaration now with target t (only complete plays). */
  const cardTargetPreviews = useMemo(
    () =>
      flow !== null && src !== null
        ? targetPreviews(flow, src, legal)
        : new Map<string, ActionPreview>(),
    [src, inter.pendingChoices, inter.phase],
  );
  /** Cells that finish the card now and win the game (e.g. a charge onto the enemy base). */
  const cardCellWins = useMemo(() => {
    const out = new Set<string>();
    if (flow === null || src === null || step === null || seat === null) return out;
    for (const cell of step.cells) {
      let f: CardFlow = { ...flow, prefix: [...flow.prefix, { kind: 'CELL', position: cell }] };
      const alive = f.modes.filter((m) => {
        const n = src.next(m, f.prefix);
        return n.canFinish || n.choices.length > 0;
      });
      const nx = alive.flatMap((m) => src.next(m, f.prefix).choices);
      if (nx.length === 1 && nx[0]?.kind === 'TARGET' && nx[0].targetId === null)
        f = { ...f, prefix: [...f.prefix, { kind: 'TARGET', targetId: null }] };
      for (const m of alive) {
        const a = actionFor(legal, f, m);
        if (a !== null && winsFor(runtime.previewAction(seat, a), seat)) out.add(posKey(cell));
      }
    }
    return out;
  }, [src, inter.pendingChoices]);

  // ---------------------------------------------------------------- desktop drag (card → unit)
  const dragApi = usePointerDrag<CardInstance>(identity, props.nextId, {
    onStart: (c, origin) => {
      if (!myTurn || phase !== 'ACTION' || animating || legalModes(legal, c.id).length === 0)
        return;
      props.interaction.getState().selectCard(c.id, null, s.viewVersion, origin);
    },
    onDrop: (c, cell, origin) => {
      const st = props.interaction.getState();
      if (st.selectedCardId !== c.id || st.origin?.clientActionId !== origin.clientActionId) return;
      if (battle === null || seat === null) return;
      const u = cell === null ? null : unitAt(battle, cell);
      const dsrc: CardFlowSource = {
        next: (m, prefix) => runtime.getNextCardChoices(seat, c.id, m, prefix),
        preview: (a) => runtime.previewAction(seat, a),
      };
      const f = flowFrom(legal, c.id, c.definitionId, [], dsrc);
      const o =
        u === null || f === null ? null : pick(f, { kind: 'UNIT', unitId: u.id }, dsrc, legal);
      if (f === null || o === null || o.kind === 'INVALID') {
        st.clear(); // illegal drop: nothing consumed, previous state restored
        return;
      }
      applyOutcome(o, f, origin);
    },
    onCancel: (c) => {
      const st = props.interaction.getState();
      if (st.selectedCardId === c.id) st.clear();
    },
  });

  // ---------------------------------------------------------------- board clicks
  const onCell = (p: Position) => {
    if (battle === null || !myTurn || phase !== 'ACTION' || animating) return;
    if (dragApi.clickSwallowed()) return;
    const u = unitAt(battle, p);
    const st = props.interaction.getState();
    if (flow !== null && step !== null && inter.phase !== 'CHOOSING_EFFECT') {
      if (u !== null && step.units.includes(u.id) && pickChoice({ kind: 'UNIT', unitId: u.id }))
        return;
      if (step.cells.some((c) => samePos(c, p)) && pickChoice({ kind: 'CELL', position: p }))
        return;
      if (
        u !== null &&
        step.targets.includes(u.id) &&
        pickChoice({ kind: 'TARGET', targetId: u.id })
      )
        return;
      // anything else cancels the card (nothing was consumed)
      st.clear();
      if (u !== null && actionable.has(u.id) && flow.prefix.length === 0)
        st.selectUnit(u.id, s.viewVersion, begin());
      return;
    }
    if (inter.phase === 'CHOOSING_EFFECT') {
      st.clear();
      return;
    }
    if (selectedUnit !== null && options !== null) {
      const atk = u === null ? null : attackOn(options, u.id);
      if (atk !== null) {
        doSubmit(selectionOrigin, atk);
        return;
      }
      const mv = moveTo(options, p);
      if (mv !== null) {
        doSubmit(selectionOrigin, mv);
        return;
      }
    }
    if (u !== null && actionable.has(u.id) && u.id !== selectedUnit?.id) {
      st.selectUnit(u.id, s.viewVersion, begin());
      return;
    }
    st.clear();
  };

  // Esc cancels; Backspace steps back
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const st = props.interaction.getState();
      if (e.key === 'Escape') st.clear();
      if (e.key === 'Backspace' && st.pendingChoices.length > 0) st.popChoice();
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
    };
  }, [props.interaction]);

  if (view === null || rules === null) return null;

  // ---------------------------------------------------------------- marks
  const marks = new Map<string, CellMark>();
  const setMark = (p: Position, m: CellMark) => {
    const k = posKey(p);
    marks.set(k, { ...marks.get(k), ...m });
  };
  const posOf = (id: string) => view.units.find((x) => x.id === id)?.position;
  let aim: { from: Position; to: Position[] } | null = null;
  let partialNote = false;
  if (battle !== null && flow !== null && step !== null) {
    pickedUnits(flow).forEach((id, i) => {
      const p = posOf(id);
      if (p !== undefined) setMark(p, { pickIndex: i + 1 });
    });
    if (inter.phase !== 'CHOOSING_EFFECT') {
      for (const id of step.units) {
        const p = posOf(id);
        if (p !== undefined) setMark(p, { unitPick: true });
      }
      for (const c of step.cells) setMark(c, { move: true, win: cardCellWins.has(posKey(c)) });
      for (const t of step.targets) {
        if (t === null) continue;
        const p = posOf(t);
        if (p === undefined) continue;
        const pv = cardTargetPreviews.get(t);
        if (pv === undefined) partialNote = true; // F05: highlight only, no invented numbers
        setMark(p, {
          attack: true,
          chips: chipsFor(targetSummary(pv, t)),
          win: seat !== null && winsFor(pv, seat),
        });
      }
      // F04: the aim starts where the acting unit WILL stand (e.g. a charge destination)
      const from = actingPosition(flow, posOf);
      const actor = pickedUnits(flow).at(-1);
      const actorPos = actor === undefined ? undefined : posOf(actor);
      if (from !== null && actorPos !== undefined && !samePos(from, actorPos))
        setMark(from, { dest: true });
      if (from !== null && (step.targets.length > 0 || step.cells.length > 0)) {
        const targets = step.targets.flatMap((t) => {
          const p = t === null ? undefined : posOf(t);
          return p === undefined ? [] : [p];
        });
        const all = [...targets, ...step.cells];
        const hot =
          hover !== null && all.some((p) => samePos(p, hover))
            ? [hover]
            : all.length <= 4
              ? all
              : [];
        aim = { from, to: hot };
      }
    }
  } else if (battle !== null && selectedUnit !== null && options !== null) {
    for (const a of options.moves)
      setMark(a.destination, {
        move: true,
        win: seat !== null && winsFor(unitPreviews.get(posKey(a.destination)), seat),
      });
    for (const a of options.attacks) {
      const p = posOf(a.targetId);
      const pv = unitPreviews.get(a.targetId);
      if (p !== undefined)
        setMark(p, {
          attack: true,
          chips: chipsFor(targetSummary(pv, a.targetId)),
          win: seat !== null && winsFor(pv, seat),
        });
    }
    if (
      hover !== null &&
      options.attacks.some((a) => {
        const p = posOf(a.targetId);
        return p !== undefined && samePos(p, hover);
      })
    )
      aim = { from: selectedUnit.position, to: [hover] };
  }

  // status tags (moved / attacked / AP insufficient) — from the view and the legal list
  const unitTags = new Map<string, { text: string; kind?: 'ap' }[]>();
  if (battle !== null) {
    for (const u of battle.units) {
      if (u.owner !== battle.turn.activeSeat) continue;
      const st = unitStatus(battle, u);
      const tags: { text: string; kind?: 'ap' }[] = [];
      if (st.moved) tags.push({ text: '已動' });
      if (st.attacked) tags.push({ text: '已攻' });
      if (myTurn && apBlocked(battle, u, legal)) tags.push({ text: 'AP不足', kind: 'ap' });
      if (tags.length > 0) unitTags.set(u.id, tags);
    }
  }

  // ---------------------------------------------------------------- numbers for the panels
  const discardNeed = (() => {
    const d = legal.find((a) => a.type === 'SELECT_DISCARDS');
    return d?.type === 'SELECT_DISCARDS' ? d.cardInstanceIds.length : 0;
  })();
  const playable = new Set(hand.filter((c) => legalModes(legal, c.id).length > 0).map((c) => c.id));
  const convertible = new Set(hand.filter((c) => canConvert(legal, c.id)).map((c) => c.id));
  const canEnd = legal.some((a) => a.type === 'END_TURN');
  const canSurrender = legal.some((a) => a.type === 'SURRENDER');
  const enemySeat: Seat = seat === 1 ? 0 : 1;
  const ownSeat: Seat = seat ?? 0;
  const countdowns = battle === null ? [] : getLoneKingCountdowns(battle, rules);
  const unlimited = s.settings?.turnTime.kind === 'UNLIMITED';
  const lowTime = props.remainingMs !== null && props.remainingMs < 10_000;
  const ap = battle?.turn.actionPoints ?? 0;
  // display only: the AP this turn started with (ruleset values; the engine owns AP)
  const apMax = Math.max(
    ap,
    battle?.turn.turnNumber === 1 ? rules.turn.firstTurnActionPoints : rules.turn.actionPoints,
  );
  const turnLimit = rules.draw.totalTurnLimit;
  // F08: the remaining quota is display; "can convert now" comes only from legal actions
  const conversion = conversionStatus(
    myTurn ? legal : [],
    battle?.turn.tacticalConversionUsed ?? true,
    rules.tacticalConversion.perTurn,
  );
  const conversionText = `額度 ${String(conversion.quota)}・${conversion.available ? '可轉換' : '目前無可轉換'}`;
  const enemyPublic = battle?.seats[enemySeat] ?? null;
  const enemyUnits = view.units.filter((u) => u.owner === enemySeat);
  const enemyCounts = UNIT_ORDER.map((t) => ({
    t,
    n: enemyUnits.filter((u) => u.type === t).length,
  })).filter((x) => x.n > 0);

  // ---------------------------------------------------------------- hint (one line)
  let hint: string;
  if (view.phase === 'REVEAL') hint = '亮陣：雙方佈陣公開';
  else if (animating) hint = '行動演出中…（可略過）';
  else if (battle?.result != null) hint = '對局結束';
  else if (s.awaiting.kind === 'AI') hint = 'AI 思考中…';
  else if (!myTurn) hint = `${props.seatName(battle?.turn.activeSeat ?? 0)}的回合`;
  else if (phase === 'DISCARD') hint = `手牌超過上限：選擇 ${discardNeed} 張棄掉`;
  else if (modeOptions?.kind === 'CHOOSE_MODE') hint = '兩種效果不同：選擇要使用的效果';
  else if (flow !== null && card !== null)
    hint = `${CARDS[card.definitionId].name}：${cardHint(card.definitionId, flow.modes, flow.prefix.length)}${partialNote ? '（完成宣告後顯示預估）' : ''}`;
  else if (selectedUnit !== null) hint = `${UNIT_NAME[selectedUnit.type]}：點選移動位置或攻擊目標`;
  else if (ap === 0) hint = 'AP 已用完：可戰術轉換或結束回合';
  else hint = '選擇己方棋子，或選一張牌';

  // hovered target breakdown (desktop panel): that target only, plus the whole card separately
  const hoverUnit = battle !== null && hover !== null ? unitAt(battle, hover) : null;
  const hoverPreview =
    hoverUnit === null
      ? undefined
      : (cardTargetPreviews.get(hoverUnit.id) ?? unitPreviews.get(hoverUnit.id));
  const hoverTarget = hoverUnit === null ? null : targetSummary(hoverPreview, hoverUnit.id);
  const hoverCard = cardSummary(hoverPreview);

  const armyRows = (owner: Seat) =>
    view.units
      .filter((u: ViewUnit) => u.owner === owner)
      .map((u) => (
        <div className="army-row" key={u.id}>
          <span className={`mini ${owner === ownSeat ? '' : 'enemy'}`}>{UNIT_GLYPH[u.type]}</span>
          <span style={{ width: 34 }}>{UNIT_NAME[u.type]}</span>
          <span className="hpbar">
            <i style={{ width: `${(100 * u.hp) / u.maxHp}%` }} />
          </span>
          <span className="small">
            {u.hp}/{u.maxHp}
            {u.shield > 0 ? ` 盾${u.shield}` : ''}
          </span>
        </div>
      ));

  const loneKingText = countdowns.map((c) => ({
    seat: c.seat,
    label: c.seat === ownSeat ? '我方孤王' : '敵方孤王',
    text:
      c.status === 'COUNTING'
        ? c.turnLimitFirst
          ? `回合上限先到（尚有 ${c.ownTurnsBeforeTurnLimit ?? 0} 個己方回合）`
          : c.isFinalOwnTurn
            ? '最後反擊回合'
            : `剩 ${c.remainingOwnTurns ?? 0} 個己方回合`
        : c.status === 'TIMED_OUT'
          ? '倒數結束'
          : '—',
  }));
  const bothLone = countdowns.filter((c) => c.status === 'COUNTING').length === 2;

  const timerText = unlimited
    ? '∞ 不限時'
    : props.remainingMs === null
      ? '—'
      : fmt(props.remainingMs);
  const endTurn = () => {
    if (seat !== null) doSubmit(begin(), { type: 'END_TURN', seat });
  };
  const discardPile = enemyPublic?.discardPile ?? [];

  const logList = (
    <ol className="log" data-log>
      {log.slice(-12).map((l) => (
        <li
          key={l.seq}
          style={{
            color: l.seat !== null && l.seat !== ownSeat ? 'var(--enemy-ink)' : undefined,
          }}
        >
          {l.text}
        </li>
      ))}
    </ol>
  );

  return (
    <div className="match battle" ref={rootRef}>
      <header className="topbar">
        <span className="title">紙上談兵</span>
        <span
          className={`badge ${myTurn ? 'badge-own' : 'badge-enemy'}`}
          data-turn={myTurn ? 'own' : 'other'}
          data-seat={seat ?? undefined}
        >
          {battle === null
            ? '亮陣'
            : `第 ${battle.turn.turnNumber}/${turnLimit} 回合・${props.seatName(battle.turn.activeSeat)}`}
        </span>
        {battle !== null ? (
          <span className="ap-box m-only" data-ap-text>
            AP {ap}/{apMax}
          </span>
        ) : null}
        <span className={`timer m-only ${lowTime ? 'low' : ''}`} data-timer>
          {timerText}
        </span>
        {s.awaiting.kind === 'AI' ? (
          <span className="ai-banner" data-ai="thinking">
            AI 思考中
            <span className="dots">
              <i />
              <i />
              <i />
            </span>
          </span>
        ) : null}
        <span className="spacer" />
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          data-act="surrender"
          disabled={!canSurrender}
          onClick={() => {
            setSurrenderOrigin(begin());
          }}
        >
          投降
        </button>
      </header>

      {/* F07: compact mobile intel — public PlayerView data only */}
      <section className="intel m-only" aria-label="敵方資訊" data-intel>
        <span className="intel-army">
          <b className="muted">敵</b>
          {enemyCounts.map(({ t, n }) => (
            <span key={t} className="intel-unit">
              <span className="mini enemy">{UNIT_GLYPH[t]}</span>
              {n}
            </span>
          ))}
        </span>
        {enemyPublic !== null ? (
          <details className="intel-more">
            <summary>
              手 {enemyPublic.handCount}・庫 {enemyPublic.deckCount}・棄 {discardPile.length}
            </summary>
            <p className="small" style={{ margin: '4px 0 0' }}>
              {discardPile.length === 0
                ? '棄牌堆：無'
                : `棄牌堆：${discardPile.map((d) => CARDS[d].name).join('、')}`}
            </p>
          </details>
        ) : null}
        {loneKingText.length > 0 ? (
          <span className="intel-lk" data-lone-king-m>
            {loneKingText.map((l) => (
              <span
                key={l.seat}
                className={`badge ${l.seat === ownSeat ? 'badge-own' : 'badge-enemy'}`}
              >
                {l.label}：{l.text}
              </span>
            ))}
          </span>
        ) : null}
      </section>

      <aside className="side-l">
        <section className="panel">
          <h3 style={{ margin: 0, fontSize: 14 }}>
            {props.hotSeat ? `我方（${props.seatName(ownSeat)}）` : '我方'}
          </h3>
          <div className="army-list">{armyRows(ownSeat)}</div>
        </section>
        <section className="panel">
          <h3 style={{ margin: 0, fontSize: 14 }}>敵方（{props.seatName(enemySeat)}）</h3>
          <div className="army-list">{armyRows(enemySeat)}</div>
          {enemyPublic !== null ? (
            <details className="small muted" style={{ marginTop: 6 }}>
              <summary>
                手牌 {enemyPublic.handCount}・牌庫 {enemyPublic.deckCount}・棄牌{' '}
                {discardPile.length}
              </summary>
              {discardPile.length === 0 ? '無' : discardPile.map((d) => CARDS[d].name).join('、')}
            </details>
          ) : null}
        </section>
        {countdowns.length > 0 ? (
          <section className="panel" data-lone-king>
            <h3 style={{ margin: 0, fontSize: 14 }}>孤王倒數{bothLone ? '（雙方）' : ''}</h3>
            {loneKingText.map((l) => (
              <div key={l.seat} className="kv">
                <span className={`badge ${l.seat === ownSeat ? 'badge-own' : 'badge-enemy'}`}>
                  {l.label}
                </span>
                <span className="small">{l.text}</span>
              </div>
            ))}
          </section>
        ) : battle?.loneKing !== undefined && battle.loneKing.exempt.some((e) => e) ? (
          <p className="small muted" style={{ margin: '4px 0 0' }}>
            開局僅主帥的一方不計孤王倒數
          </p>
        ) : null}
      </aside>

      <main className="board-area" ref={boardAreaRef}>
        <div className="status-line" role="status" aria-live="polite" data-hint>
          {hint}
        </div>
        <Board
          viewer={viewer}
          units={pres.board?.units ?? view.units}
          hiddenUnits={pres.board === null ? undefined : new Set(pres.board.hidden)}
          busy={animating}
          bases={view.bases}
          marks={animating ? new Map() : marks}
          selectedUnitId={selectedUnit?.id ?? null}
          canAct={flow === null && selectedUnit === null ? actionable : undefined}
          unitTags={animating ? undefined : unitTags}
          aim={animating ? null : aim}
          hot={dragApi.drag?.hot ?? null}
          onCell={onCell}
          onHover={setHover}
          overlay={
            view.phase === 'REVEAL' ? (
              <div className="reveal-banner">亮 陣</div>
            ) : pres.board !== null ? (
              <FxLayer
                board={pres.board}
                viewer={viewer}
                boardRef={boardAreaRef}
                seatName={props.seatName}
                unitById={(id) => pres.board?.units.find((u) => u.id === id)}
                onError={fxError}
              />
            ) : null
          }
        />
      </main>

      <aside className="side-r">
        <section className="panel turn-card">
          <h2 className={myTurn ? 'who-own' : 'who-enemy'}>
            {battle === null
              ? '亮陣'
              : myTurn
                ? '你的回合'
                : `${props.seatName(battle.turn.activeSeat)}的回合`}
          </h2>
          {battle !== null ? (
            <>
              <div className="kv">
                <span>回合</span>
                <b>
                  第 {battle.turn.turnNumber} / {turnLimit} 回合
                </b>
              </div>
              <div className="kv">
                <span>階段</span>
                <b>{battle.turn.phase === 'DISCARD' ? '棄牌' : '行動'}</b>
              </div>
              <div className="kv">
                <span>AP</span>
                <span className="ap-pips" aria-label={`AP ${ap}/${apMax}`} data-ap={ap}>
                  {Array.from({ length: apMax }, (_, i) => (
                    <i key={i} className={i < ap ? 'on' : ''} />
                  ))}
                  <b style={{ marginLeft: 6 }}>
                    {ap}/{apMax}
                  </b>
                </span>
              </div>
              <div className="kv">
                <span>回合時間</span>
                <span className={`timer ${lowTime ? 'low' : ''}`} data-timer>
                  {timerText}
                </span>
              </div>
              <div className="kv">
                <span>手牌</span>
                <b>
                  {hand.length}/{rules.turn.handLimit}
                </b>
              </div>
              <div className="kv">
                <span>戰術轉換</span>
                <b data-conversion>{conversionText}</b>
              </div>
            </>
          ) : null}
          {myTurn && canEnd ? (
            <button
              type="button"
              className="btn btn-primary"
              style={{ width: '100%', marginTop: 10 }}
              data-act="end-turn"
              disabled={animating}
              onClick={endTurn}
            >
              結束回合
            </button>
          ) : null}
        </section>
        {hoverTarget !== null ? (
          <section className="panel preview-box" data-preview>
            <b>
              傷害預覽：{hoverUnit === null ? '' : UNIT_NAME[hoverUnit.type]}
              {hoverTarget.hits > 1 ? `（${hoverTarget.hits} 次攻擊）` : ''}
            </b>
            <dl>
              <dt>基礎傷害</dt>
              <dd>{hoverTarget.baseDamage}</dd>
              <dt>兵種相剋</dt>
              <dd>+{hoverTarget.counterBonus}</dd>
              <dt>卡牌加成</dt>
              <dd>+{hoverTarget.cardBonus}</dd>
              <dt>護盾吸收</dt>
              <dd>−{hoverTarget.absorbedDamage}</dd>
              <dt>實際損失</dt>
              <dd>{hoverTarget.hpLoss} HP</dd>
              <dt>結果</dt>
              <dd>{hoverTarget.killed ? '擊殺' : `剩 ${hoverTarget.remainingHp} HP`}</dd>
            </dl>
            {hoverCard !== null && (hoverCard.attacks > 1 || hoverCard.targets > 1) ? (
              <p className="small muted" style={{ margin: '6px 0 0' }} data-card-total>
                整張卡：{hoverCard.attacks} 次攻擊・合計 −{hoverCard.totalHpLoss}
                {hoverCard.kills > 0 ? `・擊殺 ${hoverCard.kills}` : ''}
              </p>
            ) : null}
          </section>
        ) : null}
        <section className="panel">
          <b className="small">戰況</b>
          {logList}
        </section>
      </aside>

      <footer className="hand-area">
        {battle !== null ? (
          <div className="hand-meta m-only" data-hand-meta>
            <span>
              手牌 {hand.length}/{rules.turn.handLimit}
            </span>
            <span data-conversion-m>轉換 {conversionText}</span>
          </div>
        ) : null}
        {seat !== null && battle !== null ? (
          <Hand
            cards={hand}
            selectedId={card?.id ?? null}
            playable={myTurn && phase === 'ACTION' ? playable : new Set()}
            convertible={myTurn && phase === 'ACTION' ? convertible : new Set()}
            showReasons={myTurn && phase === 'ACTION'}
            draggingId={dragApi.drag?.item.id ?? null}
            discard={
              phase === 'DISCARD' && myTurn
                ? { chosen: discard?.chosen ?? new Set(), need: discardNeed }
                : null
            }
            disabled={!myTurn || phase !== 'ACTION' || animating}
            fresh={pres.board?.freshCards ?? []}
            onCard={(c) => {
              if (animating) return;
              if (dragApi.clickSwallowed()) return;
              if (phase === 'DISCARD' && myTurn) {
                setDiscard((cur) => {
                  const base = cur ?? { origin: begin(), chosen: new Set<string>() };
                  const n = new Set(base.chosen);
                  if (n.has(c.id)) n.delete(c.id);
                  else if (n.size < discardNeed) n.add(c.id);
                  return { origin: base.origin, chosen: n };
                });
                return;
              }
              selectCard(c);
            }}
            onConvert={(c) => {
              doSubmit(begin(), { type: 'TACTICAL_CONVERSION', seat, cardInstanceId: c.id });
            }}
            onCardPointerDown={(c, ev) => {
              dragApi.begin(c, ev);
            }}
          />
        ) : null}
        <details className="log-m m-only">
          <summary>戰況{log.length > 0 ? `：${log[log.length - 1]?.text ?? ''}` : ''}</summary>
          {logList}
        </details>
      </footer>

      <div className="action-bar" data-action-bar ref={barRef}>
        {modeOptions?.kind === 'CHOOSE_MODE' && card !== null ? (
          <div className="mode-menu" role="group" aria-label="選擇效果">
            {modeOptions.options.map((o) => {
              const t = CARDS[card.definitionId];
              const pv = runtime.previewAction(ownSeat, o.action);
              return (
                <button
                  key={o.mode}
                  type="button"
                  data-mode={o.mode}
                  onClick={() => {
                    doSubmit(selectionOrigin, o.action);
                  }}
                >
                  <b>
                    {o.mode === 'EXCLUSIVE'
                      ? `專屬：${t.exclusiveShort}`
                      : (t.second?.label ?? '通用')}
                  </b>
                  <span>
                    {pv.ok ? `${pv.apCost} AP` : '無法預覽'}
                    {pv.ok && pv.shields.length > 0 ? `・護盾 ${pv.shields[0]?.shield ?? 0}` : ''}
                  </span>
                </button>
              );
            })}
          </div>
        ) : null}
        {animating ? (
          <div className="anim-capsule" role="status" data-anim-capsule>
            <span className="anim-dot" />
            <span>動畫播放中</span>
            <button
              type="button"
              className="btn btn-ghost"
              data-act="anim-speed"
              onClick={() => {
                props.onAnimationSpeed(SPEED_NEXT[props.animationSpeed]);
              }}
            >
              速度：{SPEED_LABEL[props.animationSpeed]}
            </button>
            <button
              type="button"
              className="btn btn-primary"
              data-act="skip-anim"
              onClick={() => {
                directorRef.current?.skip();
              }}
            >
              略過 ⏭
            </button>
          </div>
        ) : null}
        <div className="bar-row">
          {flow !== null && flow.prefix.length > 0 ? (
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => {
                props.interaction.getState().popChoice();
              }}
            >
              上一步
            </button>
          ) : null}
          {flow !== null || selectedUnit !== null ? (
            <button
              type="button"
              className="btn btn-ghost"
              data-act="cancel"
              onClick={() => {
                props.interaction.getState().clear();
              }}
            >
              取消
            </button>
          ) : null}
          {flow !== null &&
          step?.canFinish === true &&
          inter.phase !== 'CHOOSING_EFFECT' &&
          step.units.length + step.cells.length + step.targets.length > 0 ? (
            <button
              type="button"
              className="btn btn-gold"
              data-act="finish-card"
              onClick={() => {
                if (src === null) return;
                applyOutcome(finish(flow, src, legal), flow, selectionOrigin);
              }}
            >
              完成出牌
            </button>
          ) : null}
          {card !== null ? (
            <button
              type="button"
              className="btn btn-ghost m-only"
              onClick={() => {
                setDetail(card);
              }}
            >
              說明
            </button>
          ) : null}
          {phase === 'DISCARD' && myTurn ? (
            <button
              type="button"
              className="btn btn-primary"
              data-act="discard"
              disabled={animating || (discard?.chosen.size ?? 0) !== discardNeed}
              onClick={() => {
                if (discard === null) return;
                doSubmit(discard.origin, {
                  type: 'SELECT_DISCARDS',
                  seat,
                  cardInstanceIds: [...discard.chosen],
                });
              }}
            >
              確認棄牌（{discard?.chosen.size ?? 0}/{discardNeed}）
            </button>
          ) : null}
          <span className="spacer m-only" />
          {myTurn && canEnd ? (
            <button
              type="button"
              className="btn btn-primary m-only end-turn-m"
              data-act="end-turn"
              disabled={animating}
              onClick={endTurn}
            >
              結束回合
            </button>
          ) : null}
        </div>
      </div>

      {dragApi.drag !== null ? (
        <div className="drag-ghost" style={{ left: dragApi.drag.x, top: dragApi.drag.y }}>
          <CardFace card={dragApi.drag.item} />
        </div>
      ) : null}

      {toast !== null ? (
        <div className="toast" role="alert" data-toast>
          {toast}
        </div>
      ) : null}

      {detail !== null ? (
        <div
          className="overlay"
          role="dialog"
          aria-modal
          onClick={() => {
            setDetail(null);
          }}
        >
          <div className="dialog">
            <h2>{CARDS[detail.definitionId].name}</h2>
            <p>
              {CARDS[detail.definitionId].ap} AP・{CARDS[detail.definitionId].exclusive}
            </p>
            {CARDS[detail.definitionId].second !== null ? (
              <p className="muted">
                {CARDS[detail.definitionId].second?.label}：
                {CARDS[detail.definitionId].second?.text}
              </p>
            ) : null}
            <p className="small muted">{CARDS[detail.definitionId].condition}</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setDetail(null);
                }}
              >
                關閉
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {surrenderOrigin !== null ? (
        <div className="overlay" role="dialog" aria-modal>
          <div className="dialog">
            <h2>確定投降？</h2>
            <p className="muted">投降後對局立即結束，判定為敗北。</p>
            <div className="actions">
              <button
                type="button"
                className="btn"
                onClick={() => {
                  setSurrenderOrigin(null);
                }}
              >
                繼續作戰
              </button>
              <button
                type="button"
                className="btn btn-danger"
                data-act="confirm-surrender"
                onClick={() => {
                  const o = surrenderOrigin;
                  setSurrenderOrigin(null);
                  if (seat !== null) doSubmit(o, { type: 'SURRENDER', seat });
                }}
              >
                投降
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {battle?.result != null && !animating ? (
        <ResultDialog
          battle={battle}
          viewerSeat={seat}
          hotSeat={props.hotSeat}
          seatName={props.seatName}
          onRestart={props.onRestart}
          onHome={props.onHome}
        />
      ) : null}
    </div>
  );
}

function ResultDialog(p: {
  readonly battle: BattleView;
  readonly viewerSeat: Seat | null;
  readonly hotSeat: boolean;
  readonly seatName: (s: Seat) => string;
  readonly onRestart: () => void;
  readonly onHome: () => void;
}) {
  const r = p.battle.result;
  if (r === null) return null;
  const reason = REASON_TEXT[r.reason];
  let title = '和局';
  let cls = '';
  if (r.kind === 'WIN') {
    if (p.hotSeat || p.viewerSeat === null) {
      title = `${p.seatName(r.winner)}勝`;
      cls = 'win';
    } else if (r.winner === p.viewerSeat) {
      title = '勝利';
      cls = 'win';
    } else {
      title = '敗北';
      cls = 'lose';
    }
  }
  const survivors = (seat: Seat) => {
    const us = p.battle.units.filter((u: ViewUnit) => u.owner === seat);
    const n = (t: UnitType) => us.filter((u) => u.type === t).length;
    return (
      UNIT_ORDER.filter((t) => n(t) > 0)
        .map((t) => `${UNIT_GLYPH[t]}×${n(t)}`)
        .join('　') || '—'
    );
  };
  return (
    <div
      className="overlay"
      role="dialog"
      aria-modal
      data-result={r.kind === 'DRAW' ? 'DRAW' : cls}
    >
      <div className="dialog" style={{ textAlign: 'center' }}>
        <div className={`result-title ${cls}`}>{title}</div>
        <p style={{ margin: '6px 0 0', fontWeight: 700 }}>{reason.title}</p>
        <p className="muted small" style={{ marginTop: 2 }}>
          {reason.detail}
        </p>
        <div className="panel" style={{ textAlign: 'left', marginTop: 12 }}>
          <div className="kv">
            <span>總回合數</span>
            <b>{p.battle.turn.turnNumber}</b>
          </div>
          {([0, 1] as const).map((seat) => (
            <div className="kv" key={seat}>
              <span>{p.seatName(seat)}存活</span>
              <b>{survivors(seat)}</b>
            </div>
          ))}
        </div>
        <div className="actions" style={{ justifyContent: 'center' }}>
          <button type="button" className="btn" data-act="home" onClick={p.onHome}>
            返回首頁
          </button>
          <button
            type="button"
            className="btn btn-primary"
            data-act="play-again"
            onClick={p.onRestart}
          >
            再來一局
          </button>
        </div>
      </div>
    </div>
  );
}
