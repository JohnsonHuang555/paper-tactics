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
  'REPLAY_MALFORMED' | 'REPLAY_VERSION_MISMATCH' | 'REPLAY_ILLEGAL_ENTRY' | 'REPLAY_MISMATCH';
export interface ReplayError {
  readonly code: ReplayErrorCode;
  readonly message: string;
  readonly entryIndex?: number;
}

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

/** Apply one input; only ACCEPTED inputs are appended to the record. */
export function recordStep(
  rules: Ruleset,
  session: ReplaySession,
  kind: 'ACTION' | 'SYSTEM',
  input: unknown,
): RecordResult {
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
      (r === 'KING_KILLED' || r === 'BASE_CAPTURED' || r === 'SURRENDER' || r === 'AFK')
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

/** Strict structural validation of untrusted replay data (no engine calls). */
export function parseReplayRecord(data: unknown): ReplayRecord | ReplayError {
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
  let index = 0;
  const entries = parseDenseArray(d['entries'], 0, 1_000_000, (e): ReplayEntry | null => {
    const i = index;
    index += 1;
    if (!isPlainRecord(e) || !hasExactKeys(e, ['kind', 'input', 'stateVersion'])) return null;
    if (e['kind'] !== 'ACTION' && e['kind'] !== 'SYSTEM') return null;
    if (e['stateVersion'] !== i + 1) return null;
    return { kind: e['kind'], input: e['input'], stateVersion: i + 1 };
  });
  if (entries === null)
    return malformed('entries must be a dense list of {kind, input, stateVersion = index + 1}');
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

export function parseReplay(text: string): ReplayRecord | ReplayError {
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return malformed('replay is not valid JSON');
  }
  return parseReplayRecord(data);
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
 * strictly first). Never mutates its input.
 */
export function replayGame(input: unknown, rules: Ruleset): ReplayResult {
  const rec = parseReplayRecord(input);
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
