import { isPlainRecord, type InputRecord } from '../domain/input';

/**
 * Phase 1C.1 F03: STRUCTURE validation of an untrusted MatchState (`unknown`).
 *
 * Layer 1 of `validateMatchState` (layer 2 = domain invariants). It proves the
 * value has the MatchState SHAPE so the invariant checks, the battle
 * validator and the engine can read every field without throwing:
 *   - objects are plain records (prototype Object.prototype or null);
 *   - arrays are real, DENSE arrays within a structural size cap (a sparse
 *     `length: 1e9` array is rejected before any loop walks it);
 *   - every field read later has the right primitive type (string / number /
 *     boolean) or is an object / array of the right shape.
 * VALUES (ranges, enums, rule limits, cross-field invariants) are NOT checked
 * here; that is the domain layer's job. Extra fields are ignored by both
 * layers (they are never projected: the view is an allowlist).
 *
 * Supported input range: JSON-compatible data (what `JSON.parse` returns, or
 * engine-produced frozen objects). Not supported: Proxies, getters that run
 * code, class instances, cycles (a JSON document cannot hold any of these).
 * Never throws for supported input; returns issues (empty = well-formed).
 */
export function validateMatchStateStructure(input: unknown): string[] {
  if (!isPlainRecord(input)) return ['match state must be a plain object'];
  const issues: string[] = [];
  const s = input;
  str(s, 'matchId', 'match', issues);
  str(s, 'rulesetVersion', 'match', issues);
  num(s, 'engineRandomVersion', 'match', issues);
  num(s, 'seed', 'match', issues);
  const kind = s['kind'];
  switch (kind) {
    case 'DEPLOYMENT': {
      num(s, 'stateVersion', 'match', issues);
      const ds = dense(s['deployments'], 2, 2);
      if (ds === null) {
        issues.push('deployments must be a dense array of exactly two seats');
        break;
      }
      ds.forEach((d, seat) => {
        const where = `deployment of seat ${seat}`;
        if (!isPlainRecord(d)) {
          issues.push(`${where} must be an object`);
          return;
        }
        units(d['units'], where, issues);
        if (typeof d['locked'] !== 'boolean') issues.push(`${where}: locked must be a boolean`);
        num(d, 'unitIdCounter', where, issues);
        num(d, 'revision', where, issues);
      });
      break;
    }
    case 'REVEAL':
      num(s, 'stateVersion', 'match', issues);
      num(s, 'revealVersion', 'match', issues);
      num(s, 'firstSeat', 'match', issues);
      units(s['units'], 'REVEAL', issues);
      bases(s['bases'], 'REVEAL', issues);
      break;
    case 'BATTLE':
    case 'FINISHED': {
      num(s, 'revealVersion', 'match', issues);
      const b = s['battle'];
      if (!isPlainRecord(b)) {
        issues.push('battle must be an object');
        break;
      }
      battle(b, issues);
      break;
    }
    default:
      issues.push('kind must be DEPLOYMENT, REVEAL, BATTLE or FINISHED');
  }
  return issues;
}

/** Structural caps (far above any legal value; the domain layer checks exact limits). */
const MAX_UNITS = 256;
const MAX_CARDS = 1024;
const MAX_IDS = 256;

function dense(v: unknown, min: number, max: number): readonly unknown[] | null {
  if (!Array.isArray(v)) return null;
  const a: readonly unknown[] = v;
  if (a.length < min || a.length > max) return null;
  for (let i = 0; i < a.length; i += 1) if (!Object.hasOwn(a, i)) return null;
  return a;
}

function str(o: InputRecord, key: string, where: string, issues: string[]): void {
  if (typeof o[key] !== 'string') issues.push(`${where}: ${key} must be a string`);
}

function num(o: InputRecord, key: string, where: string, issues: string[]): void {
  if (typeof o[key] !== 'number') issues.push(`${where}: ${key} must be a number`);
}

function position(v: unknown): boolean {
  return isPlainRecord(v) && typeof v['x'] === 'number' && typeof v['y'] === 'number';
}

function unit(v: unknown): boolean {
  return (
    isPlainRecord(v) &&
    typeof v['id'] === 'string' &&
    typeof v['owner'] === 'number' &&
    typeof v['type'] === 'string' &&
    position(v['position']) &&
    typeof v['hp'] === 'number' &&
    typeof v['maxHp'] === 'number' &&
    typeof v['shield'] === 'number'
  );
}

function units(v: unknown, where: string, issues: string[]): void {
  const a = dense(v, 0, MAX_UNITS);
  if (a === null) {
    issues.push(`${where}: units must be a dense array (≤ ${MAX_UNITS})`);
    return;
  }
  a.forEach((u, i) => {
    if (!unit(u)) issues.push(`${where}: unit #${i} is malformed`);
  });
}

function bases(v: unknown, where: string, issues: string[]): void {
  const a = dense(v, 2, 2);
  if (a === null || !a.every(position)) {
    issues.push(`${where}: bases must be exactly two {x, y} cells`);
  }
}

function card(v: unknown): boolean {
  return isPlainRecord(v) && typeof v['id'] === 'string' && typeof v['definitionId'] === 'string';
}

function stringList(v: unknown): boolean {
  const a = dense(v, 0, MAX_IDS);
  return a !== null && a.every((x) => typeof x === 'string');
}

function battle(b: InputRecord, issues: string[]): void {
  str(b, 'matchId', 'battle', issues);
  str(b, 'rulesetVersion', 'battle', issues);
  num(b, 'engineRandomVersion', 'battle', issues);
  num(b, 'stateVersion', 'battle', issues);
  str(b, 'phase', 'battle', issues);
  num(b, 'firstSeat', 'battle', issues);
  num(b, 'noProgressTurnCount', 'battle', issues);
  // Phase 1D.3b: optional experimental lone-king state (values checked by validateGameState).
  if (b['loneKing'] !== undefined) {
    const lk = b['loneKing'];
    const pair = (v: unknown) => dense(v, 2, 2);
    if (!isPlainRecord(lk) || pair(lk['exempt']) === null || pair(lk['deadline']) === null)
      issues.push('battle: loneKing must be {exempt: [2], deadline: [2]}');
  }
  units(b['units'], 'battle', issues);
  bases(b['bases'], 'battle', issues);
  const t = b['turn'];
  if (!isPlainRecord(t)) {
    issues.push('battle: turn must be an object');
  } else {
    for (const k of ['activeSeat', 'turnNumber', 'actionPoints']) num(t, k, 'battle.turn', issues);
    str(t, 'phase', 'battle.turn', issues);
    for (const k of ['hadProgressThisTurn', 'tacticalConversionUsed', 'hadPlayerActionThisTurn']) {
      if (typeof t[k] !== 'boolean') issues.push(`battle.turn: ${k} must be a boolean`);
    }
    for (const k of ['movedUnitIds', 'attackedUnitIds']) {
      if (!stringList(t[k])) issues.push(`battle.turn: ${k} must be a dense string array`);
    }
  }
  const ps = dense(b['players'], 2, 2);
  if (ps === null) {
    issues.push('battle: players must be a dense array of exactly two seats');
  } else {
    ps.forEach((p, seat) => {
      const where = `battle.players[${seat}]`;
      if (!isPlainRecord(p)) {
        issues.push(`${where} must be an object`);
        return;
      }
      for (const zone of ['deck', 'hand', 'discardPile']) {
        const z = dense(p[zone], 0, MAX_CARDS);
        if (z === null || !z.every(card)) issues.push(`${where}: ${zone} must be a card array`);
      }
      num(p, 'consecutiveAfkTimeouts', where, issues);
      num(p, 'rngState', where, issues);
    });
  }
  const r = b['result'];
  if (r !== null) {
    if (!isPlainRecord(r) || typeof r['kind'] !== 'string' || typeof r['reason'] !== 'string') {
      issues.push('battle: result must be null or {kind, reason}');
    } else if (r['kind'] === 'WIN' && typeof r['winner'] !== 'number') {
      issues.push('battle: a WIN result needs a numeric winner');
    }
  }
}
