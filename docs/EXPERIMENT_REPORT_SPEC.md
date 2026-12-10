# Experiment Report Specification — Phase 1D.2（1D.2a / 1D.2b 更新：樣本範圍、結果驗證、aggregate schema v2）

> 實作：`src/game/simulator/statistics/*`、`report.ts`（純函式），`scripts/simulator/report-writer.ts`（寫檔）。

## 1. 輸出目錄 `reports/<experimentId>/`（不提交 Git；`/reports/` 在 .gitignore）
| 檔案 | 內容 | 決定性 |
|---|---|---|
| `resolved-config.json` | 原始 config、解析後（含所有預設值）的 config、configHash | ✓ |
| `manifest.json` | 完整 manifest（case、seed、StrategyConfig、hash） | ✓ |
| `.paper-tactics-experiment.json` | 所有權標記 `{kind, schemaVersion, experimentId}`（SIMULATOR_IMPLEMENTATION §8.5） | ✓ |
| `../.<experimentId>.sim-lock` | 單一寫入者 lock（在實驗目錄外；執行中才存在；simulator 從不刪除別人的 lock，過期 lock 需人工刪除，SIMULATOR_IMPLEMENTATION §8.6） | ✗ |
| `checkpoint.json` | schema v2：實驗身分 + 已完成 / 失敗的 case id + 狀態（RUNNING / INTERRUPTED / SUBSET_COMPLETE / COMPLETE），原子寫入；嚴格解析 | ✓（除狀態） |
| `results.partial.jsonl` | 執行中逐場追加的結果（含 timing），**真實來源**；每行在驗證與寫完 artifact 後才追加 | 依完成順序 |
| `match-results.jsonl` | 每個 case 一行（manifest 順序），含完整 `MatchSimulationResult` 與 totals | ✓ |
| `summary.json` | `aggregate()` 結果 + `resultsDigest` | ✓ |
| `summary.md` | 人工閱讀報告（pilot 標示 *Engineering Pilot — Not Formal Balance Evidence*） | ✓ |
| `matchup-matrix.csv`、`formation-summary.csv`、`strategy-summary.csv`、`card-usage.csv`、`draw-diagnostics.csv` | 固定欄位（§3） | ✓ |
| `performance.json` | 時間、吞吐量、各階段時間、峰值記憶體、worker 使用率 | ✗（非決定性，獨立存放） |
| `failures/<prefix>-<hash16>.json` | 每個失敗 case 的完整重現檔（§5）；檔名規則見 SIMULATOR_IMPLEMENTATION §8.7 | ✓ |
| `replays/<prefix>-<hash16>.replay.json` | 依 replay policy 保留的 Replay（內部權威資料，含 seed 與隱藏手牌，不是公開 PlayerView） | ✓ |
| `replays/<prefix>-<hash16>.replay-error.json` | replay 問題（與對局結果分開） | ✓ |

## 2. 定義（不得混稱為「勝率」）
- **Decisive Win Rate** = Wins / (Wins + Losses)
- **Match Score Rate** = (Wins + 0.5 × Draws) / Completed
- **Draw Rate** = Draws / Completed
- **Completion Rate** = Completed / Attempted
- 分母為 0 → `null`（CSV 空白、Markdown「—」），從不出現 NaN / Infinity。
- **失敗**（任何 status ≠ COMPLETED）只計入 Attempted / Failed / statusCounts / failures，**不**進入任何勝、負、和的分子或分母。
- **鏡像**（同陣容、同策略）：不計入各陣容 / 各策略的勝率（否則必然 50 %），以 `mirrorMatchesExcluded` 列出；在 matchup matrix 中只出現一次，只報告和局率、先手與 seat 0 的勝率。非鏡像 game 在陣容統計中每一方各計一次（一場 = A 一筆、B 一筆）；matrix 的樣本總數等於 case 數，不重複計算。
- **Attempted / Completed / Failed / Not Attempted**：每個 ruleset 的 `overall` 與頂層 `subset` 都列出；`notAttempted` = manifest 中尚未嘗試的 case。子集合報告標示 **SUBSET of the manifest**。

### 2.1 陣容 / 策略統計的樣本範圍（1D.2a F05）
| 範圍 | 指標 | 分母 | 鏡像 | 失敗 |
|---|---|---|---|---|
| **Competitive** | wins / losses / draws、Decisive Win Rate、Match Score Rate、Draw Rate、`competitiveAverageTurns`、KK / BC 勝場 | `competitiveMatchCount`（= `matches`）：該方參與的已完成**非鏡像**對局，一場一筆 | 排除（`mirrorMatchesExcluded`） | 排除 |
| **Behavioural** | `apUtilization`、`cardsPlayed`、`budgetExhaustions`、`budgetViolations`、`maxGeneratedCandidates` | `behaviorSeatSampleCount`：該方參與的已完成對局中，該方所在的**席位**觀察數；`behaviorMatchCount` = 這些對局的場數 | 包含；一場鏡像 = **一場**遊戲、**兩筆**席位觀察（不稱為兩場獨立對局） | 排除 |
| **Failed** | `failedMatchCount`、`failedSeatBudgetExhaustions`、`failedSeatBudgetViolations` | 該方參與的失敗對局（一場一筆） | 一場一筆 | 只在這裡 |

- 頂層 `budget`：全部已嘗試對局的總和（健康檢查，CI 要求 `violations = 0`），另有 `budget.completedMatches` 與 `budget.failedMatches` 兩個分開的區塊（各含 `matches`、`seatObservations`）。
- `summary.json` 的 `sampleScopes` 以文字說明三個範圍；`summary.md` 開頭列出。
- `AGGREGATE_SCHEMA_VERSION` = 2（1D.2a）。`docs/reports/simulator/` 中的 Pilot A / B / C 摘要是 schema 1 的歷史產物，保留不改；兩者的勝負和、AP、卡牌數字定義相同（pilot 沒有失敗對局，因此預算數字也相同），差別只在新增的分母欄位與欄位名稱。
- **先手 / Seat 0 勝率**：只計分出勝負的對局。
- **回合數**：mean、median、P95（nearest-rank）、min、max；只用完成的對局。
- **AP**：granted / spent / forfeited / unusedAtFinish 加總；`conserved` 檢查 granted = spent + forfeited + unusedAtFinish。

## 3. CSV 欄位
- `matchup-matrix.csv`：ruleset, cell, mirror, a_formation, a_profile, b_formation, b_profile, attempted, completed, failed, a_wins, b_wins, draws, a_decisive_win_rate, a_decisive_win_rate_ci_low, a_decisive_win_rate_ci_high, a_match_score_rate, draw_rate, draw_rate_ci_low, draw_rate_ci_high, first_player_decisive_win_rate, seat0_decisive_win_rate, average_turns
- `formation-summary.csv` / `strategy-summary.csv`（欄位名稱標明範圍，§2.1）：ruleset, id, competitive_matches, wins, losses, draws, decisive_win_rate, decisive_win_rate_ci_low, decisive_win_rate_ci_high, match_score_rate, draw_rate, draw_rate_ci_low, draw_rate_ci_high, king_kill_wins, base_capture_wins, competitive_average_turns, mirror_matches_excluded, behavior_matches, behavior_seat_samples, behavior_ap_utilization, behavior_cards_played（canonical JSON）, behavior_budget_exhaustions, behavior_budget_violations, behavior_max_generated_candidates, failed_matches, failed_seat_budget_exhaustions, failed_seat_budget_violations
- `card-usage.csv`：ruleset, card, drawn, held, opportunity_decisions, exclusive_opportunity_decisions, played, exclusive, generic, converted, discarded, unused_at_finish, hp_damage, kills, immediate_wins
- `draw-diagnostics.csv`：ruleset, kind（draw_reason / signal / cause / formation_pair / strategy_pair）, key, completed, draws, draw_rate, ci_low, ci_high, count
- 數字：整數原樣、小數 6 位；含逗號 / 引號的值以 RFC 4180 引號跳脫。

## 4. 信賴區間與樣本單位
- 95 % **Wilson score** interval（z = 1.95996）。假設：n 個 case 是獨立的 Bernoulli 試驗。
- **樣本單位 = case**。同一 ruleset 內每個 case 有自己的 seed → 獨立。不同 ruleset 的同一 slot 共用 seed（CRN）→ **配對**、不獨立：報表永遠逐 ruleset 分開，從不合併；ruleset 之間的比較表只是並列，正式比較需要配對分析（CRN 差值的 bootstrap，BALANCE_SIMULATION_SPEC §7，Phase 1D.3）。
- `pairingGroup`（每 4 個非鏡像 / 每 2 個鏡像 replicate 一組）只是平衡設計的區塊，不代表 seed 共用。
- 小樣本（pilot 每 cell 4 場）的 CI 很寬（例：2/4 → [15 %, 85 %]），**不能**支持任何平衡結論。

## 5. 卡牌與和局診斷
- 卡牌統計沿用 `MatchAnalytics`（兩席合計）。**Legal Opportunity 的單位 = 決策 × 手上該卡 instance**，且當下至少有一個合法 PLAY_CARD（同一張卡在同一回合的多個決策會重複計算）。每席只有「打出次數」（`cards_played`），所以依陣容 / 策略的卡牌比較只能用打出次數；完整卡牌統計依 ruleset 與 matchup（cell）分組。
- 和局診斷訊號非互斥，總和**不是**和局數，也不是已證明的原因（`AI_DRAW_DIAGNOSTICS.md`）。

## 6. 輸入驗證（1D.2a F02）
- 報表只接受通過 `validateSimulationResult` 的結果（身分、結構、統計、重算 digest；SIMULATOR_IMPLEMENTATION §8.2）。1D.2b 起包含 aggregate 讀取的所有巢狀欄位（陣容驗證、SeatMetrics、卡牌統計、和局訊號與分類、AP 交叉一致）與每席搜尋預算對照 manifest 的 StrategyConfig；不合法的卡牌統計不會進入 `cardUsage` / `cardsPlayed`。`writeReport` 在聚合前驗證全部結果，任何一筆不合法即拒絕產生報表；`sim:report` 以同一個驗證載入器讀取 `results.partial.jsonl`。

## 7. 決定性
- `resultsDigest` = SHA-256（manifest 順序的 [caseId, case digest] 列表）。case digest 涵蓋結果的每個欄位，除了 timing 與 replay。相同 manifest、任何 worker 數量、任何完成順序、中斷後 resume → 相同 digest（測試與 CI 驗證）。

## 8. 解讀
- Pilot 與 smoke 結果一律標示 *Engineering Pilot — Not Formal Balance Evidence*。
- 固定陣容的 AI 對戰只產生**條件式**勝率（給定雙方陣容與 AI），不能推論真人陣容選擇。
- 和局率、先手勝率沒有在本階段被要求達到任何目標。

## 9. Engagement 區塊（Phase 1D.3a，選用）
- 只在 `execution.engagementDiagnostics: true` 時出現：`engagement = { schemaVersion: 1, seats: [SeatEngagement, SeatEngagement] }`。
- 每席 31 個非負整數：ownTurns、decisions、decisionsWithLegalAttack、turnsWithLegalAttack、turnsWithLegalAttackNoAttack、attacks、hpDamage、shieldOnlyHits、damageTurns、apSpent、moves、moveAp、movesCreatingAttack、movesTowardEnemyBase、movesExposingKing、moveReversals、kingThreatTurns、ownBaseThreatTurns、enemyBaseThreatTurns、baseCaptureOpportunities、firstLegalAttackTurn、firstAttackTurn、firstDamageTurn（後三者可為 null）、archerAttacks、archerHpDamage、repositionExclusive、repositionGeneric、volleyExclusive、volleyGeneric、archersAtStart、archersAtEnd。
- 驗證的關係：turnsWithLegalAttackNoAttack ≤ turnsWithLegalAttack ≤ ownTurns；decisionsWithLegalAttack ≤ decisions；damageTurns ≤ ownTurns；moveAp ≤ apSpent；archerHpDamage ≤ hpDamage；archerAttacks ≤ attacks；完成的對局 archersAtEnd ≤ archersAtStart。
- 校準指標（`policyMetrics`）的分母：和局率 = 和局 / 完成；每 AP 傷害 = Σ hpDamage / Σ apSpent（**總和比率**）；有傷害回合比 = Σ damageTurns / Σ ownTurns；缺少 engagement 的完成對局不進入這些比例（另計 `withoutEngagement`）。配對比較：exact McNemar（和局 ↔ 分勝負）與決定性 paired bootstrap（mulberry32 seed 20261210、4,000 次、95 % percentile）；不以 Wilson 區間比較配對差。
- 基本動作範圍（1D.3a.1 F05）：`decisionsWithLegalAttack`、`turnsWithLegalAttack*`、`moves`、`moveReversals`、`movesCreatingAttack` 只計 BASIC_ATTACK / BASIC_MOVE；報告名稱為 basic attack opportunities、basic attack unused turn ratio、basic move reversal ratio、basic moves creating attack。`attacks` 含卡牌攻擊。欄位意義不變。

## 10. 配對比較契約（Phase 1D.3a.1）
實作：`src/game/simulator/statistics/pairing.ts`（`pairRuns`）與 `engagement-summary.ts`（`pairedComparison`）。

**配對身分（F01）**——不只用 case id。兩邊對應 case 的以下控制變數必須相同：experimentId、masterSeed、引擎 / 亂數 / AI policy 版本、allowSurrender、match seed、兩席 agent seed、預期先手、A 方席位、mirror、cell、replicate、平衡區塊、兩席的 side / formation / strategyProfile 標籤、兩席部署政策、ruleset（id 與 hash）、StrategyConfig；結果本身的 case id、match id、版本與 ruleset hash 必須與 manifest 一致。契約指定「允許不同」的實驗變數：
- `POLICY_COMPARISON`：只允許 StrategyConfig 不同（部署政策除外；diagnostics 不影響對局，不比較）。
- `RULESET_COMPARISON`（1D.3b 用）：只允許 ruleset 不同；配對 key 為把 case id 中的 ruleset 段換成 `*`，平衡區塊 id 同樣去掉 ruleset 前綴後比較。
完整 manifest hash **不**要求相同。報告記錄兩邊 manifest hash 與 config hash、契約、`pairingIdentity`（有效配對的 key 與 seed / 席位 / 陣型的 SHA-256）、實際不同的變數（`comparedVariables`）與每一項檢查結果。

**完整性（F02）**——報告 `expectedPairs`、`matchedPairs`、`completedPairs`、`failedPairs`、`unmatchedBaseline`、`unmatchedCandidate`、`duplicateBaselineKeys`、`duplicateCandidateKeys`、`missingBaselineResults`、`missingCandidateResults`、`identityMismatches`、`runIssues`。
- STRICT（預設；正式比較）：任何一項不為空即拒絕（`PairingError`，附完整報告）。
- PARTIAL（需明確指定，`--partial`）：不合法或缺失的配對被排除並列出；結果**一律**標記 `PARTIAL / EXPLORATORY — NOT FORMAL BALANCE EVIDENCE`（即使沒有排除任何配對）。run 層級不一致（版本、experimentId、master seed）時 PARTIAL 也不產生任何配對。
- 失敗對局不是配對錯誤：保留在 `transitions`（FAILED）並計入 `failedPairs`，不進入任何差異或 McNemar。

**統計輸出**——每項差異附有效配對數 n：`drawRateDifference`、`turnsDifference`、`firstDamageTurnDifference`（雙方都有傷害的配對）、`meanMatchHpDamagePerApDifference`（**每場比率的平均差**）、`aggregateHpDamagePerAp`（**總和比率** Σ傷害/ΣAP 的配對差，整對重抽）、`repetitionDifference`。McNemar 提供 `mcnemarP`（可能下溢為 0）與永遠有限的 `mcnemarLog10P`。寫出前 `assertFiniteReport` 確認沒有 NaN / Infinity；零樣本一律為 null。
- Bootstrap 輸入：iterations 為 1..1,000,000 整數、seed 為 uint32、差異皆為有限數；違反即拋出 RangeError。case-level 重抽，**不**處理分層設計與多重比較（1D.3b）。

## 11. Phase 1D.3b
- **結果勝利原因**新增 `ARMY_ELIMINATED`、`LONE_KING_TIMEOUT`（只會出現在孤王實驗 ruleset）。
- **endgame 區塊**（`execution.endgameDiagnostics`）：`{schemaVersion: 1, seats: [{armyAtStart, loneAtTurn, loneTurns} × 2]}`。驗證：`loneAtTurn` 為 null 或 1..playerTurns；`loneTurns = playerTurns − loneAtTurn`（兩者同時為 null）；初始孤王（`armyAtStart = 0`）不可能 `loneAtTurn`；孤王原因判負的一方必須曾成為孤王。
- **零完成配對**時 McNemar p 為 N/A（null）。
- **分層 bootstrap**（`STRATIFIED_BY_CELL`）：在每個分層（陣型對戰；EXPLICIT 設計的席位 × 先手區塊會對應回其對戰）內重抽並保持分層大小；報告 `bootstrap` 欄位記錄方法。
- **Holm**：每個實驗事先宣告主要比較的 family（`balance-report.ts --family`）；family 外的檢定一律標記為探索性（`exploratory`）。
- **平衡報告**（`balance-report.ts`）：每個 ruleset 的完成 / 失敗、和局率與兩種和局、勝利原因、先手 match score 與先手分勝負勝率、過早勝利（≤ 4 個玩家回合）、各陣容 match score 與極差、最大對戰分數、回合（平均 / 中位數 / P95）、首次傷害回合、每 AP 傷害（總和比率）、有傷害回合比、重複率、AP 使用率、萬箭 / 鐵騎的專屬機會 / 專屬 / 轉換 / 傷害 / 擊殺 / 立即勝利、孤王統計（發生比例、首次孤王回合、孤王後存活回合、孤王方勝 / 和 / 負 / 自動判負、和局中有孤王的比例）、閘門；以及每個變體 vs baseline 的配對效果（Δ和局與分層 CI、McNemar、Holm p、和局 → 分勝負的「孤王規則 / 斬首或攻陷」拆分、Δ回合、Δ首次傷害、Δ總和每 AP 傷害）。

## 12. Phase 1D.3b.1 口徑修正
- **陣容 / 對戰分數（F02）**：`balance-report` 的 `formationMatchScore`、`formationScoreRange`、`maxMatchupScore` 改用 aggregator 的**競爭口徑**（`competitiveBySide`）：只計已完成的**非鏡像**對局，和局 0.5，失敗不計，零樣本為 null；並記錄每種陣容的 `competitiveMatchCount`。之前誤把鏡像對局（各得 0.5）納入，會把極差壓小。行為統計（AP、卡牌、孤王等）仍包含鏡像。
- **Ruleset 比較契約（F03）**：`balance-report` 對每個候選 ruleset 要求一筆 `rulesetComparisons` 宣告（baseline id 一致、差異白名單與 before / after 重新驗證，`rulesetContractIssues`）；缺少時預設拒絕。只有明確指定 `--exploratory-without-contract` 才產出結果，且標記 `MISSING — EXPLORATORY ONLY`、排除於 Holm family 與選擇規則之外。設定層級仍是選用欄位（舊 pilot 設定照常解析）。
