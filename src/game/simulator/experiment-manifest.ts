/**
 * Deterministic experiment manifests (Phase 1D.2 §12–§16, §36). The same
 * config always yields the same manifest (byte-identical canonical JSON and
 * the same `manifestHash`), independent of worker count or run order.
 *
 * Design per matrix cell (side A = first listed, side B = second):
 *  - non-mirror cells: replicates cycle through 4 conditions — A in seat 0 /
 *    seat 1 × A moves first / second — so a cell of 4k matches has exactly k
 *    of each joint assignment (seat balance AND first-player balance);
 *  - mirror cells (same formation AND same profile): seats are interchangeable,
 *    so only first-player alternates (seat 0 first / seat 1 first); a mirror
 *    is never generated twice in swapped order;
 *  - the first player is reached by LEGAL seed selection: the engine derives
 *    the first seat from the match seed only, so the seed manager rejects
 *    candidate seeds until `deriveFirstSeat(seed)` equals the target. The
 *    engine's first-seat rule is untouched;
 *  - every case has its own seeds (independent samples within a ruleset);
 *    ruleset variants of the same slot share seeds (CRN pairs, `pairId`).
 */
import { AI_POLICY_VERSION, type StrategyConfig } from '../ai/ai-config';
import { deriveFirstSeat, ENGINE_RANDOM_VERSION, isValidRngState } from '../random/prng';
import { canonicalJson, ENGINE_VERSION } from '../replay/replay';
import { canonicalInput, caseIdOf, inputKeyOf } from './case-identity';
import { sideConfigKey, type ParsedExperiment, type Side } from './experiment-config';
import { hashJson } from './hash';
import { SeedAllocator } from './seed-manager';

export const MANIFEST_SCHEMA_VERSION = 1;

export interface ManifestSeat {
  readonly side: 'A' | 'B';
  readonly formation: string;
  readonly strategyProfile: string;
  /** Key into `manifest.strategyConfigs`. */
  readonly configKey: string;
  readonly agentSeed: number;
}

export interface ManifestCase {
  readonly index: number;
  readonly caseId: string;
  readonly rulesetId: string;
  readonly cellKey: string;
  readonly mirror: boolean;
  readonly replicate: number;
  /** Balanced block of 4 (non-mirror) / 2 (mirror) consecutive replicates. */
  readonly pairingGroup: string;
  /** Seed slot shared by ruleset variants of the same cell + replicate (CRN pair); null if only one ruleset. */
  readonly pairId: string | null;
  /** Seat of side A; null for mirrors (seats are interchangeable). */
  readonly aSeat: 0 | 1 | null;
  readonly expectedFirstSeat: 0 | 1;
  readonly matchId: string;
  readonly matchSeed: number;
  readonly seats: readonly [ManifestSeat, ManifestSeat];
  readonly inputKey: string;
}

export interface ManifestSummary {
  readonly totalCases: number;
  readonly uniqueInputKeys: number;
  readonly duplicateCases: number;
  readonly mirrorCases: number;
  readonly cells: number;
  readonly seedCollisionsResolved: number;
  readonly firstSeatRejections: number;
  readonly firstSeat: { readonly seat0: number; readonly seat1: number };
  /** Non-mirror cases: side A in seat 0 / 1, side A first / second, and the 4 joint counts. */
  readonly sideA: {
    readonly seat0: number;
    readonly seat1: number;
    readonly first: number;
    readonly second: number;
    readonly joint: Readonly<Record<string, number>>;
  };
  /** Cells whose non-mirror joint counts are not all equal (must be empty when balanced). */
  readonly unbalancedCells: readonly string[];
}

export interface ExperimentManifest {
  readonly schemaVersion: number;
  readonly experimentId: string;
  readonly configHash: string;
  readonly engineVersion: string;
  readonly engineRandomVersion: number;
  readonly aiPolicyVersion: string;
  readonly masterSeed: number;
  readonly rulesets: readonly { readonly id: string; readonly hash: string }[];
  readonly strategyConfigs: Readonly<Record<string, StrategyConfig>>;
  readonly allowSurrender: boolean;
  readonly cases: readonly ManifestCase[];
  readonly summary: ManifestSummary;
  readonly manifestHash: string;
}

export type ManifestResult =
  | { readonly ok: true; readonly manifest: ExperimentManifest }
  | { readonly ok: false; readonly issues: readonly string[] };

interface Cell {
  readonly key: string;
  readonly a: Side;
  readonly b: Side;
  readonly mirror: boolean;
  /** EXPLICIT cells: fixed seat order and first seat, `replicates` matches. */
  readonly explicit: { readonly firstSeat: 0 | 1; readonly replicates: number } | null;
}

const sideKey = (s: Side) => `${s.formation}+${s.strategyProfile}`;

function cellsOf(exp: ParsedExperiment): Cell[] {
  const m = exp.config.matrix;
  const pairs = (sides: Side[], mirrors: boolean): Cell[] => {
    const out: Cell[] = [];
    for (let i = 0; i < sides.length; i += 1) {
      for (let j = mirrors ? i : i + 1; j < sides.length; j += 1) {
        const a = sides[i] as Side;
        const b = sides[j] as Side;
        out.push({ key: `${sideKey(a)}~${sideKey(b)}`, a, b, mirror: i === j, explicit: null });
      }
    }
    return out;
  };
  switch (m.kind) {
    case 'FORMATION':
      return pairs(
        m.formations.map((f) => ({ formation: f, strategyProfile: m.strategyProfile })),
        m.includeMirrors,
      );
    case 'STRATEGY':
      return pairs(
        m.strategyProfiles.map((p) => ({ formation: m.formation, strategyProfile: p })),
        m.includeMirrors,
      );
    case 'EXPLICIT':
      return m.cases.map((c) => ({
        key: `x-${c.id}`,
        a: c.seat0,
        b: c.seat1,
        mirror: sideKey(c.seat0) === sideKey(c.seat1),
        explicit: { firstSeat: c.firstSeat, replicates: c.replicates },
      }));
  }
}

/** Condition of replicate r: [aSeat, firstSeat, label]. */
function conditionOf(
  cell: Cell,
  r: number,
): { aSeat: 0 | 1 | null; firstSeat: 0 | 1; label: string } {
  if (cell.explicit !== null)
    return { aSeat: 0, firstSeat: cell.explicit.firstSeat, label: `F${cell.explicit.firstSeat}` };
  if (cell.mirror) {
    const firstSeat = (r % 2) as 0 | 1;
    return { aSeat: null, firstSeat, label: `M-F${firstSeat}` };
  }
  const k = r % 4;
  const aSeat: 0 | 1 = k < 2 ? 0 : 1;
  const aFirst = k % 2 === 0;
  const firstSeat: 0 | 1 = aFirst ? aSeat : aSeat === 0 ? 1 : 0;
  return { aSeat, firstSeat, label: `A${aSeat}${aFirst ? 'F' : 'S'}` };
}

export function generateManifest(exp: ParsedExperiment): ManifestResult {
  const { config } = exp;
  const cells = cellsOf(exp);
  const seeds = new SeedAllocator({
    masterSeed: config.masterSeed,
    experimentId: config.experimentId,
  });
  const cases: ManifestCase[] = [];
  const multiRuleset = exp.rulesets.length > 1;
  for (const rs of exp.rulesets) {
    for (const cell of cells) {
      const n = cell.explicit?.replicates ?? config.replication.matchesPerCell;
      for (let r = 0; r < n; r += 1) {
        const cond = conditionOf(cell, r);
        const slotKey = `${cell.key}:r${r}`;
        const slot = seeds.slot(
          slotKey,
          { cell: cell.key, replicate: r, condition: cond.label },
          cond.firstSeat,
        );
        const seatSide = (seat: 0 | 1): 'A' | 'B' =>
          cond.aSeat === null ? (seat === 0 ? 'A' : 'B') : seat === cond.aSeat ? 'A' : 'B';
        const mk = (seat: 0 | 1): ManifestSeat => {
          const side = seatSide(seat);
          const s = side === 'A' ? cell.a : cell.b;
          return {
            side,
            formation: s.formation,
            strategyProfile: s.strategyProfile,
            configKey: sideConfigKey(s.strategyProfile, s.formation),
            agentSeed: slot.agentSeeds[seat],
          };
        };
        const seats = [mk(0), mk(1)] as const;
        const cfg = (s: ManifestSeat) => exp.strategyConfigs[s.configKey] as StrategyConfig;
        const index = cases.length;
        cases.push({
          index,
          caseId: caseIdOf({
            experimentId: config.experimentId,
            rulesetId: rs.id,
            cellKey: cell.key,
            replicate: r,
            condition: cond.label,
          }),
          rulesetId: rs.id,
          cellKey: cell.key,
          mirror: cell.mirror,
          replicate: r,
          pairingGroup: `${rs.id}:${cell.key}:g${Math.floor(r / (cell.mirror ? 2 : 4))}`,
          pairId: multiRuleset ? slotKey : null,
          aSeat: cond.aSeat,
          expectedFirstSeat: cond.firstSeat,
          matchId: `${config.experimentId.slice(0, 64)}-${index}`,
          matchSeed: slot.matchSeed,
          seats,
          inputKey: inputKeyOf(
            canonicalInput(
              rs.hash,
              slot.matchSeed,
              [
                { strategyConfig: cfg(seats[0]), agentSeed: seats[0].agentSeed },
                { strategyConfig: cfg(seats[1]), agentSeed: seats[1].agentSeed },
              ],
              config.execution.allowSurrender,
            ),
          ),
        });
      }
    }
  }
  const body = {
    schemaVersion: MANIFEST_SCHEMA_VERSION,
    experimentId: config.experimentId,
    configHash: exp.configHash,
    engineVersion: ENGINE_VERSION,
    engineRandomVersion: ENGINE_RANDOM_VERSION,
    aiPolicyVersion: AI_POLICY_VERSION,
    masterSeed: config.masterSeed,
    rulesets: exp.rulesets.map((r) => ({ id: r.id, hash: r.hash })),
    strategyConfigs: exp.strategyConfigs,
    allowSurrender: config.execution.allowSurrender,
    cases,
    summary: summarize(cases, cells.length * exp.rulesets.length, seeds),
  };
  const manifest: ExperimentManifest = { ...body, manifestHash: hashJson(body) };
  const issues = validateManifest(manifest, exp);
  return issues.length > 0 ? { ok: false, issues } : { ok: true, manifest };
}

function summarize(
  cases: readonly ManifestCase[],
  cells: number,
  seeds: SeedAllocator,
): ManifestSummary {
  const keys = new Set(cases.map((c) => c.inputKey));
  const joint: Record<string, number> = {};
  const perCell = new Map<string, Record<string, number>>();
  let seat0 = 0;
  let seat1 = 0;
  let first = 0;
  let second = 0;
  for (const c of cases) {
    if (c.aSeat === null) continue;
    const aFirst = c.expectedFirstSeat === c.aSeat;
    const k = `A-seat${c.aSeat}-${aFirst ? 'first' : 'second'}`;
    joint[k] = (joint[k] ?? 0) + 1;
    if (c.aSeat === 0) seat0 += 1;
    else seat1 += 1;
    if (aFirst) first += 1;
    else second += 1;
    const cellKey = `${c.rulesetId}:${c.cellKey}`;
    const pc = perCell.get(cellKey) ?? {};
    pc[k] = (pc[k] ?? 0) + 1;
    perCell.set(cellKey, pc);
  }
  const unbalancedCells = [...perCell.entries()].filter(([, v]) => !c4equal(v)).map(([k]) => k);
  return {
    totalCases: cases.length,
    uniqueInputKeys: keys.size,
    duplicateCases: cases.length - keys.size,
    mirrorCases: cases.filter((c) => c.mirror).length,
    cells,
    seedCollisionsResolved: seeds.collisionsResolved,
    firstSeatRejections: seeds.firstSeatRejections,
    firstSeat: {
      seat0: cases.filter((c) => c.expectedFirstSeat === 0).length,
      seat1: cases.filter((c) => c.expectedFirstSeat === 1).length,
    },
    sideA: { seat0, seat1, first, second, joint },
    unbalancedCells,
  };
}

function c4equal(v: Record<string, number>): boolean {
  const ks = ['A-seat0-first', 'A-seat0-second', 'A-seat1-first', 'A-seat1-second'];
  const vals = ks.map((k) => v[k] ?? 0);
  return vals.every((x) => x === vals[0]);
}

/**
 * Integrity checks of a manifest (generated OR loaded from disk): hash,
 * unique case ids / match ids, no duplicate inputs (recomputed from the
 * resolved configs, never trusted from the file), engine-derived first seat,
 * uint32 seeds, known config keys, versions.
 */
export function validateManifest(m: ExperimentManifest, exp: ParsedExperiment | null): string[] {
  const issues: string[] = [];
  const { manifestHash, ...body } = m;
  if (hashJson(body) !== manifestHash)
    issues.push('manifestHash does not match the manifest content');
  if (m.engineVersion !== ENGINE_VERSION)
    issues.push(`engineVersion ${m.engineVersion} ≠ ${ENGINE_VERSION}`);
  if (m.engineRandomVersion !== ENGINE_RANDOM_VERSION)
    issues.push(`engineRandomVersion ${m.engineRandomVersion} ≠ ${ENGINE_RANDOM_VERSION}`);
  if (m.aiPolicyVersion !== AI_POLICY_VERSION)
    issues.push(`aiPolicyVersion ${m.aiPolicyVersion} ≠ ${AI_POLICY_VERSION}`);
  if (exp !== null && m.configHash !== exp.configHash)
    issues.push('configHash does not match the config');
  const ids = new Set<string>();
  const matchIds = new Set<string>();
  const inputs = new Map<string, string>();
  const rulesetHash = new Map(m.rulesets.map((r) => [r.id, r.hash]));
  m.cases.forEach((c, i) => {
    if (c.index !== i) issues.push(`case ${c.caseId}: index ${c.index} ≠ position ${i}`);
    if (ids.has(c.caseId)) issues.push(`duplicate case id ${c.caseId}`);
    ids.add(c.caseId);
    if (matchIds.has(c.matchId)) issues.push(`duplicate match id ${c.matchId}`);
    matchIds.add(c.matchId);
    if (c.matchId.length > 256) issues.push(`case ${c.caseId}: matchId longer than 256 characters`);
    if (!isValidRngState(c.matchSeed)) issues.push(`case ${c.caseId}: match seed is not a uint32`);
    else if (deriveFirstSeat(c.matchSeed) !== c.expectedFirstSeat) {
      issues.push(
        `case ${c.caseId}: seed ${c.matchSeed} gives first seat ${deriveFirstSeat(c.matchSeed)}, manifest expects ${c.expectedFirstSeat}`,
      );
    }
    const rh = rulesetHash.get(c.rulesetId);
    const cfgs = c.seats.map((s) => m.strategyConfigs[s.configKey]);
    if (rh === undefined) issues.push(`case ${c.caseId}: unknown ruleset ${c.rulesetId}`);
    if (cfgs.some((x) => x === undefined)) issues.push(`case ${c.caseId}: unknown strategy config`);
    if (rh === undefined || cfgs[0] === undefined || cfgs[1] === undefined) return;
    for (const s of c.seats)
      if (!isValidRngState(s.agentSeed))
        issues.push(`case ${c.caseId}: agent seed is not a uint32`);
    const key = inputKeyOf(
      canonicalInput(
        rh,
        c.matchSeed,
        [
          { strategyConfig: cfgs[0], agentSeed: c.seats[0].agentSeed },
          { strategyConfig: cfgs[1], agentSeed: c.seats[1].agentSeed },
        ],
        m.allowSurrender,
      ),
    );
    if (key !== c.inputKey) issues.push(`case ${c.caseId}: inputKey does not match its inputs`);
    const prev = inputs.get(key);
    if (prev !== undefined) issues.push(`DUPLICATE INPUT: ${c.caseId} is the same game as ${prev}`);
    else inputs.set(key, c.caseId);
  });
  if (exp !== null) {
    for (const r of exp.rulesets) {
      if (rulesetHash.get(r.id) !== r.hash)
        issues.push(`ruleset ${r.id}: hash differs from the config`);
    }
    if (canonicalJson(m.strategyConfigs) !== canonicalJson(exp.strategyConfigs)) {
      issues.push('strategyConfigs differ from the config');
    }
    if (exp.config.matrix.kind !== 'EXPLICIT' && m.summary.unbalancedCells.length > 0) {
      issues.push(
        `seat / first-player balance violated in ${m.summary.unbalancedCells.join(', ')}`,
      );
    }
  }
  return issues;
}
