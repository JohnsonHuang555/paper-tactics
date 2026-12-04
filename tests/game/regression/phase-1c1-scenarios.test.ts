/**
 * Phase 1C.1 full-match regressions A–F.
 */
import { describe, expect, it } from 'vitest';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  replayGame,
  validateMatchState,
  type MatchAction,
  type MatchState,
} from '../../../src/game';
import { RULES, snapshot } from '../helpers';
import { legacyLegalActions } from '../ai/legacy-oracle';
import { realBattle, realReveal } from '../ai/fixtures';
import { agentContext, act, newMatch, REVEAL_COMPLETE, sys } from '../match/match-helpers';
import { recordFullMatch } from '../replay/replay-helpers';

describe('A. AI context through deployment', () => {
  it('both seats choose a preset from their context, lock, reveal, start the battle', () => {
    let s: MatchState = newMatch().state;
    for (const seat of [0, 1] as const) {
      const c = agentContext(s, seat);
      const p = c.legalActions.find((a) => a.type === 'APPLY_FORMATION_PRESET');
      expect(p).toBeDefined();
      s = act(s, p).state;
      const c2 = agentContext(s, seat); // a NEW context after the change
      expect(c2.legalActions.some((a) => a.type === 'LOCK_DEPLOYMENT')).toBe(true);
      s = act(s, { type: 'LOCK_DEPLOYMENT', seat }).state;
      if (s.kind === 'DEPLOYMENT') expect(agentContext(s, seat).legalActions).toEqual([]);
    }
    expect(s.kind).toBe('REVEAL');
    for (const seat of [0, 1] as const) expect(agentContext(s, seat).legalActions).toEqual([]);
    s = sys(s, REVEAL_COMPLETE()).state;
    expect(s.kind).toBe('BATTLE');
    if (s.kind !== 'BATTLE') return;
    const active = s.battle.turn.activeSeat;
    expect(agentContext(s, active).legalActions.some((a) => a.type === 'END_TURN')).toBe(true);
  });
});

describe('B. malformed reveal', () => {
  it('an illegal-owner unit is rejected everywhere; nothing changes, no decks are created', () => {
    const r = realReveal();
    if (r.kind !== 'REVEAL') throw new Error('expected REVEAL');
    const bad = {
      ...r,
      units: r.units.map((u, i) => (i === 1 ? { ...u, owner: 2 } : u)),
    } as unknown as MatchState;
    const before = snapshot(bad);
    expect(validateMatchState(bad, RULES).length).toBeGreaterThan(0);
    const res = applyMatchSystemCommand(bad, RULES, REVEAL_COMPLETE());
    expect(res.ok ? 'OK' : res.error.code).toBe('INVALID_STATE');
    expect(res.state).toBe(bad);
    expect(res.events).toEqual([]);
    expect(snapshot(bad)).toBe(before);
    expect(JSON.stringify(res)).not.toContain('"deck"');
  });
});

describe('C. optimized battle context', () => {
  it('full armies: enumeration = oracle; a legal card action changes AP / cards / version', () => {
    const s = realBattle(31337, 'ARCHER_PRESSURE', 'CAVALRY_RUSH');
    if (s.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const seat = s.battle.turn.activeSeat;
    const c = agentContext(s, seat);
    expect(c.legalActions).toEqual(legacyLegalActions(s, RULES, seat));
    const card = c.legalActions.find(
      (a): a is Extract<MatchAction, { type: 'PLAY_CARD' }> => a.type === 'PLAY_CARD',
    );
    expect(card).toBeDefined();
    if (card === undefined) return;
    const r = act(s, card);
    if (r.state.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const ap =
      RULES.cards[
        s.battle.players[seat].hand.find((h) => h.id === card.cardInstanceId)?.definitionId ??
          'ASSAULT'
      ].actionPoints;
    expect(r.state.battle.turn.actionPoints).toBe(s.battle.turn.actionPoints - ap);
    expect(r.state.battle.players[seat].hand.some((h) => h.id === card.cardInstanceId)).toBe(false);
    expect(r.state.battle.players[seat].discardPile.some((h) => h.id === card.cardInstanceId)).toBe(
      true,
    );
    expect(r.state.battle.stateVersion).toBe(s.battle.stateVersion + 1);
  });
});

describe('D. private information isolation', () => {
  it('different secret enemy formations → the same own context (deployment)', () => {
    const mk = (enemy: string) =>
      [
        { type: 'APPLY_FORMATION_PRESET', seat: 1, presetId: enemy },
        { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'BALANCED' },
      ].reduce<MatchState>((st, a) => act(st, a).state, newMatch().state);
    const a = agentContext(mk('DEFENSIVE'), 0);
    const b = agentContext(mk('CAVALRY_RUSH'), 0);
    expect(a).toEqual(b);
  });

  it('a different hidden enemy hand / deck → the same own legal actions (battle)', () => {
    const s = realBattle();
    if (s.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const p1 = s.battle.players[1];
    const pool = [...p1.hand, ...p1.deck].reverse();
    const swapped = {
      ...s,
      battle: {
        ...s.battle,
        players: [
          s.battle.players[0],
          { ...p1, hand: pool.slice(0, p1.hand.length), deck: pool.slice(p1.hand.length) },
        ],
      },
    } as MatchState;
    expect(validateMatchState(swapped, RULES)).toEqual([]);
    expect(agentContext(swapped, 0)).toEqual(agentContext(s, 0));
  });
});

describe('E. replay resource limit', () => {
  it('normal replay passes; over the entry limit it is rejected before replaying', () => {
    const rec = recordFullMatch(4242, 7).record;
    expect(replayGame(rec, RULES).ok).toBe(true);
    const r = replayGame(rec, RULES, { maxEntries: 10, maxSerializedBytes: 5 * 1024 * 1024 });
    expect(r.ok ? 'OK' : r.error.code).toBe('REPLAY_LIMIT_EXCEEDED');
    expect(r.ok ? null : r.error.entryIndex).toBeUndefined(); // no entry was executed
  });
});

describe('F. permanent bases', () => {
  it('bases stay fixed through king moves, cards, turn changes and replay', () => {
    const session = recordFullMatch(1, 2);
    const rec = session.record;
    const replayed = replayGame(rec, RULES);
    expect(replayed.ok).toBe(true);
    // Walk the replay again and compare the bases at every step with the reveal.
    let s: MatchState = newMatch(rec.seed, rec.matchId).state;
    let bases: string | null = null;
    let kingMoved = false;
    let cardUsed = false;
    let turnChanged = false;
    for (const e of rec.entries) {
      const r: ReturnType<typeof applyMatchAction> =
        e.kind === 'ACTION'
          ? applyMatchAction(s, RULES, e.input)
          : applyMatchSystemCommand(s, RULES, e.input);
      if (!r.ok) throw new Error(r.error.message);
      const prev = s;
      s = r.state;
      if (s.kind === 'REVEAL') {
        bases = JSON.stringify(s.bases);
        const kings = s.units.filter((u) => u.type === 'KING').map((u) => u.position);
        expect(JSON.stringify(kings)).toBe(bases); // base = king's revealed cell
      }
      if (s.kind === 'BATTLE' || s.kind === 'FINISHED') {
        expect(JSON.stringify(s.battle.bases)).toBe(bases);
        const input = e.input as { type?: string; unitId?: string };
        if (prev.kind === 'BATTLE') {
          if (input.type === 'PLAY_CARD') cardUsed = true;
          if (prev.battle.turn.turnNumber !== s.battle.turn.turnNumber) turnChanged = true;
          const k = (m: MatchState) =>
            m.kind === 'BATTLE' || m.kind === 'FINISHED'
              ? JSON.stringify(m.battle.units.filter((u) => u.type === 'KING'))
              : '';
          if (k(prev) !== k(s)) kingMoved = true;
        }
      }
    }
    expect(bases).not.toBeNull();
    expect(cardUsed && turnChanged).toBe(true);
    expect(replayed.ok && JSON.stringify(replayed.state)).toBe(JSON.stringify(s));
    // The king may or may not move in this fixed-seed match; force one move to be sure.
    const b = realBattle();
    if (b.kind !== 'BATTLE') throw new Error('expected BATTLE');
    const seat = b.battle.turn.activeSeat;
    const kingMove = agentContext(b, seat).legalActions.find(
      (a) =>
        a.type === 'BASIC_MOVE' && b.battle.units.find((u) => u.id === a.unitId)?.type === 'KING',
    );
    expect(kingMove).toBeDefined();
    const moved = act(b, kingMove).state;
    expect(moved.kind === 'BATTLE' && moved.battle.bases).toEqual(b.battle.bases);
    expect(kingMoved || kingMove !== undefined).toBe(true);
  });
});
