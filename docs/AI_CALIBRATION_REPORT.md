# AI Calibration Report — Phase 1D.3a

> 狀態：**工程校準，不是平衡證據**。Ruleset `v1.2-baseline` 所有數值不變；正式 7,200 場**未執行**（只做 dry run）。
> 計畫與事前寫定的選擇規則：[AI_CALIBRATION_PLAN.md](AI_CALIBRATION_PLAN.md)。弓兵 profile：[ARCHER_PRESSURE_PROFILE.md](ARCHER_PRESSURE_PROFILE.md)。
> 原始比較資料：`docs/reports/calibration-1d3a/`（tuning-comparison.json、validation-comparison.json、cross-validation.md、archer-pressure.md、decision-benchmark.txt）。

## 0. 結論

| 問題 | 答案 |
|---|---|
| 正式預設 AI | **不變：BASELINE_1D1B（BALANCED，評估模型 TURN_END_1D1A）**。依事前規則（PLAN §5）tuning 沒有候選通過「和局率 ≤ −5 pp」條件 |
| 獨立驗證對象 | CANDIDATE_A（在 tuning 後、產生驗證設定前凍結，PLAN §10） |
| 驗證結果 | A 的和局率 56.3 % → 40.3 %（配對差 −16.0 pp，95 % bootstrap [−27.1, −4.9]，McNemar p = 0.0067） |
| 為什麼驗證結果不直接換掉預設 AI | 選擇規則在看到驗證前已寫定；用驗證結果反過來改選擇，會讓驗證資料變成 tuning 資料（任務規格明文禁止）。需要新的獨立驗證才能採用 A（§7） |
| 強度 | A 對 BASELINE 交叉驗證 1-3-4（8 場，37.5 %）——**沒有**證據顯示 A 比較強，樣本太小 |
| AI_POLICY_VERSION | `1D.1b` → `1D.3a`（新增評估模型與權重鍵；預設 BALANCED 行為逐場不變，見 §1.2） |

## 1. 實作摘要

### 1.1 評估模型 `TURN_END_1D3A`
以 `TURN_END_1D1A` 為基礎加上四個由權重控制的項（權重 0 時與 1D1A 完全相同，有測試）：`offenseEmphasis`（0.5 × 自方進攻分）、`focusFire`、`stagnationEngagement`（停滯階段倍率；落後 > 2 時關閉）、`archerPressure`。細節：[AI_EVALUATION_SPEC.md §14](AI_EVALUATION_SPEC.md)。沒有改搜尋（[AI_SEARCH_SPEC.md](AI_SEARCH_SPEC.md) Phase 1D.3a 補充）。

### 1.2 預設 AI 不變的證據
- Pilot C（72 場）以 1D.3a 程式碼完整重跑：72 / 72 場除 `versions.aiPolicy` 與 digest 外逐欄相同。
- `DEFAULT_WEIGHTS` 的新權重鍵全部為 0（`CALIBRATION_TERMS_OFF`）；`smoke:ai` 96 / 96 與 1D.1b 相同（§9）。

## 2. 歷史和局分析（baseline，Pilot A 144 場以 engagement 診斷重跑；與歷史 digest 228 / 228 相同）

### 2.1 事實（測量值）
- 有合法基本攻擊的己方回合占 26 %；有合法攻擊卻沒攻擊的回合只有 **2.8 %**。→ AI 不是「有攻擊不打」。
- 移動反覆（下一步走回原格）31 %（F07 46 %）。
- 12 場 case study（`reports/1d3a-case-study/pilot-a-12.json`，以 DETAILED 診斷重跑，12 / 12 與存檔 digest 相同）中可量測的 84 次「反覆移動 vs END_TURN」：反覆移動的分數只比 END_TURN 高中位數 **0.150**，正好等於 `apEfficiency 0.15 × 1 AP`。也就是說：**AI 把 AP 用在沒有意義的移動，是因為評估函數獎勵「使用 AP」本身**，而不是因為那一步有位置價值。
- ARROW_VOLLEY：1,230 次「可以獨占打出」的機會只打出 22 次，轉換 846 次。case study 中 65 次合法 volley 的決策有 53 次選了其他攻擊（分數差中位數 1.82）；**volley 合法時轉換掉它的次數為 0**。→ volley 很少打，是因為當下有更好的攻擊，不是錯誤丟棄。
- 34–46 % 的和局結束時有一方只剩主帥（`LACK_OF_OFFENSIVE_MOBILITY`）。
- tuning 中 A 的 no-progress 和局：最後一段無進展期間合法攻擊次數 = 0。
- Pilot C（主帥 HP 3 的實驗 ruleset，僅供參考）：和局 14 → 6，只剩主帥的和局 7 → 1。
- TACTICAL（有搜尋）也大量和局。

代表性 case（Pilot A，`pilot-a-formation-144`）：

| index | 對戰 | 結果 | 回合 | 和局訊號 | END_TURN 原因（最高分 / AP 用盡 / 唯一） | 反覆移動 / 移動 |
|---:|---|---|---:|---|---|---|
| 0（seed 690056501） | F01 vs F01 | DRAW_NO_PROGRESS | 41 | AP_UNDERUTILIZATION、REPETITIVE_BOARD、DEFENSIVE_DEADLOCK、POLICY_PASSIVITY | 24 / 10 / 7 | 1 / 14 |
| 1（658982667） | F01 vs F01 | DRAW_NO_PROGRESS | 45 | REPETITIVE_BOARD、DEFENSIVE_DEADLOCK | 15 / 9 / 21 | 15 / 32 |
| 33（2415950807） | F02 vs F02 | DRAW_NO_PROGRESS | 45 | REPETITIVE_BOARD、DEFENSIVE_DEADLOCK | 15 / 12 / 18 | 17 / 38 |
| 37（3408268362） | F02 vs F03 | DRAW_TURN_LIMIT | 60 | REPETITIVE_BOARD、DEFENSIVE_DEADLOCK | 29 / 10 / 20（+1 DRAW_PREFERRED） | 9 / 40 |
| 3（3373159662） | F01 vs F01 | KING_KILLED | 13 | — | 1 / 4 / 7 | 1 / 7 |

### 2.2 假說（未證實）
- H1：和局主要來自**一步視野**無法規劃多回合包圍，加上殘局攻擊力不足（只剩主帥時無法再造成威脅）。支持：停滯期合法攻擊 = 0、TACTICAL 也和局、主帥 HP 3 大幅降低和局。
- H2：`apEfficiency` 讓「動一下」比「結束回合」高分，造成反覆移動與重複盤面。支持：分數差正好 0.150。反證風險：降低它可能讓 AI 更被動。
- H3：和局門檻（20 回合無進展 / 60 回合）與 7×7 棋盤、主帥 HP 4 的組合偏向和局。這是**規則問題**，不在 1D.3a 處理範圍（不得修改正式數值）。

## 3. Balanced 校準（tuning，48 場 / policy，seed 3131，CRN 配對）

| 指標 | Baseline | A | B | C |
|---|---:|---:|---:|---:|
| 和局率 | 56.3 % | 54.2 % | 58.3 % | 56.3 % |
| 首次 HP 傷害回合 | 4.44 | 2.85 | 2.88 | 2.85 |
| 每 AP HP 傷害 | 0.383 | 0.468 | 0.463 | 0.482 |
| 回合上限和局 | 20.8 % | 8.3 % | 8.3 % | 8.3 % |
| 無進展和局 | 35.4 % | 45.8 % | 50.0 % | 47.9 % |
| 重複盤面率 | 18.3 % | 20.7 % | 22.5 % | 22.5 % |

- 配對和局差：A −2.1 pp [−20.8, +16.7]、B +2.1、C 0；McNemar p = 1.0（全部）。所有 gate 0 失敗、0 違規。
- 判讀：三個候選都讓戰鬥**提早開始**、每 AP 傷害提高，但和局只從「回合上限」移到「無進展」，總和局率不變。
- 依 PLAN §5：**沒有候選通過條件 1**。選擇 = BASELINE_1D1B。不做修正輪（理由見 PLAN §10）。

## 4. 獨立驗證（144 對，seed 3132，tuning 從未使用；選擇在產生設定前凍結）

| 指標 | Baseline | A |
|---|---:|---:|
| 和局率 | 56.3 % | **40.3 %** |
| 無進展 / 回合上限和局 | 41.7 % / 14.6 % | 35.4 % / 4.9 % |
| 斬首 / 破營 | 62 / 1 | 83 / 3 |
| 首次 HP 傷害回合 | 4.30 | 2.94 |
| 每 AP HP 傷害 | 0.421 | 0.519 |
| 有傷害的回合 | 27.8 % | 34.9 % |
| 重複盤面率 | 19.3 % | 19.1 % |
| REPETITIVE_BOARD 和局 | 50.7 % | 38.2 % |
| AP 使用率 | 69.0 % | 69.9 % |
| 平均回合 | 40.17 | 33.47 |
| 反覆移動 | 31.2 % | 25.8 % |
| 創造攻擊機會的移動 | 9.7 % | 16.3 % |
| 暴露主帥的移動 | 0.4 % | 0.5 % |
| 獨占打出率（全部卡牌） | 7.6 % | 8.4 % |
| ARROW_VOLLEY 獨占 / 機會 / 轉換 | 19 / 1281 / 912 | 27 / 1206 / 771 |

- 配對：和局 → 分勝負 45、分勝負 → 和局 22，McNemar p = 0.0067；Δ和局 −16.0 pp [−27.1, −4.9]；Δ回合 −6.69 [−9.83, −3.53]；Δ每 AP 傷害 +0.088 [+0.063, +0.115]。
- 轉移：DRAW→DRAW 36、KK→KK 41、DRAW→KK 42、KK→DRAW 21、DRAW→BC 3、BC→DRAW 1；兩邊都分勝負時同一方勝 33、換人勝 8。
- 0 失敗、0 違規。驗證完整度：144 / 144 完成。

### 4.1 tuning 與驗證不一致
tuning 的 48 場是 12 組事先固定的對戰（偏重鏡像與高和局組合），n 小、CI 寬（±19 pp）。驗證用 8 種陣型的完整 36 組對戰。兩者**都不能**單獨當作 A 的最終結論：tuning 低估或驗證高估都有可能。誠實結論是「A 提高進攻性的效果穩定重現；降低和局率的效果只在較大的驗證樣本出現」。

## 5. 策略交叉驗證（A 為 SEL，F01 vs F01，每組 8 場，seed 3133）

| 對手 | 勝-敗-和 | 對戰分數 |
|---|---|---:|
| BASE（BASELINE_1D1B） | 1-3-4 | 37.5 % |
| AGGRESSIVE | 3-3-2 | 50.0 % |
| DEFENSIVE | 3-0-5 | 68.8 % |
| CAVALRY_RUSH | 1-0-7 | 56.3 % |
| TACTICAL | 0-4-4 | 25.0 % |
| RANDOM | 8-0-0 | 100 % |

- SEL 的敗局全部是被斬首（BASE 3、AGG 3、TAC 4）；暴露主帥的移動接近 0，所以不是「主動送主帥」，而是進攻時防守變薄。
- 0 失敗、0 違規、47 次搜尋預算用盡（TACTICAL 預設預算）。
- 限制：每組 8 場，單一陣型；只能說「沒看到 A 比 BASE 強」，不能說 A 比較弱。

## 6. ARCHER_PRESSURE（56 場，seed 3134）
摘要見 [ARCHER_PRESSURE_PROFILE.md](ARCHER_PRESSURE_PROFILE.md)。0 失敗、0 違規、0 陣容不符；4 弓陣型的傷害約 95 % 來自弓兵；ARROW_VOLLEY 仍很少獨占打出；無弓兵陣型（F07）時退化為接近 baseline。沒有對照組，**不是**強度證據。

## 7. AI Policy 選擇

| 項目 | 值 |
|---|---|
| 正式預設 | BASELINE_1D1B（不變） |
| 候選中最好 | CANDIDATE_A |
| 採用 A 需要的條件 | 一組新的獨立 seed（不可為 3131–3134）重做 144 對驗證，且事先寫定條件；並以更大的交叉驗證（建議每組 ≥ 32 場、多陣型）確認對 BASE 不顯著較弱 |
| 正式 7,200 場使用 | baseline（manifest hash `52111dbe…`，見 §8） |

## 8. 正式實驗準備度（只做 dry run）
- `formal-s1-formation-7200.json` 不變（configHash `cdbe0d87…` 相同）。manifest hash 因 `aiPolicy` 進入 identity 而改為 `52111dbe4c9358f5bcf6b67ea7a9fbade38ed0533e2ef64d6b3469630c8b2cfd`（1D.1b：`d4c508c0…`，舊摘要保留）。
- 7,200 唯一、0 重複、36 cells、先手 3,600 / 3,600、A 方四種席位 × 先手組合各 1,400、0 不平衡 cell；摘要除 hash / aiPolicy 外與 1D.1b 逐欄相同（`docs/reports/simulator/formal-s1-formation-7200-1d3a/`）。
- Watchdog 已實作（初始化 30 s、每場 120 s；實測最長單場 8.04 s）。
- 時間估計：baseline 驗證 0.966 場 / 秒（2 workers）→ 7,200 場約 **2.1 小時**（與 1D.2 的約 2.0 小時一致）；若改用 A（對局較短）約 1.5 小時。

## 9. 效能
| 執行 | 場 / 秒 | 平均 | 中位數 | P95 | 最長 | 峰值 RSS |
|---|---:|---:|---:|---:|---:|---:|
| val baseline（144） | 0.966 | 2.06 s | 1.64 s | 4.94 s | 7.91 s | 300 MiB |
| val A（144） | 1.366 | 1.45 s | 1.22 s | 3.00 s | 8.04 s | 311 MiB |
| xval（48） | 1.034 | 1.91 s | 1.52 s | 3.81 s | 7.25 s | 292 MiB |
| archer（56） | 0.995 | 1.98 s | 1.36 s | 6.12 s | 6.66 s | 303 MiB |

- 同一批 240 個實戰盤面的單次決策（`tests/bench/calibration-eval.perf.ts`，各 720 次）：baseline 平均 18.44 ms、A 18.36、B 18.37、C 18.36、ARCHER_PRESSURE 16.97；每個被評估候選約 347–377 µs。新評估項**沒有可量測的額外成本**；A 比較快是因為對局較短。
- engagement 診斷占執行時間 0.8–0.9 %。

## 10. Phase 1D.3b 建議（假說，需實驗）
1. 主帥 HP 敏感度（3 / 4 / 5）——Pilot C 顯示影響很大。
2. 只剩主帥的殘局：是否需要額外勝利條件或和局判定。
3. 步兵 ZoC 對停滯的影響。
4. ARROW_VOLLEY 的 AP 效率（目前幾乎總有更好的單體攻擊）。
5. 無進展 / 回合上限門檻。
6. 多 profile 交叉確認：正式實驗同時以 BASELINE 與 A 執行一小部分 cell，確認平衡結論不依賴 AI policy。

## 11. 事實與假說的界線
本報告的數字全部來自實際執行的結果檔（gitignored 原始資料在 `reports/1d3a*/`，可用 `calibration-configs.ts` 重新產生設定並重跑，digest 決定性）。§2.2 與 §10 是假說。沒有任何 AI 決策原因是推測後寫成事實：END_TURN 原因、分數差、volley 決策都來自 DETAILED 診斷重跑。
