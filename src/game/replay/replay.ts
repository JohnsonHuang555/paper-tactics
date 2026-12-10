import type { Ruleset } from '../config/ruleset';
import type { GameResult } from '../domain/game-state';
import { hasExactKeys, isNonEmptyString, isPlainRecord, parseDenseArray } from '../domain/input';
import { getMatchStateVersion, type MatchPhase, type MatchState } from '../domain/match';
import type { MatchEvent } from '../domain/match-event';
import {
  applyMatchAction,
  applyMatchSystemCommand,
  createMatch,
  type CreateMatchInput,
  type MatchResult,
} from '../match/match-engine';
import { ENGINE_RANDOM_VERSION, isValidRngState } from '../random/prng';

/**
 * Deterministic match replay (Phase 1C, REPLAY_SPEC.md).
 *
 * A replay record is INTERNAL AUTHORITATIVE data: it contains the secret seed
 * and every secret deployment edit, so it must never be handed to players as
 * a public replay.
 *
 * `replayGame` never trusts the record's claims: it rebuilds the match from
 * (matchId, seed) and re-applies every accepted entry through the normal
 * engine entry points; the board, HP, cards, RNG and result all come from the
 * re-execution. Any rejected entry, version gap, or final mismatch rejects
 * the whole replay. Incompatible versions are refused (never replayed with
 * newer rules).
 */
export const REPLAY_SCHEMA_VERSION = 1;
export const ENGINE_ID = 'paper-tactics-engine';
/** Bump when engine behaviour changes in a way that changes replays. */
export const ENGINE_VERSION = 'phase-1c';

export interface ReplayEntry {
  /** ACTION = player input (applyMatchAction); SYSTEM = trusted command (applyMatchSystemCommand). */
  readonly kind: 'ACTION' | 'SYSTEM';
  /** The exact accepted input (JSON data). */
  readonly input: unknown;
  /** Match version after the entry was applied (= index + 1). */
  readonly stateVersion: number;
}

export interface ReplayFinal {
  readonly stateVersion: number;
  readonly phase: MatchPhase;
  readonly result: GameResult | null;
  /** Non-cryptographic digest of the canonical final MatchState. */
  readonly stateDigest: string;
}

export interface ReplayRecord {
  readonly schemaVersion: number;
  readonly engine: string;
  readonly engineVersion: string;
  readonly rulesetVersion: string;
  readonly engineRandomVersion: number;
  readonly matchId: string;
  readonly seed: number;
  readonly entries: readonly ReplayEntry[];
  readonly final: ReplayFinal;
}

export type ReplayErrorCode =
  | 'REPLAY_MALFORMED'
  | 'REPLAY_LIMIT_EXCEEDED'
  | 'REPLAY_VERSION_MISMATCH'
  | 'REPLAY_ILLEGAL_ENTRY'
  | 'REPLAY_MISMATCH';
export interface ReplayError {
  readonly code: ReplayErrorCode;
  readonly message: string;
  readonly entryIndex?: number;
}

/**
 * Resource limits for UNTRUSTED replay input (Phase 1C.1 F05). Provisional
 * technical values, not product rules: a full recorded match is far below
 * both (REPLAY_SPEC.md §8). Both must be positive safe integers.
 *   maxEntries         — checked on the raw `entries` array BEFORE any entry
 *                        is parsed or replayed (string AND object input);
 *   maxSerializedBytes — UTF-8 size of the text given to `parseReplay`,
 *                        checked BEFORE `JSON.parse` (early-exit count; an
 *                        object input is never re-serialized to measure it).
 */
export interface ReplayLimits {
  readonly maxEntries: number;
  readonly maxSerializedBytes: number;
}

export const DEFAULT_REPLAY_LIMITS: ReplayLimits = Object.freeze({
  maxEntries: 10_000,
  maxSerializedBytes: 5 * 1024 * 1024,
});

const isPositiveInt = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v > 0;

function checkLimits(limits: ReplayLimits): ReplayError | null {
  const l: unknown = limits;
  return isPlainRecord(l) &&
    isPositiveInt(l['maxEntries']) &&
    isPositiveInt(l['maxSerializedBytes'])
    ? null
    : { code: 'REPLAY_MALFORMED', message: 'replay limits must be positive integers' };
}

/** Does the UTF-8 encoding of `s` exceed `max` bytes? Stops as soon as it does. */
export function utf8LengthExceeds(s: string, max: number): boolean {
  if (s.length > max) return true; // every UTF-16 unit is ≥ 1 byte
  if (s.length * 3 <= max) return false; // every UTF-16 unit is ≤ 3 bytes
  let bytes = 0;
  for (let i = 0; i < s.length; i += 1) {
    const c = s.charCodeAt(i);
    if (c < 0x80) bytes += 1;
    else if (c < 0x800) bytes += 2;
    else if (c >= 0xd800 && c <= 0xdbff && i + 1 < s.length) {
      const n = s.charCodeAt(i + 1);
      if (n >= 0xdc00 && n <= 0xdfff) {
        bytes += 4; // a valid surrogate pair = one 4-byte code point
        i += 1;
      } else bytes += 3;
    } else bytes += 3;
    if (bytes > max) return true;
  }
  return false;
}

const limitExceeded = (message: string): ReplayError => ({
  code: 'REPLAY_LIMIT_EXCEEDED',
  message,
});

// ------------------------------------------------------------------ canonical data

/** Canonical JSON: object keys sorted, no whitespace. Input must be JSON data. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const o = value as Record<string, unknown>;
  return `{${Object.keys(o)
    .sort()
    .filter((k) => o[k] !== undefined)
    .map((k) => `${JSON.stringify(k)}:${canonicalJson(o[k])}`)
    .join(',')}}`;
}

/** cyrb53-style 53-bit string hash as 14 hex digits. NOT cryptographic. */
export function digestString(s: string): string {
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i += 1) {
    const ch = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 2654435761);
    h2 = Math.imul(h2 ^ ch, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  const n = 4294967296 * (2097151 & h2) + (h1 >>> 0);
  return n.toString(16).padStart(14, '0');
}

export const matchStateDigest = (m: MatchState): string => digestString(canonicalJson(m));

function finalOf(m: MatchState): ReplayFinal {
  const result =
    m.kind === 'BATTLE' || m.kind === 'FINISHED'
      ? m.battle.result === null
        ? null
        : { ...m.battle.result }
      : null;
  return {
    stateVersion: getMatchStateVersion(m),
    phase: m.kind,
    result,
    stateDigest: matchStateDigest(m),
  };
}

// ------------------------------------------------------------------ recording

/** A match being played and recorded (trusted host side). */
export interface ReplaySession {
  readonly record: ReplayRecord;
  readonly state: MatchState;
  readonly events: readonly MatchEvent[];
}

export type RecordResult =
  | { readonly ok: true; readonly session: ReplaySession; readonly events: readonly MatchEvent[] }
  | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } };

export function startReplay(rules: Ruleset, input: CreateMatchInput): RecordResult {
  const c = createMatch(rules, input);
  if (!c.ok) return { ok: false, error: c.error };
  const record: ReplayRecord = {
    schemaVersion: REPLAY_SCHEMA_VERSION,
    engine: ENGINE_ID,
    engineVersion: ENGINE_VERSION,
    rulesetVersion: rules.version,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    matchId: input.matchId,
    seed: input.seed,
    entries: [],
    final: finalOf(c.state),
  };
  return { ok: true, session: { record, state: c.state, events: c.events }, events: c.events };
}

/**
 * Apply one input; only ACCEPTED inputs are appended to the record.
 * Phase 1D.1 P2-02: the recorder never produces a replay the default parser
 * would refuse by entry count — when the record already holds
 * `limits.maxEntries` entries the step is refused with REPLAY_LIMIT_EXCEEDED
 * BEFORE the engine runs (nothing applied, session unchanged). The byte limit
 * is not re-measured per step (REPLAY_SPEC.md §9: bounded entry size).
 */
export function recordStep(
  rules: Ruleset,
  session: ReplaySession,
  kind: 'ACTION' | 'SYSTEM',
  input: unknown,
  limits: ReplayLimits = DEFAULT_REPLAY_LIMITS,
): RecordResult {
  const bad = checkLimits(limits);
  if (bad !== null) return { ok: false, error: bad };
  if (session.record.entries.length >= limits.maxEntries) {
    return {
      ok: false,
      error: limitExceeded(`replay already holds ${limits.maxEntries} entries`),
    };
  }
  const r =
    kind === 'ACTION'
      ? applyMatchAction(session.state, rules, input)
      : applyMatchSystemCommand(session.state, rules, input);
  if (!r.ok) return { ok: false, error: r.error };
  const entry: ReplayEntry = {
    kind,
    input: JSON.parse(JSON.stringify(input)) as unknown,
    stateVersion: getMatchStateVersion(r.state),
  };
  const record: ReplayRecord = {
    ...session.record,
    entries: [...session.record.entries, entry],
    final: finalOf(r.state),
  };
  return {
    ok: true,
    session: { record, state: r.state, events: [...session.events, ...r.events] },
    events: r.events,
  };
}

/**
 * Phase 1D.2 (REPLAY_SPEC §10): a trusted-host ACCUMULATOR for recording the
 * inputs of a match that the host itself executes (the simulator). Unlike
 * `recordStep` it does not execute the engine and does not copy the entry /
 * event arrays per step (O(n) instead of O(n²)): the host appends each input
 * the engine ACCEPTED, then `build` produces an ordinary immutable
 * `ReplayRecord` that `replayGame` verifies like any other. Entries beyond
 * `maxEntries` are refused (the record is marked overflowed and `build`
 * returns an error) — a replay-limit problem is never a game result.
 */
export interface ReplayAccumulator {
  /** Append an accepted input; `stateVersion` = version AFTER applying it. false = limit reached. */
  append(kind: 'ACTION' | 'SYSTEM', input: unknown, stateVersion: number): boolean;
  readonly size: number;
  readonly overflowed: boolean;
  build(
    finalState: MatchState,
  ): { ok: true; record: ReplayRecord } | { ok: false; error: ReplayError };
}

export function createReplayAccumulator(
  rules: Ruleset,
  input: { readonly matchId: string; readonly seed: number },
  limits: ReplayLimits = DEFAULT_REPLAY_LIMITS,
): ReplayAccumulator {
  const bad = checkLimits(limits);
  if (bad !== null) throw new RangeError(bad.message);
  const entries: ReplayEntry[] = [];
  let overflowed = false;
  return {
    append(kind, data, stateVersion) {
      if (entries.length >= limits.maxEntries) {
        overflowed = true;
        return false;
      }
      entries.push({ kind, input: JSON.parse(JSON.stringify(data)) as unknown, stateVersion });
      return true;
    },
    get size() {
      return entries.length;
    },
    get overflowed() {
      return overflowed;
    },
    build(finalState) {
      if (overflowed) {
        return { ok: false, error: limitExceeded(`replay exceeded ${limits.maxEntries} entries`) };
      }
      return {
        ok: true,
        record: {
          schemaVersion: REPLAY_SCHEMA_VERSION,
          engine: ENGINE_ID,
          engineVersion: ENGINE_VERSION,
          rulesetVersion: rules.version,
          engineRandomVersion: ENGINE_RANDOM_VERSION,
          matchId: input.matchId,
          seed: input.seed,
          entries: entries.slice(),
          final: finalOf(finalState),
        },
      };
    },
  };
}

export function serializeReplay(record: ReplayRecord): string {
  return canonicalJson(record);
}

// ------------------------------------------------------------------ parsing

const malformed = (message: string, entryIndex?: number): ReplayError =>
  entryIndex === undefined
    ? { code: 'REPLAY_MALFORMED', message }
    : { code: 'REPLAY_MALFORMED', message, entryIndex };

const PHASES: readonly string[] = ['DEPLOYMENT', 'REVEAL', 'BATTLE', 'FINISHED'];

function parseResult(v: unknown): GameResult | null | undefined {
  if (v === null) return null;
  if (!isPlainRecord(v)) return undefined;
  if (v['kind'] === 'WIN' && hasExactKeys(v, ['kind', 'winner', 'reason'])) {
    const w = v['winner'];
    const r = v['reason'];
    if (
      (w === 0 || w === 1) &&
      (r === 'KING_KILLED' ||
        r === 'BASE_CAPTURED' ||
        r === 'SURRENDER' ||
        r === 'AFK' ||
        r === 'ARMY_ELIMINATED' ||
        r === 'LONE_KING_TIMEOUT')
    ) {
      return { kind: 'WIN', winner: w, reason: r };
    }
  }
  if (v['kind'] === 'DRAW' && hasExactKeys(v, ['kind', 'reason'])) {
    const r = v['reason'];
    if (r === 'DRAW_NO_PROGRESS' || r === 'DRAW_TURN_LIMIT') return { kind: 'DRAW', reason: r };
  }
  return undefined;
}

/**
 * Strict structural validation of untrusted replay data (no engine calls).
 * Order: top-level structure → entry count (limit, before any entry is
 * touched) → entry structure → final structure. Version compatibility and
 * version continuity are checked by `replayGame`, before any replay.
 */
export function parseReplayRecord(
  data: unknown,
  limits: ReplayLimits = DEFAULT_REPLAY_LIMITS,
): ReplayRecord | ReplayError {
  const bad = checkLimits(limits);
  if (bad !== null) return bad;
  const keys = [
    'schemaVersion',
    'engine',
    'engineVersion',
    'rulesetVersion',
    'engineRandomVersion',
    'matchId',
    'seed',
    'entries',
    'final',
  ];
  if (!isPlainRecord(data) || !hasExactKeys(data, keys))
    return malformed('unexpected replay fields');
  const d = data;
  if (!Number.isSafeInteger(d['schemaVersion']))
    return malformed('schemaVersion must be an integer');
  for (const k of ['engine', 'engineVersion', 'rulesetVersion', 'matchId']) {
    if (!isNonEmptyString(d[k])) return malformed(`${k} must be a non-empty string`);
  }
  if (!Number.isSafeInteger(d['engineRandomVersion']))
    return malformed('engineRandomVersion must be an integer');
  if (!isValidRngState(d['seed'])) return malformed('seed must be a uint32');
  const rawEntries: unknown = d['entries'];
  if (!Array.isArray(rawEntries)) return malformed('entries must be an array');
  const n = (rawEntries as readonly unknown[]).length;
  if (n > limits.maxEntries) {
    return limitExceeded(`replay has ${n} entries (limit ${limits.maxEntries})`);
  }
  const entries = parseDenseArray(rawEntries, 0, limits.maxEntries, (e): ReplayEntry | null => {
    if (!isPlainRecord(e) || !hasExactKeys(e, ['kind', 'input', 'stateVersion'])) return null;
    if (e['kind'] !== 'ACTION' && e['kind'] !== 'SYSTEM') return null;
    const v = e['stateVersion'];
    if (typeof v !== 'number' || !Number.isSafeInteger(v)) return null;
    return { kind: e['kind'], input: e['input'], stateVersion: v };
  });
  if (entries === null) {
    return malformed('entries must be a dense list of {kind, input, stateVersion}');
  }
  const f = d['final'];
  if (!isPlainRecord(f) || !hasExactKeys(f, ['stateVersion', 'phase', 'result', 'stateDigest'])) {
    return malformed('final must be {stateVersion, phase, result, stateDigest}');
  }
  const result = parseResult(f['result']);
  if (
    !Number.isSafeInteger(f['stateVersion']) ||
    typeof f['phase'] !== 'string' ||
    !PHASES.includes(f['phase']) ||
    result === undefined ||
    typeof f['stateDigest'] !== 'string'
  ) {
    return malformed('final has invalid values');
  }
  return {
    schemaVersion: d['schemaVersion'] as number,
    engine: d['engine'] as string,
    engineVersion: d['engineVersion'] as string,
    rulesetVersion: d['rulesetVersion'] as string,
    engineRandomVersion: d['engineRandomVersion'] as number,
    matchId: d['matchId'] as string,
    seed: d['seed'],
    entries,
    final: {
      stateVersion: f['stateVersion'] as number,
      phase: f['phase'] as MatchPhase,
      result,
      stateDigest: f['stateDigest'],
    },
  };
}

/** Parse replay TEXT: size limit (before JSON.parse) → JSON → `parseReplayRecord`. */
export function parseReplay(
  text: string,
  limits: ReplayLimits = DEFAULT_REPLAY_LIMITS,
): ReplayRecord | ReplayError {
  const bad = checkLimits(limits);
  if (bad !== null) return bad;
  const t: unknown = text;
  if (typeof t !== 'string') return malformed('replay text must be a string');
  if (utf8LengthExceeds(text, limits.maxSerializedBytes)) {
    return limitExceeded(`replay text exceeds ${limits.maxSerializedBytes} bytes`);
  }
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return malformed('replay is not valid JSON');
  }
  return parseReplayRecord(data, limits);
}

// ------------------------------------------------------------------ replaying

export type ReplayResult =
  | {
      readonly ok: true;
      readonly state: MatchState;
      readonly events: readonly MatchEvent[];
      readonly final: ReplayFinal;
    }
  | { readonly ok: false; readonly error: ReplayError };

/**
 * Re-execute a replay. Accepts the record object or untrusted data (parsed
 * strictly first). Never mutates its input. Validation order (F05):
 * [text size: `parseReplay`] → structure → entry count limit → version
 * compatibility → version continuity (entry i has version i + 1, final
 * version = entry count) → re-execution. Nothing is executed before every
 * earlier check passed, so an over-limit replay never runs partially.
 */
export function replayGame(
  input: unknown,
  rules: Ruleset,
  limits: ReplayLimits = DEFAULT_REPLAY_LIMITS,
): ReplayResult {
  const rec = parseReplayRecord(input, limits);
  if ('code' in rec) return { ok: false, error: rec };
  const version = (message: string): ReplayResult => ({
    ok: false,
    error: { code: 'REPLAY_VERSION_MISMATCH', message },
  });
  if (rec.schemaVersion !== REPLAY_SCHEMA_VERSION)
    return version(`unsupported replay schema ${rec.schemaVersion}`);
  if (rec.engine !== ENGINE_ID) return version(`replay is from engine ${rec.engine}`);
  if (rec.engineVersion !== ENGINE_VERSION)
    return version(`replay engine version ${rec.engineVersion} != ${ENGINE_VERSION}`);
  if (rec.rulesetVersion !== rules.version)
    return version(`replay ruleset ${rec.rulesetVersion} != ${rules.version}`);
  if (rec.engineRandomVersion !== ENGINE_RANDOM_VERSION) {
    return version(`replay random version ${rec.engineRandomVersion} != ${ENGINE_RANDOM_VERSION}`);
  }
  for (let i = 0; i < rec.entries.length; i += 1) {
    if (rec.entries[i]?.stateVersion !== i + 1) {
      return {
        ok: false,
        error: malformed(`entry ${i} must have stateVersion ${i + 1}`, i),
      };
    }
  }
  if (rec.final.stateVersion !== rec.entries.length) {
    return { ok: false, error: malformed('final stateVersion must equal the entry count') };
  }
  const c = createMatch(rules, { matchId: rec.matchId, seed: rec.seed });
  if (!c.ok) return { ok: false, error: { code: 'REPLAY_MALFORMED', message: c.error.message } };
  let state: MatchState = c.state;
  const events: MatchEvent[] = [...c.events];
  for (let i = 0; i < rec.entries.length; i += 1) {
    const e = rec.entries[i] as ReplayEntry;
    const r: MatchResult =
      e.kind === 'ACTION'
        ? applyMatchAction(state, rules, e.input)
        : applyMatchSystemCommand(state, rules, e.input);
    if (!r.ok) {
      return {
        ok: false,
        error: {
          code: 'REPLAY_ILLEGAL_ENTRY',
          message: `entry ${i} rejected: ${r.error.code} ${r.error.message}`,
          entryIndex: i,
        },
      };
    }
    if (getMatchStateVersion(r.state) !== e.stateVersion) {
      return {
        ok: false,
        error: { code: 'REPLAY_MISMATCH', message: `entry ${i} version mismatch`, entryIndex: i },
      };
    }
    state = r.state;
    events.push(...r.events);
  }
  const final = finalOf(state);
  if (canonicalJson(final) !== canonicalJson(rec.final)) {
    return {
      ok: false,
      error: {
        code: 'REPLAY_MISMATCH',
        message: 'recorded final state / result does not match the re-execution',
      },
    };
  }
  return { ok: true, state, events, final };
}
