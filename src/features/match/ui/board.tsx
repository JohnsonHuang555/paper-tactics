'use client';
/**
 * Board renderer (V2.1 look). Pure presentation: every marker is computed by the caller from
 * legal actions / engine previews. Own pieces are always at the bottom (model/board-coords).
 */
import type { ReactNode } from 'react';
import type { Position } from '../../../game/domain/position';
import type { ViewUnit } from '../../../game/view/player-view';
import type { ViewerKey } from '../runtime/runtime-types';
import { axisLabels, posKey, screenCells, toScreen } from './model/board-coords';
import { UNIT_GLYPH, UNIT_NAME } from './model/text';

export interface CellMark {
  readonly move?: boolean;
  readonly attack?: boolean;
  readonly unitPick?: boolean;
  readonly place?: boolean;
  /** Declared destination of the acting unit (e.g. charge end cell) — not a real move yet. */
  readonly dest?: boolean;
  readonly win?: boolean;
  readonly pickIndex?: number;
  readonly chips?:
    | readonly {
        readonly text: string;
        readonly kind: 'dmg' | 'kill' | 'ctr' | 'shd';
      }[]
    | undefined;
}

export interface BoardProps {
  readonly viewer: ViewerKey;
  readonly units: readonly ViewUnit[];
  readonly bases?: readonly [Position, Position] | null;
  readonly zone?: readonly Position[];
  readonly marks?: ReadonlyMap<string, CellMark>;
  readonly selectedUnitId?: string | null;
  readonly canAct?: ReadonlySet<string> | undefined;
  readonly unitTags?: ReadonlyMap<string, readonly { text: string; kind?: 'ap' }[]> | undefined;
  readonly hot?: Position | null;
  readonly aim?: { readonly from: Position; readonly to: readonly Position[] } | null;
  readonly onCell?: (p: Position) => void;
  readonly onHover?: (p: Position | null) => void;
  readonly onUnitPointerDown?: (u: ViewUnit, ev: React.PointerEvent) => void;
  readonly overlay?: ReactNode;
  /** Phase 3C: units drawn by an animation effect instead (mover, lunging attacker). */
  readonly hiddenUnits?: ReadonlySet<string> | undefined;
  /** Phase 3C: input paused while an animation plays. */
  readonly busy?: boolean;
}

const SIZE = { width: 7, height: 7 } as const;
const ownSeatOf = (viewer: ViewerKey) => (viewer === 1 ? 1 : 0);

export function Piece({
  unit,
  own,
  selected,
  spent,
}: {
  readonly unit: ViewUnit;
  readonly own: boolean;
  readonly selected?: boolean;
  readonly spent?: boolean;
}) {
  const cls = ['piece', own ? 'own' : 'enemy', unit.type === 'KING' ? 'king' : ''];
  if (selected === true) cls.push('selected');
  if (spent === true) cls.push('spent');
  return (
    <span className={cls.join(' ')} aria-hidden>
      <span className="glyph">{UNIT_GLYPH[unit.type]}</span>
      <span className="hp">
        {Array.from({ length: unit.maxHp }, (_, i) => (
          <i key={i} className={i < unit.hp ? '' : 'lost'} />
        ))}
      </span>
      {unit.shield > 0 ? <span className="shield">盾{unit.shield}</span> : null}
    </span>
  );
}

export function Board(p: BoardProps) {
  const ownSeat = ownSeatOf(p.viewer);
  const byPos = new Map(
    p.units.filter((u) => p.hiddenUnits?.has(u.id) !== true).map((u) => [posKey(u.position), u]),
  );
  const zone = new Set((p.zone ?? []).map(posKey));
  const labels = axisLabels(p.viewer, SIZE);
  const centre = (w: Position) => {
    const s = toScreen(w, p.viewer, SIZE);
    return { x: s.col + 0.5, y: s.row + 0.5 };
  };
  return (
    <div className="board-frame">
      <div className="ranks" aria-hidden>
        {labels.ranks.map((r) => (
          <span key={r}>{r}</span>
        ))}
      </div>
      <div
        className={`board ${p.busy === true ? 'busy' : ''}`}
        role="grid"
        aria-label="棋盤"
        aria-busy={p.busy === true}
        onPointerLeave={() => p.onHover?.(null)}
      >
        {screenCells(p.viewer, SIZE).map(({ screen, world }) => {
          const k = posKey(world);
          const u = byPos.get(k);
          const m = p.marks?.get(k);
          const own = u !== undefined && u.owner === ownSeat;
          const baseSeat =
            p.bases == null
              ? null
              : p.bases[0].x === world.x && p.bases[0].y === world.y
                ? 0
                : p.bases[1].x === world.x && p.bases[1].y === world.y
                  ? 1
                  : null;
          const cls = ['cell', (screen.col + screen.row) % 2 === 1 ? 'dk' : ''];
          if (zone.has(k)) cls.push('zone-own');
          if (baseSeat !== null) cls.push(baseSeat === ownSeat ? 'base' : 'base base-enemy');
          if (m?.move === true) cls.push('is-move');
          if (m?.attack === true) cls.push('is-attack');
          if (m?.win === true) cls.push('is-win');
          if (u !== undefined && p.canAct?.has(u.id) === true) cls.push('can-act');
          if (p.hot != null && p.hot.x === world.x && p.hot.y === world.y) cls.push('drop-hot');
          const tags = u === undefined ? undefined : p.unitTags?.get(u.id);
          const label = [
            `${String.fromCharCode(65 + world.x)}${world.y + 1}`,
            u === undefined
              ? ''
              : `${own ? '我方' : '敵方'}${UNIT_NAME[u.type]} HP ${u.hp}/${u.maxHp}${u.shield > 0 ? ` 護盾 ${u.shield}` : ''}`,
            m?.move === true ? '可移動' : '',
            m?.attack === true ? '可攻擊' : '',
            m?.unitPick === true ? '可選擇' : '',
            m?.win === true ? '立即獲勝' : '',
          ]
            .filter((s) => s !== '')
            .join('，');
          return (
            <button
              key={k}
              type="button"
              className={cls.join(' ')}
              data-cell=""
              data-x={world.x}
              data-y={world.y}
              data-unit={u?.id}
              aria-label={label}
              onClick={() => p.onCell?.(world)}
              onPointerEnter={() => p.onHover?.(world)}
              onPointerDown={
                u !== undefined && p.onUnitPointerDown
                  ? (ev) => p.onUnitPointerDown?.(u, ev)
                  : undefined
              }
            >
              {baseSeat !== null && u === undefined ? (
                <span className="base-tag">{baseSeat === ownSeat ? '本陣' : '敵陣'}</span>
              ) : null}
              {u !== undefined ? (
                <Piece
                  unit={u}
                  own={own}
                  selected={p.selectedUnitId === u.id}
                  spent={tags?.some((t) => t.text === '已動' || t.text === '已攻') === true}
                />
              ) : null}
              {tags !== undefined && tags.length > 0 ? (
                <span className="tags">
                  {tags.map((t) => (
                    <em key={t.text} className={t.kind === 'ap' ? 'ap' : undefined}>
                      {t.text}
                    </em>
                  ))}
                </span>
              ) : null}
              {m?.move === true ? <span className="m-move" /> : null}
              {m?.attack === true ? (
                <span className="m-attack">
                  <i />
                  <i />
                  <i />
                  <i />
                </span>
              ) : null}
              {m?.unitPick === true ? <span className="m-unit" /> : null}
              {m?.place === true ? <span className="m-place" /> : null}
              {m?.dest === true ? <span className="m-dest" data-dest /> : null}
              {m?.pickIndex !== undefined ? <span className="m-pick">{m.pickIndex}</span> : null}
              {m?.win === true ? <span className="m-win">勝</span> : null}
              {m?.chips !== undefined && m.chips.length > 0 ? (
                <span className="chips">
                  {m.chips.map((c) => (
                    <b key={c.text} className={c.kind === 'dmg' ? undefined : c.kind}>
                      {c.text}
                    </b>
                  ))}
                </span>
              ) : null}
            </button>
          );
        })}
        {p.aim != null && p.aim.to.length > 0 ? (
          <svg className="aim" viewBox="0 0 7 7" preserveAspectRatio="none" aria-hidden>
            {p.aim.to.map((t) => {
              const a = centre(p.aim?.from ?? t);
              const b = centre(t);
              return (
                <g key={posKey(t)}>
                  <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} vectorEffect="non-scaling-stroke" />
                </g>
              );
            })}
          </svg>
        ) : null}
        {p.overlay}
      </div>
      <div className="files" aria-hidden>
        {labels.files.map((f) => (
          <span key={f}>{f}</span>
        ))}
      </div>
    </div>
  );
}
