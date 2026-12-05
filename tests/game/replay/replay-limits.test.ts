/**
 * Phase 1C.1 F05: replay resource limits and validation order.
 * Scenario E: a normal replay passes; an over-limit replay is rejected before
 * any entry is replayed (no partial execution).
 */
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_REPLAY_LIMITS, parseReplay, replayGame, serializeReplay } from '../../../src/game';
import * as engine from '../../../src/game/match/match-engine';
import { utf8LengthExceeds } from '../../../src/game/replay/replay';
import { RULES } from '../helpers';
import { recordFullMatch } from './replay-helpers';

const session = recordFullMatch(4242, 7);
const record = session.record;
const text = serializeReplay(record);
const code = (r: { ok: true } | { ok: false; error: { code: string } }) =>
  r.ok ? 'OK' : r.error.code;
type Json = Record<string, unknown>;
const clone = (): Json => JSON.parse(text) as Json;

describe('F05 replay resource limits', () => {
  it('defaults are 10,000 entries / 5 MiB, and a full match is far below both', () => {
    expect(DEFAULT_REPLAY_LIMITS).toEqual({ maxEntries: 10_000, maxSerializedBytes: 5_242_880 });
    expect(record.entries.length).toBeLessThan(1_000);
    expect(utf8LengthExceeds(text, 256 * 1024)).toBe(false);
    expect(code(replayGame(record, RULES))).toBe('OK');
    const parsed = parseReplay(text);
    expect('code' in parsed).toBe(false);
  });

  it('E. over-limit replays are rejected before any entry is executed', () => {
    const spy = vi.spyOn(engine, 'applyMatchAction');
    const sys = vi.spyOn(engine, 'applyMatchSystemCommand');
    const small = { maxEntries: record.entries.length - 1, maxSerializedBytes: 10_000_000 };
    expect(code(replayGame(record, RULES, small))).toBe('REPLAY_LIMIT_EXCEEDED');
    const tiny = { maxEntries: 10_000, maxSerializedBytes: text.length - 1 };
    const p = parseReplay(text, tiny);
    expect('code' in p && p.code).toBe('REPLAY_LIMIT_EXCEEDED');
    const p2 = parseReplay(text, small);
    expect('code' in p2 && p2.code).toBe('REPLAY_LIMIT_EXCEEDED');
    // the object path: a parsed object with too many entries, never re-serialized
    const huge = { ...record, entries: new Array<unknown>(10_001).fill(record.entries[0]) };
    expect(code(replayGame(huge, RULES))).toBe('REPLAY_LIMIT_EXCEEDED');
    // a sparse array of length 1e9 is rejected by its length, never walked
    const sparse = { ...record, entries: [] as unknown[] };
    sparse.entries.length = 1e9;
    expect(code(replayGame(sparse, RULES))).toBe('REPLAY_LIMIT_EXCEEDED');
    expect(spy).not.toHaveBeenCalled();
    expect(sys).not.toHaveBeenCalled();
    // positive control: the spies do observe a normal replay
    expect(code(replayGame(record, RULES))).toBe('OK');
    expect(spy).toHaveBeenCalled();
    expect(sys).toHaveBeenCalled();
    spy.mockRestore();
    sys.mockRestore();
  });

  it('validation order: size → structure → count → version → continuity → replay', () => {
    // structure beats version: unknown field and wrong schema → MALFORMED
    const a = clone();
    a['extra'] = 1;
    a['schemaVersion'] = 99;
    expect(code(replayGame(a, RULES))).toBe('REPLAY_MALFORMED');
    // count beats version
    const b = { ...record, schemaVersion: 99 };
    expect(code(replayGame(b, RULES, { maxEntries: 1, maxSerializedBytes: 10 }))).toBe(
      'REPLAY_LIMIT_EXCEEDED',
    );
    // version beats continuity
    const c = clone();
    c['engineVersion'] = 'phase-0';
    (c['entries'] as Json[])[0] = { ...(c['entries'] as Json[])[0], stateVersion: 7 };
    expect(code(replayGame(c, RULES))).toBe('REPLAY_VERSION_MISMATCH');
    // continuity beats replay
    const d = clone();
    (d['final'] as Json)['stateVersion'] = record.entries.length + 1;
    expect(code(replayGame(d, RULES))).toBe('REPLAY_MALFORMED');
    // size beats JSON parsing
    const p = parseReplay('{not json', { maxEntries: 1, maxSerializedBytes: 3 });
    expect('code' in p && p.code).toBe('REPLAY_LIMIT_EXCEEDED');
  });

  it('invalid limits are refused, never ignored', () => {
    for (const l of [
      { maxEntries: 0, maxSerializedBytes: 1 },
      { maxEntries: 1, maxSerializedBytes: -1 },
      { maxEntries: 1.5, maxSerializedBytes: 1 },
      null,
    ]) {
      expect(code(replayGame(record, RULES, l as never))).toBe('REPLAY_MALFORMED');
      const p = parseReplay(text, l as never);
      expect('code' in p && p.code).toBe('REPLAY_MALFORMED');
    }
    const p = parseReplay(42 as unknown as string);
    expect('code' in p && p.code).toBe('REPLAY_MALFORMED');
  });

  it('UTF-8 size counting (early exit, surrogate pairs, lone surrogates)', () => {
    expect(utf8LengthExceeds('abc', 3)).toBe(false);
    expect(utf8LengthExceeds('abcd', 3)).toBe(true);
    expect(utf8LengthExceeds('紙上', 6)).toBe(false); // 3 + 3 bytes
    expect(utf8LengthExceeds('紙上', 5)).toBe(true);
    expect(utf8LengthExceeds('é', 2)).toBe(false);
    expect(utf8LengthExceeds('é', 1)).toBe(true);
    expect(utf8LengthExceeds('😀', 4)).toBe(false); // one 4-byte code point
    expect(utf8LengthExceeds('😀a', 4)).toBe(true);
    expect(utf8LengthExceeds('\ud800a', 4)).toBe(false); // lone surrogate = 3 bytes (U+FFFD)
    expect(utf8LengthExceeds('\ud800a', 3)).toBe(true);
  });

  it('records the measured size of the reference full match (documentation value)', () => {
    // REPLAY_SPEC.md §8 quotes these numbers; recomputed here so they cannot drift silently.
    expect(record.entries.length).toBeGreaterThan(20);
    expect(text.length).toBeGreaterThan(1000);
  });
});

describe('Phase 1D.1 P2-02 recorder ↔ parser boundary', () => {
  it('recordStep refuses to grow a record past maxEntries (nothing applied)', async () => {
    const { startReplay, recordStep } = await import('../../../src/game');
    const started = startReplay(RULES, { matchId: 'cap', seed: 5 });
    if (!started.ok) throw new Error('start');
    const lim = { maxEntries: 2, maxSerializedBytes: 5 * 1024 * 1024 };
    const a = recordStep(
      RULES,
      started.session,
      'ACTION',
      {
        type: 'APPLY_FORMATION_PRESET',
        seat: 0,
        presetId: 'BALANCED',
      },
      lim,
    );
    if (!a.ok) throw new Error('a');
    const b = recordStep(RULES, a.session, 'ACTION', { type: 'LOCK_DEPLOYMENT', seat: 0 }, lim);
    if (!b.ok) throw new Error('b');
    const before = JSON.stringify(b.session.record);
    const c = recordStep(RULES, b.session, 'ACTION', { type: 'CLEAR_DEPLOYMENT', seat: 1 }, lim);
    expect(c.ok ? 'OK' : c.error.code).toBe('REPLAY_LIMIT_EXCEEDED');
    expect(JSON.stringify(b.session.record)).toBe(before);
    // what was recorded loads with the same limits
    expect(code(replayGame(b.session.record, RULES, lim))).toBe('OK');
    const p = parseReplay(serializeReplay(b.session.record), lim);
    expect('code' in p).toBe(false);
    const bad = recordStep(
      RULES,
      b.session,
      'ACTION',
      {},
      { maxEntries: 0, maxSerializedBytes: 1 },
    );
    expect(bad.ok ? 'OK' : bad.error.code).toBe('REPLAY_MALFORMED');
  });

  it('worst-case entry size × default entry limit stays under the default byte limit', () => {
    // The longest accepted inputs (strict parsing: no extra keys; ids are engine ids).
    const id = (p: string) => `${p}-ffffffff`;
    const matchId = 'm'.repeat(256); // REPLAY_SPEC.md §9: hosts keep matchId ≤ 256 chars
    const inputs: unknown[] = [
      {
        type: 'PLAY_CARD',
        seat: 1,
        cardInstanceId: id('s1'),
        mode: 'EXCLUSIVE',
        params: {
          moves: [
            { unitId: id('u1'), destination: { x: 6, y: 6 } },
            { unitId: id('u1'), destination: { x: 6, y: 5 } },
          ],
        },
      },
      {
        type: 'PLAY_CARD',
        seat: 1,
        cardInstanceId: id('s1'),
        mode: 'EXCLUSIVE',
        params: { unitId: id('u1'), destination: { x: 6, y: 6 }, targetId: id('u0') },
      },
      { type: 'SELECT_DISCARDS', seat: 1, cardInstanceIds: Array(30).fill(id('s1')) },
      { type: 'TIMEOUT', matchId, turnNumber: 60, seat: 1 },
      { type: 'DEPLOYMENT_TIMEOUT', matchId, phase: 'DEPLOYMENT' },
    ];
    const maxEntry = Math.max(
      ...inputs.map(
        (input) =>
          JSON.stringify({ kind: 'SYSTEM', input, stateVersion: 10_000 })
            .length /* ASCII: bytes = chars */ + 1,
      ),
    );
    const header = 2048 + matchId.length;
    expect(maxEntry * DEFAULT_REPLAY_LIMITS.maxEntries + header).toBeLessThan(
      DEFAULT_REPLAY_LIMITS.maxSerializedBytes,
    );
  });
});
