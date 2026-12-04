import { describe, expect, it } from 'vitest';
import { applyAction, resolveVictory, type GameState } from '../../../src/game';
import { P, RULES, battle, must } from '../helpers';

const ok = (r: ReturnType<typeof applyAction>): GameState =>
  must(r.ok ? r.state : null, r.ok ? '' : r.error.code);

describe('king killed', () => {
  it('king HP is 4 in v1.2-baseline', () => {
    const s = battle([]);
    expect(s.units.filter((u) => u.type === 'KING').map((u) => u.hp)).toEqual([4, 4]);
  });

  it('killing the king ends the game immediately; GAME_FINISHED is last', () => {
    const s = battle(
      [
        { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6, hp: 1 },
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 5 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );
    const r = applyAction(s, RULES, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'K1' });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.events.map((e) => e.type)).toEqual([
      'AP_SPENT',
      'UNIT_ATTACKED',
      'DAMAGE_RESOLVED',
      'UNIT_REMOVED',
      'GAME_FINISHED',
    ]);
    expect(r.state.phase).toBe('FINISHED');
    expect(r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    const after = applyAction(r.state, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'I',
      destination: P(2, 5),
    });
    expect(after.ok ? 'ok' : after.error.code).toBe('GAME_FINISHED');
  });

  it('a 4-HP king survives a 1-damage hit', () => {
    const s = battle(
      [
        { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
        { id: 'I', owner: 0, type: 'INFANTRY', x: 3, y: 5 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );
    const s1 = ok(
      applyAction(s, RULES, { type: 'BASIC_ATTACK', seat: 0, unitId: 'I', targetId: 'K1' }),
    );
    expect(s1.result).toBeNull();
    expect(s1.units.find((u) => u.id === 'K1')?.hp).toBe(3);
  });
});

describe('base captured', () => {
  const layout = () =>
    battle(
      [
        { id: 'K1', owner: 1, type: 'KING', x: 5, y: 6 },
        { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );

  it('moving onto the empty enemy base wins; base did not follow the king', () => {
    const s = layout();
    expect(s.bases[1]).toEqual(P(3, 6));
    const r = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 6),
    });
    expect(r.ok && r.events.map((e) => e.type)).toEqual([
      'AP_SPENT',
      'UNIT_MOVED',
      'GAME_FINISHED',
    ]);
    expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('a guarded base cannot be entered; killing the guard does not win; a later legal move does', () => {
    const s = battle(
      [
        { id: 'K1', owner: 1, type: 'KING', x: 5, y: 6 },
        { id: 'g', owner: 1, type: 'ARCHER', x: 3, y: 6, hp: 1 },
        { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 5 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );
    const blocked = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 6),
    });
    expect(blocked.ok ? 'ok' : blocked.error.code).toBe('DESTINATION_OCCUPIED');
    const s1 = ok(
      applyAction(s, RULES, { type: 'BASIC_ATTACK', seat: 0, unitId: 'C', targetId: 'g' }),
    );
    expect(s1.result).toBeNull();
    const s2 = ok(
      applyAction(s1, RULES, { type: 'BASIC_MOVE', seat: 0, unitId: 'C', destination: P(3, 6) }),
    );
    expect(s2.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });

  it('passing over the base does not capture it (line through the base, stop beyond)', () => {
    // Only reachable with a NORMAL line in later phases; here: resolveVictory on a state after passing.
    const s = battle(
      [
        { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 },
        { id: 'C', owner: 0, type: 'CAVALRY', x: 1, y: 6 },
      ],
      { bases: [P(0, 0), P(2, 6)], validate: true },
    );
    expect(resolveVictory(s, 0)).toBeNull();
  });

  it('own units may stand on their own base; the king may capture', () => {
    const s = battle(
      [
        { id: 'I0', owner: 0, type: 'INFANTRY', x: 0, y: 0 },
        { id: 'K0', owner: 0, type: 'KING', x: 2, y: 5 },
        { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 },
      ],
      { bases: [P(0, 0), P(3, 6)] },
    );
    expect(resolveVictory(s, 0)).toBeNull();
    const r = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'K0',
      destination: P(3, 6),
    });
    expect(r.ok && r.state.result).toEqual({ kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' });
  });
});

describe('resolveVictory (state predicate)', () => {
  it('checks the acting seat first and both conditions', () => {
    const base: GameState = battle([]);
    const noKing1 = { ...base, units: base.units.filter((u) => u.id !== 'K1') };
    expect(resolveVictory(noKing1, 0)).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    expect(resolveVictory(noKing1, 1)).toEqual({ kind: 'WIN', winner: 0, reason: 'KING_KILLED' });
    const onBase0 = {
      ...base,
      units: [
        ...base.units,
        {
          ...must(base.units[0]),
          id: 'X',
          owner: 1 as const,
          type: 'INFANTRY' as const,
          position: P(1, 1),
        },
      ].map((u) =>
        u.id === 'K0'
          ? { ...u, position: P(1, 0) }
          : u.id === 'X'
            ? { ...u, position: P(0, 0) }
            : u,
      ),
    };
    expect(resolveVictory(onBase0, 0)).toEqual({ kind: 'WIN', winner: 1, reason: 'BASE_CAPTURED' });
  });
});

describe('event payloads', () => {
  it('UNIT_MOVED carries from/to/path; DAMAGE_RESOLVED carries the breakdown', () => {
    const s = battle([
      { id: 'C', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
      { id: 'a', owner: 1, type: 'ARCHER', x: 3, y: 3, shield: 1 },
    ]);
    const r1 = applyAction(s, RULES, {
      type: 'BASIC_MOVE',
      seat: 0,
      unitId: 'C',
      destination: P(3, 2),
    });
    expect(r1.ok && r1.events).toEqual([
      { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 1 },
      {
        type: 'UNIT_MOVED',
        unitId: 'C',
        seat: 0,
        from: P(3, 1),
        to: P(3, 2),
        path: [P(3, 2)],
        stoppedByZoneOfControl: false,
      },
    ]);
    const r2 = applyAction(ok(r1), RULES, {
      type: 'BASIC_ATTACK',
      seat: 0,
      unitId: 'C',
      targetId: 'a',
    });
    expect(r2.ok && r2.events).toEqual([
      { type: 'AP_SPENT', seat: 0, amount: 1, remaining: 0 },
      { type: 'UNIT_ATTACKED', seat: 0, attackerId: 'C', targetId: 'a' },
      {
        type: 'DAMAGE_RESOLVED',
        attackerId: 'C',
        targetId: 'a',
        baseDamage: 1,
        counterBonus: 1,
        cardBonus: 0,
        rawDamage: 2,
        absorbedDamage: 1,
        hpLoss: 1,
        remainingHp: 1,
        remainingShield: 0,
        killed: false,
      },
    ]);
  });
});
