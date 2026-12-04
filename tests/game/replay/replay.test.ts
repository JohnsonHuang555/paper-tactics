/**
 * Phase 1C — I. deterministic replay of a complete match.
 */
import { describe, expect, it } from 'vitest';
import { parseReplay, replayGame, serializeReplay, type ReplayRecord } from '../../../src/game';
import { RULES, snapshot } from '../helpers';
import { recordFullMatch } from './replay-helpers';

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
    // Phase 1C.1 F05: final version = entry count is checked before any re-execution.
    expect(code(tamper((d) => ((d['final'] as Record<string, unknown>)['stateVersion'] = 1)))).toBe(
      'REPLAY_MALFORMED',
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
      (d['final'] as Record<string, unknown>)['stateVersion'] = entries.length;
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
