/**
 * Phase 1D.3a micro-benchmark (manual, not CI): one-ply decision time of the
 * baseline BALANCED (TURN_END_1D1A) vs the calibration profiles (TURN_END_1D3A)
 * on the SAME 240 real battle positions. Run: npx tsx tests/bench/calibration-eval.perf.ts
 */
import { applyMatchAction, createAgentContext, type MatchState } from '../../src/game';
import { createAgentRandomState } from '../../src/game/ai/agent-random';
import { createStrategyConfig } from '../../src/game/ai/ai-config';
import {
  CALIBRATION_PROFILES,
  type CalibrationProfileId,
} from '../../src/game/ai/calibration-profiles';
import { chooseAgentAction } from '../../src/game/ai/strategy';
import { RULES } from '../game/helpers';
import { realBattle } from '../game/ai/fixtures';

const states: MatchState[] = [];
for (const seed of [11, 12, 13, 14]) {
  let s = realBattle(seed, 'BALANCED', 'DEFENSIVE');
  for (let i = 0; i < 60 && s.kind === 'BATTLE'; i += 1) {
    states.push(s);
    const seat = s.battle.turn.activeSeat;
    const c = createAgentContext(s, RULES, seat);
    if (!c.ok) break;
    const cfg = createStrategyConfig({ strategyId: 'BALANCED' });
    if (!cfg.ok) break;
    const d = chooseAgentAction({
      context: c.context,
      rules: RULES,
      randomState: createAgentRandomState(i, seat),
      config: cfg.config,
    });
    if (!d.ok) break;
    const n = applyMatchAction(s, RULES, d.action);
    if (!n.ok) break;
    s = n.state;
  }
}
const ids: CalibrationProfileId[] = [
  'BASELINE_1D1B',
  'CANDIDATE_A',
  'CANDIDATE_B',
  'CANDIDATE_C',
  'ARCHER_PRESSURE',
];
const ctxs = states.flatMap((s) => {
  if (s.kind !== 'BATTLE') return [];
  const c = createAgentContext(s, RULES, s.battle.turn.activeSeat);
  return c.ok ? [{ c: c.context, seat: s.battle.turn.activeSeat }] : [];
});
for (const id of ids) {
  const cfg = createStrategyConfig({ ...CALIBRATION_PROFILES[id], diagnostics: 'SUMMARY' });
  if (!cfg.ok) throw new Error(id);
  const times: number[] = [];
  let evaluated = 0;
  for (let rep = 0; rep < 3; rep += 1)
    for (const { c, seat } of ctxs) {
      const t = performance.now();
      const d = chooseAgentAction({
        context: c,
        rules: RULES,
        randomState: createAgentRandomState(1, seat),
        config: cfg.config,
      });
      times.push(performance.now() - t);
      if (d.ok) evaluated += d.diagnostics?.evaluatedCandidateCount ?? 0;
    }
  times.sort((a, b) => a - b);
  const mean = times.reduce((a, b) => a + b, 0) / times.length;
  const perEval = (times.reduce((a, b) => a + b, 0) / Math.max(1, evaluated)) * 1000;
  process.stdout.write(
    `${id.padEnd(16)} decisions ${times.length} mean ${mean.toFixed(2)} ms median ${times[Math.floor(times.length / 2)]?.toFixed(2)} ms p95 ${times[Math.floor(times.length * 0.95)]?.toFixed(2)} ms; ≈ ${perEval.toFixed(1)} µs per evaluated candidate\n`,
  );
}
