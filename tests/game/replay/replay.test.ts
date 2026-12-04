/**
 * Phase 1C — I. deterministic replay of a complete match.
 */
import { describe, expect, it } from 'vitest';
import {
  createAgentContext,
  parseReplay,
  recordStep,
  replayGame,
  serializeReplay,
  startReplay,
  type MatchAction,
  type ReplayRecord,
  type ReplaySession,
} from '../../../src/game';
import { nextUint32, randomInt } from '../../../src/game/random/prng';
import { RULES, snapshot } from '../helpers';

function step(s: ReplaySession, kind: 'ACTION' | 'SYSTEM', input: unknown): ReplaySession {
  const r = recordStep(RULES, s, kind, input);
  if (!r.ok) throw new Error(`${JSON.stringify(input)} → ${r.error.code}: ${r.error.message}`);
  return r.session;
}

/**
 * A complete recorded match: secret deployment edits, a manual lock, a
 * deployment timeout (auto-complete), reveal, then a fixed-seed random battle
 * (via the trusted-host agent context) including turn timeouts, until it ends.
 */
function recordFullMatch(seed: number, pickSeed: number): ReplaySession {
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
    const legal = createAgentContext(s.state, RULES, seat).legalActions.filter(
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

describe('I. replay', () => {
  const session = recordFullMatch(4242, 7);
  const record = session.record;

  it('a complete recorded match ends FINISHED and replays to the identical state, events and version', () => {
    expect(session.state.kind).toBe('FINISHED');
    expect(record.final.result).not.toBeNull();
    expect(record.entries.length).toBeGreaterThan(20);
    expect(
      record.entries.some(
        (e) => e.kind === 'SYSTEM' && (e.input as { type: string }).type === 'TIMEOUT',
      ),
    ).toBe(true);
    const text = serializeReplay(record);
    const parsed = parseReplay(text);
    if ('code' in parsed) throw new Error(parsed.message);
    const r = replayGame(parsed, RULES);
    if (!r.ok) throw new Error(r.error.message);
    expect(snapshot(r.state)).toBe(snapshot(session.state)); // board, HP, cards, RNG, version, result
    expect(JSON.stringify(r.events)).toBe(JSON.stringify(session.events));
    expect(r.final).toEqual(record.final);
  });

  it('determinism: same seeds → byte-identical replay; different seeds → different matches', () => {
    expect(serializeReplay(recordFullMatch(4242, 7).record)).toBe(serializeReplay(record));
    expect(serializeReplay(recordFullMatch(4243, 7).record)).not.toBe(serializeReplay(record));
  });

  it('secret deployment, auto-complete, first seat and card order are all reproduced', () => {
    const r = replayGame(JSON.parse(serializeReplay(record)), RULES);
    if (!r.ok || r.state.kind !== 'FINISHED' || session.state.kind !== 'FINISHED')
      throw new Error('replay failed');
    expect(r.state.battle.firstSeat).toBe(session.state.battle.firstSeat);
    expect(r.state.battle.players).toEqual(session.state.battle.players);
    expect(r.events.filter((e) => e.type === 'DEPLOYMENT_AUTO_COMPLETED')).toHaveLength(2);
  });

  it('replayGame never mutates its input', () => {
    const data = JSON.parse(serializeReplay(record)) as unknown;
    const before = JSON.stringify(data);
    replayGame(data, RULES);
    expect(JSON.stringify(data)).toBe(before);
  });

  const tamper = (f: (r: Record<string, unknown>) => void) => {
    const data = JSON.parse(serializeReplay(record)) as Record<string, unknown>;
    f(data);
    return replayGame(data, RULES);
  };
  const code = (r: ReturnType<typeof replayGame>) => (r.ok ? 'OK' : r.error.code);

  it('tampered results / states / versions are detected', () => {
    expect(
      code(
        tamper(
          (d) =>
            ((d['final'] as Record<string, unknown>)['result'] =
              record.final.result?.kind === 'DRAW'
                ? { kind: 'WIN', winner: 0, reason: 'SURRENDER' }
                : { kind: 'DRAW', reason: 'DRAW_TURN_LIMIT' }),
        ),
      ),
    ).toBe('REPLAY_MISMATCH');
    expect(
      code(
        tamper((d) => ((d['final'] as Record<string, unknown>)['stateDigest'] = '00000000000000')),
      ),
    ).toBe('REPLAY_MISMATCH');
    expect(code(tamper((d) => ((d['final'] as Record<string, unknown>)['stateVersion'] = 1)))).toBe(
      'REPLAY_MISMATCH',
    );
    // a different secret deployment changes the whole history → mismatch or illegal later entries
    expect(
      code(
        tamper((d) => {
          const e = (d['entries'] as { input: { position?: { x: number } } }[])[0];
          if (e?.input.position) e.input.position.x = 3;
        }),
      ),
    ).not.toBe('OK');
  });

  it('illegal history is rejected at the offending entry', () => {
    const r = tamper((d) => {
      const entries = d['entries'] as { kind: string; input: unknown }[];
      entries.splice(3, 0, { kind: 'ACTION', input: { type: 'END_TURN', seat: 0 } } as never);
      entries.forEach((e, i) => ((e as unknown as Record<string, number>)['stateVersion'] = i + 1));
    });
    expect(r.ok ? null : r.error).toMatchObject({ code: 'REPLAY_ILLEGAL_ENTRY', entryIndex: 3 });
    // a player forging a system command as an ACTION entry
    const forged = tamper((d) => {
      const entries = d['entries'] as { kind: string }[];
      const i = entries.findIndex((e) => e.kind === 'SYSTEM');
      if (entries[i]) entries[i].kind = 'ACTION';
    });
    expect(code(forged)).toBe('REPLAY_ILLEGAL_ENTRY');
  });

  it('incompatible versions are refused (never replayed with the current rules)', () => {
    expect(code(tamper((d) => (d['schemaVersion'] = 2)))).toBe('REPLAY_VERSION_MISMATCH');
    expect(code(tamper((d) => (d['engineVersion'] = 'phase-1b')))).toBe('REPLAY_VERSION_MISMATCH');
    expect(code(tamper((d) => (d['rulesetVersion'] = 'v1.1-control')))).toBe(
      'REPLAY_VERSION_MISMATCH',
    );
    expect(code(tamper((d) => (d['engineRandomVersion'] = 1)))).toBe('REPLAY_VERSION_MISMATCH');
    expect(code(tamper((d) => (d['engine'] = 'other')))).toBe('REPLAY_VERSION_MISMATCH');
  });

  it('malformed replays are rejected structurally', () => {
    expect(code(tamper((d) => (d['extra'] = 1)))).toBe('REPLAY_MALFORMED');
    expect(code(tamper((d) => (d['seed'] = -1)))).toBe('REPLAY_MALFORMED');
    expect(code(tamper((d) => (d['entries'] = new Array<unknown>(2))))).toBe('REPLAY_MALFORMED');
    expect(
      code(
        tamper((d) => {
          const first = (d['entries'] as { stateVersion: number }[])[0];
          if (first) first.stateVersion = 9;
        }),
      ),
    ).toBe('REPLAY_MALFORMED');
    expect(code(tamper((d) => ((d['final'] as Record<string, unknown>)['phase'] = 'LOBBY')))).toBe(
      'REPLAY_MALFORMED',
    );
    const bad = parseReplay('{not json');
    expect('code' in bad && bad.code).toBe('REPLAY_MALFORMED');
    expect(code(replayGame(null, RULES))).toBe('REPLAY_MALFORMED');
  });

  it('a record contains the secret seed: it is internal data (documented, REPLAY_SPEC §1)', () => {
    const r: ReplayRecord = record;
    expect(r.seed).toBe(4242);
  });
});
