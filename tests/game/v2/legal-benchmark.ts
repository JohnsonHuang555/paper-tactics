/**
 * V2-B.1 F07 benchmark (not a test, not an AI simulation):
 *   npx tsx tests/game/v2/legal-benchmark.ts
 * Compares the brute-force candidate set with the pruned enumeration on a 7-vs-7 board.
 */
import { getCardDefinitionV2 } from '../../../src/game/v2/cards/registry';
import { legalPlaysOfCardV2, type LegalQueryStatsV2 } from '../../../src/game/v2/legal/enumerate';
import { R, bruteForce, sevenVsSeven } from './helpers';

const s = sevenVsSeven();
const time = (f: () => void, n = 20): number => {
  const t0 = performance.now();
  for (let i = 0; i < n; i += 1) f();
  return (performance.now() - t0) / n;
};
console.log(
  '| 卡牌 | 合法宣告 | 暴力候選 / Resolver | 修剪後候選 | Resolver | 前置檢查 | 暴力 ms | 修剪後 ms |',
);
console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
let tb = 0;
let tp = 0;
for (const card of s.players[0].hand) {
  const one = { ...s, players: [{ ...s.players[0], hand: [card] }, s.players[1]] as const };
  const ref = bruteForce(one, 0);
  const stats: LegalQueryStatsV2 = {
    candidates: 0,
    resolverCalls: 0,
    precheckCalls: 0,
    stepCalls: 0,
  };
  const plays = legalPlaysOfCardV2(s, R, 0, card, stats);
  const b = time(() => bruteForce(one, 0));
  const p = time(() => legalPlaysOfCardV2(s, R, 0, card));
  tb += b;
  tp += p;
  const def = getCardDefinitionV2(card.definitionId);
  console.log(
    `| ${card.definitionId}${def?.preview === 'HIDDEN' ? '（隱藏資訊）' : ''} | ${plays.length} | ${ref.calls} | ${stats.candidates} | ${stats.resolverCalls} | ${stats.precheckCalls} | ${b.toFixed(2)} | ${p.toFixed(2)} |`,
  );
}
console.log(`| 整副手牌（8 張） | | | | | | ${tb.toFixed(2)} | ${tp.toFixed(2)} |`);
