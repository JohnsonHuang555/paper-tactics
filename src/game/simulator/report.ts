/**
 * Report formatting (Phase 1D.2 §34; EXPERIMENT_REPORT_SPEC.md). Pure string
 * builders: the Node host only writes the returned text to files. CSV columns
 * are FIXED (header constants below); empty cell = not applicable / null.
 */
import { canonicalJson } from '../replay/replay';
import type { ExperimentManifest, ManifestCase } from './experiment-manifest';
import type { MatchSimulationResult } from './match-runner';
import type { Interval } from './statistics/confidence-interval';
import type { ExperimentSummary } from './statistics/aggregate';

export const PILOT_BANNER = 'Engineering Pilot — Not Formal Balance Evidence';

const cell = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  const s =
    typeof v === 'number'
      ? Number.isInteger(v)
        ? String(v)
        : v.toFixed(6)
      : typeof v === 'string'
        ? v
        : canonicalJson(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const csvLine = (values: readonly unknown[]): string => values.map(cell).join(',');
const csv = (header: readonly string[], rows: readonly (readonly unknown[])[]) =>
  [csvLine(header), ...rows.map(csvLine)].join('\n') + '\n';
const lo = (i: Interval | null) => i?.low ?? null;
const hi = (i: Interval | null) => i?.high ?? null;

/** One compact, deterministic line per case for match-results.jsonl. */
export function resultLine(c: ManifestCase, r: MatchSimulationResult): string {
  const t = r.report?.totals;
  return canonicalJson({
    index: c.index,
    caseId: c.caseId,
    rulesetId: c.rulesetId,
    cellKey: c.cellKey,
    mirror: c.mirror,
    pairingGroup: c.pairingGroup,
    pairId: c.pairId,
    matchSeed: c.matchSeed,
    agentSeeds: [c.seats[0].agentSeed, c.seats[1].agentSeed],
    seats: c.seats.map((s) => ({
      side: s.side,
      formation: s.formation,
      strategyProfile: s.strategyProfile,
    })),
    expectedFirstSeat: c.expectedFirstSeat,
    result: r,
    totals: t ?? null,
  });
}

export const MATCHUP_HEADER = [
  'ruleset',
  'cell',
  'mirror',
  'a_formation',
  'a_profile',
  'b_formation',
  'b_profile',
  'attempted',
  'completed',
  'failed',
  'a_wins',
  'b_wins',
  'draws',
  'a_decisive_win_rate',
  'a_decisive_win_rate_ci_low',
  'a_decisive_win_rate_ci_high',
  'a_match_score_rate',
  'draw_rate',
  'draw_rate_ci_low',
  'draw_rate_ci_high',
  'first_player_decisive_win_rate',
  'seat0_decisive_win_rate',
  'average_turns',
] as const;
export const SIDE_HEADER = [
  'ruleset',
  'id',
  'competitive_matches',
  'wins',
  'losses',
  'draws',
  'decisive_win_rate',
  'decisive_win_rate_ci_low',
  'decisive_win_rate_ci_high',
  'match_score_rate',
  'draw_rate',
  'draw_rate_ci_low',
  'draw_rate_ci_high',
  'king_kill_wins',
  'base_capture_wins',
  'competitive_average_turns',
  'mirror_matches_excluded',
  'behavior_matches',
  'behavior_seat_samples',
  'behavior_ap_utilization',
  'behavior_cards_played',
  'behavior_budget_exhaustions',
  'behavior_budget_violations',
  'behavior_max_generated_candidates',
  'failed_matches',
  'failed_seat_budget_exhaustions',
  'failed_seat_budget_violations',
] as const;
export const CARD_HEADER = [
  'ruleset',
  'card',
  'drawn',
  'held',
  'opportunity_decisions',
  'exclusive_opportunity_decisions',
  'played',
  'exclusive',
  'generic',
  'converted',
  'discarded',
  'unused_at_finish',
  'hp_damage',
  'kills',
  'immediate_wins',
] as const;
export const DRAW_HEADER = [
  'ruleset',
  'kind',
  'key',
  'completed',
  'draws',
  'draw_rate',
  'draw_rate_ci_low',
  'draw_rate_ci_high',
  'count',
] as const;

export function matchupCsv(s: ExperimentSummary): string {
  return csv(
    MATCHUP_HEADER,
    s.rulesets.flatMap((r) =>
      r.matchupMatrix.map((m) => [
        m.rulesetId,
        m.cellKey,
        m.mirror,
        m.a.formation,
        m.a.strategyProfile,
        m.b.formation,
        m.b.strategyProfile,
        m.attempted,
        m.completed,
        m.failed,
        m.aVsB?.wins ?? null,
        m.aVsB?.losses ?? null,
        m.draws,
        m.aVsB?.decisiveWinRate ?? null,
        lo(m.aVsB?.decisiveWinRateCI ?? null),
        hi(m.aVsB?.decisiveWinRateCI ?? null),
        m.aVsB?.matchScoreRate ?? null,
        m.drawRate,
        lo(m.drawRateCI),
        hi(m.drawRateCI),
        m.firstPlayerDecisiveWinRate,
        m.seat0DecisiveWinRate,
        m.averageTurns,
      ]),
    ),
  );
}

export function sideCsv(s: ExperimentSummary, kind: 'formations' | 'strategies'): string {
  return csv(
    SIDE_HEADER,
    s.rulesets.flatMap((r) =>
      r[kind].map((f) => [
        r.rulesetId,
        f.id,
        f.matches,
        f.wins,
        f.losses,
        f.draws,
        f.decisiveWinRate,
        lo(f.decisiveWinRateCI),
        hi(f.decisiveWinRateCI),
        f.matchScoreRate,
        f.drawRate,
        lo(f.drawRateCI),
        hi(f.drawRateCI),
        f.kingKillWins,
        f.baseCaptureWins,
        f.competitiveAverageTurns,
        f.mirrorMatchesExcluded,
        f.behaviorMatchCount,
        f.behaviorSeatSampleCount,
        f.apUtilization,
        f.cardsPlayed,
        f.budgetExhaustions,
        f.budgetViolations,
        f.maxGeneratedCandidates,
        f.failedMatchCount,
        f.failedSeatBudgetExhaustions,
        f.failedSeatBudgetViolations,
      ]),
    ),
  );
}

export function cardCsv(s: ExperimentSummary): string {
  return csv(
    CARD_HEADER,
    s.rulesets.flatMap((r) =>
      Object.entries(r.cardUsage).map(([id, c]) => [
        r.rulesetId,
        id,
        c['drawn'],
        c['held'],
        c['opportunityDecisions'],
        c['exclusiveOpportunityDecisions'],
        c['played'],
        c['exclusive'],
        c['generic'],
        c['converted'],
        c['discarded'],
        c['unusedAtFinish'],
        c['hpDamage'],
        c['kills'],
        c['immediateWins'],
      ]),
    ),
  );
}

export function drawCsv(s: ExperimentSummary): string {
  const rows: unknown[][] = [];
  for (const r of s.rulesets) {
    const d = r.drawDiagnostics;
    for (const [k, n] of Object.entries(d.drawReasons))
      rows.push([r.rulesetId, 'draw_reason', k, d.completed, d.draws, null, null, null, n]);
    for (const [k, n] of Object.entries(d.signals))
      rows.push([r.rulesetId, 'signal', k, d.completed, d.draws, null, null, null, n]);
    for (const [k, n] of Object.entries(d.drawCauses))
      rows.push([r.rulesetId, 'cause', k, d.completed, d.draws, null, null, null, n]);
    for (const p of d.byFormationPair)
      rows.push([
        r.rulesetId,
        'formation_pair',
        p.pair,
        p.completed,
        p.draws,
        p.drawRate,
        lo(p.drawRateCI),
        hi(p.drawRateCI),
        null,
      ]);
    for (const p of d.byStrategyPair)
      rows.push([
        r.rulesetId,
        'strategy_pair',
        p.pair,
        p.completed,
        p.draws,
        p.drawRate,
        lo(p.drawRateCI),
        hi(p.drawRateCI),
        null,
      ]);
  }
  return csv(DRAW_HEADER, rows);
}

const pct = (v: number | null | undefined) =>
  v === null || v === undefined ? '—' : `${(100 * v).toFixed(1)}%`;
const ci = (i: Interval | null | undefined) =>
  i === null || i === undefined ? '—' : `[${pct(i.low)}, ${pct(i.high)}]`;
const num = (v: number | null | undefined, d = 2) =>
  v === null || v === undefined ? '—' : Number.isInteger(v) ? String(v) : v.toFixed(d);
const table = (header: readonly string[], rows: readonly (readonly string[])[]) =>
  [
    `| ${header.join(' | ')} |`,
    `|${header.map((_, i) => (i === 0 ? '---' : '---:')).join('|')}|`,
    ...rows.map((r) => `| ${r.join(' | ')} |`),
  ].join('\n');

/** Human-readable summary. `banner` is printed at the top (e.g. the pilot disclaimer). */
export function summaryMarkdown(
  s: ExperimentSummary,
  manifest: ExperimentManifest,
  title: string,
  banner: string | null,
): string {
  const L: string[] = [`# ${title}`, ''];
  if (banner !== null) L.push(`> **${banner}.**`, '');
  L.push(
    `- Experiment \`${s.experimentId}\`; manifest \`${s.manifestHash.slice(0, 16)}…\`; config \`${s.configHash.slice(0, 16)}…\``,
    `- Engine ${s.versions.engine}, random v${s.versions.engineRandom}, AI policy ${s.versions.aiPolicy}; rulesets ${s.versions.rulesets.map((r) => `${r.id} (\`${r.hash.slice(0, 12)}…\`)`).join(', ')}`,
    `- Cases: ${s.subset.attemptedCases} attempted of ${s.subset.manifestCases} (${s.subset.notAttemptedCases} not attempted)${s.subset.isSubset ? ' — **SUBSET of the manifest**' : ''}`,
    `- Search budget: ${s.budget.checkedDecisions} decisions checked, ${s.budget.exhaustions} exhaustions (normal), **${s.budget.violations} violations**; max generated ${s.budget.maxObservedWork.generated}, max dry-runs ${s.budget.maxObservedWork.dryRuns}. Completed matches: ${s.budget.completedMatches.exhaustions} exhaustions / ${s.budget.completedMatches.violations} violations; failed matches (reported separately): ${s.budget.failedMatches.exhaustions} / ${s.budget.failedMatches.violations}`,
    '',
    `**Definitions.** Decisive Win Rate = W / (W + L). Match Score Rate = (W + 0.5·D) / Completed. Draw Rate = D / Completed. 95 % Wilson intervals. ${s.sampleUnit}`,
    '',
    `**Sample scopes.** Competitive: ${s.sampleScopes.competitive} Behavioural: ${s.sampleScopes.behavioral} Failed: ${s.sampleScopes.failed}`,
    '',
  );
  for (const r of s.rulesets) {
    const o = r.overall;
    L.push(`## Ruleset ${r.rulesetId}`, '');
    L.push(
      table(
        ['Metric', 'Value'],
        [
          [
            'Attempted / Completed / Failed / Not attempted',
            `${o.attempted} / ${o.completed} / ${o.failed} / ${o.notAttempted}`,
          ],
          ['Completion rate', pct(o.completionRate)],
          ['Decisive / Draws', `${o.decisiveMatches} / ${o.draws}`],
          ['Draw rate (95 % CI)', `${pct(o.drawRate)} ${ci(o.drawRateCI)}`],
          [
            'First-player decisive win rate (CI)',
            `${pct(o.firstPlayer.decisiveWinRate)} ${ci(o.firstPlayer.decisiveWinRateCI)}`,
          ],
          [
            'Seat 0 decisive win rate (CI)',
            `${pct(o.seat0.decisiveWinRate)} ${ci(o.seat0.decisiveWinRateCI)}`,
          ],
          [
            'Turns mean / median / P95',
            `${num(o.turns.mean)} / ${num(o.turns.median)} / ${num(o.turns.p95)}`,
          ],
          [
            'AP utilization (AP conserved)',
            `${pct(o.ap.utilization)} (${o.ap.conserved ? 'yes' : 'NO'})`,
          ],
          [
            'First HP damage turn mean / median (no damage)',
            `${num(o.firstHpDamageTurn.mean)} / ${num(o.firstHpDamageTurn.median)} (${o.firstHpDamageTurn.matchesWithoutDamage})`,
          ],
          [
            'Result reasons',
            Object.entries(o.resultReasons)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ') || '—',
          ],
          [
            'Failure statuses',
            Object.entries(o.statusCounts)
              .filter(([k]) => k !== 'COMPLETED')
              .map(([k, v]) => `${k} ${v}`)
              .join(', ') || 'none',
          ],
        ],
      ),
      '',
    );
    const sides = (name: string, list: typeof r.formations) => {
      L.push(`### ${name} (competitive scope: mirror matches excluded from W / L / D)`, '');
      L.push(
        table(
          [
            'Id',
            'Competitive matches',
            'W',
            'L',
            'D',
            'Decisive win rate (CI)',
            'Match score rate',
            'Draw rate',
            'KK / BC wins',
            'Avg turns (competitive)',
            'AP util (behavioural sample)',
            'Mirrors excluded',
          ],
          list.map((f) => [
            f.id,
            String(f.matches),
            String(f.wins),
            String(f.losses),
            String(f.draws),
            `${pct(f.decisiveWinRate)} ${ci(f.decisiveWinRateCI)}`,
            pct(f.matchScoreRate),
            pct(f.drawRate),
            `${f.kingKillWins} / ${f.baseCaptureWins}`,
            num(f.competitiveAverageTurns),
            `${pct(f.apUtilization)} (${f.behaviorSeatSampleCount} seats / ${f.behaviorMatchCount} games)`,
            String(f.mirrorMatchesExcluded),
          ]),
        ),
        '',
      );
    };
    if (r.formations.length > 1) sides('Formations', r.formations);
    if (r.strategies.length > 1) sides('Strategy profiles', r.strategies);
    L.push(
      '### Matchup matrix (one row per unordered pair; mirrors show seat / first-player figures only)',
      '',
    );
    L.push(
      table(
        [
          'A',
          'B',
          'n',
          'A W-L-D',
          'A decisive win rate (CI)',
          'Draw rate (CI)',
          '1st-player dec. WR',
          'Avg turns',
        ],
        r.matchupMatrix.map((m) => [
          `${m.a.formation}/${m.a.strategyProfile}`,
          `${m.b.formation}/${m.b.strategyProfile}${m.mirror ? ' (mirror)' : ''}`,
          `${m.completed}${m.failed > 0 ? ` (+${m.failed} failed)` : ''}`,
          m.aVsB === null ? `— (${m.draws} D)` : `${m.aVsB.wins}-${m.aVsB.losses}-${m.draws}`,
          m.aVsB === null ? '—' : `${pct(m.aVsB.decisiveWinRate)} ${ci(m.aVsB.decisiveWinRateCI)}`,
          `${pct(m.drawRate)} ${ci(m.drawRateCI)}`,
          pct(m.firstPlayerDecisiveWinRate),
          num(m.averageTurns),
        ]),
      ),
      '',
    );
    const d = r.drawDiagnostics;
    L.push('### Draw diagnostics', '', d.note, '');
    L.push(
      table(
        ['Item', 'Value'],
        [
          ['Draws / completed', `${d.draws} / ${d.completed} (${pct(d.drawRate)})`],
          [
            'Draw reasons',
            Object.entries(d.drawReasons)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ') || '—',
          ],
          [
            'AP utilization in draws / decisive',
            `${pct(d.apUtilizationInDraws)} / ${pct(d.apUtilizationInDecisive)}`,
          ],
          [
            'Signals (non-exclusive)',
            Object.entries(d.signals)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ') || '—',
          ],
          [
            'Classification',
            Object.entries(d.drawCauses)
              .map(([k, v]) => `${k} ${v}`)
              .join(', ') || '—',
          ],
        ],
      ),
      '',
    );
    L.push(
      '### Card usage (both seats; opportunity unit = decision × card instance with ≥ 1 legal play)',
      '',
    );
    L.push(
      table(
        [
          'Card',
          'Drawn',
          'Played (excl / gen)',
          'Converted',
          'Discarded',
          'Excl. opportunities',
          'HP dmg',
          'Kills',
          'Imm. wins',
        ],
        Object.entries(r.cardUsage).map(([id, c]) => [
          id,
          String(c['drawn']),
          `${c['played']} (${c['exclusive']} / ${c['generic']})`,
          String(c['converted']),
          String(c['discarded']),
          String(c['exclusiveOpportunityDecisions']),
          String(c['hpDamage']),
          String(c['kills']),
          String(c['immediateWins']),
        ]),
      ),
      '',
    );
  }
  if (s.rulesets.length > 1) {
    L.push('## Ruleset comparison (CRN-paired: same seeds per slot; do not pool)', '');
    L.push(
      table(
        ['Ruleset', 'Completed', 'Draw rate (CI)', '1st-player dec. WR', 'Avg turns', 'AP util'],
        s.rulesets.map((r) => [
          r.rulesetId,
          String(r.overall.completed),
          `${pct(r.overall.drawRate)} ${ci(r.overall.drawRateCI)}`,
          pct(r.overall.firstPlayer.decisiveWinRate),
          num(r.overall.turns.mean),
          pct(r.overall.ap.utilization),
        ]),
      ),
      '',
    );
  }
  L.push('## Failures', '');
  if (s.failures.length === 0) L.push('None.', '');
  else
    L.push(
      table(
        ['Case', 'Status', 'Reason'],
        s.failures.map((f) => [f.caseId, f.status, f.reason ?? '—']),
      ),
      '',
    );
  L.push(
    `_Manifest: ${manifest.summary.totalCases} cases, ${manifest.summary.uniqueInputKeys} unique inputs, ${manifest.summary.duplicateCases} duplicates, ${manifest.summary.mirrorCases} mirror cases; first seat 0/1 = ${manifest.summary.firstSeat.seat0}/${manifest.summary.firstSeat.seat1}._`,
    '',
  );
  return L.join('\n');
}
