/**
 * V2-C.2 enumeration benchmark (not a test, not an AI simulation):
 *   npx tsx tests/game/v2/defense-benchmark.ts
 * Melee-heavy 7-vs-7 board, seat 0 with 10 AP, run twice: without VALOR and with VALOR on three
 * attackers — the status system must not change the query cost class.
 */
import type { CardIdV2 } from '../../../src/game/v2/config/card-ids';
import type { GameStateV2 } from '../../../src/game/v2/domain/state';
import { legalPlaysOfCardV2, type LegalQueryStatsV2 } from '../../../src/game/v2/legal/enumerate';
import { nextChoicesV2 } from '../../../src/game/v2/legal/next-choices';
import { R, defScene, unit } from './helpers';

const board = [
  unit('K0', 0, 'KING', 3, 2),
  unit('I0', 0, 'INFANTRY', 2, 3),
  unit('I2', 0, 'INFANTRY', 4, 3, 2),
  unit('A0', 0, 'ARCHER', 1, 1),
  unit('A2', 0, 'ARCHER', 5, 1),
  unit('C0', 0, 'CAVALRY', 1, 4, 1),
  unit('C2', 0, 'CAVALRY', 5, 4),
  unit('K1', 1, 'KING', 3, 6),
  unit('I1', 1, 'INFANTRY', 3, 3),
  unit('I3', 1, 'INFANTRY', 2, 4),
  unit('A1', 1, 'ARCHER', 4, 4),
  unit('A3', 1, 'ARCHER', 1, 5),
  unit('C1', 1, 'CAVALRY', 5, 5),
  unit('C3', 1, 'CAVALRY', 0, 4),
];
const HAND: CardIdV2[] = [
  'HIT_AND_RUN',
  'CHAIN_ATTACK',
  'DECISIVE_BATTLE',
  'ARROW_VOLLEY',
  'VALOR',
  'RESCUE',
  'IRON_WALL',
  'STRONGHOLD',
];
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

for (const valor of [[], ['I0', 'C0', 'A0']]) {
  const base = defScene(board, HAND);
  const s: GameStateV2 = {
    ...base,
    statuses: valor.map((unitId) => ({
      kind: 'VALOR',
      unitId,
      seat: 0,
      grantedOnTurn: base.turn.turnNumber,
    })),
  };
  console.log(`\n### 奮勇：${valor.length === 0 ? '無' : valor.join('、')}`);
  console.log(
    '| 卡牌 | 合法宣告 | 候選 | Resolver | 步驟套用 | 完整列舉 ms | 首步查詢 ms | 首步查詢步驟套用 |',
  );
  console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
  let total = 0;
  let totalQ = 0;
  for (const card of s.players[0].hand) {
    const st = empty();
    const plays = legalPlaysOfCardV2(s, R, 0, card, st);
    const ms = time(() => legalPlaysOfCardV2(s, R, 0, card), 20);
    const qs = empty();
    nextChoicesV2(s, R, { seat: 0, cardInstanceId: card.id, partial: [] }, qs);
    const q = time(
      () => nextChoicesV2(s, R, { seat: 0, cardInstanceId: card.id, partial: [] }),
      20,
    );
    total += ms;
    totalQ += q;
    console.log(
      `| ${card.definitionId} | ${plays.length} | ${st.candidates} | ${st.resolverCalls} | ${st.stepCalls} | ${ms.toFixed(2)} | ${q.toFixed(2)} | ${qs.stepCalls} |`,
    );
  }
  console.log(`| 整副手牌（8 張） | | | | | ${total.toFixed(2)} | ${totalQ.toFixed(2)} | |`);
}
