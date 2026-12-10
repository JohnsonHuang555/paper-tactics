# 平衡模擬器規格（BALANCE_SIMULATION_SPEC）

> 正式基準 `v1.2-baseline`；對照組 `v1.1-original`（卡牌數值）、`v1.0-original`（移動）。
> Phase 0 / 0.1 只定義規格。模擬器在 Phase 1 以正式 Game Engine 實作；**在 Engine 完成前不得宣稱任何勝率**。
> Phase 0 的 `scripts/analysis/action_search.py` 是簡化搜尋模型，**不是** Engine，不得用於勝率。

## 1. 目標
1. 規則穩定：數萬場隨機與策略對局中，不變式永不被打破、非法操作成功率 0%。
2. 量測 §6 指標，附樣本數、seed、信賴區間與 AI 限制。
3. 分階段找出影響最大的參數，避免高成本全排列。

## 2. 架構

```
packages/engine          純 TS Game Engine（唯一規則來源）
packages/ai              AI 策略，只能讀 PlayerView
packages/sim
  ├─ config/             RulesetConfig 變體（v1.2-baseline、v1.1-original、v1.0-original 與實驗變體）
  ├─ runner.ts           (matchup, seeds) → MatchResult[]
  ├─ worker.ts           worker_threads 平行
  ├─ report/             CSV / JSON / Markdown
  ├─ replay/             serializeReplay / replayGame
  └─ cli.ts
```

### 2.1 決定性
- `MatchSeed` → SplitMix64 衍生 `setupRng`、`deckRng[0|1]`、`aiRng[0|1]`；AI 只拿自己的 `aiRng`。
- 相同 `(ruleset, seed, AI 設定)` → 相同 replay hash；CI 驗證固定 seed 的 golden hash。

### 2.2 降低比較誤差
- **Common Random Numbers**：同一實驗的所有變體使用同一組 seed。
- **交換先後手**：每個 seed 跑兩場，雙方交換先手。
- 固定陣容、固定佈陣位置模板、相同 AI 設定。

### 2.3 單場輸出 `MatchResult`
| 欄位 | 說明 |
|---|---|
| `matchId`, `seed`, `rulesetVersion`, `rulesetHash`, `engineCommit` | 重現所需 |
| `seat0Formation`, `seat1Formation`, `firstSeat`, `ai0`, `ai1` | 配置 |
| `winnerSeat` / `null`, `result` | `KING_KILLED` / `BASE_CAPTURED` / `DRAW_NO_PROGRESS` / `DRAW_TURN_LIMIT` / `AFK` / `ERROR` |
| `turns` | 全域玩家回合數 |
| `events` | 完整事件流（供 §6 指標計算） |
| `illegalActionAttempts`, `illegalActionAccepted` | 後者必須為 0 |
| `replayHash` | 決定性驗證 |

## 3. AI 策略
| AI | 行為 | 用途 |
|---|---|---|
| Random | 從 `getLegalActions()` 均勻抽樣 | 規則穩定 / fuzz；**不得用於平衡結論** |
| Aggressive | 最大化本回合傷害，優先斬首線 | 壓力測試 |
| Defensive | 主帥與本陣安全優先，維持阻擊線 | 龜縮 / 和局（Experiment G） |
| Cavalry Rush | 騎兵優先疾行 / 衝鋒，目標本陣與主帥 | 速攻上限（Experiment C、G） |
| Archer Pressure | 弓兵保持距離 2~3、躲避十字相鄰 | 弓兵流（Experiment B、G） |
| Balanced | 加權評估、貪婪選本回合最佳序列 | **主要基準 AI** |
| Tactical | 本回合 Beam Search + 對手 1 層（未見牌決定化取樣） | 上限參考 |

所有 AI 只讀 `PlayerView`。戰術轉換政策需在 AI 設定中明示（例如「只轉換對本陣容無價值的卡」）。

> **Phase 1D.1 實作狀態**（`AI_STRATEGY_SPEC.md`）：已實作 Random、Aggressive、Defensive、Cavalry Rush、Balanced、Tactical 六種。與上表的差異：Random 預設是**分層**抽樣（族 → 卡 → 模式 → 宣告），均勻抽樣保留為研究對照；Tactical 只搜尋己方回合（對手 1 層停用）；Archer Pressure **尚未實作**（DECISION_LOG T-1D1-9）。所有正式 AI 預設不投降。控制實驗必須使用 Host 指定陣容（`FIXED_PRESET` / `FIXED_COMPOSITION`），策略不得覆寫；戰術轉換政策 = 期望效用比較（AI_EVALUATION_SPEC §6）。AI 亂數：Host 為每場每席提供獨立 agent seed（不是 match seed 本身）。

**重要限制**：固定陣容的 AI 對戰只能產生**條件式勝率**（給定雙方陣容與 AI），不能推論真人玩家的陣容選擇率。陣容使用率必須由真人測試或具有組軍策略的 AI 實驗提供。

## 4. 測試矩陣
F01~F08（`GDD.md` §6.1）。無序配對含鏡像 = 36 組 × 200 場（每個 seed 交換先後手）= **7,200 場**。

| 階段 | 內容 | 場數 |
|---|---|---:|
| S0 穩定性 | Random vs Random，全部陣容 | 100,000 |
| S1 基準 | `v1.2-baseline`，Balanced vs Balanced，36 組 × 200 | 7,200 |
| S1c 對照 | `v1.1-original`，同 seed | 7,200 |
| S1b 策略交叉 | 7 種 AI 兩兩（含自己），F01 鏡像 × 200 | 5,600 |
| S2 優先實驗 | Experiment A~G（§5），精簡矩陣 F01/F03/F04/F07（10 組 × 200） | 2,000 / 變體 |
| S3 交互 | S2 影響最大的 3~4 個參數 2^k 全因子 | 2,000 × 2^k |
| S4 確認 | 選定參數集完整矩陣 + S1b | 12,800 |

## 5. 實驗（S2，依優先順序）

| 實驗 | 變數 | 基準 | 對照 / 變體 | 主要觀察指標 |
|---|---|---|---|---|
| **A** | King HP | 4 | 3 | 斬首比例、主帥首次受威脅回合、前 4 回合結束率 |
| **B** | PINCER AP；ARROW_VOLLEY AP | 1；1 | 2；2（可分開跑） | 單回合最大傷害分布、步兵存活時間、F04/F06 勝率 |
| **C** | CAVALRY_CHARGE AP | 1 | 2 | 騎兵長距離移動次數、本陣勝利比例、F03 勝率 |
| **D** | Tactical Conversion | once per turn | disabled；unlimited（**只作壓力測試**，不是候選規則） | 轉換次數、各陣容勝率差、無有效手牌回合 |
| **E** | REPOSITION / MOBILIZE 張數（聯動，總數 30） | 3 / 3 | 2 / 4 | 弓兵轉陣使用次數、弓兵攻陷本陣比例 |
| **F** | 移動規則 | v1.1 差異化 | v1.0-original | 對局長度、本陣勝利比例 |
| **G** | 和局規則 × AI | hpOnly、20 / 60 | 無進展 12/16/20 × 上限 40/50/60 × 回合 20/25/30 秒；AI = Defensive、Archer Pressure、Cavalry Rush | 和局率、P90/P95 對局長度、AFK 率 |

其他候選（階段 2 後期）：先手 T1 AP 1/2、先手 T1 抽牌 0/1/2、Archer Movement（斜向 / 十字 / 八方向）、Cavalry Basic Move 1/2、步兵阻擊開/關、軍備成本方案 S0~S3。

### 5.1 影響度排序
`impact = Σ_metric |Δ_metric| / tolerance_metric`，tolerance = 目標區間半寬；取前 3~4 名進 S3。

## 6. 指標

### 6.1 驗收指標（初始目標）
| 指標 | 目標 |
|---|---|
| 先手勝率（排除和局） | 47%~53% |
| 各陣容整體勝率 | 40%~60% |
| 特定配對勝率 | ≤ 75% |
| 平均對局長度 | 16~30 個玩家回合 |
| 和局比例 | < 5% |
| 斬首比例 / 本陣比例 | 40%~70% / 30%~60% |
| 前 4 個玩家回合結束 | < 1% |
| 無有效手牌回合（C：board-aware legal） | < 5% |
| 非法操作成功率 | 0% |

### 6.2 King & Base
| 指標 | 定義 |
|---|---|
| 主帥駐守本陣的回合比例 | 回合結束時主帥位於本陣的玩家回合 / 總回合 |
| 主帥平均移動次數 | 每場主帥 `UNIT_MOVED` 次數 |
| 主帥首次離開本陣的回合 | 第一次主帥移出本陣的 `turnNumber` |
| 本陣空置回合比例 | 回合結束時本陣無任何棋子 |
| 本陣由非主帥棋子駐守的比例 | 回合結束時本陣上為非王的己方棋子 |
| **本陣立即合法攻陷**的首次回合 | 對手在其**下一個回合開始時**存在一個合法行動序列能攻陷（以 Engine 的 legal action 搜尋判定，2 AP、當時手牌） |
| 本陣**潛在威脅**的首次回合 | 任一敵方騎兵在空盤假設下 ≤2 個己方回合可抵達本陣（只是距離指標，**不是**合法攻陷） |
| 主帥受到直接攻擊威脅的回合比例 | 回合結束時主帥位於任一敵方棋子的合法攻擊範圍內 |
| 主帥離開本陣後的勝率 | 該方在主帥首次離開本陣的對局中之勝率 |
| 主帥離開本陣後至結束的回合數 | — |
| 斬首 / 本陣勝利比例 | — |

### 6.3 Tactical Conversion
每場平均使用次數；各陣容平均；每回合使用比例；來源卡分布（萬箭 / 衝鋒）；轉換後抽到加傷卡（破軍 / 重擊）的比例；轉換對各陣容勝率的影響（Experiment D 差值）。

### 6.4 Combat
單回合最大傷害分布；各兵種首次死亡回合；各兵種平均存活回合；各兵種平均擊殺數；各兵種造成的有效 HP 傷害；步兵阻擊觸發次數（`stoppedByZoc`）；弓兵轉陣使用次數；騎兵長距離移動（>1 格）次數。

### 6.5 Match Duration
平均、中位數、P90、P95 玩家回合數；無進展和局比例；回合上限和局比例；AFK 判負比例（AI 對戰應為 0，非 0 即為 bug）。

### 6.6 Card Utility（C 定義）
「回合開始時手上存在至少一張可合法使用的卡」— 由 Engine 的 `getLegalActions()` 判定，與 Phase 0 的 A（composition）/ B（AP-aware）分開報告。

## 7. 統計方法
- 比例 CI：Wilson score（95%）。參考精度：200 場 ±6.9%；1,400 場 ±2.6%；7,200 場 ±1.2%。
- 變體比較：CRN 配對差的 bootstrap（10,000 次）CI。
- 多重比較：Benjamini–Hochberg（FDR 10%）。
- 每個指標列出：樣本數、seed 範圍、點估計、CI、AI 組合、ruleset hash。

## 8. 報表
`matches.csv`、`summary.json`、`REPORT.md`（自動包含「AI 限制」與「條件式勝率」聲明）；檔名含 ruleset hash 與日期；不同 ruleset 輸出到不同目錄。

## 9. Regression
規則 PR 必跑 S0 縮小版（10,000 場）與 golden replay hash；hash 改變需在 PR 說明並更新 `rulesetVersion`。平衡數值變更需附 S2 精簡矩陣結果。

## Phase 1D.2 整合說明（Phase 1D.1 記錄）
- Host 迴圈：`createAgentContext` → `chooseAgentAction` → `applyMatchAction`；REVEAL 由 Host 送 `REVEAL_COMPLETE`；等待方回 `NO_LEGAL_ACTION`。最小參考實作：`tests/game/ai/smoke-runner.ts`（測試專用，不是 simulator）。
- 每場需要：match seed、每席 agent seed、兩席 `StrategyConfig`（含指定陣容）、Ruleset、安全上限（超過 → `ENGINE_OR_AGENT_FAILURE`，不算和局）。
- 大量模擬時 `diagnostics: 'OFF'`；Replay 只為取樣對局建立（REPLAY_SPEC §9）。
- 時間估算見 `AI_BENCHMARK_REPORT.md` §4（理論推估）。Phase 1D.1 的 96 場 smoke 是工程驗證，**不是**平衡證據。

## Phase 1D.1a 補充（AI 決策強化與和局診斷）
- 1D.2 Host 必須在 REVEAL 時以 `verifyFormation`（`src/game/experiment/formation-verification.ts`）驗證 FIXED_* 陣容；不符 → `EXPERIMENT_CONFIGURATION_MISMATCH`，**不計入勝 / 負 / 和**，另列並保留重現資訊。
- 每場的主機端分析（`MatchAnalytics`，trusted host，不給 agent）：AP 給予 / 花費 / 放棄 / 終局未用、完成回合 AP 使用率、Full-AP END_TURN、首次傷害 / 擊殺 / 主帥傷害回合、盤面重複（公開盤面，非規則）、和局訊號 A–H（非互斥，訊號 ≠ 已證明原因）、逐卡統計。定義見 `AI_DRAW_DIAGNOSTICS.md`。
- 實驗 manifest：`docs/reports/ai-smoke-manifest-IN.json`（調參組）與 `-OOS.json`（固定驗證組，seed 在看到結果前固定，不得依其結果調權重）。1D.3 也必須沿用「調參組 / 驗證組分離」。
- `evaluationModel`：正式實驗使用 `TURN_END_1D1A`；`LEGACY_1D1` 只為重現 PR #5 行為的對照。
- 96 場 paired smoke（`AI_SMOKE_COMPARISON_REPORT.md`）是工程驗證，**不是**平衡證據；和局率沒有目標值，不得為了降低和局率修改規則或強迫進攻。

## Phase 1D.1b 補充：實驗輸入去重與樣本計算（F10，1D.2 必須實作）
1D.1a 發現 PR #5 的 96 場 smoke manifest 有 **12 場重複輸入**（6 種鏡像配對 X vs X 在兩種席位順序下是同一組輸入，各被列了兩次），且 `matchId = smoke-<seed>` 不唯一。歷史 manifest、A/B/C IN 與 A/C OOS 結果**保留原樣**（不重新產生），但它們的 96 場**不是** 96 個獨立樣本（有效不同輸入 84 場）。1D.2 的 simulator 必須：

| 項目 | 要求 |
|---|---|
| Unique Case ID | 每個 case 有唯一 id（例如 `<experiment>/<manifest>/<index>`），與 match seed 分開；報表一律以 case id 配對 |
| Canonical Experiment Input Key | 由 Ruleset 版本、AI policy 版本、雙方完整 `StrategyConfig`（含陣容）、席位順序、match seed、agent seed、安全上限組成的正規化 key（排序鍵、固定數值格式後雜湊） |
| Duplicate Detection | 產生 manifest 時以 canonical key 偵測重複；重複 → 拒絕或明確標記 `duplicateOf`，不得默默重跑後當成新樣本 |
| Seed Management | match seed 與 agent seed 由實驗 seed 決定性導出並記錄；同一 seed 只能在**有意設計**的配對比較中重用（例如同一局面比較兩個 policy） |
| Seat Balance | 每個策略 / 陣容配對兩種席位順序的樣本數相同 |
| First-player Balance | 先手由對局 RNG 決定；報表分別列出先手 / 後手結果並檢查兩者樣本數是否接近，不平衡時明確標示 |
| Mirror Match Handling | X vs X 只產生一種席位順序（兩種順序是同一輸入），或以不同 seed 產生；報表單獨列出鏡像配對 |
| Independent Sample Accounting | 信賴區間 / 檢定只以去重後的獨立 case 計算；同一 seed 的兩種席位順序視為成對樣本而非兩個獨立樣本 |
| Paired Experiment Accounting | policy 對照（A/B/C）以相同 case id 配對，報告配對差異（轉移表、配對檢定），不把兩次執行的同一 case 算成兩個樣本 |

本階段（1D.1b）只記錄要求，不開發 experiment scheduler。

## Phase 1D.1b 補充：AI policy 版本
- `AI_POLICY_VERSION = '1D.1b'`（F08 硬預算、F09 轉換和局評分）。歷史結果各自保留其 policy 與 commit：PR #5 = `c977f23`（實驗 A）、1D.1a = `bef4d6f`（`docs/reports/ai-smoke-results/{A,B,C}-IN.json`、`{A,C}-OOS.json`）、1D.1b 的 96 場 IN 重跑見 `AI_SMOKE_COMPARISON_REPORT.md` §7。1D.1b **尚未**在 OOS 上重新驗證。
- 1D.2 Host 必須在每個決策比對工作量與設定預算（`budgetViolations` 必須為 0；與 `budgetExhaustions` 分開統計）。

## Phase 1D.2 實作狀態（Simulator & Experiment Infrastructure）
- §2 架構已實作為 `src/game/simulator/`（純 TS：runner、config、manifest、seed、統計、報表）+ `scripts/simulator/`（Node：worker pool、checkpoint、CLI）。說明：`SIMULATOR_IMPLEMENTATION.md`、`EXPERIMENT_CONFIG_SPEC.md`、`EXPERIMENT_REPORT_SPEC.md`。
- §2.1 決定性：seed 由 SHA-256(masterSeed, experimentId, purpose, identity, attempt) 導出（取代原規劃的 SplitMix64；Engine 的 match seed 契約仍是 uint32 mulberry32）。match seed、seat 0 / seat 1 agent seed、scheduling 四個獨立用途。相同 config → 相同 manifest（hash 測試）；任何 worker 數量 → 相同 results digest。
- §2.2：CRN = 同一 cell + replicate 在所有 ruleset 變體使用同一組 seed（`pairId`）。「交換先後手」改為**席位 × 先手的完全平衡設計**：非鏡像 cell 每 4 場涵蓋 A 在 seat 0 / 1 × 先手 / 後手；先手由合法 seed 選擇達成（不覆寫 Engine）。
- §2.3 MatchResult：`MatchSimulationResult`（狀態、結果、先手、回合、陣容驗證、MatchAnalytics、預算、版本、digest）。`illegalActionAccepted` 必須為 0：simulator 在每個決策驗證行動在合法清單內，否則 `INVALID_ACTION`（失敗）。
- §4 測試矩陣：S1 的 7,200 場 manifest（`experiments/configs/formal-s1-formation-7200.json`）已產生並驗證：36 cells × 200、7,200 個唯一輸入、0 重複、先手 3,600 / 3,600、四種席位 × 先手組合各 1,400；**未執行**。
- §7：Wilson CI 已實作；CRN 配對差的 bootstrap 與 Benjamini–Hochberg 留給 1D.3。
- F10（1D.1b 記錄的 manifest 去重要求）全部實作；舊 96 場 smoke manifest 保留原樣作為歷史基準。

## Phase 1D.2a 補充：資料完整性（正式實驗的前置條件）
- 正式實驗結果只有在以下條件下才能進入統計：每筆結果通過 `validateSimulationResult`（身分、結構、統計、**重算** digest）；`results.partial.jsonl` 為真實來源，中斷尾端只在全部驗證後以位元組截斷修復；checkpoint 嚴格解析。細節：SIMULATOR_IMPLEMENTATION §8。
- 樣本範圍：陣容 / 策略的競賽指標（勝負和、勝率）排除鏡像、一場一筆；行為指標（AP、卡牌、預算）包含鏡像、每席一筆，並明確列出 `behaviorSeatSampleCount` 與 `behaviorMatchCount`；失敗對局另列（EXPERIMENT_REPORT_SPEC §2.1）。§7 的信賴區間只能用 competitive 分母。
- 一個實驗目錄同時只有一個寫入者（lock）；restart 只刪除已證明屬於本實驗的目錄。
- 1D.2a 不改變 manifest：S1 的 7,200 場 manifest hash 仍為 `d4c508c0…`，仍**未執行**。

## Phase 1D.3a 補充：AI 校準結果與正式實驗前置
- 正式實驗的 AI 仍為 BASELINE_1D1B（BALANCED）；`AI_POLICY_VERSION` 1D.3a。S1 manifest hash 改為 `52111dbe…`（只因 policy 版本；cases、seeds、平衡不變），**仍未執行**。
- Worker watchdog 已實作（前置條件完成）。
- 校準分析（AI_CALIBRATION_REPORT）的含意：baseline AI 和局率約 56 %，條件式勝率會由少數分出勝負的對局決定。1D.3b 建議先做主帥 HP、殘局、無進展門檻的敏感度實驗，並以 BASELINE 與 CANDIDATE_A 兩個 policy 交叉確認結論方向（§7 多策略要求）。
- 校準使用的 seeds（3131–3134）不得再用於任何正式或驗證實驗。

## Phase 1D.3a.1 補充：配對比較的統計完整性（正式實驗前置）
- 所有配對比較（policy 或 ruleset）必須經 `pairRuns` 驗證控制變數，STRICT 模式下重複、缺失、未配對或身分不符即拒絕；部分結果只能以 PARTIAL 模式產生，且標記為非正式證據（EXPERIMENT_REPORT_SPEC §10）。
- McNemar 已改為對數空間計算，7,200 場規模（任意 b + c ≤ 14,400）保證有限。
- 尚未處理：分層 bootstrap 與多重比較校正（§7），列為 1D.3b 的必要工作。

## Phase 1D.3b 補充：規則敏感度實驗
- 事前計畫：BALANCE_EXPERIMENT_PLAN.md（commit `2cbb689`，在任何實驗之前）。報告：BALANCE_EXPERIMENT_REPORT.md、RULESET_SENSITIVITY_REPORT.md、LONE_KING_EXPERIMENT.md、RULESET_RECOMMENDATION.md。
- 所有規則變體只存在於 `exp-` ruleset，並以 `rulesetComparisons` 宣告完整差異白名單；比較一律 STRICT 配對（`RULESET_COMPARISON`）、分層 bootstrap、Holm（事先宣告的 family），其他檢定為探索性。
- 正式 7,200 場只以 baseline 執行一次；不對任何候選 ruleset 執行 7,200 場。
