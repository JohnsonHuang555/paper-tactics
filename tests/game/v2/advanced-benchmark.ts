/**
 * V2-C.1 enumeration benchmark (not a test, not an AI simulation):
 *   npx tsx tests/game/v2/advanced-benchmark.ts            (mobile 7-vs-7 board)
 *   npx tsx tests/game/v2/advanced-benchmark.ts --melee    (every unit in contact)
 * 7-vs-7 board, seat 0 with 10 AP. For each card: complete listing (prefix-driven DFS for the
 * sequence cards) and the lazy first-step query used by the UI.
 */
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { legalPlaysOfCardV2, type LegalQueryStatsV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { R, advScene, unit } from './helpers';

const board = [
  unit('K0', 0, 'KING', 3, 0),
  unit('I0', 0, 'INFANTRY', 2, 2),
  unit('I2', 0, 'INFANTRY', 4, 2),
  unit('A0', 0, 'ARCHER', 1, 1),
  unit('A2', 0, 'ARCHER', 5, 1),
  unit('C0', 0, 'CAVALRY', 0, 3),
  unit('C2', 0, 'CAVALRY', 6, 3),
  unit('K1', 1, 'KING', 3, 6),
  unit('I1', 1, 'INFANTRY', 2, 3),
  unit('I3', 1, 'INFANTRY', 4, 4),
  unit('A1', 1, 'ARCHER', 1, 5),
  unit('A3', 1, 'ARCHER', 5, 5),
  unit('C1', 1, 'CAVALRY', 3, 3, 1),
  unit('C3', 1, 'CAVALRY', 6, 5),
];
const HAND: CardIdV2[] = [
  'FULL_ADVANCE',
  'DECISIVE_BATTLE',
  'FORCED_MARCH',
  'ARROW_VOLLEY',
  'MARCH',
  'REPOSITION',
  'CAVALRY_CHARGE',
  'SWEEP',
];
// a melee-heavy board (every own unit in contact) stresses the attack sequences
const melee = [
  unit('K0', 0, 'KING', 3, 2),
  unit('I0', 0, 'INFANTRY', 2, 3),
  unit('I2', 0, 'INFANTRY', 4, 3),
  unit('A0', 0, 'ARCHER', 1, 1),
  unit('A2', 0, 'ARCHER', 5, 1),
  unit('C0', 0, 'CAVALRY', 1, 4),
  unit('C2', 0, 'CAVALRY', 5, 4),
  unit('K1', 1, 'KING', 3, 6),
  unit('I1', 1, 'INFANTRY', 3, 3),
  unit('I3', 1, 'INFANTRY', 2, 4),
  unit('A1', 1, 'ARCHER', 4, 4),
  unit('A3', 1, 'ARCHER', 1, 5),
  unit('C1', 1, 'CAVALRY', 5, 5),
  unit('C3', 1, 'CAVALRY', 0, 4),
];
const BOARD = process.argv.includes('--melee') ? melee : board;
const s: GameStateV2 = advScene(BOARD, HAND);
const empty = (): LegalQueryStatsV2 => ({
  candidates: 0,
  resolverCalls: 0,
  precheckCalls: 0,
  stepCalls: 0,
});
const time = (f: () => void, n: number): number => {
  f();
  const t0 = performance.now();
  for (let i = 0; i < n; i += 1) f();
  return (performance.now() - t0) / n;
};

console.log(
  '| 卡牌 | 合法宣告 | 候選 | Resolver | 步驟套用 | 完整列舉 ms | 首步查詢 ms | 首步查詢步驟套用 |',
);
console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
let total = 0;
let totalQ = 0;
for (const card of s.players[0].hand) {
  const st = empty();
  const plays = legalPlaysOfCardV2(s, R, 0, card, st);
  const heavy = plays.length > 5000;
  const ms = time(() => legalPlaysOfCardV2(s, R, 0, card), heavy ? 3 : 20);
  const qs = empty();
  nextChoicesV2(s, R, { seat: 0, cardInstanceId: card.id, partial: [] }, qs);
  const q = time(() => nextChoicesV2(s, R, { seat: 0, cardInstanceId: card.id, partial: [] }), 20);
  total += ms;
  totalQ += q;
  console.log(
    `| ${card.definitionId} | ${plays.length} | ${st.candidates} | ${st.resolverCalls} | ${st.stepCalls} | ${ms.toFixed(2)} | ${q.toFixed(2)} | ${qs.stepCalls} |`,
  );
}
console.log(`| 整副手牌（8 張） | | | | | ${total.toFixed(2)} | ${totalQ.toFixed(2)} | |`);
