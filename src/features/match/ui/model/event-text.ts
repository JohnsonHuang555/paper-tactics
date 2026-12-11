/**
 * One-line descriptions of PROJECTED events for the action log and the AI-turn display
 * (Phase 3B §19). Input is the viewer's own projected stream only; nothing hidden can appear.
 * Phase 3C replaces the log with the animation queue; this text is the fallback.
 */
import type { Seat, UnitType } from '../../../../game/domain/unit';
import type { PlayerEvent } from '../../../../game/view/event-projection';
import type { ViewerKey } from '../../runtime/runtime-types';
import { CARDS, REASON_TEXT, UNIT_NAME } from './text';

export interface EventContext {
  readonly viewer: ViewerKey;
  /** Unit types by id (from the views seen so far; removed units included). */
  readonly unitTypes: ReadonlyMap<string, UnitType>;
  /** Seat names, e.g. 我方 / 敵方 or 玩家一 / 玩家二. */
  readonly seatName: (seat: Seat) => string;
}

const cell = (p: { x: number; y: number }): string => `${String.fromCharCode(65 + p.x)}${p.y + 1}`;

type Handlers = {
  readonly [K in PlayerEvent['type']]?: (
    e: Extract<PlayerEvent, { type: K }>,
    c: EventContext,
    unit: (id: string) => string,
  ) => string | null;
};

const H: Handlers = {
  CARD_PLAYED: (e, c) =>
    `${c.seatName(e.seat)}打出「${CARDS[e.definitionId].name}」${e.mode === 'GENERIC' ? '（通用）' : ''}`,
  TACTICAL_CONVERTED: (e, c) =>
    `${c.seatName(e.seat)}戰術轉換「${CARDS[e.sourceDefinitionId].name}」`,
  UNIT_MOVED: (e, c, unit) =>
    `${c.seatName(e.seat)}${unit(e.unitId)} ${cell(e.from)}→${cell(e.to)}${e.stoppedByZoneOfControl ? '（受阻擊停下）' : ''}`,
  DAMAGE_RESOLVED: (e, _c, unit) =>
    `${unit(e.attackerId)}攻擊${unit(e.targetId)}：−${e.hpLoss}${e.absorbedDamage > 0 ? `（護盾擋 ${e.absorbedDamage}）` : ''}${e.killed ? '，擊殺' : ''}`,
  SHIELD_GRANTED: (e, _c, unit) => `${unit(e.unitId)}獲得護盾 ${e.shield}`,
  TURN_STARTED: (e, c) => `第 ${e.turnNumber} 回合・${c.seatName(e.seat)}`,
  TURN_TIMED_OUT: (e, c) => `${c.seatName(e.seat)}回合時間到`,
  TURN_ENDED: (e, c) => (e.endedBy === 'PLAYER' ? `${c.seatName(e.seat)}結束回合` : null),
  CARDS_DRAWN: (e, c) => `${c.seatName(e.seat)}抽 ${e.cards.length} 張`,
  CARDS_DRAWN_COUNT: (e, c) => `${c.seatName(e.seat)}抽 ${e.count} 張`,
  CARDS_DISCARDED: (e, c) => `${c.seatName(e.seat)}棄 ${e.definitionIds.length} 張`,
  PLAYER_SURRENDERED: (e, c) => `${c.seatName(e.seat)}投降`,
  GAME_FINISHED: (e) => `對局結束：${REASON_TEXT[e.result.reason].title}`,
};

export function describeEvent(e: PlayerEvent, c: EventContext): string | null {
  const unit = (id: string): string => {
    const t = c.unitTypes.get(id);
    return t === undefined ? '棋子' : UNIT_NAME[t];
  };
  const h = H[e.type] as
    ((e: PlayerEvent, c: EventContext, unit: (id: string) => string) => string | null) | undefined;
  return h === undefined ? null : h(e, c, unit);
}
