# AI Benchmark & Smoke Report — Phase 1D.1 / 1D.1a / 1D.1b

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

## 5. Phase 1D.1a Benchmark（`npm run bench`，同一台機器，warm-up 3、samples 15）

`[bench:ai] node v22.23.5 linux/x64; warm-up 3, samples 15`。時間在決策外量測，從不影響決策；沒有絕對門檻。新增欄位：生成數、dry-run 數、立即勝利檢查 / resolver 確認數、耗盡原因（皆為決定性計數）。新增情境 11（情境 9 的盤面 + 低預算：評分 8 / 展開 2 / 生成 32 / dry-run 8）與 12（無進展計數 18）。

### 5.1 決策
| scenario | strategy | legal | generated | dry-runs | evaluated | expanded | win checks / resolves | depth | exhaustion | mean ms | median ms | P95 ms | max ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| 1 full battle start | RANDOM | 127 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.07 | 0.06 | 0.13 | 0.13 |
| 1 full battle start | AGGRESSIVE | 127 | 0 | 0 | 72 | 0 | 126 / 0 | 1 | NONE | 39.31 | 38.06 | 47.53 | 47.53 |
| 1 full battle start | DEFENSIVE | 127 | 0 | 0 | 72 | 0 | 126 / 0 | 1 | NONE | 43.22 | 38.35 | 54.98 | 54.98 |
| 1 full battle start | CAVALRY_RUSH | 127 | 0 | 0 | 72 | 0 | 126 / 0 | 1 | NONE | 36.93 | 37.14 | 38.01 | 38.01 |
| 1 full battle start | BALANCED | 127 | 0 | 0 | 72 | 0 | 126 / 0 | 1 | NONE | 38.86 | 38.74 | 43.58 | 43.58 |
| 1 full battle start | TACTICAL | 127 | 43 | 0 | 72 | 8 | 126 / 0 | 1 | NONE | 37.73 | 35.91 | 51.71 | 51.71 |
| 2 high-mobility cavalry | RANDOM | 151 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.05 | 0.04 | 0.09 | 0.09 |
| 2 high-mobility cavalry | AGGRESSIVE | 151 | 0 | 0 | 97 | 0 | 150 / 0 | 1 | NONE | 30.35 | 28.93 | 40.08 | 40.08 |
| 2 high-mobility cavalry | DEFENSIVE | 151 | 0 | 0 | 97 | 0 | 150 / 0 | 1 | NONE | 29.82 | 29.67 | 32.01 | 32.01 |
| 2 high-mobility cavalry | CAVALRY_RUSH | 151 | 0 | 0 | 97 | 0 | 150 / 0 | 1 | NONE | 31.29 | 30.41 | 36.95 | 36.95 |
| 2 high-mobility cavalry | BALANCED | 151 | 0 | 0 | 97 | 0 | 150 / 0 | 1 | NONE | 29.57 | 28.45 | 39.84 | 39.84 |
| 2 high-mobility cavalry | TACTICAL | 151 | 8287 | 8183 | 541 | 7 | 150 / 0 | 2 | MAX_GENERATED_CANDIDATES | 186.22 | 179.21 | 267.74 | 267.74 |
| 3 multi-archer focus fire | RANDOM | 695 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.07 | 0.07 | 0.11 | 0.11 |
| 3 multi-archer focus fire | AGGRESSIVE | 695 | 0 | 0 | 694 | 0 | 694 / 0 | 1 | NONE | 107.17 | 101.14 | 138.27 | 138.27 |
| 3 multi-archer focus fire | DEFENSIVE | 695 | 0 | 0 | 694 | 0 | 694 / 0 | 1 | NONE | 109.19 | 107.78 | 118.43 | 118.43 |
| 3 multi-archer focus fire | CAVALRY_RUSH | 695 | 0 | 0 | 694 | 0 | 694 / 0 | 1 | NONE | 102.32 | 99.88 | 116.37 | 116.37 |
| 3 multi-archer focus fire | BALANCED | 695 | 0 | 0 | 694 | 0 | 694 / 0 | 1 | NONE | 106.47 | 102.15 | 123.37 | 123.37 |
| 3 multi-archer focus fire | TACTICAL | 695 | 8235 | 8192 | 1917 | 2 | 694 / 0 | 2 | MAX_GENERATED_CANDIDATES | 288.26 | 280.77 | 334.74 | 334.74 |
| 4 defensive crisis | RANDOM | 26 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.01 | 0.01 | 0.05 | 0.05 |
| 4 defensive crisis | AGGRESSIVE | 26 | 0 | 0 | 25 | 0 | 25 / 0 | 1 | NONE | 4.25 | 4.29 | 5.34 | 5.34 |
| 4 defensive crisis | DEFENSIVE | 26 | 0 | 0 | 25 | 0 | 25 / 0 | 1 | NONE | 4.15 | 4.26 | 4.51 | 4.51 |
| 4 defensive crisis | CAVALRY_RUSH | 26 | 0 | 0 | 25 | 0 | 25 / 0 | 1 | NONE | 4.09 | 3.99 | 4.42 | 4.42 |
| 4 defensive crisis | BALANCED | 26 | 0 | 0 | 25 | 0 | 25 / 0 | 1 | NONE | 4.07 | 4.26 | 4.36 | 4.36 |
| 4 defensive crisis | TACTICAL | 26 | 908 | 806 | 162 | 16 | 25 / 0 | 2 | NONE | 27.62 | 27.48 | 29.62 | 29.62 |
| 5 multi-unit move cards | RANDOM | 244 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.03 | 0.02 | 0.06 | 0.06 |
| 5 multi-unit move cards | AGGRESSIVE | 244 | 0 | 0 | 198 | 0 | 243 / 0 | 1 | NONE | 70.90 | 70.51 | 73.22 | 73.22 |
| 5 multi-unit move cards | DEFENSIVE | 244 | 0 | 0 | 198 | 0 | 243 / 0 | 1 | NONE | 69.13 | 69.08 | 69.53 | 69.53 |
| 5 multi-unit move cards | CAVALRY_RUSH | 244 | 0 | 0 | 198 | 0 | 243 / 0 | 1 | NONE | 69.89 | 69.78 | 70.86 | 70.86 |
| 5 multi-unit move cards | BALANCED | 244 | 0 | 0 | 198 | 0 | 243 / 0 | 1 | NONE | 69.79 | 69.72 | 70.73 | 70.73 |
| 5 multi-unit move cards | TACTICAL | 244 | 8307 | 8192 | 749 | 5 | 243 / 0 | 2 | MAX_GENERATED_CANDIDATES | 272.77 | 272.16 | 284.50 | 284.50 |
| 6 volley + charge | RANDOM | 45 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.02 | 0.01 | 0.04 | 0.04 |
| 6 volley + charge | AGGRESSIVE | 45 | 0 | 0 | 44 | 0 | 44 / 0 | 1 | NONE | 14.98 | 14.98 | 15.34 | 15.34 |
| 6 volley + charge | DEFENSIVE | 45 | 0 | 0 | 44 | 0 | 44 / 0 | 1 | NONE | 15.73 | 15.03 | 25.90 | 25.90 |
| 6 volley + charge | CAVALRY_RUSH | 45 | 0 | 0 | 44 | 0 | 44 / 0 | 1 | NONE | 15.06 | 15.10 | 15.41 | 15.41 |
| 6 volley + charge | BALANCED | 45 | 0 | 0 | 44 | 0 | 44 / 0 | 1 | NONE | 15.04 | 15.04 | 15.27 | 15.27 |
| 6 volley + charge | TACTICAL | 45 | 4974 | 4757 | 292 | 16 | 44 / 0 | 3 | NONE | 102.46 | 102.61 | 110.49 | 110.49 |
| 7 AP 0 conversion | RANDOM | 4 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.01 | 0.01 | 0.07 | 0.07 |
| 7 AP 0 conversion | AGGRESSIVE | 4 | 0 | 0 | 3 | 0 | 3 / 0 | 1 | NONE | 1.15 | 1.14 | 1.55 | 1.55 |
| 7 AP 0 conversion | DEFENSIVE | 4 | 0 | 0 | 3 | 0 | 3 / 0 | 1 | NONE | 1.15 | 1.12 | 1.47 | 1.47 |
| 7 AP 0 conversion | CAVALRY_RUSH | 4 | 0 | 0 | 3 | 0 | 3 / 0 | 1 | NONE | 1.13 | 1.06 | 1.55 | 1.55 |
| 7 AP 0 conversion | BALANCED | 4 | 0 | 0 | 3 | 0 | 3 / 0 | 1 | NONE | 1.15 | 1.11 | 1.47 | 1.47 |
| 7 AP 0 conversion | TACTICAL | 4 | 0 | 0 | 3 | 0 | 3 / 0 | 1 | NONE | 1.17 | 1.12 | 1.64 | 1.64 |
| 8 DISCARD | RANDOM | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.01 | 0.01 | 0.01 | 0.01 |
| 8 DISCARD | AGGRESSIVE | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.04 | 0.04 | 0.07 | 0.07 |
| 8 DISCARD | DEFENSIVE | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.04 | 0.03 | 0.06 | 0.06 |
| 8 DISCARD | CAVALRY_RUSH | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.04 | 0.03 | 0.07 | 0.07 |
| 8 DISCARD | BALANCED | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.03 | 0.03 | 0.07 | 0.07 |
| 8 DISCARD | TACTICAL | 29 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.05 | 0.04 | 0.08 | 0.08 |
| 9 high-branch midgame (8 cards) | RANDOM | 257 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.03 | 0.03 | 0.07 | 0.07 |
| 9 high-branch midgame (8 cards) | AGGRESSIVE | 257 | 0 | 0 | 256 | 0 | 256 / 0 | 1 | NONE | 87.20 | 87.35 | 90.09 | 90.09 |
| 9 high-branch midgame (8 cards) | DEFENSIVE | 257 | 0 | 0 | 256 | 0 | 256 / 0 | 1 | NONE | 95.52 | 86.32 | 136.73 | 136.73 |
| 9 high-branch midgame (8 cards) | CAVALRY_RUSH | 257 | 0 | 0 | 256 | 0 | 256 / 0 | 1 | NONE | 88.71 | 85.55 | 110.45 | 110.45 |
| 9 high-branch midgame (8 cards) | BALANCED | 257 | 0 | 0 | 256 | 0 | 256 / 0 | 1 | NONE | 82.35 | 82.35 | 83.49 | 83.49 |
| 9 high-branch midgame (8 cards) | TACTICAL | 257 | 8268 | 8187 | 930 | 3 | 256 / 0 | 2 | MAX_GENERATED_CANDIDATES | 318.26 | 313.10 | 353.21 | 353.21 |
| 10 immediate win available | RANDOM | 53 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.02 | 0.01 | 0.05 | 0.05 |
| 10 immediate win available | AGGRESSIVE | 53 | 0 | 0 | 0 | 0 | 10 / 1 | 1 | NONE | 0.04 | 0.04 | 0.08 | 0.08 |
| 10 immediate win available | DEFENSIVE | 53 | 0 | 0 | 0 | 0 | 10 / 1 | 1 | NONE | 0.05 | 0.04 | 0.11 | 0.11 |
| 10 immediate win available | CAVALRY_RUSH | 53 | 0 | 0 | 0 | 0 | 10 / 1 | 1 | NONE | 0.04 | 0.03 | 0.07 | 0.07 |
| 10 immediate win available | BALANCED | 53 | 0 | 0 | 0 | 0 | 10 / 1 | 1 | NONE | 0.04 | 0.03 | 0.09 | 0.09 |
| 10 immediate win available | TACTICAL | 53 | 0 | 0 | 0 | 0 | 10 / 1 | 1 | NONE | 0.04 | 0.03 | 0.05 | 0.05 |
| 11 low budget (scenario 9 board) | RANDOM | 257 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.02 | 0.02 | 0.02 | 0.02 |
| 11 low budget (scenario 9 board) | AGGRESSIVE | 257 | 0 | 0 | 8 | 0 | 256 / 0 | 1 | MAX_EVALUATED_CANDIDATES | 3.98 | 3.93 | 5.27 | 5.27 |
| 11 low budget (scenario 9 board) | DEFENSIVE | 257 | 0 | 0 | 8 | 0 | 256 / 0 | 1 | MAX_EVALUATED_CANDIDATES | 3.76 | 3.78 | 4.01 | 4.01 |
| 11 low budget (scenario 9 board) | CAVALRY_RUSH | 257 | 0 | 0 | 8 | 0 | 256 / 0 | 1 | MAX_EVALUATED_CANDIDATES | 3.82 | 3.85 | 4.05 | 4.05 |
| 11 low budget (scenario 9 board) | BALANCED | 257 | 0 | 0 | 8 | 0 | 256 / 0 | 1 | MAX_EVALUATED_CANDIDATES | 3.85 | 3.83 | 4.10 | 4.10 |
| 11 low budget (scenario 9 board) | TACTICAL | 257 | 0 | 0 | 8 | 0 | 256 / 0 | 1 | MAX_EVALUATED_CANDIDATES | 3.95 | 3.91 | 5.69 | 5.69 |
| 12 near no-progress threshold (count 18) | RANDOM | 84 | 0 | 0 | 0 | 0 | 0 / 0 | 0 | NONE | 0.01 | 0.01 | 0.01 | 0.01 |
| 12 near no-progress threshold (count 18) | AGGRESSIVE | 84 | 0 | 0 | 83 | 0 | 83 / 0 | 1 | NONE | 28.71 | 28.47 | 32.04 | 32.04 |
| 12 near no-progress threshold (count 18) | DEFENSIVE | 84 | 0 | 0 | 83 | 0 | 83 / 0 | 1 | NONE | 30.19 | 29.54 | 36.86 | 36.86 |
| 12 near no-progress threshold (count 18) | CAVALRY_RUSH | 84 | 0 | 0 | 83 | 0 | 83 / 0 | 1 | NONE | 31.02 | 30.04 | 44.52 | 44.52 |
| 12 near no-progress threshold (count 18) | BALANCED | 84 | 0 | 0 | 83 | 0 | 83 / 0 | 1 | NONE | 30.41 | 28.99 | 38.05 | 38.05 |
| 12 near no-progress threshold (count 18) | TACTICAL | 84 | 5206 | 4993 | 659 | 16 | 83 / 0 | 2 | NONE | 218.76 | 214.92 | 261.10 | 261.10 |

### 5.2 元件時間（median ms；TACTICAL 設定）
| scenario | context + root legal ms | sandbox build ms | immediate-win ms | deep generation ms (gen / dry-runs) | evaluate root ms | dedup ms (merged) | execute chosen ms | TACTICAL diag OFF / DETAILED ms |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 full battle start | 6.67 | 0.04 | 0.02 | 4.05 (125 / 1831) | 0.45 | 0.34 (54) | 0.09 | 36.71 / 36.42 |
| 2 high-mobility cavalry | 4.35 | 0.03 | 0.02 | 3.19 (149 / 1911) | 0.27 | 0.35 (53) | 0.06 | 176.79 / 170.40 |
| 3 multi-archer focus fire | 17.78 | 0.02 | 0.14 | 14.49 (693 / 4752) | 0.15 | 3.10 (0) | 0.06 | 277.76 / 282.65 |
| 4 defensive crisis | 0.34 | 0.02 | 0.00 | 0.24 (24 / 163) | 0.13 | 0.04 (0) | 0.04 | 27.45 / 27.09 |
| 5 multi-unit move cards | 7.70 | 0.02 | 0.04 | 5.86 (242 / 2744) | 0.31 | 0.77 (45) | 0.05 | 270.88 / 269.06 |
| 6 volley + charge | 2.52 | 0.02 | 0.01 | 3.10 (43 / 893) | 0.50 | 0.11 (0) | 0.08 | 91.77 / 103.59 |
| 7 AP 0 conversion | 0.03 | 0.02 | 0.00 | 0.00 (2 / 0) | 0.33 | 0.00 (0) | 0.07 | 1.14 / 1.09 |
| 8 DISCARD | 0.03 | 0.02 | 0.00 | 0.00 (0 / 0) | 0.33 | 0.03 (0) | 0.07 | 0.04 / 0.04 |
| 9 high-branch midgame (8 cards) | 9.63 | 0.02 | 0.04 | 6.93 (255 / 3366) | 0.31 | 0.72 (0) | 0.06 | 321.86 / 297.58 |
| 10 immediate win available | 0.66 | 0.02 | 0.01 | 0.51 (51 / 300) | 0.10 | 0.10 (0) | 0.05 | 0.03 / 0.03 |
| 11 low budget (scenario 9 board) | 9.62 | 0.02 | 0.04 | 0.07 (24 / 8) | 0.29 | 0.66 (0) | 0.05 | 3.60 / 3.67 |
| 12 near no-progress threshold (count 18) | 2.04 | 0.02 | 0.01 | 1.44 (82 / 730) | 0.28 | 0.15 (0) | 0.05 | 218.58 / 220.03 |

### 5.3 觀察
- **立即勝利偵測**成本很低（每次決策 ≤ 0.14 ms，情境 3 的 694 個根行動也只有 0.14 ms）：預篩只看行動欄位，只有命中敵方主帥 / 本陣的候選才跑 resolver；找到第一個勝利即停止（情境 10：檢查 10 個、確認 1 個）。它在啟發式預算之外執行，所以 `maxEvaluatedCandidates = 8`（情境 11）時仍檢查全部 256 個根行動。
- **生成預算改變了 TACTICAL 的搜尋形狀**：情境 2 / 3 / 5 / 9 在生成 8,192 個子行動後停止（`MAX_GENERATED_CANDIDATES`），展開節點從 PR #5 的 16 / 3 / 16 / 16 降到 7 / 2 / 5 / 3，深度從 3 / 2 / 2 / 3 變為 2 / 2 / 2 / 2；TACTICAL 中位數時間隨之下降（情境 5：477 → 272 ms；情境 9：703 → 313 ms）。也就是說 **1D.1a 的 TACTICAL 在高分支盤面搜尋得比 PR #5 淺**；Experiment B 中與 A 不同的 6 場全部包含 TACTICAL（`AI_SMOKE_COMPARISON_REPORT.md` §2）。8,192 是暫定值，是否提高（以時間換深度）留給 1D.2 的效能量測決定。
- 單步策略的時間與 PR #5 相同量級（30~105 ms 於高分支盤面）；新的評估項（engagement 的 BFS、回合結束預覽）沒有造成明顯的額外成本。
- **診斷 OFF / DETAILED** 的時間差在量測雜訊內（例如情境 9：322 / 298 ms、情境 3：278 / 283 ms；兩次 bench 執行之間的波動也有這個量級），兩者選出的行動相同（單元測試）。
- 深層生成成本主要是卡牌 dry-run（情境 3：從根節點生成一層子行動需要 4,752 次 dry-run，約 14.5 ms）；dedup 合併的是 approximate search merge（情境 1：54 個），不是已證明的語意合併。

## 6. Phase 1D.1b 針對性 Search Budget Benchmark（`tests/bench/search-budget.perf.ts`）

同一個 benchmark 檔（只用決策 API 與診斷）先後在 1D.1b 與 1D.1a（`bef4d6f` worktree）上執行，同一台機器、依序執行。`[bench:budget] node v22.23.5 linux/x64; warm-up 3, samples 15`。時間不影響決策；沒有絕對門檻。

### 6.1 1D.1a（修正前）
| scenario | strategy | generated | dry-runs | evaluated | expanded | win checks | exhaustion | mean ms | median ms | P95 ms | max ms |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| A high-branch move cards, default | TACTICAL | 8309 | 8192 | 987 | 5 | 232 | MAX_GENERATED_CANDIDATES | 412.75 | 408.86 | 497.69 | 497.69 |
| B multi-unit attack cards, default | TACTICAL | 4974 | 4757 | 292 | 16 | 44 | NONE | 121.36 | 121.25 | 126.66 | 126.66 |
| C move cards, tiny (all 1) | TACTICAL | 0 | 0 | 1 | 0 | 232 | MAX_EVALUATED_CANDIDATES | 1.71 | 1.63 | 2.24 | 2.24 |
| D move cards, generated 64 | TACTICAL | 365 | 343 | 276 | 1 | 232 | MAX_GENERATED_CANDIDATES | 114.21 | 112.67 | 143.71 | 143.71 |
| E attack cards, dry-runs 16 | TACTICAL | 36 | 16 | 66 | 1 | 44 | MAX_CARD_DRY_RUNS | 23.19 | 23.06 | 24.20 | 24.20 |
| F immediate win, tiny (all 1) | TACTICAL | 0 | 0 | 0 | 0 | 5 | NONE | 0.08 | 0.07 | 0.11 | 0.11 |
| G move cards, default, one-ply | BALANCED | 0 | 0 | 232 | 0 | 232 | NONE | 85.56 | 82.79 | 105.83 | 105.83 |

### 6.2 1D.1b（修正後）
| scenario | strategy | generated | dry-runs | evaluated | expanded | win checks | exhaustion | mean ms | median ms | P95 ms | max ms |
|---|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|
| A high-branch move cards, default | TACTICAL | 8192 | 8075 | 982 | 5 | 232 | MAX_GENERATED_CANDIDATES | 484.32 | 421.18 | 757.36 | 757.36 |
| B multi-unit attack cards, default | TACTICAL | 4974 | 4757 | 292 | 16 | 44 | NONE | 112.81 | 112.49 | 115.09 | 115.09 |
| C move cards, tiny (all 1) | TACTICAL | 0 | 0 | 1 | 0 | 232 | MAX_EVALUATED_CANDIDATES | 1.65 | 1.56 | 2.10 | 2.10 |
| D move cards, generated 64 | TACTICAL | 64 | 42 | 256 | 1 | 232 | MAX_GENERATED_CANDIDATES | 96.58 | 95.74 | 108.45 | 108.45 |
| E attack cards, dry-runs 16 | TACTICAL | 39 | 16 | 67 | 1 | 44 | MAX_CARD_DRY_RUNS | 24.79 | 24.76 | 25.38 | 25.38 |
| F immediate win, tiny (all 1) | TACTICAL | 0 | 0 | 0 | 0 | 5 | NONE | 0.18 | 0.07 | 1.60 | 1.60 |
| G move cards, default, one-ply | BALANCED | 0 | 0 | 232 | 0 | 232 | NONE | 95.29 | 87.25 | 151.00 | 151.00 |

### 6.3 觀察
- **硬上限**：情境 D（生成上限 64）在 1D.1a 實際生成 **365** 個子行動（5.7 倍），1D.1b 恰好 **64**；情境 A（預設 8,192）1D.1a 生成 8,309，1D.1b 恰好 8,192。dry-run 上限在兩版都沒有超出（1D.1a 的 dry-run 計數本來就逐次檢查），但 1D.1a 的生成計數沒有在每次 dry-run 時檢查。
- **耗盡原因不變**：A / D 為 `MAX_GENERATED_CANDIDATES`、E 為 `MAX_CARD_DRY_RUNS`、C 為 `MAX_EVALUATED_CANDIDATES`（評估上限 1 在根節點就用完，不會進入深層生成）、B / F / G 為 `NONE`。E 在 1D.1b 多生成 3 個不需 dry-run 的候選（dry-run 被拒後轉換仍可生成，T-1D1b-3）。
- **立即勝利**（情境 F，全部預算 = 1）：兩版都只檢查 5 個根行動就確認勝利（第一個勝利行動在合法順序第 5 位）。
- **時間**：中位數差異在雜訊範圍（A：409 → 421 ms、B：121 → 112 ms、D：113 → 96 ms、G：83 → 87 ms）。1D.1b 的 A 與 G 各有一次離群樣本（P95 = max 757 / 151 ms），平均因此較高；單機 15 樣本不足以判斷 P95。逐候選檢查本身沒有可量測的額外成本。

## 7. Phase 1D.2 Simulator 量測
完整 simulator benchmark（1 / 2 / 4 workers、時間分布、CPU profile、7,200 場估算）在 `SIMULATOR_BENCHMARK_REPORT.md`。與本報告相關的結論：單場 BALANCED 對局約 2.0–2.2 s（2 vCPU、單 worker），其中 AI 決策 79 %、context 生成 19 %；`evaluateState` 佔 CPU 72 %（engagement BFS 為最大熱點），`candidates()` 0.4 %。Pilot 中 TACTICAL 的預算耗盡全部是 `MAX_GENERATED_CANDIDATES`，0 違規。
