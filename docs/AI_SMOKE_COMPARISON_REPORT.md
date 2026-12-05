# AI Smoke Comparison Report — Phase 1D.1a（§7：Phase 1D.1b 重跑）

> **Engineering Smoke Test — Not Balance Evidence.** 96 場只是工程驗證（AI 是否合法、能完成對局、決策是否更合理）。沒有統計檢定，不得用於平衡結論、勝率宣稱或規則修改。和局率沒有目標值。

## 1. 實驗設計

| 實驗 | 程式 | 評估模型 / 權重 | 內容 |
|---|---|---|---|
| A | PR #5 commit `c977f23`（獨立 worktree，只複製分析 / runner 檔案） | PR #5 | 原始 baseline |
| B | 本 PR | `LEGACY_1D1`（PR #5 的 AP 語意與權重） | 只有 hardening：立即勝利偵測、生成 / dry-run 預算、嚴格佈陣、設定驗證、診斷 |
| C | 本 PR | `TURN_END_1D1A`（預設） | hardening + 評估強化（AP 機會成本、engagement、進展急迫度、和局感知） |

- **Manifest**：`docs/reports/ai-smoke-manifest-IN.json`（= PR #5 的原始 96 場：84 場策略矩陣 + 12 場極端陣容；seed 1000+ / 5000+ / 6000+，agent seed 77 / 99 系列）與 `ai-smoke-manifest-OOS.json`（固定驗證組：相同結構、不同 seed 52000+ / 71000+ / 72000+ / agent 3001 / 4001）。OOS seed 在看到任何 C 結果**之前**寫入 `tests/game/ai/smoke-matrix.ts`；看到 OOS 結果後**沒有**調整任何權重或程式。
- **Baseline**：`docs/reports/ai-smoke-baseline.json` = Experiment A 在 IN manifest 上的逐場結果（與 PR #5 完成報告一致：KING_KILLED 43、BASE_CAPTURED 13、DRAW_NO_PROGRESS 36、DRAW_TURN_LIMIT 4）。
- **原始結果**：`docs/reports/ai-smoke-results/{A,B,C}-IN.json`、`{A,C}-OOS.json`（逐場 seed、設定、陣容、結果、AP、首傷、重複盤面、和局訊號、逐卡統計、執行時間）。重現：`AI_EXPERIMENT=C AI_MANIFEST=IN AI_OUT=out.json npm run smoke:experiment`（A 需在 `c977f23` 的 worktree 執行同一個 runner）。B 與 C 都重跑過一次並與第一次結果逐場比對：除 runtime 外 96/96 相同（決定論）。
- **配對方式**：依 manifest 位置（`caseIndex`）。**發現**：`matchId`（= `smoke-<seed>`）不是唯一鍵 — 同一組策略的兩種席位順序共用 seed；而且 PR #5 的矩陣把 6 種**鏡像**配對（X vs X）各列了兩次、輸入完全相同，所以 96 場中有 **12 場是重複的對局**（manifest 的 `duplicateOf` 欄位標出）。本報告保留原始 96 場以便與 baseline 逐場比較，但讀者應知道有效的不同對局是 84 場。這是 PR #5 manifest 的既有性質，本階段沒有修改它（修改會破壞 baseline 比較）；1D.2 的 simulator 應避免。
- 執行環境：Node v22.23.5、linux/x64，五個 run 依序執行（A-IN、B-IN、C-IN、A-OOS、C-OOS）；runtime 只是單機參考，不是 benchmark。

## 2. 摘要

1. **0 失敗 / 0 非法行動 / 0 意外投降 / 0 安全上限** —— A、B、C 在兩組 manifest 都是 96/96 完成；嚴格陣型驗證沒有任何 `EXPERIMENT_CONFIGURATION_MISMATCH`。
2. **A → B（只有 hardening）**：96 場中 90 場結果與回合數完全相同；不同的 6 場**全部包含 TACTICAL**。原因是新的生成預算：高分支盤面上 TACTICAL 在生成 8,192 個子行動後停止（`MAX_GENERATED_CANDIDATES`，benchmark 情境 2 / 3 / 5 / 9），PR #5 則沒有生成上限。單步策略的行為沒有改變。
3. **B → C（評估強化）**：IN 和局率 43.8% → 37.5%（A 41.7%）；OOS（只有 A / C）57.3% → 39.6%。AP 使用率 IN 55.6% → 72.2%、OOS 56.1% → 72.8%；Full-AP END_TURN 比例約減半（31.8% → 17.5%；OOS 32.7% → 16.7%）；平均 HP 傷害與出牌數上升。以「回合結束才放棄的 AP 才是成本」取代「花 AP 就扣分」後，AP_UNDERUTILIZATION 和局訊號由 42 → 11（IN）。
4. **代價 / 未解決**：C 的平均對局較長（IN 全部 96 場：A 31.97 → C 34.95 回合），`DRAW_TURN_LIMIT` 由 4 → 8（IN）/ 6 → 11（OOS）；每場配對中有 13 場（IN）由 A 的勝利變成 C 的和局。剩下的和局最常同時出現 `DEFENSIVE_DEADLOCK`（最後一段無進展期間沒有任何攻擊）與 `REPETITIVE_BOARD`。BALANCED 鏡像與 RANDOM 鏡像在 IN 仍是 4/4 和局。和局率沒有被要求低於 5%，本階段**沒有**為降低和局而強迫進攻。
5. **風格差異仍在**：C 的 AP 使用率 AGGRESSIVE 最高、DEFENSIVE 最低（非 RANDOM 中）；`DRAW_PREFERRED`（落後方選擇接受和局）IN 出現 15 次。
6. **權重仍是暫定值**。C 在 IN（調參組）上的唯一調整是 DEFENSIVE engagement 0.3 → 0.1（因為單元測試，不是因為 smoke 結果）；OOS 結果沒有被用來調整任何東西。OOS 的改善幅度大於 IN，可能部分來自 A 在 OOS seed 上本來和局率就較高（57.3% vs 41.7%）；96 場不足以判斷。

## 3. 代表性對局（IN manifest，可由 seed 重現）

| # | case | 策略（seat 0 vs 1） | A | C | 觀察 |
|---|---|---|---|---|---|
| 1 | 29 `smoke-1259` | AGGRESSIVE vs DEFENSIVE | DRAW_NO_PROGRESS，39 回合，AP 使用率 44% | KING_KILLED，40 回合，AP 77%，HP 傷害 18 → 33 | **AP 強化的典型改善**：同一 seed，C 不再以滿 AP 結束回合 |
| 2 | 17 `smoke-1148` | RANDOM vs BALANCED | DRAW_TURN_LIMIT（60 回合） | BASE_CAPTURED（23 回合） | BALANCED 在 A 對 RANDOM 也拖到回合上限；C 推進到攻陷本陣 |
| 3 | 25 `smoke-1222` | AGGRESSIVE vs AGGRESSIVE | KING_KILLED，35 回合 | DRAW_NO_PROGRESS，41 回合（訊號 DEFENSIVE_DEADLOCK） | **退步案例**：AP 使用率較高（64% → 79%）仍以和局結束；最後 20 回合雙方沒有攻擊 |
| 4 | 31 `smoke-1259` | DEFENSIVE vs AGGRESSIVE | KING_KILLED，21 回合 | DRAW_NO_PROGRESS，45 回合 | **DRAW_PREFERRED 案例**：seat 1（AGGRESSIVE）在無進展計數 19 時，END_TURN 的預覽為確定和局，且其和局值高於本回合所有其他候選（評估認為此時繼續並不有利）；訊號 REPETITIVE_BOARD / DEFENSIVE_DEADLOCK / LACK_OF_OFFENSIVE_MOBILITY |
| 5 | 0 `smoke-1002` | RANDOM vs RANDOM | DRAW_NO_PROGRESS，48 回合 | 相同（RANDOM 不使用評估） | RANDOM 契約不變的對照；訊號 AP_UNDERUTILIZATION / RANDOM_POLICY |
| 6 | 84 `smoke-5000` | RANDOM（只有主帥）vs CAVALRY_RUSH | BASE_CAPTURED，7 回合 | KING_KILLED，7 回合 | 極端陣容（FIXED_COMPOSITION 0/0/0，REVEAL 驗證通過） |
| 7 | 40 `smoke-1370` | AGGRESSIVE vs TACTICAL | KING_KILLED | DRAW_NO_PROGRESS（含 SEARCH_BUDGET_LIMITATION） | 搜尋預算訊號出現在和局中；訊號不是已證明原因 |

**沒有的類別**（誠實列出）：沒有任何對局出現 `SHIELD_STAGNATION` 訊號，也沒有 `UNKNOWN` 分類（所有和局至少有一個訊號）；沒有 `EXPERIMENT_CONFIGURATION_MISMATCH`、沒有失敗對局可作代表。

## 4. IN manifest（調參組；A / B / C）

| Run | Manifest | AI policy | Node | Wall time (s) |
|---|---:|---:|---:|---:|
| A | IN | 1D.1 / (PR #5) | v22.23.5 | 251 |
| B | IN | 1D.1a / LEGACY_1D1 | v22.23.5 | 207 |
| C | IN | 1D.1a / TURN_END_1D1A | v22.23.5 | 212 |

#### Main metrics — MATRIX

| Metric | A | B | C | Δ C − A |
|---|---:|---:|---:|---:|
| Matches | 84 | 84 | 84 | 0 |
| Completed Matches | 84 | 84 | 84 | 0 |
| Failed Matches | 0 | 0 | 0 | 0 |
| KING_KILLED | 36 | 33 | 39 | 3 |
| BASE_CAPTURED | 10 | 11 | 11 | 1 |
| DRAW_NO_PROGRESS | 34 | 36 | 26 | -8 |
| DRAW_TURN_LIMIT | 4 | 4 | 8 | 4 |
| Draw Rate | 45.2% | 47.6% | 40.5% | -4.8% |
| Avg Player Turns | 33.42 | 33.58 | 36.58 | 3.17 |
| Avg First HP Damage Turn | 4.56 | 4.46 | 4.70 | 0.13 |
| Matches without HP damage | 2 | 2 | 2 | 0 |
| AP Utilization | 55.7% | 54.6% | 71.8% | 16.1% |
| Full AP End Turn Rate | 31.3% | 32.6% | 17.8% | -13.5% |
| Avg HP Damage | 18.39 | 18.24 | 22.32 | 3.93 |
| Avg Cards Played | 20.29 | 20.21 | 24.25 | 3.96 |
| Avg Decision Count | 105.39 | 105.18 | 127.49 | 22.10 |
| Budget Exhaustion | 0 | 299 | 264 | 264 |
| Invalid Actions | 0 | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2661.50 | 2174.35 | 2258.25 | -403.25 |

#### Main metrics — EXTREME

| Metric | A | B | C | Δ C − A |
|---|---:|---:|---:|---:|
| Matches | 12 | 12 | 12 | 0 |
| Completed Matches | 12 | 12 | 12 | 0 |
| Failed Matches | 0 | 0 | 0 | 0 |
| KING_KILLED | 7 | 7 | 8 | 1 |
| BASE_CAPTURED | 3 | 3 | 2 | -1 |
| DRAW_NO_PROGRESS | 2 | 2 | 2 | 0 |
| DRAW_TURN_LIMIT | 0 | 0 | 0 | 0 |
| Draw Rate | 16.7% | 16.7% | 16.7% | 0.0% |
| Avg Player Turns | 21.83 | 21.83 | 23.50 | 1.67 |
| Avg First HP Damage Turn | 4.80 | 4.80 | 4.82 | 0.02 |
| Matches without HP damage | 2 | 2 | 1 | -1 |
| AP Utilization | 67.4% | 67.4% | 76.4% | 9.1% |
| Full AP End Turn Rate | 22.2% | 22.2% | 14.3% | -7.9% |
| Avg HP Damage | 13.50 | 13.50 | 14.00 | 0.50 |
| Avg Cards Played | 15.83 | 15.83 | 16.92 | 1.08 |
| Avg Decision Count | 75.33 | 75.33 | 86.25 | 10.92 |
| Budget Exhaustion | 0 | 29 | 17 | 17 |
| Invalid Actions | 0 | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2245.92 | 2006.75 | 1880.50 | -365.42 |

#### Main metrics — ALL

| Metric | A | B | C | Δ C − A |
|---|---:|---:|---:|---:|
| Matches | 96 | 96 | 96 | 0 |
| Completed Matches | 96 | 96 | 96 | 0 |
| Failed Matches | 0 | 0 | 0 | 0 |
| KING_KILLED | 43 | 40 | 47 | 4 |
| BASE_CAPTURED | 13 | 14 | 13 | 0 |
| DRAW_NO_PROGRESS | 36 | 38 | 28 | -8 |
| DRAW_TURN_LIMIT | 4 | 4 | 8 | 4 |
| Draw Rate | 41.7% | 43.8% | 37.5% | -4.2% |
| Avg Player Turns | 31.97 | 32.11 | 34.95 | 2.98 |
| Avg First HP Damage Turn | 4.59 | 4.50 | 4.71 | 0.12 |
| Matches without HP damage | 4 | 4 | 3 | -1 |
| AP Utilization | 56.7% | 55.6% | 72.2% | 15.5% |
| Full AP End Turn Rate | 30.5% | 31.8% | 17.5% | -13.0% |
| Avg HP Damage | 17.78 | 17.65 | 21.28 | 3.50 |
| Avg Cards Played | 19.73 | 19.67 | 23.33 | 3.60 |
| Avg Decision Count | 101.64 | 101.45 | 122.33 | 20.70 |
| Budget Exhaustion | 0 | 328 | 281 | 281 |
| Invalid Actions | 0 | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2609.55 | 2153.40 | 2211.03 | -398.52 |

#### Draw rate per strategy pair (84-match matrix; unordered pair, 4 matches each)

| Pair | A | B | C |
|---|---:|---:|---:|
| AGGRESSIVE vs AGGRESSIVE | 0/4 | 0/4 | 2/4 |
| AGGRESSIVE vs BALANCED | 0/4 | 0/4 | 0/4 |
| AGGRESSIVE vs CAVALRY_RUSH | 1/4 | 1/4 | 2/4 |
| AGGRESSIVE vs DEFENSIVE | 1/4 | 1/4 | 2/4 |
| AGGRESSIVE vs RANDOM | 0/4 | 0/4 | 0/4 |
| AGGRESSIVE vs TACTICAL | 1/4 | 1/4 | 2/4 |
| BALANCED vs BALANCED | 4/4 | 4/4 | 4/4 |
| BALANCED vs CAVALRY_RUSH | 1/4 | 1/4 | 1/4 |
| BALANCED vs DEFENSIVE | 3/4 | 3/4 | 2/4 |
| BALANCED vs RANDOM | 2/4 | 2/4 | 0/4 |
| BALANCED vs TACTICAL | 4/4 | 4/4 | 3/4 |
| CAVALRY_RUSH vs CAVALRY_RUSH | 4/4 | 4/4 | 2/4 |
| CAVALRY_RUSH vs DEFENSIVE | 4/4 | 4/4 | 1/4 |
| CAVALRY_RUSH vs RANDOM | 0/4 | 0/4 | 0/4 |
| CAVALRY_RUSH vs TACTICAL | 1/4 | 2/4 | 0/4 |
| DEFENSIVE vs DEFENSIVE | 4/4 | 4/4 | 2/4 |
| DEFENSIVE vs RANDOM | 0/4 | 0/4 | 0/4 |
| DEFENSIVE vs TACTICAL | 2/4 | 3/4 | 3/4 |
| RANDOM vs RANDOM | 4/4 | 4/4 | 4/4 |
| RANDOM vs TACTICAL | 0/4 | 0/4 | 0/4 |
| TACTICAL vs TACTICAL | 2/4 | 2/4 | 4/4 |

#### Extreme lineups (formation pair; 2 matches each)

| Formation pair | A | B | C |
|---|---:|---:|---:|
| I0/A0/C0 vs 均衡陣 | BASE_CAPTURED, BASE_CAPTURED | BASE_CAPTURED, BASE_CAPTURED | KING_KILLED, BASE_CAPTURED |
| I0/A1/C4 vs 均衡陣 | DRAW_NO_PROGRESS, KING_KILLED | DRAW_NO_PROGRESS, KING_KILLED | KING_KILLED, KING_KILLED |
| I0/A2/C3 vs 均衡陣 | KING_KILLED, BASE_CAPTURED | KING_KILLED, BASE_CAPTURED | KING_KILLED, BASE_CAPTURED |
| I0/A4/C2 vs 均衡陣 | KING_KILLED, KING_KILLED | KING_KILLED, KING_KILLED | KING_KILLED, DRAW_NO_PROGRESS |
| I2/A0/C3 vs 均衡陣 | KING_KILLED, DRAW_NO_PROGRESS | KING_KILLED, DRAW_NO_PROGRESS | KING_KILLED, DRAW_NO_PROGRESS |
| I4/A2/C0 vs 均衡陣 | KING_KILLED, KING_KILLED | KING_KILLED, KING_KILLED | KING_KILLED, KING_KILLED |

#### Per strategy (seat-level, matrix only)

| Strategy | A | B | C |
|---|---:|---:|---:|
| RANDOM | AP 54.7% · cards/match 7.0 · 1st dmg 5.9 | AP 55.0% · cards/match 6.9 · 1st dmg 5.5 | AP 55.4% · cards/match 7.2 · 1st dmg 5.6 |
| AGGRESSIVE | AP 72.1% · cards/match 11.4 · 1st dmg 4.0 | AP 71.1% · cards/match 11.2 · 1st dmg 4.0 | AP 83.2% · cards/match 14.9 · 1st dmg 4.4 |
| DEFENSIVE | AP 41.9% · cards/match 9.1 · 1st dmg 4.8 | AP 41.1% · cards/match 9.1 · 1st dmg 4.8 | AP 65.3% · cards/match 12.9 · 1st dmg 4.5 |
| CAVALRY_RUSH | AP 55.8% · cards/match 11.8 · 1st dmg 4.7 | AP 55.3% · cards/match 11.9 · 1st dmg 4.7 | AP 80.5% · cards/match 12.4 · 1st dmg 4.8 |
| BALANCED | AP 51.3% · cards/match 11.7 · 1st dmg 4.3 | AP 51.3% · cards/match 11.7 · 1st dmg 4.3 | AP 67.9% · cards/match 12.4 · 1st dmg 4.4 |
| TACTICAL | AP 60.0% · cards/match 9.9 · 1st dmg 4.3 | AP 55.5% · cards/match 9.8 · 1st dmg 4.0 | AP 74.3% · cards/match 12.9 · 1st dmg 4.9 |

#### Result reasons

| Reason | A | B | C |
|---|---:|---:|---:|
| BASE_CAPTURED | 13 | 14 | 13 |
| DRAW_NO_PROGRESS | 36 | 38 | 28 |
| DRAW_TURN_LIMIT | 4 | 4 | 8 |
| KING_KILLED | 43 | 40 | 47 |

#### Paired outcome transitions A → B (same match seeds)

| Before | After | Count |
|---|---:|---:|
| BASE_CAPTURED | BASE_CAPTURED | 13 |
| DRAW | DRAW | 39 |
| DRAW | KING_KILLED | 1 |
| KING_KILLED | BASE_CAPTURED | 1 |
| KING_KILLED | DRAW | 3 |
| KING_KILLED | KING_KILLED | 39 |

Both wins, same winner: 53; both wins, winner changed: 0.
Identical result and turn count: 90 / 96.

#### Paired outcome transitions A → C (same match seeds)

| Before | After | Count |
|---|---:|---:|
| BASE_CAPTURED | BASE_CAPTURED | 6 |
| BASE_CAPTURED | KING_KILLED | 7 |
| DRAW | BASE_CAPTURED | 2 |
| DRAW | DRAW | 23 |
| DRAW | KING_KILLED | 15 |
| KING_KILLED | BASE_CAPTURED | 5 |
| KING_KILLED | DRAW | 13 |
| KING_KILLED | KING_KILLED | 25 |

Both wins, same winner: 33; both wins, winner changed: 10.
Identical result and turn count: 12 / 96.

#### Paired outcome transitions B → C (same match seeds)

| Before | After | Count |
|---|---:|---:|
| BASE_CAPTURED | BASE_CAPTURED | 6 |
| BASE_CAPTURED | KING_KILLED | 8 |
| DRAW | BASE_CAPTURED | 2 |
| DRAW | DRAW | 23 |
| DRAW | KING_KILLED | 17 |
| KING_KILLED | BASE_CAPTURED | 5 |
| KING_KILLED | DRAW | 13 |
| KING_KILLED | KING_KILLED | 22 |

Both wins, same winner: 33; both wins, winner changed: 8.
Identical result and turn count: 12 / 96.

#### Draw signals (non-exclusive; signals are not proven causes)

| Signal | A | B | C |
|---|---:|---:|---:|
| AP_UNDERUTILIZATION | 39 | 42 | 11 |
| DEFENSIVE_DEADLOCK | 40 | 42 | 36 |
| EARLY_STAGNATION | 2 | 2 | 2 |
| EXTREME_FORMATION_LIMITATION | 2 | 2 | 2 |
| LACK_OF_OFFENSIVE_MOBILITY | 6 | 6 | 9 |
| POLICY_PASSIVITY | 0 | 33 | 7 |
| RANDOM_POLICY | 6 | 6 | 4 |
| REPETITIVE_BOARD | 36 | 38 | 29 |
| SEARCH_BUDGET_LIMITATION | 0 | 14 | 13 |

| Draw classification | A | B | C |
|---|---:|---:|---:|
| DEFENSIVE_DEADLOCK | 0 | 0 | 3 |
| MULTIPLE_FACTORS | 40 | 42 | 33 |

#### END_TURN reasons (decision diagnostics; `UNCLASSIFIED` = run without 1D.1a diagnostics)

| Reason | A | B | C |
|---|---:|---:|---:|
| AP_EXHAUSTED | 0 | 797 | 1117 |
| DRAW_PREFERRED | 0 | 0 | 15 |
| END_TURN_HIGHEST_SCORE | 0 | 1372 | 955 |
| ONLY_END_TURN | 0 | 359 | 787 |
| RANDOM_POLICY | 0 | 400 | 401 |
| SEARCH_BUDGET_EXHAUSTED | 0 | 101 | 20 |
| UNCLASSIFIED | 3013 | 0 | 0 |

#### Card usage — A (all matches)

| Card | apCost | drawn | held | opportunityDecisions | exclusiveOpportunityDecisions | played | exclusive | generic | converted | discarded | unusedAtFinish | hpDamage | kills | immediateWins | np_NO_ELIGIBLE_UNIT | np_INSUFFICIENT_AP | np_NO_LEGAL_TARGET_OR_PATH | np_LEGAL_NOT_CHOSEN |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1 | 747 | 3243 | 978 | 978 | 8 | 8 | 0 | 359 | 191 | 189 | 23 | 6 | 0 | 236 | 1508 | 4325 | 970 |
| ASSAULT | 1 | 1418 | 6498 | 1970 | 1970 | 380 | 380 | 0 | 0 | 657 | 381 | 815 | 146 | 18 | 0 | 2562 | 9275 | 1590 |
| CAVALRY_CHARGE | 1 | 508 | 1280 | 997 | 997 | 196 | 196 | 0 | 178 | 67 | 67 | 239 | 66 | 4 | 319 | 431 | 748 | 801 |
| FORTIFY | 1 | 781 | 1066 | 1627 | 1510 | 626 | 57 | 569 | 0 | 121 | 34 | 0 | 0 | 0 | 134 | 334 | 0 | 1453 |
| GALLOP | 1 | 735 | 2004 | 3523 | 2730 | 131 | 95 | 36 | 0 | 547 | 57 | 0 | 0 | 1 | 767 | 879 | 153 | 2635 |
| HEAVY_STRIKE | 2 | 512 | 1072 | 281 | 281 | 99 | 99 | 0 | 0 | 376 | 37 | 269 | 86 | 3 | 0 | 1145 | 867 | 182 |
| MARCH | 1 | 725 | 3090 | 5232 | 5016 | 107 | 37 | 70 | 0 | 443 | 175 | 0 | 0 | 4 | 229 | 1204 | 28 | 4979 |
| MOBILIZE | 1 | 769 | 2102 | 3685 | 3685 | 112 | 112 | 0 | 0 | 541 | 116 | 0 | 0 | 0 | 0 | 852 | 6 | 3573 |
| PINCER | 1 | 471 | 2459 | 130 | 130 | 22 | 22 | 0 | 0 | 309 | 140 | 48 | 10 | 1 | 0 | 1121 | 4160 | 108 |
| REPOSITION | 1 | 777 | 1293 | 2158 | 1881 | 213 | 153 | 60 | 0 | 529 | 35 | 0 | 0 | 0 | 292 | 468 | 28 | 1728 |

#### Card usage — B (all matches)

| Card | apCost | drawn | held | opportunityDecisions | exclusiveOpportunityDecisions | played | exclusive | generic | converted | discarded | unusedAtFinish | hpDamage | kills | immediateWins | np_NO_ELIGIBLE_UNIT | np_INSUFFICIENT_AP | np_NO_LEGAL_TARGET_OR_PATH | np_LEGAL_NOT_CHOSEN |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1 | 745 | 3266 | 957 | 957 | 7 | 7 | 0 | 352 | 195 | 191 | 20 | 6 | 0 | 226 | 1490 | 4361 | 950 |
| ASSAULT | 1 | 1431 | 6521 | 1954 | 1954 | 382 | 382 | 0 | 0 | 663 | 386 | 821 | 147 | 18 | 0 | 2527 | 9220 | 1572 |
| CAVALRY_CHARGE | 1 | 514 | 1276 | 976 | 976 | 195 | 195 | 0 | 182 | 67 | 70 | 235 | 61 | 3 | 320 | 403 | 738 | 781 |
| FORTIFY | 1 | 782 | 1070 | 1630 | 1514 | 631 | 56 | 575 | 0 | 121 | 30 | 0 | 0 | 0 | 132 | 340 | 0 | 1458 |
| GALLOP | 1 | 740 | 1981 | 3469 | 2679 | 127 | 90 | 37 | 0 | 560 | 53 | 0 | 0 | 1 | 770 | 856 | 151 | 2589 |
| HEAVY_STRIKE | 2 | 517 | 1085 | 285 | 285 | 98 | 98 | 0 | 0 | 384 | 35 | 267 | 86 | 3 | 0 | 1143 | 876 | 187 |
| MARCH | 1 | 721 | 3101 | 5211 | 5007 | 105 | 37 | 68 | 0 | 442 | 174 | 0 | 0 | 4 | 218 | 1174 | 27 | 4970 |
| MOBILIZE | 1 | 765 | 2137 | 3726 | 3726 | 112 | 112 | 0 | 0 | 540 | 113 | 0 | 0 | 0 | 0 | 850 | 6 | 3614 |
| PINCER | 1 | 472 | 2478 | 131 | 131 | 21 | 21 | 0 | 0 | 310 | 141 | 45 | 9 | 1 | 0 | 1095 | 4162 | 110 |
| REPOSITION | 1 | 781 | 1304 | 2174 | 1911 | 210 | 149 | 61 | 0 | 536 | 35 | 0 | 0 | 0 | 278 | 474 | 25 | 1762 |

#### Card usage — C (all matches)

| Card | apCost | drawn | held | opportunityDecisions | exclusiveOpportunityDecisions | played | exclusive | generic | converted | discarded | unusedAtFinish | hpDamage | kills | immediateWins | np_NO_ELIGIBLE_UNIT | np_INSUFFICIENT_AP | np_NO_LEGAL_TARGET_OR_PATH | np_LEGAL_NOT_CHOSEN |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1 | 847 | 2884 | 1026 | 1026 | 12 | 12 | 0 | 500 | 245 | 90 | 29 | 9 | 0 | 448 | 2000 | 3843 | 1014 |
| ASSAULT | 1 | 1543 | 7301 | 2407 | 2407 | 447 | 447 | 0 | 0 | 630 | 466 | 939 | 192 | 25 | 0 | 4257 | 11083 | 1960 |
| CAVALRY_CHARGE | 1 | 535 | 1592 | 1105 | 1105 | 210 | 210 | 0 | 210 | 61 | 54 | 273 | 83 | 0 | 415 | 886 | 1315 | 895 |
| FORTIFY | 1 | 889 | 1100 | 1714 | 1545 | 681 | 80 | 601 | 0 | 176 | 32 | 0 | 0 | 0 | 186 | 352 | 0 | 1465 |
| GALLOP | 1 | 828 | 2177 | 4050 | 3077 | 172 | 113 | 59 | 0 | 589 | 67 | 0 | 0 | 2 | 906 | 1433 | 250 | 2964 |
| HEAVY_STRIKE | 2 | 590 | 1295 | 338 | 338 | 153 | 153 | 0 | 0 | 395 | 42 | 415 | 142 | 5 | 0 | 1657 | 1040 | 185 |
| MARCH | 1 | 776 | 3163 | 5856 | 5491 | 165 | 88 | 77 | 0 | 467 | 144 | 0 | 0 | 3 | 340 | 1893 | 94 | 5403 |
| MOBILIZE | 1 | 804 | 2439 | 4539 | 4539 | 124 | 124 | 0 | 0 | 541 | 139 | 0 | 0 | 2 | 0 | 1452 | 31 | 4415 |
| PINCER | 1 | 480 | 3055 | 166 | 166 | 17 | 17 | 0 | 0 | 300 | 163 | 40 | 8 | 1 | 0 | 2111 | 5601 | 149 |
| REPOSITION | 1 | 896 | 1364 | 2396 | 1965 | 259 | 170 | 89 | 0 | 602 | 35 | 0 | 0 | 0 | 491 | 656 | 39 | 1795 |

## 5. OOS manifest（固定驗證組；A / C）

| Run | Manifest | AI policy | Node | Wall time (s) |
|---|---:|---:|---:|---:|
| A | OOS | 1D.1 / (PR #5) | v22.23.5 | 211 |
| C | OOS | 1D.1a / TURN_END_1D1A | v22.23.5 | 217 |

#### Main metrics — MATRIX

| Metric | A | C | Δ C − A |
|---|---:|---:|---:|
| Matches | 84 | 84 | 0 |
| Completed Matches | 84 | 84 | 0 |
| Failed Matches | 0 | 0 | 0 |
| KING_KILLED | 27 | 42 | 15 |
| BASE_CAPTURED | 7 | 8 | 1 |
| DRAW_NO_PROGRESS | 44 | 24 | -20 |
| DRAW_TURN_LIMIT | 6 | 10 | 4 |
| Draw Rate | 59.5% | 40.5% | -19.0% |
| Avg Player Turns | 35.85 | 37.62 | 1.77 |
| Avg First HP Damage Turn | 4.58 | 4.98 | 0.40 |
| Matches without HP damage | 1 | 0 | -1 |
| AP Utilization | 55.7% | 72.0% | 16.3% |
| Full AP End Turn Rate | 32.9% | 17.5% | -15.4% |
| Avg HP Damage | 18.50 | 22.70 | 4.20 |
| Avg Cards Played | 21.23 | 24.14 | 2.92 |
| Avg Decision Count | 113.32 | 131.85 | 18.52 |
| Budget Exhaustion | 0 | 224 | 224 |
| Invalid Actions | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2197.24 | 2286.13 | 88.89 |

#### Main metrics — EXTREME

| Metric | A | C | Δ C − A |
|---|---:|---:|---:|
| Matches | 12 | 12 | 0 |
| Completed Matches | 12 | 12 | 0 |
| Failed Matches | 0 | 0 | 0 |
| KING_KILLED | 5 | 7 | 2 |
| BASE_CAPTURED | 2 | 1 | -1 |
| DRAW_NO_PROGRESS | 5 | 3 | -2 |
| DRAW_TURN_LIMIT | 0 | 1 | 1 |
| Draw Rate | 41.7% | 33.3% | -8.3% |
| Avg Player Turns | 28.50 | 28.25 | -0.25 |
| Avg First HP Damage Turn | 4.33 | 4.83 | 0.50 |
| Matches without HP damage | 0 | 0 | 0 |
| AP Utilization | 60.0% | 80.2% | 20.2% |
| Full AP End Turn Rate | 30.7% | 9.4% | -21.4% |
| Avg HP Damage | 17.50 | 20.25 | 2.75 |
| Avg Cards Played | 18.50 | 20.75 | 2.25 |
| Avg Decision Count | 96.00 | 105.58 | 9.58 |
| Budget Exhaustion | 0 | 33 | 33 |
| Invalid Actions | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2164.75 | 2039.25 | -125.50 |

#### Main metrics — ALL

| Metric | A | C | Δ C − A |
|---|---:|---:|---:|
| Matches | 96 | 96 | 0 |
| Completed Matches | 96 | 96 | 0 |
| Failed Matches | 0 | 0 | 0 |
| KING_KILLED | 32 | 49 | 17 |
| BASE_CAPTURED | 9 | 9 | 0 |
| DRAW_NO_PROGRESS | 49 | 27 | -22 |
| DRAW_TURN_LIMIT | 6 | 11 | 5 |
| Draw Rate | 57.3% | 39.6% | -17.7% |
| Avg Player Turns | 34.93 | 36.45 | 1.52 |
| Avg First HP Damage Turn | 4.55 | 4.96 | 0.41 |
| Matches without HP damage | 1 | 0 | -1 |
| AP Utilization | 56.1% | 72.8% | 16.7% |
| Full AP End Turn Rate | 32.7% | 16.7% | -16.0% |
| Avg HP Damage | 18.38 | 22.40 | 4.02 |
| Avg Cards Played | 20.89 | 23.72 | 2.83 |
| Avg Decision Count | 111.16 | 128.56 | 17.41 |
| Budget Exhaustion | 0 | 257 | 257 |
| Invalid Actions | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2193.18 | 2255.27 | 62.09 |

#### Draw rate per strategy pair (84-match matrix; unordered pair, 4 matches each)

| Pair | A | C |
|---|---:|---:|
| AGGRESSIVE vs AGGRESSIVE | 2/4 | 0/4 |
| AGGRESSIVE vs BALANCED | 2/4 | 2/4 |
| AGGRESSIVE vs CAVALRY_RUSH | 1/4 | 2/4 |
| AGGRESSIVE vs DEFENSIVE | 4/4 | 0/4 |
| AGGRESSIVE vs RANDOM | 0/4 | 0/4 |
| AGGRESSIVE vs TACTICAL | 0/4 | 2/4 |
| BALANCED vs BALANCED | 4/4 | 2/4 |
| BALANCED vs CAVALRY_RUSH | 2/4 | 2/4 |
| BALANCED vs DEFENSIVE | 4/4 | 1/4 |
| BALANCED vs RANDOM | 0/4 | 0/4 |
| BALANCED vs TACTICAL | 3/4 | 2/4 |
| CAVALRY_RUSH vs CAVALRY_RUSH | 4/4 | 4/4 |
| CAVALRY_RUSH vs DEFENSIVE | 4/4 | 1/4 |
| CAVALRY_RUSH vs RANDOM | 0/4 | 0/4 |
| CAVALRY_RUSH vs TACTICAL | 2/4 | 2/4 |
| DEFENSIVE vs DEFENSIVE | 4/4 | 2/4 |
| DEFENSIVE vs RANDOM | 3/4 | 2/4 |
| DEFENSIVE vs TACTICAL | 3/4 | 2/4 |
| RANDOM vs RANDOM | 4/4 | 4/4 |
| RANDOM vs TACTICAL | 0/4 | 0/4 |
| TACTICAL vs TACTICAL | 4/4 | 4/4 |

#### Extreme lineups (formation pair; 2 matches each)

| Formation pair | A | C |
|---|---:|---:|
| I0/A0/C0 vs 均衡陣 | KING_KILLED, KING_KILLED | KING_KILLED, KING_KILLED |
| I0/A1/C4 vs 均衡陣 | DRAW_NO_PROGRESS, DRAW_NO_PROGRESS | KING_KILLED, DRAW_TURN_LIMIT |
| I0/A2/C3 vs 均衡陣 | BASE_CAPTURED, BASE_CAPTURED | BASE_CAPTURED, KING_KILLED |
| I0/A4/C2 vs 均衡陣 | KING_KILLED, KING_KILLED | KING_KILLED, DRAW_NO_PROGRESS |
| I2/A0/C3 vs 均衡陣 | DRAW_NO_PROGRESS, DRAW_NO_PROGRESS | DRAW_NO_PROGRESS, KING_KILLED |
| I4/A2/C0 vs 均衡陣 | DRAW_NO_PROGRESS, KING_KILLED | DRAW_NO_PROGRESS, KING_KILLED |

#### Per strategy (seat-level, matrix only)

| Strategy | A | C |
|---|---:|---:|
| RANDOM | AP 59.1% · cards/match 8.3 · 1st dmg 6.3 | AP 59.0% · cards/match 9.1 · 1st dmg 6.5 |
| AGGRESSIVE | AP 66.7% · cards/match 11.6 · 1st dmg 3.8 | AP 86.8% · cards/match 13.8 · 1st dmg 4.3 |
| DEFENSIVE | AP 39.9% · cards/match 9.6 · 1st dmg 4.3 | AP 65.1% · cards/match 11.0 · 1st dmg 4.3 |
| CAVALRY_RUSH | AP 61.8% · cards/match 12.5 · 1st dmg 4.8 | AP 70.4% · cards/match 13.0 · 1st dmg 4.9 |
| BALANCED | AP 47.1% · cards/match 10.1 · 1st dmg 4.5 | AP 72.1% · cards/match 12.9 · 1st dmg 4.8 |
| TACTICAL | AP 61.7% · cards/match 11.5 · 1st dmg 3.8 | AP 77.9% · cards/match 12.7 · 1st dmg 5.2 |

#### Result reasons

| Reason | A | C |
|---|---:|---:|
| BASE_CAPTURED | 9 | 9 |
| DRAW_NO_PROGRESS | 49 | 27 |
| DRAW_TURN_LIMIT | 6 | 11 |
| KING_KILLED | 32 | 49 |

#### Paired outcome transitions A → C (same match seeds)

| Before | After | Count |
|---|---:|---:|
| BASE_CAPTURED | BASE_CAPTURED | 6 |
| BASE_CAPTURED | KING_KILLED | 3 |
| DRAW | DRAW | 28 |
| DRAW | KING_KILLED | 27 |
| KING_KILLED | BASE_CAPTURED | 3 |
| KING_KILLED | DRAW | 10 |
| KING_KILLED | KING_KILLED | 19 |

Both wins, same winner: 29; both wins, winner changed: 2.
Identical result and turn count: 15 / 96.

#### Draw signals (non-exclusive; signals are not proven causes)

| Signal | A | C |
|---|---:|---:|
| AP_UNDERUTILIZATION | 50 | 13 |
| DEFENSIVE_DEADLOCK | 55 | 38 |
| EARLY_STAGNATION | 1 | 0 |
| EXTREME_FORMATION_LIMITATION | 5 | 4 |
| LACK_OF_OFFENSIVE_MOBILITY | 7 | 12 |
| POLICY_PASSIVITY | 0 | 15 |
| RANDOM_POLICY | 7 | 6 |
| REPETITIVE_BOARD | 52 | 33 |
| SEARCH_BUDGET_LIMITATION | 0 | 14 |

| Draw classification | A | C |
|---|---:|---:|
| MULTIPLE_FACTORS | 55 | 38 |

#### END_TURN reasons (decision diagnostics; `UNCLASSIFIED` = run without 1D.1a diagnostics)

| Reason | A | C |
|---|---:|---:|
| AP_EXHAUSTED | 0 | 1094 |
| DRAW_PREFERRED | 0 | 17 |
| END_TURN_HIGHEST_SCORE | 0 | 974 |
| ONLY_END_TURN | 0 | 842 |
| RANDOM_POLICY | 0 | 510 |
| SEARCH_BUDGET_EXHAUSTED | 0 | 4 |
| UNCLASSIFIED | 3312 | 0 |

#### Card usage — A (all matches)

| Card | apCost | drawn | held | opportunityDecisions | exclusiveOpportunityDecisions | played | exclusive | generic | converted | discarded | unusedAtFinish | hpDamage | kills | immediateWins | np_NO_ELIGIBLE_UNIT | np_INSUFFICIENT_AP | np_NO_LEGAL_TARGET_OR_PATH | np_LEGAL_NOT_CHOSEN |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1 | 769 | 3384 | 933 | 933 | 12 | 12 | 0 | 379 | 210 | 168 | 24 | 6 | 0 | 324 | 1517 | 4413 | 921 |
| ASSAULT | 1 | 1554 | 7020 | 2244 | 2244 | 407 | 407 | 0 | 0 | 757 | 390 | 851 | 192 | 17 | 0 | 2886 | 9833 | 1837 |
| CAVALRY_CHARGE | 1 | 555 | 1556 | 1071 | 1071 | 198 | 198 | 0 | 212 | 70 | 75 | 237 | 65 | 3 | 293 | 567 | 1180 | 873 |
| FORTIFY | 1 | 873 | 1095 | 1706 | 1594 | 693 | 106 | 587 | 0 | 153 | 27 | 0 | 0 | 0 | 137 | 325 | 0 | 1488 |
| GALLOP | 1 | 856 | 2044 | 3572 | 2736 | 135 | 95 | 40 | 0 | 667 | 54 | 0 | 0 | 1 | 799 | 1012 | 167 | 2641 |
| HEAVY_STRIKE | 2 | 549 | 1268 | 297 | 297 | 92 | 92 | 0 | 0 | 414 | 43 | 250 | 82 | 3 | 0 | 1386 | 1072 | 205 |
| MARCH | 1 | 772 | 3466 | 5828 | 5635 | 113 | 52 | 61 | 0 | 500 | 159 | 0 | 0 | 2 | 174 | 1418 | 48 | 5583 |
| MOBILIZE | 1 | 800 | 2605 | 4522 | 4522 | 109 | 109 | 0 | 0 | 580 | 111 | 0 | 0 | 0 | 0 | 1098 | 7 | 4413 |
| PINCER | 1 | 470 | 2595 | 152 | 152 | 21 | 21 | 0 | 0 | 306 | 143 | 50 | 9 | 1 | 0 | 1216 | 4349 | 131 |
| REPOSITION | 1 | 867 | 1351 | 2229 | 1867 | 225 | 147 | 78 | 0 | 610 | 32 | 0 | 0 | 0 | 388 | 521 | 19 | 1720 |

#### Card usage — C (all matches)

| Card | apCost | drawn | held | opportunityDecisions | exclusiveOpportunityDecisions | played | exclusive | generic | converted | discarded | unusedAtFinish | hpDamage | kills | immediateWins | np_NO_ELIGIBLE_UNIT | np_INSUFFICIENT_AP | np_NO_LEGAL_TARGET_OR_PATH | np_LEGAL_NOT_CHOSEN |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| ARROW_VOLLEY | 1 | 868 | 2805 | 1074 | 1074 | 9 | 9 | 0 | 514 | 240 | 105 | 14 | 3 | 0 | 637 | 1857 | 3534 | 1065 |
| ASSAULT | 1 | 1583 | 8155 | 2782 | 2782 | 455 | 455 | 0 | 0 | 678 | 450 | 962 | 191 | 26 | 0 | 5081 | 12548 | 2327 |
| CAVALRY_CHARGE | 1 | 594 | 1500 | 1136 | 1136 | 234 | 234 | 0 | 253 | 53 | 54 | 314 | 116 | 3 | 492 | 790 | 1093 | 902 |
| FORTIFY | 1 | 913 | 1146 | 1817 | 1671 | 683 | 88 | 595 | 0 | 188 | 42 | 0 | 0 | 0 | 170 | 378 | 0 | 1583 |
| GALLOP | 1 | 903 | 2171 | 3976 | 2909 | 169 | 111 | 58 | 0 | 669 | 65 | 0 | 0 | 4 | 1037 | 1377 | 235 | 2798 |
| HEAVY_STRIKE | 2 | 590 | 1350 | 340 | 340 | 142 | 142 | 0 | 0 | 401 | 47 | 392 | 131 | 5 | 0 | 1811 | 1086 | 198 |
| MARCH | 1 | 827 | 3436 | 6366 | 5941 | 172 | 83 | 89 | 0 | 510 | 145 | 0 | 0 | 2 | 365 | 2113 | 132 | 5858 |
| MOBILIZE | 1 | 848 | 2627 | 4876 | 4876 | 125 | 125 | 0 | 0 | 587 | 136 | 0 | 0 | 0 | 0 | 1529 | 44 | 4751 |
| PINCER | 1 | 479 | 2902 | 136 | 136 | 17 | 17 | 0 | 0 | 312 | 150 | 39 | 6 | 0 | 0 | 2054 | 5430 | 119 |
| REPOSITION | 1 | 928 | 1448 | 2554 | 2004 | 271 | 173 | 98 | 0 | 626 | 31 | 0 | 0 | 0 | 669 | 713 | 18 | 1831 |

## 6. 限制
- 96 場、單一 seed 組、沒有信賴區間；配對轉移中的變化大部分來自決策改變後的整場分歧（「蝴蝶效應」），不能逐場歸因。
- 和局訊號是啟發式門檻（`AI_DRAW_DIAGNOSTICS.md` §3），非互斥、不是因果證明。A 的診斷沒有 1D.1a 的 END_TURN 原因（`UNCLASSIFIED`），所以 A 的 `POLICY_PASSIVITY` 永遠是 0、`SEARCH_BUDGET_LIMITATION` 也無法計算 —— A 欄的這兩個訊號不可比較。
- A 的 `Budget Exhaustion = 0` 是因為 PR #5 只在 Beam 本身截斷時標記；B / C 的計數包含新的生成 / dry-run 預算，兩者定義不同。
- Runtime 是單機、依序執行的量測；A 在另一個 worktree 執行，且 A-IN 執行期間有少量其他工作，不作效能結論（效能見 `AI_BENCHMARK_REPORT.md`）。

## 7. Phase 1D.1b 重跑（96 場 IN manifest；§1–§6 的 1D.1a 結果保留不變）

> **Engineering Smoke Test — Not Balance Evidence.** 1D.1b **尚未**在 OOS manifest 上重新驗證；§5 的 OOS 數據屬於 1D.1a policy。

- **輸入**：原 IN manifest（相同策略配對、陣容、match seed、agent seed、v1.2-baseline），Experiment C 設定（`TURN_END_1D1A`）。
- **兩個 run**（皆以 1D.1b 的 runner 執行，runner 會在每個決策比對 `work` 與該席位 `search` 設定）：
  - `1D.1a` = commit `bef4d6f` 的 AI（獨立 worktree），`docs/reports/ai-smoke-results/C-IN-1D1a-remeasured.json`。結果、回合數、AP、卡牌統計與 §4 的 `C-IN.json` 96/96 相同（決定論），差別只在多了預算量測欄位。
  - `1D.1b` = 本次修正，`C-IN-1D1b.json`。
- **Budget Exhaustion**（正常到達上限）與 **Budget Violation**（決策回報的工作量超過設定上限）分開計算；兩個 run 都有 11,744 / 11,747 個決策帶有工作量資料。

| Metric | 1D.1a | 1D.1b |
|---|---:|---:|
| Completed Matches | 96 | 96 |
| Invalid Actions | 0 | 0 |
| Engine / Agent Failures | 0 | 0 |
| Unexpected Surrenders | 0 | 0 |
| Safety Cap Exceeded | 0 | 0 |
| Draw Rate | 37.50% | 37.50% |
| AP Utilization | 72.2% | 72.2% |
| Full AP End Turn Rate | 17.5% | 17.5% |
| Average Player Turns | 34.95 | 34.95 |
| Budget Exhaustion Count | 281 | 281 |
| **Budget Violations** | **274**（實測） | **0** |
| 最大單一決策 generated（上限 8,192） | 8,367 | 8,192 |
| 最大單一決策 card dry-runs（上限 8,192） | 8,192 | 8,137 |

#### Main metrics — ALL

| Metric | 1D.1a | 1D.1b | Δ 1D.1b − 1D.1a |
|---|---:|---:|---:|
| Matches | 96 | 96 | 0 |
| Completed Matches | 96 | 96 | 0 |
| Failed Matches | 0 | 0 | 0 |
| KING_KILLED | 47 | 47 | 0 |
| BASE_CAPTURED | 13 | 13 | 0 |
| DRAW_NO_PROGRESS | 28 | 28 | 0 |
| DRAW_TURN_LIMIT | 8 | 8 | 0 |
| Draw Rate | 37.5% | 37.5% | 0.0% |
| Avg Player Turns | 34.95 | 34.95 | 0.00 |
| Avg First HP Damage Turn | 4.71 | 4.71 | 0.00 |
| Matches without HP damage | 3 | 3 | 0 |
| AP Utilization | 72.2% | 72.2% | 0.0% |
| Full AP End Turn Rate | 17.5% | 17.5% | 0.0% |
| Avg HP Damage | 21.28 | 21.28 | 0.00 |
| Avg Cards Played | 23.33 | 23.33 | 0.00 |
| Avg Decision Count | 122.33 | 122.36 | 0.03 |
| Budget Exhaustion | 281 | 281 | 0 |
| Budget Violations | 274 | 0 | -274 |
| Max Generated / Decision | 8367 | 8192 | -175 |
| Max Card Dry-runs / Decision | 8192 | 8137 | -55 |
| Invalid Actions | 0 | 0 | 0 |
| Unexpected Surrenders | 0 | 0 | 0 |
| Avg Match Runtime (ms) | 2340.00 | 2321.99 | -18.01 |

**差異**
- 96 場的結果與回合數**完全相同**（36 和、47 擊殺主帥、13 攻陷本陣）。F08 在這組 seed 上沒有改變任何勝負：1D.1a 的 274 次超額分布在 28 場對局，全部包含 TACTICAL（單步策略只用 Host 的根合法清單，不做深層生成）；單一決策最多超出 175 個子行動（8,367 / 8,192）。在這組 seed 上，被 1D.1b 截掉的多餘候選沒有改變任何對局的走向。
- 決策總數 +3：case 50（CAVALRY_RUSH vs DEFENSIVE）、52（DEFENSIVE vs BALANCED）、76（BALANCED vs TACTICAL）各多 1 次戰術轉換，三場都是和局（DRAW_TURN_LIMIT / DRAW_NO_PROGRESS / DRAW_NO_PROGRESS），結果與回合數不變。這與 F09 一致：回合結束必然和局且沒有 AP 時，轉換的值現在等於 END_TURN（不再加上用不到的牌的效用），兩者同分後由既有的 tie-break 選擇。沒有保存逐步行動，所以「多出的轉換發生在最後一回合」是依據 F09 的推論，未逐步驗證。
- 沒有為了維持數據而調整任何權重。
