import {
  CARD_CATALOG_V2 as cards,
  V2_0,
  nextChoicesV2,
  previewPlayV2,
  type PlayerViewV2,
  type ProjectedEventV2,
  type CardChoiceV2,
  type CardInstanceV2,
  type PlayCardV2,
} from '../../../../game/v2';
import { previewBoard } from '../../../../game/v2/ai/sandbox';
import type { Position } from '../../../../game/domain/position';
import { positionKey as key } from '../../../../game/domain/position';

export function positionOf(v: PlayerViewV2, c: CardChoiceV2) {
  if (c.kind === 'CELL') return c.position;
  if (c.kind === 'UNIT' || c.kind === 'TARGET')
    return v.units.find((u) => u.id === c.unitId)?.position;
  return undefined;
}

export function planCard(v: PlayerViewV2, card: CardInstanceV2, partial: readonly CardChoiceV2[]) {
  const seat = v.turn.activeSeat;
  if (v.viewer !== seat || v.phase !== 'BATTLE' || v.turn.phase !== 'ACTION') return null;
  const state = previewBoard(v);
  const query = { seat, cardInstanceId: card.id, expectedStateVersion: v.stateVersion };
  const next = nextChoicesV2(state, V2_0, { ...query, partial });
  const action: PlayCardV2 | null =
    next.declaration === null ? null : { ...query, type: 'PLAY_CARD', params: next.declaration };
  const preview = action ? previewPlayV2(state, V2_0, action) : null;
  const cells = new Map<string, CardChoiceV2>();
  const hands = new Set<string>();
  const lines = [];
  for (const { choice: c } of next.nextOptions) {
    if (c.kind === 'HAND_CARD') hands.add(c.cardInstanceId);
    else if (c.kind === 'LINE') lines.push(c);
    else {
      const p = positionOf(v, c);
      if (p) cells.set(key(p), c);
    }
  }
  const area: Position[] = [];
  const first = partial[0];
  if (first?.kind === 'LINE' || (card.definitionId === 'HEAVENLY_FIRE' && first?.kind === 'CELL')) {
    for (let x = 0; x < 7; x++)
      for (let y = 0; y < 7; y++) {
        if (
          first.kind === 'LINE'
            ? (first.axis === 'ROW' ? y : x) === first.index
            : Math.abs(first.position.x - x) + Math.abs(first.position.y - y) <= 1
        )
          area.push({ x, y });
      }
  }
  return { next, action, preview, cells, hands, lines, area };
}

export function eventNotes(events: readonly ProjectedEventV2[]): string[] {
  const notes: string[] = [];
  for (const e of events) {
    switch (e.type) {
      case 'ATTACK_CANCELLED':
        notes.push('目標已陣亡，取消後擊');
        break;
      case 'KING_IMMUNE':
        notes.push('主帥免疫');
        break;
      case 'UNITS_SWAPPED':
        notes.push('交換位置');
        break;
      case 'CARD_RESOLVED':
      case 'CARD_TAKEN':
      case 'CARDS_DISCARDED':
      case 'DECK_INITIALIZED':
      case 'DECK_SHUFFLED':
      case 'FOG_EXPIRED':
      case 'FROST_EXPIRED':
      case 'GAME_FINISHED':
      case 'LONE_KING_COUNTDOWN':
      case 'SHIELDS_EXPIRED':
      case 'TURN_STARTED':
      case 'VALOR_CONSUMED':
      case 'VALOR_EXPIRED':
        break;
      case 'CARD_PLAYED':
        notes.push(cards[e.definitionId].name + ' −' + String(e.apCost) + ' AP');
        break;
      case 'UNIT_ATTACKED':
      case 'FIXED_DAMAGE':
        notes.push(
          (e.absorbedDamage ? '盾 −' + String(e.absorbedDamage) + ' ' : '') +
            (e.killed ? '擊破' : e.hpLoss ? '生命 −' + String(e.hpLoss) : '格擋'),
        );
        break;
      case 'UNIT_HEALED':
        notes.push('治療 +' + String(e.amount));
        break;
      case 'SHIELD_GAINED':
        notes.push('護盾 ' + String(e.shield));
        break;
      case 'TEMP_AP_GAINED':
        notes.push('臨時 AP +' + String(e.amount));
        break;
      case 'CARD_AUTO_DISCARDED':
        notes.push(cards[e.definitionId].name + ' 無效重抽');
        break;
      case 'CARD_BURNED':
        notes.push('滿手燒牌 · ' + cards[e.definitionId].name);
        break;
      case 'SCOUT_RESOLVED':
        notes.push('查看 ' + String(e.looked) + ' 張');
        break;
      case 'CARD_CHOSEN':
        notes.push('選取 ' + String(e.picked) + ' 張');
        break;
      case 'CARDS_DRAWN':
        notes.push('抽 ' + String(e.count) + ' 張');
        break;
      case 'UNIT_MOVED':
        notes.push('移至 ' + String.fromCharCode(65 + e.to.x) + String(e.to.y + 1));
        break;
      case 'FROST_APPLIED':
        notes.push('寒霜');
        break;
      case 'FOG_APPLIED':
        notes.push('迷霧');
        break;
      case 'VALOR_GAINED':
        notes.push('奮勇');
        break;
      case 'TURN_ENDED':
        notes.push(e.reason === 'END_TURN' ? '回合結束' : '回合超時');
        break;
    }
  }
  return notes;
}
