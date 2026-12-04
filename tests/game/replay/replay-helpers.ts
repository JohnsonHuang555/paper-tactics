/** Shared replay recording helpers (Phase 1C / 1C.1 tests). */
import { recordStep, startReplay, type MatchAction, type ReplaySession } from '../../../src/game';
import { nextUint32, randomInt } from '../../../src/game/random/prng';
import { RULES } from '../helpers';
import { agentContext } from '../match/match-helpers';

export function step(s: ReplaySession, kind: 'ACTION' | 'SYSTEM', input: unknown): ReplaySession {
  const r = recordStep(RULES, s, kind, input);
  if (!r.ok) throw new Error(`${JSON.stringify(input)} → ${r.error.code}: ${r.error.message}`);
  return r.session;
}

/**
 * A complete recorded match: secret deployment edits, a manual lock, a
 * deployment timeout (auto-complete), reveal, then a fixed-seed random battle
 * (via the trusted-host agent context) including turn timeouts, until it ends.
 */
export function recordFullMatch(seed: number, pickSeed: number): ReplaySession {
  const started = startReplay(RULES, { matchId: `replay-${seed}`, seed });
  if (!started.ok) throw new Error('start failed');
  let s = started.session;
  const id = s.record.matchId;
  s = step(s, 'ACTION', {
    type: 'PLACE_UNIT',
    seat: 0,
    unitType: 'CAVALRY',
    position: { x: 2, y: 1 },
  });
  s = step(s, 'ACTION', {
    type: 'PLACE_UNIT',
    seat: 0,
    unitType: 'KING',
    position: { x: 4, y: 0 },
  });
  s = step(s, 'ACTION', { type: 'AUTO_COMPLETE_DEPLOYMENT', seat: 0 });
  s = step(s, 'ACTION', { type: 'LOCK_DEPLOYMENT', seat: 0 });
  s = step(s, 'ACTION', {
    type: 'PLACE_UNIT',
    seat: 1,
    unitType: 'ARCHER',
    position: { x: 0, y: 6 },
  });
  s = step(s, 'SYSTEM', { type: 'DEPLOYMENT_TIMEOUT', matchId: id, phase: 'DEPLOYMENT' });
  s = step(s, 'SYSTEM', { type: 'REVEAL_COMPLETE', matchId: id, phase: 'REVEAL' });
  let rng = pickSeed >>> 0;
  const pick = <T>(xs: readonly T[]): T => {
    const r = randomInt(rng, xs.length);
    rng = r.state;
    return xs[r.value] as T;
  };
  for (let i = 0; i < 400 && s.state.kind === 'BATTLE'; i += 1) {
    const b = s.state.battle;
    const seat = b.turn.activeSeat;
    if (i % 23 === 22) {
      s = step(s, 'SYSTEM', { type: 'TIMEOUT', matchId: id, turnNumber: b.turn.turnNumber, seat });
      continue;
    }
    const legal = agentContext(s.state, seat).legalActions.filter(
      (a: MatchAction) => a.type !== 'SURRENDER',
    );
    const attacks = legal.filter((a) => a.type === 'BASIC_ATTACK' || a.type === 'PLAY_CARD');
    const moves = legal.filter((a) => a.type === 'BASIC_MOVE');
    const choice =
      attacks.length > 0 && randomInt(rng, 3).value > 0
        ? pick(attacks)
        : moves.length > 0 && (rng = nextUint32(rng).state) % 4 !== 0
          ? pick(moves)
          : pick(legal);
    s = step(s, 'ACTION', choice);
  }
  if (s.state.kind === 'BATTLE') {
    s = step(s, 'ACTION', { type: 'SURRENDER', seat: s.state.battle.turn.activeSeat });
  }
  return s;
}
