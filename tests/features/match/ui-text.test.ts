/** Phase 3B UI model: event log text (projected events only) and stored preferences parsing. */
import { describe, expect, it } from 'vitest';
import type { PlayerEvent } from '../../../src/game/view/event-projection';
import { describeEvent } from '../../../src/features/match/ui/model/event-text';
import {
  DEFAULT_PREFERENCES,
  parsePreferences,
  RULESET_LABEL,
  turnTimeLabel,
} from '../../../src/features/match/ui/model/preferences';

const ctx = {
  viewer: 0 as const,
  unitTypes: new Map([
    ['I1', 'INFANTRY' as const],
    ['EI', 'INFANTRY' as const],
  ]),
  seatName: (s: 0 | 1) => (s === 0 ? '我方' : 'AI'),
};

describe('describeEvent', () => {
  it('describes the public events the log shows; ignores the rest', () => {
    const cases: [PlayerEvent, string | null][] = [
      [
        {
          type: 'CARD_PLAYED',
          seat: 1,
          definitionId: 'ASSAULT',
          mode: 'EXCLUSIVE',
          cardInstanceId: null,
        },
        'AI打出「破軍」',
      ],
      [
        {
          type: 'CARD_PLAYED',
          seat: 0,
          definitionId: 'MARCH',
          mode: 'GENERIC',
          cardInstanceId: 'x',
        },
        '我方打出「行軍」（通用）',
      ],
      [
        {
          type: 'TACTICAL_CONVERTED',
          seat: 0,
          sourceDefinitionId: 'ARROW_VOLLEY',
          sourceCardInstanceId: 'x',
        },
        '我方戰術轉換「萬箭齊發」',
      ],
      [
        {
          type: 'UNIT_MOVED',
          seat: 0,
          unitId: 'I1',
          from: { x: 2, y: 3 },
          to: { x: 2, y: 4 },
          path: [{ x: 2, y: 4 }],
          stoppedByZoneOfControl: true,
        },
        '我方步兵 C4→C5（受阻擊停下）',
      ],
      [
        {
          type: 'DAMAGE_RESOLVED',
          attackerId: 'I1',
          targetId: 'EI',
          baseDamage: 1,
          counterBonus: 0,
          cardBonus: 1,
          rawDamage: 2,
          absorbedDamage: 1,
          hpLoss: 1,
          remainingHp: 3,
          remainingShield: 0,
          killed: false,
        },
        '步兵攻擊步兵：−1（護盾擋 1）',
      ],
      [
        {
          type: 'DAMAGE_RESOLVED',
          attackerId: 'X',
          targetId: 'EI',
          baseDamage: 1,
          counterBonus: 0,
          cardBonus: 0,
          rawDamage: 4,
          absorbedDamage: 0,
          hpLoss: 4,
          remainingHp: 0,
          remainingShield: 0,
          killed: true,
        },
        '棋子攻擊步兵：−4，擊殺',
      ],
      [{ type: 'SHIELD_GRANTED', unitId: 'I1', previousShield: 0, shield: 2 }, '步兵獲得護盾 2'],
      [{ type: 'TURN_STARTED', seat: 1, turnNumber: 4, actionPoints: 2 }, '第 4 回合・AI'],
      [{ type: 'TURN_TIMED_OUT', seat: 0, turnNumber: 3, afk: false }, '我方回合時間到'],
      [
        {
          type: 'TURN_ENDED',
          seat: 1,
          turnNumber: 4,
          endedBy: 'PLAYER',
          hadProgress: false,
          noProgressTurnCount: 1,
        },
        'AI結束回合',
      ],
      [
        {
          type: 'TURN_ENDED',
          seat: 1,
          turnNumber: 4,
          endedBy: 'TIMEOUT',
          hadProgress: false,
          noProgressTurnCount: 1,
        },
        null,
      ],
      [
        { type: 'CARDS_DRAWN', seat: 0, cards: [{ id: 'a', definitionId: 'ASSAULT' }] },
        '我方抽 1 張',
      ],
      [{ type: 'CARDS_DRAWN_COUNT', seat: 1, count: 2 }, 'AI抽 2 張'],
      [
        {
          type: 'CARDS_DISCARDED',
          seat: 1,
          reason: 'HAND_LIMIT',
          definitionIds: ['ASSAULT'],
          cardInstanceIds: null,
        },
        'AI棄 1 張',
      ],
      [{ type: 'PLAYER_SURRENDERED', seat: 0 }, '我方投降'],
      [
        { type: 'GAME_FINISHED', result: { kind: 'WIN', winner: 1, reason: 'KING_KILLED' } },
        '對局結束：斬首',
      ],
      [{ type: 'SHIELD_EXPIRED', unitId: 'I1', expiredShield: 2 }, null],
    ];
    for (const [e, want] of cases) expect(describeEvent(e, ctx)).toBe(want);
  });
});

describe('preferences', () => {
  it('parses leniently and falls back to defaults', () => {
    expect(parsePreferences(null)).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('{bad')).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('42')).toEqual(DEFAULT_PREFERENCES);
    expect(parsePreferences('null')).toEqual(DEFAULT_PREFERENCES);
    expect(
      parsePreferences(
        JSON.stringify({ rulesetId: 'v1.3', turnTime: { kind: 'UNLIMITED' }, reduceMotion: true }),
      ),
    ).toEqual({
      rulesetId: 'v1.3',
      turnTime: { kind: 'UNLIMITED' },
      reduceMotion: true,
      animationSpeed: 'NORMAL',
    });
    expect(
      parsePreferences(
        JSON.stringify({ rulesetId: 'v9', turnTime: { kind: 'SECONDS', seconds: 40 } }),
      ),
    ).toEqual(DEFAULT_PREFERENCES);
    expect(DEFAULT_PREFERENCES.turnTime).toEqual({ kind: 'SECONDS', seconds: 45 });
    expect(turnTimeLabel({ kind: 'UNLIMITED' })).toBe('不限時');
    expect(turnTimeLabel({ kind: 'SECONDS', seconds: 90 })).toBe('90 秒');
    expect(RULESET_LABEL['v1.4-playtest']).toContain('預設');
  });
});
