'use client';
/** Own hand (compact V2.1 cards). Desktop: hover enlarges, click lifts, drag onto a unit. */
import type { CardInstance } from '../../../game/domain/card';
import { CARDS } from './model/text';

const TYPE_CLASS = { 攻擊: 't-atk', 移動: 't-mov', 戰術: 't-tac' } as const;

export function CardFace({
  card,
  extra = '',
}: {
  readonly card: CardInstance;
  readonly extra?: string;
}) {
  const t = CARDS[card.definitionId];
  return (
    <span className={`card ${TYPE_CLASS[t.type]} ${extra}`}>
      <span className="card-top">
        <span className="card-type">{t.type}</span>
        <span className="card-ap" aria-label={`${t.ap} AP`}>
          {t.ap}
        </span>
      </span>
      <span className="card-name">{t.name}</span>
      <span className="card-eff">{t.exclusiveShort}</span>
      {t.second !== null ? (
        <span className="card-second">
          {t.second.label}・{t.second.ap} AP
        </span>
      ) : null}
    </span>
  );
}

export interface HandProps {
  readonly cards: readonly CardInstance[];
  readonly selectedId: string | null;
  readonly playable: ReadonlySet<string>;
  readonly convertible: ReadonlySet<string>;
  readonly draggingId: string | null;
  /** Own ACTION phase: tag cards that are unusable or only usable as tactical conversion. */
  readonly showReasons: boolean;
  /** DISCARD phase: selection toggles the discard set. */
  readonly discard: { readonly chosen: ReadonlySet<string>; readonly need: number } | null;
  readonly disabled: boolean;
  /** Phase 3C: own cards that just entered the hand (draw animation). */
  readonly fresh?: readonly string[];
  readonly onCard: (c: CardInstance) => void;
  readonly onConvert: (c: CardInstance) => void;
  readonly onCardPointerDown: (c: CardInstance, ev: React.PointerEvent) => void;
}

export function Hand(p: HandProps) {
  return (
    <div className="hand" role="list" aria-label="手牌">
      {p.cards.map((c) => {
        const t = CARDS[c.definitionId];
        const canConvertHere = t.second?.ap === 0;
        const playable = p.playable.has(c.id);
        const inDiscard = p.discard !== null;
        const off = !inDiscard && (p.disabled || !playable);
        const convOnly = p.showReasons && !playable && p.convertible.has(c.id);
        const reason =
          !p.showReasons || playable || inDiscard ? null : convOnly ? '僅可轉換' : '不可用';
        const extra = [
          p.selectedId === c.id ? 'sel' : '',
          off ? 'off' : '',
          convOnly ? 'conv-only' : '',
          p.discard?.chosen.has(c.id) ? 'disc' : '',
          p.draggingId === c.id ? 'dragging' : '',
          p.fresh?.includes(c.id) === true ? 'fresh-in' : '',
        ].join(' ');
        return (
          <div className="card-wrap" role="listitem" key={c.id}>
            <button
              type="button"
              className="card-btn"
              style={{ padding: 0, border: 0, background: 'none' }}
              aria-pressed={p.selectedId === c.id || p.discard?.chosen.has(c.id) === true}
              aria-label={`${t.name}，${t.ap} AP，${t.exclusiveShort}${reason === null ? '' : `，${reason}`}`}
              data-card={c.definitionId}
              data-card-id={c.id}
              onClick={() => {
                p.onCard(c);
              }}
              onPointerDown={(ev) => {
                if (!off && !inDiscard) p.onCardPointerDown(c, ev);
              }}
            >
              <CardFace card={c} extra={extra} />
              {reason !== null ? (
                <span
                  className={`card-reason ${convOnly ? 'conv' : ''}`}
                  data-reason={convOnly ? 'convert-only' : 'unusable'}
                >
                  {reason}
                </span>
              ) : null}
            </button>
            {canConvertHere && !inDiscard ? (
              <button
                type="button"
                className="convert"
                disabled={p.disabled || !p.convertible.has(c.id)}
                onClick={() => {
                  p.onConvert(c);
                }}
                aria-label={`戰術轉換 ${t.name}（0 AP）`}
                data-convert={c.definitionId}
              >
                ⇄ 轉換 0AP
              </button>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
