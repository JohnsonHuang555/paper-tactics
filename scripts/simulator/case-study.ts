/**
 * Case study of individual manifest cases (Phase 1D.3a historical draw
 * analysis). Re-runs each case EXACTLY as the experiment did (same manifest,
 * seeds, seats, strategy configs) with the seats' AI diagnostics raised to
 * DETAILED — diagnostics never change decisions (tested), and the result
 * digest is compared with the stored result to prove the re-run is the same
 * game. Records, per battle decision, what the AI itself reported: reason,
 * END_TURN reason / margin, selected score and its top-5 root candidates.
 * Nothing here is inferred about "intent": only reported scores are used.
 *
 *   npx tsx scripts/simulator/case-study.ts --config <cfg.json> --cases 3,17,40 [--stored <results.partial.jsonl>] [--out <file.json>]
 */
import { readFileSync } from 'node:fs';
import type { AgentContext } from '../../src/game/ai/agent-context';
import { batchContext, matchConfigForCase } from '../../src/game/simulator/batch';
import { runHeadlessMatch } from '../../src/game/simulator/match-runner';
import type { MatchState } from '../../src/game/domain/match';
import { positionKey } from '../../src/game/domain/position';
import { loadExperiment } from './batch-runner';
import { writeJson } from './io';

interface DecisionRow {
  readonly turn: number;
  readonly seat: 0 | 1;
  readonly ap: number;
  readonly noProgress: number;
  readonly action: string;
  readonly type: string;
  readonly reason: string;
  readonly endTurnReason: string | null;
  readonly endTurnMargin: number | null;
  readonly score: number;
  readonly top: readonly { readonly action: string; readonly score: number }[];
  readonly legalAttack: boolean;
  readonly volleyExclusiveLegal: boolean;
  readonly reversal: boolean;
  readonly cardId: string | null;
}

export function studyCase(raw: unknown, index: number, storedDigest: string | null) {
  const { parsed, manifest } = loadExperiment({ config: raw });
  const ctx = batchContext(parsed, manifest);
  const c = manifest.cases[index];
  if (c === undefined) throw new Error(`no case ${index}`);
  const base = matchConfigForCase(ctx, c, false);
  const rules = parsed.rulesets.find((r) => r.id === c.rulesetId)?.rules;
  if (rules === undefined) throw new Error('ruleset');
  const cfg = {
    ...base,
    seats: [
      {
        ...base.seats[0],
        strategyConfig: { ...base.seats[0].strategyConfig, diagnostics: 'DETAILED' as const },
      },
      {
        ...base.seats[1],
        strategyConfig: { ...base.seats[1].strategyConfig, diagnostics: 'DETAILED' as const },
      },
    ] as const,
  };
  const rows: DecisionRow[] = [];
  let lastUnits: string[] = [];
  const lastFrom = new Map<string, string>();
  const observe = (
    seat: 0 | 1,
    st: MatchState,
    context: AgentContext,
    d: Parameters<NonNullable<Parameters<typeof runHeadlessMatch>[2]>['observeDecision'] & {}>[3],
  ) => {
    if (st.kind !== 'BATTLE' || !d.ok) return;
    const b = st.battle;
    lastUnits = b.units
      .map(
        (u) =>
          `${u.owner}:${u.type}@${u.position.x},${u.position.y}:${u.hp}${u.shield > 0 ? `+${u.shield}` : ''}`,
      )
      .sort();
    if (b.turn.phase !== 'ACTION') return;
    const a = d.action;
    let reversal = false;
    let cardId: string | null = null;
    if (a.type === 'BASIC_MOVE') {
      const u = b.units.find((x) => x.id === a.unitId);
      if (u !== undefined) {
        reversal = lastFrom.get(a.unitId) === positionKey(a.destination);
        lastFrom.set(a.unitId, positionKey(u.position));
      }
    }
    if (a.type === 'PLAY_CARD' || a.type === 'TACTICAL_CONVERSION')
      cardId = b.players[seat].hand.find((x) => x.id === a.cardInstanceId)?.definitionId ?? null;
    const volleyIds = new Set(
      b.players[seat].hand.filter((x) => x.definitionId === 'ARROW_VOLLEY').map((x) => x.id),
    );
    const diag = d.diagnostics;
    rows.push({
      turn: b.turn.turnNumber,
      seat,
      ap: b.turn.actionPoints,
      noProgress: b.noProgressTurnCount,
      action: diag?.topCandidates?.[0]?.action ?? a.type,
      type: a.type,
      reason: diag?.reason ?? '',
      endTurnReason: diag?.endTurnReason ?? null,
      endTurnMargin: diag?.endTurnMargin ?? null,
      score: diag?.selectedActionScore ?? 0,
      top: diag?.topCandidates ?? [],
      legalAttack: context.legalActions.some((x) => x.type === 'BASIC_ATTACK'),
      volleyExclusiveLegal: context.legalActions.some(
        (x) => x.type === 'PLAY_CARD' && x.mode === 'EXCLUSIVE' && volleyIds.has(x.cardInstanceId),
      ),
      reversal,
      cardId,
    });
  };
  const out = runHeadlessMatch(cfg, rules, {
    observeDecision: observe,
  });
  const r = out.result;
  const battle = rows;
  const endTurns = battle.filter((x) => x.type === 'END_TURN');
  const reasons: Record<string, number> = {};
  for (const e of endTurns)
    reasons[e.endTurnReason ?? '?'] = (reasons[e.endTurnReason ?? '?'] ?? 0) + 1;
  const reversals = battle.filter((x) => x.reversal);
  const gapToEndTurn = reversals
    .map((x) => {
      const et = x.top.find((t) => t.action.includes('"type":"END_TURN"'));
      return et === undefined ? null : x.score - et.score;
    })
    .filter((g): g is number => g !== null);
  const volleyLegal = battle.filter((x) => x.volleyExclusiveLegal);
  const volleyConverted = volleyLegal.filter(
    (x) => x.type === 'TACTICAL_CONVERSION' && x.cardId === 'ARROW_VOLLEY',
  );
  const volleyPlayed = volleyLegal.filter(
    (x) => x.type === 'PLAY_CARD' && x.cardId === 'ARROW_VOLLEY',
  );
  // the last stretch of turns without progress (draw anatomy)
  const npStart = (() => {
    let start: number | null = null;
    for (const x of battle) {
      if (x.noProgress === 0) start = null;
      else start ??= x.turn - x.noProgress;
    }
    return start;
  })();
  return {
    caseId: c.caseId,
    index,
    matchSeed: c.matchSeed,
    agentSeeds: [c.seats[0].agentSeed, c.seats[1].agentSeed],
    formations: [c.seats[0].formation, c.seats[1].formation],
    profiles: [c.seats[0].strategyProfile, c.seats[1].strategyProfile],
    firstSeat: r.firstSeat,
    status: r.status,
    result: r.result,
    playerTurns: r.playerTurns,
    digest: r.digest,
    sameAsStored: storedDigest === null ? null : storedDigest === r.digest,
    firstHpDamageTurn: r.report?.totals.firstHpDamageTurn ?? null,
    firstUnitKillTurn: r.report?.totals.firstUnitKillTurn ?? null,
    firstKingDamageTurn: r.report?.totals.firstKingDamageTurn ?? null,
    hpDamage: r.report?.totals.hpDamage ?? null,
    drawSignals: r.report?.drawSignals ?? [],
    drawCause: r.report?.drawCause ?? null,
    repetition: r.report?.repetition ?? null,
    lastNoProgressRunStartTurn: npStart,
    /** Board at the last observed decision (the final position minus its last action). */
    lastBoard: lastUnits,
    legalAttackDecisionsInLastRun:
      npStart === null ? null : battle.filter((x) => x.turn >= npStart && x.legalAttack).length,
    decisionsInLastRun: npStart === null ? null : battle.filter((x) => x.turn >= npStart).length,
    battleDecisions: battle.length,
    decisionsWithLegalAttack: battle.filter((x) => x.legalAttack).length,
    attacksWhenLegal: battle.filter(
      (x) => x.legalAttack && (x.type === 'BASIC_ATTACK' || x.type === 'PLAY_CARD'),
    ).length,
    endTurns: endTurns.length,
    endTurnReasons: reasons,
    apForfeitedAtEndTurn: endTurns.reduce((s, x) => s + x.ap, 0),
    fullApEndTurns: endTurns.filter((x) => x.ap === rules.turn.actionPoints).length,
    moves: battle.filter((x) => x.type === 'BASIC_MOVE').length,
    reversalMoves: reversals.length,
    reversalVsEndTurnScoreGap: {
      withEndTurnInTop5: gapToEndTurn.length,
      median:
        gapToEndTurn.length === 0
          ? null
          : [...gapToEndTurn].sort((a, b) => a - b)[Math.floor(gapToEndTurn.length / 2)],
      max: gapToEndTurn.length === 0 ? null : Math.max(...gapToEndTurn),
    },
    volley: {
      exclusiveLegalDecisions: volleyLegal.length,
      playedThen: volleyPlayed.length,
      convertedThen: volleyConverted.length,
    },
    decisions: battle,
  };
}

function main(): void {
  const args = process.argv.slice(2);
  const get = (k: string) => {
    const i = args.indexOf(`--${k}`);
    return i < 0 ? undefined : args[i + 1];
  };
  const raw = JSON.parse(readFileSync(get('config') ?? '', 'utf8')) as unknown;
  const stored = new Map<number, string>();
  const sp = get('stored');
  if (sp !== undefined)
    for (const l of readFileSync(sp, 'utf8').trim().split('\n')) {
      const x = JSON.parse(l) as { index: number; result: { digest: string } };
      stored.set(x.index, x.result.digest);
    }
  const cases = (get('cases') ?? '')
    .split(',')
    .filter((x) => x !== '')
    .map(Number);
  const studies = cases.map((i) => studyCase(raw, i, stored.get(i) ?? null));
  const o = get('out');
  if (o !== undefined) writeJson(o, studies);
  for (const s of studies) {
    const { decisions: _d, ...head } = s;
    void _d;
    process.stdout.write(`${JSON.stringify(head)}\n`);
  }
}

if (process.argv[1]?.endsWith('case-study.ts') === true) main();
