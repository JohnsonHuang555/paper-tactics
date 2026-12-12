import { describe, expect, it } from 'vitest';
import type { Unit } from '../../../src/game/domain/unit';
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import { projectEventV2, type GameEventV2 } from '../../../src/game/v2/domain/event';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { attackV2 } from '../../../src/game/v2/engine/atomic';
import { applyActionV2, DECK_SIZE_V2 } from '../../../src/game/v2/engine/apply';
import { STATUS_RULES_V2 } from '../../../src/game/v2/engine/status';
import { validateStateV2 } from '../../../src/game/v2/engine/validate';
import { previewPlayV2 } from '../../../src/game/v2/legal/preview';
import {
  R,
  advScene,
  apply,
  arrange,
  battle,
  defScene,
  hpOf,
  kingsAt,
  must,
  play,
  unit,
  withHp,
  withAP,
  withShield,
  withUnits,
} from './helpers';

const run = (s: GameStateV2, input: unknown): { state: GameStateV2; events: GameEventV2[] } => {
  const r = applyActionV2(s, R, input);
  if (!r.ok) throw new Error(`${r.error.code}: ${r.error.message}`);
  return { state: r.state, events: [...r.events] };
};
const withValor = (s: GameStateV2, unitId: string): GameStateV2 => ({
  ...s,
  statuses: [
    ...s.statuses,
    { kind: 'VALOR', unitId, seat: s.turn.activeSeat, grantedOnTurn: s.turn.turnNumber },
  ],
});
const hits = (events: readonly GameEventV2[]) =>
  events.flatMap((e) => (e.type === 'UNIT_ATTACKED' ? [e] : []));
const consumed = (events: readonly GameEventV2[]) =>
  events.filter((e) => e.type === 'VALOR_CONSUMED');

interface Case {
  readonly card: CardIdV2;
  readonly holder: string;
  readonly units: Unit[];
  readonly params: unknown;
}
const I1 = unit('I1', 1, 'INFANTRY', 3, 4);
/** Every attack card implemented so far, each with VALOR on the (first) attacker. */
const CASES: Case[] = [
  {
    card: 'ATTACK',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1],
    params: { attackerId: 'I0', targetId: 'I1' },
  },
  {
    card: 'ASSAULT',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1],
    params: { attackerId: 'I0', targetId: 'I1' },
  },
  {
    card: 'HEAVY_STRIKE',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1],
    params: { attackerId: 'I0', targetId: 'I1' },
  },
  {
    card: 'PINCER',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), unit('I2', 0, 'INFANTRY', 2, 4), I1],
    params: { attackerIds: ['I0', 'I2'], targetId: 'I1' },
  },
  {
    card: 'FIRST_STRIKE',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 2), I1],
    params: { unitId: 'I0', destination: { x: 3, y: 3 }, targetId: 'I1' },
  },
  {
    card: 'HIT_AND_RUN',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1],
    params: { unitId: 'I0', targetId: 'I1', destination: { x: 2, y: 3 } },
  },
  {
    card: 'CHAIN_ATTACK',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1],
    params: { unitId: 'I0', targetIds: ['I1', 'I1'] },
  },
  {
    card: 'SWEEP',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), I1, unit('A1', 1, 'ARCHER', 4, 3)],
    params: { unitId: 'I0' },
  },
  {
    card: 'DECISIVE_BATTLE',
    holder: 'I0',
    units: [unit('I0', 0, 'INFANTRY', 3, 3), unit('I2', 0, 'INFANTRY', 2, 4), I1],
    params: {
      attacks: [
        { attackerId: 'I0', targetId: 'I1' },
        { attackerId: 'I2', targetId: 'I1' },
      ],
    },
  },
  {
    card: 'ARROW_VOLLEY',
    holder: 'A0',
    units: [
      unit('A0', 0, 'ARCHER', 1, 1),
      unit('A2', 0, 'ARCHER', 5, 1),
      unit('I1', 1, 'INFANTRY', 3, 2),
    ],
    params: {
      attacks: [
        { attackerId: 'A0', targetId: 'I1' },
        { attackerId: 'A2', targetId: 'I1' },
      ],
    },
  },
  {
    card: 'PRECISE_SHOT',
    holder: 'A0',
    units: [unit('A0', 0, 'ARCHER', 1, 1), withShield(unit('I1', 1, 'INFANTRY', 3, 2), 2)],
    params: { attackerId: 'A0', targetId: 'I1' },
  },
  {
    card: 'CAVALRY_CHARGE',
    holder: 'C0',
    units: [unit('C0', 0, 'CAVALRY', 0, 1), unit('A1', 1, 'ARCHER', 1, 4)],
    params: { unitId: 'C0', destination: { x: 0, y: 4 }, targetId: 'A1' },
  },
];

describe('V2-C.2 VALOR on every attack card (one shared rule in attackV2)', () => {
  it('+1 on exactly the first executed attack of the holder, used once, then gone', () => {
    // a deck holding every case's card
    for (const c of CASES) {
      const base = defSceneAny([...kingsAt(), ...c.units], c.card);
      const plain = run(base, play(base, 0, c.card, c.params));
      const boosted = run(withValor(base, c.holder), play(base, 0, c.card, c.params));
      const p = hits(plain.events).map((h) => h.rawDamage);
      const b = hits(boosted.events).map((h) => h.rawDamage);
      const first = hits(boosted.events).findIndex((h) => h.attackerId === c.holder);
      expect(b.length, c.card).toBe(p.length);
      expect(
        b.map((d, i) => d - (p[i] ?? 0)),
        c.card,
      ).toEqual(b.map((_, i) => (i === first ? 1 : 0)));
      expect(consumed(boosted.events), c.card).toEqual([
        {
          type: 'VALOR_CONSUMED',
          unitId: c.holder,
          targetId: must(hits(boosted.events)[first]).targetId,
          bonus: 1,
        },
      ]);
      expect(consumed(plain.events), c.card).toEqual([]);
      expect(boosted.state.statuses, c.card).toEqual([]);
      expect(validateStateV2(boosted.state, R, DECK_SIZE_V2), c.card).toEqual([]);
    }
  });

  it('PRECISE_SHOT + VALOR: the shield still absorbs nothing and keeps its value', () => {
    const c = must(CASES.find((x) => x.card === 'PRECISE_SHOT'));
    const s = withValor(defSceneAny([...kingsAt(), ...c.units], c.card), 'A0');
    const r = run(s, play(s, 0, c.card, c.params));
    expect(hits(r.events)[0]).toMatchObject({
      rawDamage: 3,
      absorbedDamage: 0,
      hpLoss: 3,
      remainingShield: 2,
    });
  });

  it('a fully shield-absorbed attack still uses VALOR', () => {
    const s0 = defScene(
      [...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), withShield(I1, 3)],
      ['ATTACK'],
    );
    const r = run(withValor(s0, 'I0'), play(s0, 0, 'ATTACK', { attackerId: 'I0', targetId: 'I1' }));
    expect(hits(r.events)[0]).toMatchObject({
      rawDamage: 2,
      absorbedDamage: 2,
      hpLoss: 0,
      remainingShield: 1,
    });
    expect(consumed(r.events)).toHaveLength(1);
    expect(r.state.statuses).toEqual([]);
  });

  it('a B-cancelled (ghost) attack does not use VALOR; the next real attack does', () => {
    const units = [
      ...kingsAt(),
      unit('C0', 0, 'CAVALRY', 4, 4),
      unit('I0', 0, 'INFANTRY', 3, 3),
      withHp(I1, 1),
      unit('A1', 1, 'ARCHER', 2, 3),
    ];
    let s = withValor(defScene(units, ['DECISIVE_BATTLE', 'ATTACK']), 'I0');
    const r = run(
      s,
      play(s, 0, 'DECISIVE_BATTLE', {
        attacks: [
          { attackerId: 'C0', targetId: 'I1' },
          { attackerId: 'I0', targetId: 'I1' },
        ],
      }),
    );
    expect(r.events.some((e) => e.type === 'ATTACK_CANCELLED')).toBe(true);
    expect(consumed(r.events)).toEqual([]);
    expect(r.state.statuses.map((x) => x.unitId)).toEqual(['I0']);
    s = r.state;
    const next = run(s, play(s, 0, 'ATTACK', { attackerId: 'I0', targetId: 'A1' }));
    expect(hits(next.events)[0]?.rawDamage).toBe(2);
    expect(next.state.statuses).toEqual([]);
  });

  it('the same unit: a multi-step attack uses VALOR, a later attack card gets no bonus', () => {
    const units = [
      ...kingsAt(),
      unit('I0', 0, 'INFANTRY', 3, 3),
      I1,
      unit('A1', 1, 'ARCHER', 4, 3),
    ];
    let s = defScene(units, ['VALOR', 'CHAIN_ATTACK', 'ATTACK', 'SWEEP']);
    s = apply(s, play(s, 0, 'VALOR', { unitId: 'I0' }));
    const chain = run(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['I1', 'A1'] }));
    expect(hits(chain.events).map((h) => h.rawDamage)).toEqual([2, 1]);
    const atk = run(
      chain.state,
      play(chain.state, 0, 'ATTACK', { attackerId: 'I0', targetId: 'I1' }),
    );
    expect(hits(atk.events).map((h) => h.rawDamage)).toEqual([1]);
    expect(consumed([...chain.events, ...atk.events])).toHaveLength(1);
    // SWEEP with VALOR: only the first (front) strike carries it
    let t = defScene(units, ['VALOR', 'SWEEP']);
    t = apply(t, play(t, 0, 'VALOR', { unitId: 'I0' }));
    const sw = run(t, play(t, 0, 'SWEEP', { unitId: 'I0' }));
    expect(hits(sw.events).map((h) => [h.targetId, h.rawDamage])).toEqual([
      ['I1', 2],
      ['A1', 1],
    ]);
  });

  it('unused VALOR expires at its seat’s TURN_END; moving keeps it; the preview shows the bonus', () => {
    const units = [...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 2), I1];
    let s = defScene(units, ['VALOR', 'MOBILIZE', 'ATTACK']);
    s = apply(s, play(s, 0, 'VALOR', { unitId: 'I0' }));
    s = apply(s, play(s, 0, 'MOBILIZE', { unitId: 'I0', destination: { x: 3, y: 3 } }));
    expect(s.statuses.map((x) => x.unitId)).toEqual(['I0']);
    const atk = play(s, 0, 'ATTACK', { attackerId: 'I0', targetId: 'I1' });
    const pv = previewPlayV2(s, R, atk);
    expect(
      pv.ok && pv.kind === 'DETERMINISTIC' && pv.events.filter((e) => e.type === 'VALOR_CONSUMED'),
    ).toHaveLength(1);
    const end = run(s, { type: 'END_TURN', seat: 0 });
    expect(end.events.find((e) => e.type === 'VALOR_EXPIRED')).toEqual({
      type: 'VALOR_EXPIRED',
      seat: 0,
      unitIds: ['I0'],
    });
    const endIdx = end.events.findIndex((e) => e.type === 'TURN_ENDED');
    const expIdx = end.events.findIndex((e) => e.type === 'VALOR_EXPIRED');
    expect(expIdx).toBe(endIdx + 1); // TURN_END step 1, before the turn passes
    expect(end.state.statuses).toEqual([]);
  });

  it('victory: the winning attack uses its VALOR, nothing after it runs; other VALOR stays', () => {
    const units = [
      unit('K0', 0, 'KING', 3, 0),
      withHp(unit('K1', 1, 'KING', 3, 4), 2),
      unit('I0', 0, 'INFANTRY', 3, 3),
      unit('A0', 0, 'ARCHER', 0, 0),
      unit('A1', 1, 'ARCHER', 4, 3),
    ];
    const s = withValor(withValor(defScene(units, ['CHAIN_ATTACK']), 'I0'), 'A0');
    const r = run(s, play(s, 0, 'CHAIN_ATTACK', { unitId: 'I0', targetIds: ['K1'] }));
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(hits(r.events)).toHaveLength(1);
    expect(r.state.statuses.map((x) => x.unitId)).toEqual(['A0']);
    expect(validateStateV2(r.state, R, DECK_SIZE_V2)).toEqual([]);
  });

  it('death cleanup: a removed unit takes its statuses with it (atomic layer)', () => {
    const s0 = defScene([...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), withHp(I1, 1)], ['ATTACK']);
    const s = {
      ...s0,
      statuses: [{ kind: 'VALOR' as const, unitId: 'I1', seat: 1 as const, grantedOnTurn: 1 }],
    };
    const r = attackV2(s, R, 0, 'I0', 'I1', 0);
    expect(r.ok && r.state.statuses).toEqual([]);
    expect(r.ok && hpOf(r.state, 'I1')).toBeUndefined();
  });

  it('statuses are public, validated, and declared in one lifecycle table', () => {
    expect(STATUS_RULES_V2.VALOR).toEqual({
      holder: 'UNIT',
      takesEffect: 'IMMEDIATE',
      expires: ['HOLDER_NEXT_EXECUTED_ATTACK', 'HOLDER_SEAT_TURN_END'],
      stacking: 'REJECT',
      clearedOnDeath: true,
    });
    for (const e of [
      { type: 'VALOR_GAINED', unitId: 'I0' },
      { type: 'VALOR_CONSUMED', unitId: 'I0', targetId: 'I1', bonus: 1 },
      { type: 'VALOR_EXPIRED', seat: 0, unitIds: ['I0'] },
      { type: 'UNIT_HEALED', unitId: 'I0', amount: 2, hp: 3 },
    ] as GameEventV2[]) {
      expect(projectEventV2(e, 1)).toEqual(e);
    }
    const s = defScene([...kingsAt(), unit('I0', 0, 'INFANTRY', 3, 3), I1], ['ATTACK']);
    const v = (x: GameStateV2) => validateStateV2(x, R, DECK_SIZE_V2).join(' | ');
    const st = (o: object) =>
      ({
        ...s,
        statuses: [
          { kind: 'VALOR', unitId: 'I0', seat: 0, grantedOnTurn: s.turn.turnNumber, ...o },
        ],
      }) as GameStateV2;
    expect(v(st({}))).toBe('');
    expect(v(st({ unitId: 'ZZ' }))).toContain('missing unit');
    expect(v(st({ seat: 1 }))).toContain('outside its turn');
    expect(v(st({ grantedOnTurn: s.turn.turnNumber - 1 }))).toContain('stale');
    expect(v(st({ kind: 'FROST' }))).toContain('unknown status kind');
    expect(v({ ...st({}), statuses: [...st({}).statuses, ...st({}).statuses] })).toContain(
      'duplicate',
    );
    expect(v({ ...s, statuses: 'x' } as unknown as GameStateV2)).toContain(
      'statuses must be an array',
    );
  });
});

/** A scene with `card` in hand, on a registered test deck that contains it. */
function defSceneAny(units: Unit[], card: CardIdV2): GameStateV2 {
  if (card === 'CAVALRY_CHARGE') return advScene(units, [card]);
  if (card === 'FIRST_STRIKE') {
    const s = arrange(withUnits(battle(), units), 0, { hand: [card] });
    return withAP({ ...s, turn: { ...s.turn, activeSeat: 0 } }, 0, 10, 10);
  }
  return defScene(units, [card]);
}
