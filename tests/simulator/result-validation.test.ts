/**
 * Phase 1D.2a F02 (result integrity) and F05 (statistics sample scopes).
 * Every rejection is checked against a REAL runner result so the validator
 * cannot drift from what the runner produces.
 */
import { describe, expect, it } from 'vitest';
import {
  batchContext,
  matchConfigForCase,
  runExperiment,
  runManifestCase,
} from '../../src/game/simulator/batch';
import {
  computeResultDigest,
  hostFailureResult,
  runHeadlessMatch,
  type MatchSimulationResult,
} from '../../src/game/simulator/match-runner';
import {
  assertValidResults,
  validateSimulationResult,
} from '../../src/game/simulator/result-validation';
import { sideCsv, SIDE_HEADER, summaryMarkdown } from '../../src/game/simulator/report';
import { aggregate } from '../../src/game/simulator/statistics/aggregate';
import { manifestOf, quickConfig } from './helpers';

const draw = manifestOf(quickConfig());
const drawCtx = batchContext(draw.exp, draw.manifest);
const drawResults = runExperiment(drawCtx).map((o) => o.result);
const win = manifestOf(
  quickConfig({
    rulesets: [{ id: 'exp-king-1', patches: [{ kind: 'KING_HP', value: 1 }] }],
    strategyProfiles: [{ id: 'R', strategyId: 'BALANCED' }],
    formations: ['F03'],
  }),
);
const winCtx = batchContext(win.exp, win.manifest);
const winOuts = win.manifest.cases.map((c) => runManifestCase(winCtx, c.index).result);
const winIndex = winOuts.findIndex((r) => r.result?.kind === 'WIN');
const winResult = winOuts[winIndex] as MatchSimulationResult;
const winCase = win.manifest.cases[winIndex];
if (winCase === undefined || winResult.result?.kind !== 'WIN') throw new Error('fixture: no WIN');
const case0 = draw.manifest.cases[0];
const result0 = drawResults[0];
if (case0 === undefined || result0 === undefined) throw new Error('fixture');

const check = (value: unknown, which: 'draw' | 'win' = 'draw') =>
  which === 'draw'
    ? validateSimulationResult(value, { case: case0, manifest: draw.manifest })
    : validateSimulationResult(value, { case: winCase, manifest: win.manifest });
/** Re-digest after an edit: proves the STRUCTURAL check fires, not only the digest check. */
const redigest = (r: Record<string, unknown>) => ({
  ...r,
  digest: computeResultDigest(r as unknown as MatchSimulationResult),
});
const issues = (v: ReturnType<typeof check>) => (v.ok ? [] : v.issues).join('\n');
const clone = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

describe('F02 result integrity validation', { timeout: 120_000 }, () => {
  it('accepts real completed results (draws and a win) and a real failure result, after a JSON round trip', () => {
    for (const [i, r] of drawResults.entries()) {
      const c = draw.manifest.cases[i];
      if (c === undefined) throw new Error('case');
      expect(validateSimulationResult(clone(r), { case: c, manifest: draw.manifest }).ok).toBe(
        true,
      );
    }
    expect(check(clone(winResult), 'win').ok).toBe(true);
    const rs = draw.manifest.rulesets[0];
    const failure = hostFailureResult(
      {
        caseId: case0.caseId,
        matchId: case0.matchId,
        rulesetId: case0.rulesetId,
        rulesetHash: rs?.hash ?? '',
      },
      'WORKER_FAILURE',
      'worker died',
    );
    expect(check(clone(failure)).ok).toBe(true);
  });

  it('rejects identity mismatches: case id, match id, ruleset hash, random version, AI policy version', () => {
    const r = clone(result0) as unknown as Record<string, unknown>;
    const v = r['versions'] as Record<string, unknown>;
    expect(issues(check(redigest({ ...r, caseId: `${case0.caseId}x` })))).toMatch(/case id/);
    expect(issues(check(redigest({ ...r, matchId: 'other' })))).toMatch(/match id/);
    expect(
      issues(check(redigest({ ...r, versions: { ...v, rulesetHash: 'a'.repeat(64) } }))),
    ).toMatch(/ruleset hash/);
    expect(issues(check(redigest({ ...r, versions: { ...v, engineRandom: 1 } })))).toMatch(
      /engine random version/,
    );
    expect(issues(check(redigest({ ...r, versions: { ...v, aiPolicy: '1D.1a' } })))).toMatch(
      /AI policy version/,
    );
    // the same result offered as another case of the manifest
    const c1 = draw.manifest.cases[1];
    if (c1 === undefined) throw new Error('case');
    expect(validateSimulationResult(r, { case: c1, manifest: draw.manifest }).ok).toBe(false);
  });

  it('rejects a changed winner or a changed statistic that kept the OLD digest (digest is recomputed)', () => {
    const w = clone(winResult);
    if (w.result?.kind !== 'WIN') throw new Error('win');
    const flipped = {
      ...w,
      result: { ...w.result, winner: w.result.winner === 0 ? 1 : 0 },
      report:
        w.report === null
          ? null
          : { ...w.report, result: { ...w.result, winner: w.result.winner === 0 ? 1 : 0 } },
    };
    expect(issues(check(flipped, 'win'))).toMatch(/digest does not match/);
    const stat = { ...clone(result0), playerTurns: result0.playerTurns + 1 };
    expect(check(stat).ok).toBe(false);
    const shield = clone(result0) as unknown as { report: { totals: { shieldAbsorbed: number } } };
    shield.report.totals.shieldAbsorbed += 1; // no structural relation: only the digest catches it
    expect(issues(check(shield))).toMatch(/digest does not match/);
    // a digest that is not even a SHA-256 string
    expect(issues(check({ ...clone(result0), digest: 'abc' }))).toMatch(/digest/);
  });

  it('rejects illegal structures: COMPLETED + null result, failure + WIN, COMPLETED + budget violation, illegal first seat', () => {
    const r = clone(result0) as unknown as Record<string, unknown>;
    expect(issues(check(redigest({ ...r, result: null })))).toMatch(
      /COMPLETED without a formal result/,
    );
    const wr = clone(winResult) as unknown as Record<string, unknown>;
    expect(
      issues(
        check(
          redigest({
            ...wr,
            status: 'AGENT_FAILURE',
            failure: {
              reason: 'x',
              phase: 'BATTLE',
              lastAcceptedStateVersion: 1,
              lastAction: null,
            },
          }),
          'win',
        ),
      ),
    ).toMatch(/with a WIN \/ DRAW result/);
    const budget = clone(result0.budget) as unknown as Record<string, unknown>[];
    budget[1] = { ...budget[1], violations: 1 };
    expect(issues(check(redigest({ ...r, budget })))).toMatch(/budget violation/);
    expect(issues(check(redigest({ ...r, firstSeat: 2 })))).toMatch(/first seat/);
    expect(issues(check(redigest({ ...r, firstSeat: 1 - Number(r['firstSeat']) })))).toMatch(
      /first seat differs from the manifest plan/,
    );
    expect(issues(check(redigest({ ...r, status: 'EXPLODED' })))).toMatch(/unknown status/);
    expect(issues(check(redigest({ ...r, result: { kind: 'DRAW', reason: 'BORED' } })))).toMatch(
      /illegal draw reason/,
    );
    expect(issues(check(redigest({ ...r, playerTurns: -1 })))).toMatch(/playerTurns/);
    expect(issues(check(redigest({ ...r, playerTurns: 1.5 })))).toMatch(/playerTurns/);
    expect(issues(check(redigest({ ...r, decisions: [1] })))).toMatch(/decisions/);
    expect(issues(check(redigest({ ...r, extra: 1 })))).toMatch(/unknown field extra/);
    expect(issues(check(null))).toMatch(/not an object/);
    const rep = clone(result0.report) as unknown as { totals: Record<string, number> };
    rep.totals['apGranted'] = (rep.totals['apGranted'] ?? 0) + 1;
    expect(issues(check(redigest({ ...r, report: rep })))).toMatch(/AP not conserved/);
    const rep2 = clone(result0.report) as unknown as { totals: Record<string, number> };
    rep2.totals['hpDamage'] = Number.NaN;
    expect(issues(check(redigest({ ...r, report: rep2 })))).toMatch(/hpDamage/);
    const failNoRecord = { ...r, status: 'AGENT_FAILURE', result: null, failure: null };
    expect(issues(check(redigest(failNoRecord)))).toMatch(/without a failure record/);
  });

  /* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/restrict-plus-operands -- mutation table edits arbitrary JSON paths */
  it('every structural rule fires (mutation table; each mutant is re-digested so only the rule can reject it)', () => {
    type Mut = (r: Record<string, any>) => void;
    const table: [string, Mut, RegExp, ('draw' | 'win')?][] = [
      ['missing field', (r) => delete r['budget'], /missing field budget/],
      ['schema', (r) => (r['schemaVersion'] = 2), /schemaVersion/],
      ['versions object', (r) => (r['versions'] = 1), /versions: not an object/],
      ['versions extra', (r) => (r['versions'].x = 1), /versions: unexpected fields/],
      ['engine', (r) => (r['versions'].engine = 'x'), /engine version/],
      ['ruleset id', (r) => (r['versions'].rulesetId = 'x'), /ruleset id/],
      ['win reason', (r) => (r['result'].reason = 'LUCK'), /illegal win reason/, 'win'],
      ['win winner', (r) => (r['result'].winner = 2), /illegal winner seat/, 'win'],
      ['win extra', (r) => (r['result'].x = 1), /result: unexpected fields/, 'win'],
      ['draw extra', (r) => (r['result'].x = 1), /result: unexpected fields/],
      ['result kind', (r) => (r['result'] = { kind: 'LOSS' }), /WIN or DRAW/],
      [
        'completed failure',
        (r) => (r['failure'] = { reason: 'x' }),
        /COMPLETED with a failure record/,
      ],
      [
        'completed first seat',
        (r) => (r['firstSeat'] = null),
        /COMPLETED with an illegal first seat/,
      ],
      ['deployment', (r) => (r['deploymentDecisions'] = -1), /deploymentDecisions/],
      ['system', (r) => (r['systemCommands'] = 'x'), /systemCommands/],
      [
        'formation shape',
        (r) => (r['formation'] = [1]),
        /formation: must hold exactly two records/,
      ],
      ['formation verified', (r) => (r['formation'][0].verified = false), /unverified formation/],
      ['detailed', (r) => (r['detailedDecisions'] = 'x'), /detailedDecisions/],
      ['budget shape', (r) => (r['budget'] = [1]), /two seat summaries/],
      ['budget seat', (r) => (r['budget'][0] = 1), /budget\[0\]: not a budget summary/],
      ['budget counter', (r) => (r['budget'][0].exhaustions = -1), /exhaustions: malformed/],
      [
        'budget reasons',
        (r) => (r['budget'][0].exhaustionReasons = { LUCK: 1 }),
        /exhaustionReasons/,
      ],
      ['budget max work', (r) => delete r['budget'][1].maxWork.depth, /maxWork/],
      ['no analytics', (r) => (r['report'] = null), /COMPLETED without analytics/],
      ['totals', (r) => (r['report'].totals = 1), /report.totals: missing or unknown fields/],
      ['seats', (r) => (r['report'].seats = [1, 2]), /report.seats: two seat records/],
      ['ratio', (r) => (r['report'].totals.apUtilization = 1.5), /apUtilization: not a ratio/],
      ['first turn', (r) => (r['report'].totals.firstHpDamageTurn = -2), /firstHpDamageTurn/],
      ['runs', (r) => (r['report'].totals.noProgressRuns = [-1]), /noProgressRuns/],
      ['seat record', (r) => (r['report'].seats[0].endTurnReasons = { X: -1 }), /endTurnReasons/],
      ['seat counter', (r) => (r['report'].seats[1].moves = 0.5), /seats\[1\].moves/],
      ['seat AP', (r) => (r['report'].seats[0].apForfeited += 1), /seats\[0\]: AP not conserved/],
      ['seat sums', (r) => (r['report'].seats[0].decisions += 1), /seat decisions do not sum/],
      ['decisions', (r) => (r['decisions'][0] += 1), /decisions differ from the result/],
      [
        'report result',
        (r) => (r['report'].result = { kind: 'DRAW', reason: 'DRAW_NO_PROGRESS' }),
        /report.result differs/,
      ],
      [
        'report first seat',
        (r) => (r['report'].firstSeat = 1 - r['firstSeat']),
        /report.firstSeat differs/,
      ],
      ['cards', (r) => (r['report'].cards = 1), /report.cards/],
      ['signals', (r) => (r['report'].drawSignals = 1), /report.drawSignals/],
      [
        'failure record',
        (r) => {
          r['status'] = 'ENGINE_FAILURE';
          r['result'] = null;
          r['failure'] = {
            reason: 1,
            phase: 'BATTLE',
            lastAcceptedStateVersion: 0,
            lastAction: null,
          };
        },
        /malformed failure record/,
      ],
      [
        'failure first seat',
        (r) => {
          r['status'] = 'ENGINE_FAILURE';
          r['result'] = null;
          r['failure'] = {
            reason: 'x',
            phase: 'BATTLE',
            lastAcceptedStateVersion: 0,
            lastAction: null,
          };
          r['firstSeat'] = 7;
        },
        /illegal first seat/,
      ],
    ];
    for (const [name, mutate, err, which = 'draw'] of table) {
      const r = clone(which === 'draw' ? result0 : winResult) as unknown as Record<string, unknown>;
      mutate(r);
      const v = check(redigest(r), which);
      expect(v.ok, name).toBe(false);
      expect(issues(v), name).toMatch(err);
    }
    // a failure from the runner may carry analytics and still validate
    const failedWithReport = clone(result0) as unknown as Record<string, unknown>;
    failedWithReport['status'] = 'SAFETY_CAP_EXCEEDED';
    failedWithReport['result'] = null;
    failedWithReport['failure'] = {
      reason: 'cap',
      phase: 'BATTLE',
      lastAcceptedStateVersion: 3,
      lastAction: null,
    };
    expect(check(redigest(failedWithReport)).ok).toBe(true);
  });

  /* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/restrict-plus-operands */

  it('assertValidResults: the report boundary refuses a corrupt result; duplicates are handled by the loader', () => {
    expect(() => {
      assertValidResults(
        drawResults.map((r, i) => [i, r] as const),
        draw.manifest,
      );
    }).not.toThrow();
    const bad = drawResults.map((r, i) => [i, i === 2 ? { ...r, playerTurns: 99 } : r] as const);
    expect(() => {
      assertValidResults(bad, draw.manifest);
    }).toThrow(/invalid simulation result/);
    expect(() => {
      assertValidResults([[999, result0]], draw.manifest);
    }).toThrow(/not in the manifest/);
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/restrict-plus-operands, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument -- mutation table edits arbitrary JSON paths */
describe('F09 complete nested validation (Phase 1D.2b)', { timeout: 120_000 }, () => {
  const drawIdx = drawResults.findIndex((r) => r.result?.kind === 'DRAW');
  const drawCase = draw.manifest.cases[drawIdx];
  const drawRes = drawResults[drawIdx];
  if (drawCase === undefined || drawRes === undefined) throw new Error('fixture: no draw');
  const rules = draw.exp.rulesets[0]?.rules;
  if (rules === undefined) throw new Error('rules');
  const cfg = matchConfigForCase(drawCtx, drawCase, false);
  const chk = (v: unknown, which: 'draw' | 'win' = 'draw') =>
    which === 'win'
      ? validateSimulationResult(v, { case: winCase, manifest: win.manifest })
      : validateSimulationResult(v, { case: drawCase, manifest: draw.manifest });
  const lim = draw.manifest.strategyConfigs[drawCase.seats[0].configKey]?.search;
  if (lim === undefined) throw new Error('budget');

  it('real failure results from the runner stay storable (incl. BUDGET_VIOLATION evidence above the budget)', () => {
    let n = 0;
    const budget = runHeadlessMatch(cfg, rules, {
      transformDecision: (_s, d) => {
        n += 1;
        if (n !== 12 || !d.ok || d.diagnostics?.work === undefined) return d;
        return {
          ...d,
          diagnostics: {
            ...d.diagnostics,
            work: { ...d.diagnostics.work, generatedCandidateCount: 1e9 },
          },
        };
      },
    }).result;
    expect(budget.status).toBe('BUDGET_VIOLATION');
    expect(Math.max(budget.budget[0].maxWork.generated, budget.budget[1].maxWork.generated)).toBe(
      1e9,
    );
    let m = 0;
    const invalid = runHeadlessMatch(cfg, rules, {
      transformDecision: (seat, d) => {
        m += 1;
        return m === 20 && d.ok
          ? { ...d, action: { type: 'END_TURN', seat: seat === 0 ? 1 : 0 } }
          : d;
      },
    }).result;
    const s0 = cfg.seats[0];
    const agent = runHeadlessMatch(
      {
        ...cfg,
        seats: [
          {
            ...s0,
            strategyConfig: {
              ...s0.strategyConfig,
              deployment: {
                mode: 'FIXED_COMPOSITION',
                composition: { INFANTRY: 4, ARCHER: 4, CAVALRY: 4 },
              },
            },
          },
          cfg.seats[1],
        ],
      },
      rules,
    ).result;
    const cap = runHeadlessMatch(
      { ...cfg, safetyLimits: { ...cfg.safetyLimits, maxTotalDecisions: 15 } },
      rules,
    ).result;
    const mismatch = runHeadlessMatch(
      {
        ...cfg,
        seats: [
          { ...s0, expectedComposition: { INFANTRY: 1, ARCHER: 1, CAVALRY: 1 } },
          cfg.seats[1],
        ],
      },
      rules,
    ).result;
    const statuses = [budget, invalid, agent, cap, mismatch].map((r) => r.status);
    expect(statuses).toEqual([
      'BUDGET_VIOLATION',
      'INVALID_ACTION',
      'AGENT_FAILURE',
      'SAFETY_CAP_EXCEEDED',
      'EXPERIMENT_CONFIGURATION_MISMATCH',
    ]);
    expect(agent.formation).toBeNull(); // failed before REVEAL
    expect(mismatch.formation?.some((f) => !f.verified)).toBe(true); // evidence kept
    for (const r of [budget, invalid, agent, cap, mismatch]) {
      const v = chk(clone(r));
      expect(v.ok, `${r.status}: ${issues(v)}`).toBe(true);
    }
    // …but a BUDGET_VIOLATION without the violation, or a second violation, is not a legal record
    const noViol = clone(budget) as any;
    for (const b of noViol.budget) b.violations = 0;
    expect(issues(chk(redigest(noViol)))).toMatch(/exactly one violation/);
    const twice = clone(budget) as any;
    for (const b of twice.budget) b.violations = 1;
    expect(issues(chk(redigest(twice)))).toMatch(/exactly one violation/);
  });

  it('20-case mutation table: every illegal nested record is rejected even with a recomputed digest', () => {
    type Mut = (r: Record<string, any>) => void;
    const card = 'ASSAULT';
    const table: [string, Mut, RegExp, ('draw' | 'win')?][] = [
      [
        '1 COMPLETED + formation null',
        (r) => (r['formation'] = null),
        /COMPLETED without formation verification records/,
      ],
      [
        '2 formation record missing a field',
        (r) => delete r['formation'][0].issues,
        /formation\[0\]: missing or unknown fields/,
      ],
      ['3a formation seat', (r) => (r['formation'][0].seat = 1), /seat 1 at index 0/],
      [
        '3b formation composition ≠ manifest',
        (r) => (r['formation'][1].actual.composition.CAVALRY += 1),
        /composition differs from formation/,
      ],
      [
        '4 unknown card id',
        (r) => (r['report'].cards.FIREBALL = r['report'].cards[card]),
        /exactly the registered card ids/,
      ],
      [
        '5 card counter string',
        (r) => (r['report'].cards[card].played = '1'),
        /ASSAULT.played: not a non-negative safe integer/,
      ],
      ['6 card counter negative', (r) => (r['report'].cards[card].drawn = -1), /ASSAULT.drawn/],
      [
        '7 card counter not a safe integer',
        (r) => (r['report'].cards[card].held = 2 ** 53),
        /ASSAULT.held/,
      ],
      [
        '8 missing card counter',
        (r) => delete r['report'].cards[card].kills,
        /ASSAULT: missing or unknown counters/,
      ],
      [
        '9a inconsistent card counters',
        (r) => (r['report'].cards[card].exclusive += 1),
        /exclusive \+ generic ≠ played/,
      ],
      [
        '9b immediate wins > plays',
        (r) => (r['report'].cards[card].immediateWins = r['report'].cards[card].played + 1),
        /immediateWins exceed played/,
      ],
      [
        '9c more left the hand than drawn',
        (r) => (r['report'].cards[card].discarded = r['report'].cards[card].drawn + 1),
        /left the hand than were drawn/,
      ],
      [
        '10 unknown draw signal',
        (r) => (r['report'].drawSignals = ['BORED']),
        /unknown draw signal/,
      ],
      [
        '10b duplicate draw signal',
        (r) => (r['report'].drawSignals = ['RANDOM_POLICY', 'RANDOM_POLICY']),
        /duplicate signal/,
      ],
      ['11 illegal draw cause', (r) => (r['report'].drawCause = 'BECAUSE'), /report.drawCause/],
      [
        '12a missing totals counter',
        (r) => delete r['report'].totals.attacks,
        /report.totals: missing or unknown fields/,
      ],
      [
        '12b missing seat counter',
        (r) => delete r['report'].seats[0].moves,
        /SeatMetrics fields required/,
      ],
      [
        '12c missing report field',
        (r) => delete r['report'].repetition,
        /report: missing or unknown fields/,
      ],
      [
        '13 AP ratio ≠ raw counts',
        (r) => (r['report'].totals.apUtilization /= 2),
        /apUtilization differs/,
      ],
      [
        '14 per-seat AP sum ≠ total',
        (r) => {
          r['report'].seats[0].apGranted += 1;
          r['report'].seats[0].apUnusedAtFinish += 1; // seat itself still conserved
        },
        /seat apGranted do not sum/,
      ],
      [
        '15 generated over budget, 0 violations',
        (r) => (r['budget'][0].maxWork.generated = lim.maxGeneratedCandidates + 1),
        /maxWork.generated .* exceeds/,
      ],
      [
        '16 dry-runs over budget, 0 violations',
        (r) => (r['budget'][1].maxWork.dryRuns = lim.maxCardDryRuns + 1),
        /maxWork.dryRuns .* exceeds/,
      ],
      [
        '17 evaluated over budget',
        (r) => (r['budget'][0].maxWork.evaluated = lim.maxEvaluatedCandidates + 1),
        /maxWork.evaluated .* exceeds/,
      ],
      [
        '18 expanded over budget',
        (r) => (r['budget'][0].maxWork.expanded = lim.maxExpandedNodes + 1),
        /maxWork.expanded .* exceeds/,
      ],
      [
        '19 depth over budget',
        (r) => (r['budget'][1].maxWork.depth = lim.maxDepth + 1),
        /maxWork.depth .* exceeds/,
      ],
      [
        '20a SURRENDER not allowed by the experiment',
        (r) => {
          r['result'].reason = 'SURRENDER';
          r['report'].result.reason = 'SURRENDER';
        },
        /SURRENDER win although/,
        'win',
      ],
      [
        '20b AFK win',
        (r) => {
          r['result'].reason = 'AFK';
          r['report'].result.reason = 'AFK';
        },
        /AFK win/,
        'win',
      ],
      [
        'budget: NONE recorded as an exhaustion reason',
        (r) => (r['budget'][0].exhaustionReasons = { NONE: 1 }),
        /exhaustionReasons: malformed/,
      ],
      [
        'budget: more checked than decisions',
        (r) => (r['budget'][0].checkedDecisions = r['decisions'][0] + 1),
        /more checked decisions than decisions/,
      ],
      ['budget: unknown field', (r) => (r['budget'][0].extra = 0), /not a budget summary/],
      [
        'seat: unknown end-turn reason',
        (r) => (r['report'].seats[0].endTurnReasons = { BORED: 1 }),
        /unknown reason/,
      ],
      [
        'seat: unknown card in cardsByDefinition',
        (r) => (r['report'].seats[0].cardsByDefinition = { FIREBALL: 0 }),
        /unknown card/,
      ],
      [
        'seat: discard forfeits > forfeits',
        (r) =>
          (r['report'].seats[0].apForfeitedBeforeDiscard = r['report'].seats[0].apForfeited + 1),
        /apForfeitedBeforeDiscard/,
      ],
      [
        'repetition malformed',
        (r) => (r['report'].repetition.maxRepeat = -1),
        /repetition: malformed/,
      ],
    ];
    for (const [name, mutate, err, which = 'draw'] of table) {
      const r = clone(which === 'draw' ? drawRes : winResult) as unknown as Record<string, any>;
      mutate(r);
      const v = chk(redigest(r), which);
      expect(v.ok, name).toBe(false);
      expect(issues(v), name).toMatch(err);
    }
    expect(table).toHaveLength(34);
    // a surrender win IS a legal record when the experiment allows it
    const allowed = { ...win.manifest, allowSurrender: true };
    const sr = clone(winResult) as unknown as Record<string, any>;
    sr['result'].reason = 'SURRENDER';
    sr['report'].result.reason = 'SURRENDER';
    expect(validateSimulationResult(redigest(sr), { case: winCase, manifest: allowed }).ok).toBe(
      true,
    );
  });
});
describe(
  'Phase 1D.3a validator follow-up: formation cost / placement, budget evidence',
  { timeout: 120_000 },
  () => {
    const rules = draw.exp.rulesets[0]?.rules;
    if (rules === undefined) throw new Error('rules');
    const c0 = draw.manifest.cases[0];
    const r0 = drawResults[0];
    if (c0 === undefined || r0 === undefined) throw new Error('fixture');
    const chk = (v: unknown, withRules = true) =>
      validateSimulationResult(v, {
        case: c0,
        manifest: draw.manifest,
        ...(withRules ? { rules } : {}),
      });

    it('real results pass with the ruleset; formation mutations are rejected (digest recomputed)', () => {
      expect(chk(clone(r0)).ok).toBe(true);
      type Mut = (r: Record<string, any>) => void;
      const table: [string, Mut, RegExp, boolean?][] = [
        [
          'actual cost ≠ expected',
          (r) => (r['formation'][0].actual.cost += 1),
          /actual cost differs from the expected cost/,
        ],
        [
          'actual placement ≠ expected',
          (r) =>
            (r['formation'][1].actual.placement = [
              ...r['formation'][1].actual.placement,
            ].reverse()),
          /actual placement differs/,
        ],
        [
          'expected null on COMPLETED',
          (r) => (r['formation'][0].expected = null),
          /COMPLETED without the expected formation/,
        ],
        [
          'consistent but wrong cost for the ruleset',
          (r) => {
            r['formation'][0].expected.cost += 1;
            r['formation'][0].actual.cost += 1;
          },
          /expected cost \d+ ≠ \d+ under the ruleset/,
        ],
        [
          'consistent but not the manifest placement',
          (r) => {
            const e = r['formation'][1].expected.placement as string[];
            const moved = e.map((x) =>
              x.replace(
                /@(\d+),(\d+)/,
                (_m, a: string, b: string) => `@${a},${Number(b) === 0 ? 1 : 0}`,
              ),
            );
            r['formation'][1].expected.placement = moved;
            r['formation'][1].actual.placement = moved;
          },
          /expected placement differs from the manifest formation's placement/,
        ],
      ];
      for (const [name, mutate, err] of table) {
        const r = clone(r0) as unknown as Record<string, any>;
        mutate(r);
        const v = chk(redigest(r));
        expect(v.ok, name).toBe(false);
        expect(issues(v), name).toMatch(err);
      }
      // without the ruleset only internal consistency is checkable: the consistent mutant passes there
      const r = clone(r0) as unknown as Record<string, any>;
      r['formation'][0].expected.cost += 1;
      r['formation'][0].actual.cost += 1;
      expect(chk(redigest(r), false).ok).toBe(true);
      expect(chk(redigest(r), true).ok).toBe(false);
    });

    it('BUDGET_VIOLATION must carry evidence: a maxWork value above the budget, or the self-inconsistency marker', () => {
      const cfg = matchConfigForCase(drawCtx, c0, false);
      let n = 0;
      const real = runHeadlessMatch(cfg, rules, {
        transformDecision: (_s, d) => {
          n += 1;
          if (n !== 12 || !d.ok || d.diagnostics?.work === undefined) return d;
          return {
            ...d,
            diagnostics: {
              ...d.diagnostics,
              work: { ...d.diagnostics.work, generatedCandidateCount: 1e9 },
            },
          };
        },
      }).result;
      expect(real.failure?.reason).toMatch(/above its search budget: generated 1000000000 > \d+/);
      expect(chk(clone(real)).ok).toBe(true);
      // the over-budget evidence removed (digest recomputed) → rejected
      const noEvidence = clone(real) as unknown as Record<string, any>;
      for (const b of noEvidence['budget']) b.maxWork.generated = 0;
      expect(issues(chk(redigest(noEvidence)))).toMatch(
        /BUDGET_VIOLATION without any work above the seat's budget/,
      );
      // a self-inconsistent work report is real evidence too (named in the reason)
      let m = 0;
      const legal = runHeadlessMatch(cfg, rules, {
        transformDecision: (_s, d) => {
          m += 1;
          if (m !== 12 || !d.ok || d.diagnostics?.work === undefined) return d;
          const w = d.diagnostics.work;
          return {
            ...d,
            diagnostics: {
              ...d.diagnostics,
              work: { ...w, legalCandidateCount: w.generatedCandidateCount + 1 },
            },
          };
        },
      }).result;
      expect(legal.status).toBe('BUDGET_VIOLATION');
      expect(legal.failure?.reason).toMatch(/legal candidates exceed generated candidates/);
      expect(chk(clone(legal)).ok).toBe(true);
    });
  },
);

/* eslint-enable @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-member-access, @typescript-eslint/no-unsafe-return, @typescript-eslint/restrict-plus-operands, @typescript-eslint/no-unsafe-assignment, @typescript-eslint/no-unsafe-argument */

describe('F05 statistics sample scopes', { timeout: 120_000 }, () => {
  it('competitive vs behavioural denominators, mirrors counted once per game, failed matches separate', () => {
    const rs = draw.manifest.rulesets[0];
    // fail one non-mirror case
    const failIdx = draw.manifest.cases.findIndex((c) => !c.mirror);
    const fc = draw.manifest.cases[failIdx];
    if (fc === undefined || rs === undefined) throw new Error('case');
    const failed = hostFailureResult(
      { caseId: fc.caseId, matchId: fc.matchId, rulesetId: fc.rulesetId, rulesetHash: rs.hash },
      'WORKER_FAILURE',
      'x',
    );
    const results = drawResults.map((r, i) => (i === failIdx ? failed : r));
    const s = aggregate(draw.manifest, results);
    const block = s.rulesets[0];
    if (block === undefined) throw new Error('block');
    for (const f of block.formations) {
      const rows = draw.manifest.cases
        .map((c, i) => ({ c, r: results[i] }))
        .filter(({ c }) => c.seats.some((x) => x.formation === f.id));
      const done = rows.filter(({ r }) => r?.status === 'COMPLETED');
      const mirrors = done.filter(({ c }) => c.mirror).length;
      const nonMirror = done.length - mirrors;
      expect(f.competitiveMatchCount).toBe(nonMirror);
      expect(f.matches).toBe(nonMirror);
      expect(f.wins + f.losses + f.draws).toBe(nonMirror);
      expect(f.mirrorMatchesExcluded).toBe(mirrors);
      expect(f.behaviorMatchCount).toBe(done.length); // a mirror is ONE game
      expect(f.behaviorSeatSampleCount).toBe(nonMirror + 2 * mirrors); // …with two seat observations
      expect(f.failedMatchCount).toBe(rows.length - done.length);
    }
    expect(block.overall).toMatchObject({
      attempted: 24,
      completed: 23,
      failed: 1,
      notAttempted: 0,
    });
    expect(s.budget.failedMatches.matches).toBe(1);
    expect(s.budget.completedMatches.matches).toBe(23);
    expect(s.budget.matches).toBe(24);
    expect(s.sampleScopes.competitive).toMatch(/NON-mirror/);
    // CSV header names the scope of every column
    expect(SIDE_HEADER).toEqual(
      expect.arrayContaining([
        'competitive_matches',
        'competitive_average_turns',
        'behavior_matches',
        'behavior_seat_samples',
        'behavior_ap_utilization',
        'failed_matches',
        'failed_seat_budget_violations',
      ]),
    );
    expect(sideCsv(s, 'formations').split('\n')[0]).toContain('behavior_seat_samples');
    const md = summaryMarkdown(s, draw.manifest, 't', null);
    expect(md).toMatch(/Sample scopes/);
    expect(md).toMatch(/Not attempted/);
    // a subset is labelled as such
    const sub = aggregate(draw.manifest, results.slice(0, 5));
    expect(sub.subset).toMatchObject({ isSubset: true, attemptedCases: 5, notAttemptedCases: 19 });
    expect(summaryMarkdown(sub, draw.manifest, 't', null)).toMatch(/SUBSET of the manifest/);
  });
});
