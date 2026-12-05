# AI Benchmark & Smoke Report — Phase 1D.1

> **Engineering Smoke Test — Not Balance Evidence.** 以下勝負分布只證明 AI 能完成合法對局，**不得**用來判定兵種強弱、先後手公平、AI 難度排名，或修改任何正式數值。
> 所有數字都是在下列環境的**實測**；§4 的模擬時間是**理論推估**，另外標示。

## 1. 環境
- Node.js v22.23.5，linux/x64，雲端開發容器：2 vCPU（Intel Xeon @ 2.30GHz，共享，時間有雜訊）。
- 單執行緒、無 worker。Benchmark：`npm run bench`（`tests/bench/ai-strategy.perf.ts`）；Smoke：`npm run smoke:ai`（`tests/smoke/ai-smoke.smoke.ts`，CI 也有獨立 job）。
- 時間只由外部測試工具量測，從不進入決策；所有決策計數（候選、節點、深度）是決定性的。

## 2. AI 決策 Benchmark（warm-up 3、samples 15）
`evaluated` = 被評分的候選數；`expanded` = Beam 展開的節點數；`depth` = 實際達到的決策深度；`exhausted` = 是否耗盡預算（每個情境是單一盤面，耗盡率 = 該列 yes / no）。

| scenario | strategy | legal | evaluated | expanded | depth | exhausted | mean ms | median ms | P95 ms | max ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 full battle start | RANDOM | 127 | 0 | 0 | 0 | no | 0.04 | 0.02 | 0.11 | 0.11 |
| 1 full battle start | AGGRESSIVE | 127 | 72 | 0 | 1 | no | 35.42 | 35.02 | 39.88 | 39.88 |
| 1 full battle start | DEFENSIVE | 127 | 72 | 0 | 1 | no | 33.12 | 33.16 | 34.36 | 34.36 |
| 1 full battle start | CAVALRY_RUSH | 127 | 72 | 0 | 1 | no | 38.37 | 36.12 | 54.72 | 54.72 |
| 1 full battle start | BALANCED | 127 | 72 | 0 | 1 | no | 34.70 | 34.30 | 38.47 | 38.47 |
| 1 full battle start | TACTICAL | 127 | 72 | 8 | 1 | no | 35.72 | 35.79 | 36.78 | 36.78 |
| 2 high-mobility cavalry | RANDOM | 151 | 0 | 0 | 0 | no | 0.04 | 0.03 | 0.09 | 0.09 |
| 2 high-mobility cavalry | AGGRESSIVE | 151 | 97 | 0 | 1 | no | 30.27 | 28.21 | 44.40 | 44.40 |
| 2 high-mobility cavalry | DEFENSIVE | 151 | 97 | 0 | 1 | no | 28.36 | 28.15 | 30.66 | 30.66 |
| 2 high-mobility cavalry | CAVALRY_RUSH | 151 | 97 | 0 | 1 | no | 28.19 | 28.14 | 30.01 | 30.01 |
| 2 high-mobility cavalry | BALANCED | 151 | 97 | 0 | 1 | no | 27.75 | 27.72 | 28.86 | 28.86 |
| 2 high-mobility cavalry | TACTICAL | 151 | 619 | 16 | 3 | no | 211.06 | 208.34 | 272.80 | 272.80 |
| 3 multi-archer focus fire | RANDOM | 695 | 0 | 0 | 0 | no | 0.05 | 0.04 | 0.07 | 0.07 |
| 3 multi-archer focus fire | AGGRESSIVE | 695 | 694 | 0 | 1 | no | 97.02 | 97.05 | 101.24 | 101.24 |
| 3 multi-archer focus fire | DEFENSIVE | 695 | 694 | 0 | 1 | no | 98.94 | 98.45 | 101.19 | 101.19 |
| 3 multi-archer focus fire | CAVALRY_RUSH | 695 | 694 | 0 | 1 | no | 106.85 | 101.33 | 143.47 | 143.47 |
| 3 multi-archer focus fire | BALANCED | 695 | 694 | 0 | 1 | no | 105.47 | 100.61 | 131.09 | 131.09 |
| 3 multi-archer focus fire | TACTICAL | 695 | 2048 | 3 | 2 | yes | 335.32 | 329.51 | 398.97 | 398.97 |
| 4 defensive crisis | RANDOM | 26 | 0 | 0 | 0 | no | 0.01 | 0.01 | 0.04 | 0.04 |
| 4 defensive crisis | AGGRESSIVE | 26 | 25 | 0 | 1 | no | 4.40 | 4.60 | 4.81 | 4.81 |
| 4 defensive crisis | DEFENSIVE | 26 | 25 | 0 | 1 | no | 4.23 | 4.06 | 4.86 | 4.86 |
| 4 defensive crisis | CAVALRY_RUSH | 26 | 25 | 0 | 1 | no | 4.20 | 3.98 | 4.72 | 4.72 |
| 4 defensive crisis | BALANCED | 26 | 25 | 0 | 1 | no | 4.27 | 3.97 | 5.20 | 5.20 |
| 4 defensive crisis | TACTICAL | 26 | 162 | 16 | 2 | no | 29.32 | 28.95 | 32.17 | 32.17 |
| 5 multi-unit move cards | RANDOM | 244 | 0 | 0 | 0 | no | 0.02 | 0.02 | 0.05 | 0.05 |
| 5 multi-unit move cards | AGGRESSIVE | 244 | 198 | 0 | 1 | no | 73.04 | 73.21 | 73.94 | 73.94 |
| 5 multi-unit move cards | DEFENSIVE | 244 | 198 | 0 | 1 | no | 72.98 | 73.04 | 74.08 | 74.08 |
| 5 multi-unit move cards | CAVALRY_RUSH | 244 | 198 | 0 | 1 | no | 77.32 | 80.29 | 83.81 | 83.81 |
| 5 multi-unit move cards | BALANCED | 244 | 198 | 0 | 1 | no | 69.91 | 68.25 | 89.97 | 89.97 |
| 5 multi-unit move cards | TACTICAL | 244 | 1326 | 16 | 2 | no | 522.33 | 476.91 | 776.94 | 776.94 |
| 6 volley + charge | RANDOM | 45 | 0 | 0 | 0 | no | 0.01 | 0.01 | 0.03 | 0.03 |
| 6 volley + charge | AGGRESSIVE | 45 | 44 | 0 | 1 | no | 16.82 | 16.82 | 21.93 | 21.93 |
| 6 volley + charge | DEFENSIVE | 45 | 44 | 0 | 1 | no | 14.19 | 14.22 | 14.53 | 14.53 |
| 6 volley + charge | CAVALRY_RUSH | 45 | 44 | 0 | 1 | no | 14.36 | 14.29 | 15.10 | 15.10 |
| 6 volley + charge | BALANCED | 45 | 44 | 0 | 1 | no | 14.48 | 14.37 | 15.07 | 15.07 |
| 6 volley + charge | TACTICAL | 45 | 292 | 16 | 3 | no | 108.74 | 111.74 | 117.81 | 117.81 |
| 7 AP 0 conversion | RANDOM | 4 | 0 | 0 | 0 | no | 0.01 | 0.01 | 0.01 | 0.01 |
| 7 AP 0 conversion | AGGRESSIVE | 4 | 3 | 0 | 1 | no | 1.29 | 1.27 | 1.68 | 1.68 |
| 7 AP 0 conversion | DEFENSIVE | 4 | 3 | 0 | 1 | no | 1.20 | 1.11 | 1.57 | 1.57 |
| 7 AP 0 conversion | CAVALRY_RUSH | 4 | 3 | 0 | 1 | no | 1.24 | 1.15 | 1.83 | 1.83 |
| 7 AP 0 conversion | BALANCED | 4 | 3 | 0 | 1 | no | 1.06 | 1.03 | 1.36 | 1.36 |
| 7 AP 0 conversion | TACTICAL | 4 | 3 | 0 | 1 | no | 1.05 | 1.00 | 1.47 | 1.47 |
| 8 DISCARD | RANDOM | 29 | 0 | 0 | 0 | no | 0.01 | 0.01 | 0.01 | 0.01 |
| 8 DISCARD | AGGRESSIVE | 29 | 0 | 0 | 0 | no | 0.19 | 0.04 | 2.28 | 2.28 |
| 8 DISCARD | DEFENSIVE | 29 | 0 | 0 | 0 | no | 0.03 | 0.03 | 0.06 | 0.06 |
| 8 DISCARD | CAVALRY_RUSH | 29 | 0 | 0 | 0 | no | 0.03 | 0.03 | 0.03 | 0.03 |
| 8 DISCARD | BALANCED | 29 | 0 | 0 | 0 | no | 0.03 | 0.03 | 0.05 | 0.05 |
| 8 DISCARD | TACTICAL | 29 | 0 | 0 | 0 | no | 0.06 | 0.04 | 0.39 | 0.39 |
| 9 high-branch midgame (8 cards) | RANDOM | 257 | 0 | 0 | 0 | no | 0.01 | 0.01 | 0.02 | 0.02 |
| 9 high-branch midgame (8 cards) | AGGRESSIVE | 257 | 256 | 0 | 1 | no | 84.51 | 83.65 | 92.60 | 92.60 |
| 9 high-branch midgame (8 cards) | DEFENSIVE | 257 | 256 | 0 | 1 | no | 83.64 | 83.00 | 95.83 | 95.83 |
| 9 high-branch midgame (8 cards) | CAVALRY_RUSH | 257 | 256 | 0 | 1 | no | 82.17 | 82.49 | 83.90 | 83.90 |
| 9 high-branch midgame (8 cards) | BALANCED | 257 | 256 | 0 | 1 | no | 84.35 | 84.03 | 90.99 | 90.99 |
| 9 high-branch midgame (8 cards) | TACTICAL | 257 | 2001 | 16 | 3 | no | 704.19 | 702.81 | 779.99 | 779.99 |
| 10 immediate win available | RANDOM | 53 | 0 | 0 | 0 | no | 0.05 | 0.01 | 0.65 | 0.65 |
| 10 immediate win available | AGGRESSIVE | 53 | 1 | 0 | 1 | no | 0.28 | 0.19 | 1.23 | 1.23 |
| 10 immediate win available | DEFENSIVE | 53 | 1 | 0 | 1 | no | 0.42 | 0.20 | 3.46 | 3.46 |
| 10 immediate win available | CAVALRY_RUSH | 53 | 1 | 0 | 1 | no | 0.22 | 0.19 | 0.67 | 0.67 |
| 10 immediate win available | BALANCED | 53 | 1 | 0 | 1 | no | 0.17 | 0.17 | 0.21 | 0.21 |
| 10 immediate win available | TACTICAL | 53 | 1 | 0 | 1 | no | 0.19 | 0.18 | 0.24 | 0.24 |

### 2.1 各階段耗時（median ms）
查詢（AgentContext 建立）、sandbox 建立（含一次 GameState 驗證）、正式執行選定行動（`applyMatchAction`，BALANCED 的選擇）分開量測；策略決策時間見上表（已包含 sandbox 內的模擬與評估）。

| scenario | context ms (median) | sandbox build ms (median) | formal execution of chosen action ms (median) |
|---|---:|---:|---:|
| 1 full battle start | 6.76 | 0.04 | 0.12 |
| 2 high-mobility cavalry | 4.95 | 0.02 | 0.06 |
| 3 multi-archer focus fire | 17.42 | 0.02 | 0.06 |
| 4 defensive crisis | 0.39 | 0.02 | 0.06 |
| 5 multi-unit move cards | 8.15 | 0.02 | 0.06 |
| 6 volley + charge | 2.43 | 0.02 | 0.06 |
| 7 AP 0 conversion | 0.04 | 0.03 | 0.09 |
| 8 DISCARD | 0.04 | 0.03 | 0.09 |
| 9 high-branch midgame (8 cards) | 9.54 | 0.02 | 0.06 |
| 10 immediate win available | 0.84 | 0.02 | 0.05 |

### 2.2 觀察
- 單步策略的成本 ≈ 候選數 × 一次評估（約 0.3~0.6 ms）；RANDOM 與 DISCARD 不評估盤面，< 0.3 ms。
- TACTICAL 在高分支盤面（數百個多棋子移動 / 攻擊宣告）0.3~0.8 s；情境 3（695 個合法行動）在深度 2 用完 2,048 個候選預算（`exhausted = yes`），回傳目前最佳計畫。
- 立即勝利情境：可能獲勝的候選先評分，第一個就是勝利 → 每個策略只評 1 個候選。
- 沒有任何決策執行完整 Match 交易；sandbox 只驗證一次狀態。
- **預算不是以時間設定**；若 1D.2 需要更快，先做增量評估與同一決策內的可達格快取（`AI_SEARCH_SPEC.md` §8），不是放寬資訊邊界。

## 3. Smoke Matches（固定 seed）
矩陣：6 種策略的 21 種配對（含鏡像）× 4 場 = 84 場：兩種座位順序 × 兩種先手（以 seed 控制），雙方都使用正式均衡陣（`FIXED_PRESET`）。另加 6 種極端陣容 × 2 場 = 12 場（`FIXED_COMPOSITION`，雙方座位各一次，策略輪替）。每場安全上限 2,000 次操作；超過即標記 `ENGINE_OR_AGENT_FAILURE`（不算和局）。

| 範圍 | 場數 | 完成 | 失敗 | 非法行動 | 非預期投降 | 超過上限 | KING_KILLED | BASE_CAPTURED | DRAW_NO_PROGRESS | DRAW_TURN_LIMIT | 平均玩家回合 | 平均決策數 | 平均搜尋節點 | 平均評分候選 | 預算耗盡 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| 84 場矩陣 | 84 | 84 | 0 | 0 | 0 | 0 | 36 | 10 | 34 | 4 | 33.4 | 105.4 | 111.8 | 5280 | 0 |
| 12 場極端陣容 | 12 | 12 | 0 | 0 | 0 | 0 | 7 | 3 | 2 | 0 | 21.8 | 75.3 | 112.2 | 4312 | 0 |
| 合計 | 96 | 96 | 0 | 0 | 0 | 0 | 43 | 13 | 36 | 4 | 32.0 | 101.6 | 111.8 | 5159 | 0 |

- 實測總耗時：210.6 s（96 場，單執行緒）。
- 卡牌使用（PLAY_CARD，全部 96 場）：ARROW_VOLLEY 8, ASSAULT 380, CAVALRY_CHARGE 196, FORTIFY 626, GALLOP 131, HEAVY_STRIKE 99, MARCH 107, MOBILIZE 112, PINCER 22, REPOSITION 213；十種卡牌都有被合法使用。戰術轉換 537 次、DISCARD 2443 次。
- 萬箭齊發的專屬效果只用了 8 次（大多被拿去戰術轉換）：這是目前暫定權重下的 AI 行為觀察，**不是**卡牌強弱結論。
- 同一 seed 重跑結果相同（`tests/game/ai/smoke.test.ts`、`ai-properties.test.ts` 驗證行動序列逐一相同）。

### 3.1 各配對結果（座位 0 策略 vs 座位 1 策略：座位 0 勝 / 座位 1 勝 / 和）
Engineering Smoke Test — Not Balance Evidence（每格只有 2~4 場）。

- RANDOM vs RANDOM: 0/0/4
- RANDOM vs AGGRESSIVE: 0/2/0
- AGGRESSIVE vs RANDOM: 2/0/0
- RANDOM vs DEFENSIVE: 0/2/0
- DEFENSIVE vs RANDOM: 2/0/0
- RANDOM vs CAVALRY_RUSH: 0/2/0
- CAVALRY_RUSH vs RANDOM: 2/0/0
- RANDOM vs BALANCED: 0/0/2
- BALANCED vs RANDOM: 2/0/0
- RANDOM vs TACTICAL: 0/2/0
- TACTICAL vs RANDOM: 2/0/0
- AGGRESSIVE vs AGGRESSIVE: 2/2/0
- AGGRESSIVE vs DEFENSIVE: 1/0/1
- DEFENSIVE vs AGGRESSIVE: 0/2/0
- AGGRESSIVE vs CAVALRY_RUSH: 1/0/1
- CAVALRY_RUSH vs AGGRESSIVE: 0/2/0
- AGGRESSIVE vs BALANCED: 1/1/0
- BALANCED vs AGGRESSIVE: 1/1/0
- AGGRESSIVE vs TACTICAL: 0/2/0
- TACTICAL vs AGGRESSIVE: 1/0/1
- DEFENSIVE vs DEFENSIVE: 0/0/4
- DEFENSIVE vs CAVALRY_RUSH: 0/0/2
- CAVALRY_RUSH vs DEFENSIVE: 0/0/2
- DEFENSIVE vs BALANCED: 0/0/2
- BALANCED vs DEFENSIVE: 0/1/1
- DEFENSIVE vs TACTICAL: 0/0/2
- TACTICAL vs DEFENSIVE: 2/0/0
- CAVALRY_RUSH vs CAVALRY_RUSH: 0/0/4
- CAVALRY_RUSH vs BALANCED: 1/1/0
- BALANCED vs CAVALRY_RUSH: 1/0/1
- CAVALRY_RUSH vs TACTICAL: 0/2/0
- TACTICAL vs CAVALRY_RUSH: 1/0/1
- BALANCED vs BALANCED: 0/0/4
- BALANCED vs TACTICAL: 0/0/2
- TACTICAL vs BALANCED: 0/0/2
- TACTICAL vs TACTICAL: 2/0/2

### 3.2 極端陣容

- king only (seat 0, RANDOM vs CAVALRY_RUSH): COMPLETED {"kind":"WIN","winner":1,"reason":"BASE_CAPTURED"} turns 7
- king only (seat 1, CAVALRY_RUSH vs RANDOM): COMPLETED {"kind":"WIN","winner":0,"reason":"BASE_CAPTURED"} turns 5
- no cavalry (seat 0, AGGRESSIVE vs BALANCED): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 23
- no cavalry (seat 1, BALANCED vs AGGRESSIVE): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 34
- no archer (seat 0, DEFENSIVE vs TACTICAL): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 21
- no archer (seat 1, TACTICAL vs DEFENSIVE): COMPLETED {"kind":"DRAW","reason":"DRAW_NO_PROGRESS"} turns 29
- no infantry (seat 0, CAVALRY_RUSH vs RANDOM): COMPLETED {"kind":"WIN","winner":0,"reason":"KING_KILLED"} turns 14
- no infantry (seat 1, RANDOM vs CAVALRY_RUSH): COMPLETED {"kind":"WIN","winner":1,"reason":"BASE_CAPTURED"} turns 17
- archer-heavy (seat 0, BALANCED vs AGGRESSIVE): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 14
- archer-heavy (seat 1, AGGRESSIVE vs BALANCED): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 24
- cavalry-heavy (seat 0, TACTICAL vs DEFENSIVE): COMPLETED {"kind":"DRAW","reason":"DRAW_NO_PROGRESS"} turns 34
- cavalry-heavy (seat 1, DEFENSIVE vs TACTICAL): COMPLETED {"kind":"WIN","winner":1,"reason":"KING_KILLED"} turns 40
- Tests  1 passed (1)
- Duration  211.17s (tests 100%)

## 4. Phase 1D.2 模擬時間（理論推估，非實測）
- 實測平均：96 場 / 約 210 s ≈ **2.2 s / 場**（混合六種策略、單執行緒、此環境）。
- 若 7,200 場的策略組成與 smoke 相同：7,200 × 2.2 s ≈ 4.4 小時（單執行緒）；N 個 worker 理想上約除以 N（尚未實作、未量測）。
- BALANCED 對 BALANCED 或 TACTICAL 參與的場次比例不同時會明顯改變；TACTICAL 的決策在高分支盤面比單步策略慢約 5~10 倍。這些都需要 1D.2 以實際 simulator 重新量測。
