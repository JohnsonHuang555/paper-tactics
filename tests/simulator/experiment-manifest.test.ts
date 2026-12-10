/** Phase 1D.2 §39 B: manifests — determinism, identity, duplicates, mirrors, seat / first-player balance, 7,200 dry run. */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { deriveFirstSeat } from '../../src/game/random/prng';
import { canonicalJson } from '../../src/game/replay/replay';
import {
  generateManifest,
  validateManifest,
  type ExperimentManifest,
} from '../../src/game/simulator/experiment-manifest';
import { hashJson } from '../../src/game/simulator/hash';
import { deriveSeed, SeedAllocator } from '../../src/game/simulator/seed-manager';
import { manifestOf, quickConfig } from './helpers';

const FORMAL = JSON.parse(
  readFileSync(
    new URL('../../experiments/configs/formal-s1-formation-7200.json', import.meta.url),
    'utf8',
  ),
) as unknown;
/**
 * Pinned: a change means the formal manifest changed (versions, seeds or design) and must be reviewed.
 * Phase 1D.3a: AI_POLICY_VERSION 1D.1b → 1D.3a is part of the manifest identity, so the hash moved
 * from the 1D.1b value `d4c508c0f734e9488e241052bcb78be05c7801d614d79aeb56c10613320e0713`
 * (kept in docs/reports/simulator/formal-s1-formation-7200/). Seeds, cells, cases and the
 * seat / first-seat balance are unchanged (docs/reports/simulator/formal-s1-formation-7200-1d3a/).
 */
export const FORMAL_MANIFEST_HASH =
  '52111dbe4c9358f5bcf6b67ea7a9fbade38ed0533e2ef64d6b3469630c8b2cfd';
export const FORMAL_MANIFEST_HASH_1D1B =
  'd4c508c0f734e9488e241052bcb78be05c7801d614d79aeb56c10613320e0713';

const rehash = (m: ExperimentManifest): ExperimentManifest => {
  const body: Record<string, unknown> = { ...m };
  delete body['manifestHash'];
  return { ...m, manifestHash: hashJson(body) };
};
const at = <T>(xs: readonly T[], i: number): T => {
  const v = xs[i];
  if (v === undefined) throw new Error(`no item ${i}`);
  return v;
};

describe('§39 B manifest determinism and identity', { timeout: 120_000 }, () => {
  it('same config → byte-identical manifest and hash; independent of execution settings', () => {
    const a = manifestOf(quickConfig()).manifest;
    const b = manifestOf(quickConfig()).manifest;
    expect(canonicalJson(a)).toBe(canonicalJson(b));
    const c = manifestOf(
      quickConfig({
        execution: { workers: 7, diagnostics: 'DETAILED', replayPolicy: { mode: 'ALL' } },
      }),
    ).manifest;
    expect(c.manifestHash).toBe(a.manifestHash);
    expect(manifestOf(quickConfig({ masterSeed: 8 })).manifest.manifestHash).not.toBe(
      a.manifestHash,
    );
  });

  it('case ids and match ids are unique; every seed is a uint32 whose engine-derived first seat is the planned one', () => {
    const { manifest } = manifestOf(quickConfig());
    expect(new Set(manifest.cases.map((c) => c.caseId)).size).toBe(manifest.cases.length);
    expect(new Set(manifest.cases.map((c) => c.matchId)).size).toBe(manifest.cases.length);
    for (const c of manifest.cases) expect(deriveFirstSeat(c.matchSeed)).toBe(c.expectedFirstSeat);
    expect(validateManifest(manifest, null)).toEqual([]);
  });

  it('match / agent seeds are separate streams and never repeat within an experiment', () => {
    const { manifest } = manifestOf(quickConfig());
    const all = manifest.cases.flatMap((c) => [
      c.matchSeed,
      c.seats[0].agentSeed,
      c.seats[1].agentSeed,
    ]);
    expect(new Set(manifest.cases.map((c) => c.matchSeed)).size).toBe(manifest.cases.length);
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('§39 B duplicates (F10)', { timeout: 120_000 }, () => {
  it('a copied case under a NEW case id is detected as a duplicate input', () => {
    const { exp, manifest } = manifestOf(quickConfig());
    const dup = {
      ...at(manifest.cases, 3),
      index: manifest.cases.length,
      caseId: 'renamed-but-same-game',
      matchId: 'other-id',
    };
    const tampered = rehash({ ...manifest, cases: [...manifest.cases, dup] });
    expect(validateManifest(tampered, exp).join('\n')).toMatch(
      /DUPLICATE INPUT: renamed-but-same-game is the same game as/,
    );
  });

  it('the input key is recomputed (a forged inputKey or seed does not pass)', () => {
    const { exp, manifest } = manifestOf(quickConfig());
    const c = at(manifest.cases, 0);
    const forgedKey = rehash({
      ...manifest,
      cases: [{ ...c, inputKey: 'f'.repeat(64) }, ...manifest.cases.slice(1)],
    });
    expect(validateManifest(forgedKey, exp).join('\n')).toMatch(/inputKey does not match/);
    const other = c.matchSeed ^ 1;
    const forgedSeed = rehash({
      ...manifest,
      cases: [{ ...c, matchSeed: other }, ...manifest.cases.slice(1)],
    });
    expect(validateManifest(forgedSeed, exp).join('\n')).toMatch(
      /inputKey does not match|first seat/,
    );
  });

  it('a manifest edited without rehashing is rejected', () => {
    const { manifest } = manifestOf(quickConfig());
    const edited = { ...manifest, masterSeed: 123 };
    expect(validateManifest(edited, null).join('\n')).toMatch(/manifestHash does not match/);
  });

  it('execution-only differences never create a "new" sample: the input key ignores case id / match id', () => {
    const { manifest } = manifestOf(quickConfig());
    const keys = manifest.cases.map((c) => c.inputKey);
    expect(new Set(keys).size).toBe(keys.length);
    const again = manifestOf(quickConfig({ experimentId: 'renamed-experiment' })).manifest;
    // different experiment id → different seeds → different games (not duplicates of each other by accident)
    expect(again.cases.map((c) => c.inputKey).some((k) => keys.includes(k))).toBe(false);
  });

  it('32-bit seed collisions are detected and resolved deterministically', () => {
    let calls = 0;
    // every first attempt returns the same seed → each new slot collides until attempt ≥ 1
    const derive: typeof deriveSeed = (ctx, purpose, identity, attempt) => {
      calls += 1;
      return attempt === 0 ? 42 : deriveSeed(ctx, purpose, identity, attempt);
    };
    const a = new SeedAllocator({ masterSeed: 1, experimentId: 'x' }, derive);
    const seeds = [0, 1, 2, 3].map((i) => a.slot(`s${i}`, { i }, (i % 2) as 0 | 1));
    expect(new Set(seeds.map((s) => s.matchSeed)).size).toBe(4);
    expect(a.collisionsResolved).toBeGreaterThanOrEqual(3);
    const b = new SeedAllocator({ masterSeed: 1, experimentId: 'x' }, derive);
    expect([0, 1, 2, 3].map((i) => b.slot(`s${i}`, { i }, (i % 2) as 0 | 1))).toEqual(seeds);
    expect(calls).toBeGreaterThan(0);
  });
});

describe('§39 B mirrors and balance', { timeout: 120_000 }, () => {
  it('mirror cells: generated once (no swapped copy), seats interchangeable, first player alternates', () => {
    const { manifest } = manifestOf(quickConfig());
    const mirrors = manifest.cases.filter((c) => c.mirror);
    expect(new Set(mirrors.map((c) => c.cellKey))).toEqual(
      new Set(['F01+R~F01+R', 'F03+R~F03+R', 'F04+R~F04+R']),
    );
    for (const c of mirrors) {
      expect(c.aSeat).toBeNull();
      expect(c.seats[0].configKey).toBe(c.seats[1].configKey);
    }
    for (const cell of ['F01+R~F01+R']) {
      expect(mirrors.filter((c) => c.cellKey === cell).map((c) => c.expectedFirstSeat)).toEqual([
        0, 1, 0, 1,
      ]);
    }
    expect(manifest.cases.some((c) => c.cellKey === 'F03+R~F01+R')).toBe(false); // never the swapped order
  });

  it('non-mirror cells: every block of 4 has each (A seat, A first/second) assignment exactly once', () => {
    const { manifest } = manifestOf(quickConfig({ replication: { matchesPerCell: 8 } }));
    expect(manifest.summary.unbalancedCells).toEqual([]);
    const cell = manifest.cases.filter((c) => c.cellKey === 'F01+R~F03+R');
    const cond = (c: (typeof cell)[number]) =>
      `${c.aSeat}-${c.expectedFirstSeat === c.aSeat ? 'first' : 'second'}`;
    expect(cell.slice(0, 4).map(cond).sort()).toEqual([
      '0-first',
      '0-second',
      '1-first',
      '1-second',
    ]);
    expect(cell.slice(4, 8).map(cond).sort()).toEqual([
      '0-first',
      '0-second',
      '1-first',
      '1-second',
    ]);
    for (const c of cell) expect(c.seats[c.aSeat as 0 | 1].formation).toBe('F01');
  });

  it('ruleset variants share seeds per slot (CRN pairs) but are distinct inputs', () => {
    const cfg = quickConfig({
      rulesets: [
        { id: 'exp-turns-6', patches: [{ kind: 'TOTAL_TURN_LIMIT', value: 6 }] },
        { id: 'exp-turns-8', patches: [{ kind: 'TOTAL_TURN_LIMIT', value: 8 }] },
      ],
    });
    const { manifest } = manifestOf(cfg);
    const a = manifest.cases.filter((c) => c.rulesetId === 'exp-turns-6');
    const b = manifest.cases.filter((c) => c.rulesetId === 'exp-turns-8');
    expect(a.length).toBe(b.length);
    a.forEach((c, i) => {
      expect(at(b, i).pairId).toBe(c.pairId);
      expect(at(b, i).matchSeed).toBe(c.matchSeed);
      expect(at(b, i).inputKey).not.toBe(c.inputKey);
    });
    expect(manifest.summary.duplicateCases).toBe(0);
  });

  it('strategy matrix: 6 strategies → 21 pairs incl. mirrors; a RANDOM mirror is still one cell', () => {
    const cfg = quickConfig({
      formations: ['F01'],
      strategyProfiles: [
        'RANDOM',
        'AGGRESSIVE',
        'DEFENSIVE',
        'CAVALRY_RUSH',
        'BALANCED',
        'TACTICAL',
      ].map((s) => ({ id: s, strategyId: s })),
      matrix: { kind: 'STRATEGY', formation: 'F01' },
    });
    const { manifest } = manifestOf(cfg);
    expect(new Set(manifest.cases.map((c) => c.cellKey)).size).toBe(21);
    expect(manifest.cases.length).toBe(84);
    expect(manifest.summary.duplicateCases).toBe(0);
    expect(manifest.summary.mirrorCases).toBe(24);
  });
});

describe(
  '§36 formal S1 manifest dry run (7,200 cases; generated, never executed here)',
  { timeout: 120_000 },
  () => {
    it('8 formations, 36 matchups × 200, unique inputs, exact seat and first-player balance, stable hash', () => {
      const { exp, manifest } = manifestOf(FORMAL);
      const s = manifest.summary;
      expect(exp.config.formations).toHaveLength(8);
      expect(s.cells).toBe(36);
      expect(s.totalCases).toBe(7200);
      expect(s.uniqueInputKeys).toBe(7200);
      expect(s.duplicateCases).toBe(0);
      expect(s.mirrorCases).toBe(8 * 200);
      expect(s.firstSeat).toEqual({ seat0: 3600, seat1: 3600 });
      expect(s.sideA.joint).toEqual({
        'A-seat0-first': 1400,
        'A-seat0-second': 1400,
        'A-seat1-first': 1400,
        'A-seat1-second': 1400,
      });
      expect(s.unbalancedCells).toEqual([]);
      expect(new Set(manifest.cases.map((c) => c.caseId)).size).toBe(7200);
      for (const cell of new Set(manifest.cases.map((c) => c.cellKey))) {
        expect(manifest.cases.filter((c) => c.cellKey === cell)).toHaveLength(200);
      }
      expect(validateManifest(manifest, exp)).toEqual([]);
      expect(manifest.manifestHash).toBe(FORMAL_MANIFEST_HASH);
      const again = generateManifest(exp);
      expect(again.ok && again.manifest.manifestHash).toBe(manifest.manifestHash);
    });
  },
);
