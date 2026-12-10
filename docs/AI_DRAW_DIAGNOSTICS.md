# AI Draw Diagnostics — Phase 1D.1a

> 實作：`src/game/experiment/match-analytics.ts`（trusted host，讀權威狀態與事件，**從不**交給 agent）與 agent 端 `DecisionDiagnostics` 的 END_TURN 原因。數據：`AI_SMOKE_COMPARISON_REPORT.md`、`docs/reports/ai-smoke-results/`。
> **Engineering Smoke Test — Not Balance Evidence.** 訊號是啟發式門檻，不是已證明的原因。

## 1. 對局層級與席位層級指標

| 指標 | 定義 |
|---|---|
| apGranted | 每個玩家回合開始時的 AP（後手 / 先手第 1 回合 1，其後 2），兩席加總 |
| apSpent | 每個非 END_TURN / 非棄牌 / 非投降行動前後的 AP 差（戰術轉換 0） |
| apForfeited | END_TURN 時剩餘的 AP；`apForfeitedBeforeDiscard` = 其中 END_TURN 後進入 DISCARD 階段的部分 |
| apUnusedAtFinish | 行動直接結束對局（勝利）時剩餘的 AP |
| **守恆** | `apGranted = apSpent + apForfeited + apUnusedAtFinish`（每席與總和；`match-regressions.test.ts` 對每場檢查） |
| apUtilization | spent / granted（全部回合） |
| apUtilizationCompletedTurns | 只計以 END_TURN 結束的**完成的非終局回合**（勝利那一回合不計） |
| fullApEndTurns | 完成回合中 spent = 0 且 granted > 0 的回合數；報表的 Full AP End Turn Rate = fullApEndTurns / 完成回合數 |
| firstHpDamageTurn / firstUnitKillTurn / firstKingDamageTurn | 第一次實際 HP 損失 / 擊殺非主帥 / 主帥 HP 損失的回合（沒有 → null） |
| hpDamage、shieldAbsorbed | 實際 HP 損失總和；護盾吸收總和（`DAMAGE_RESOLVED` 事件） |
| moves、attacks、cardsPlayed、conversions | 事件 / 行動計數 |
| maxNoProgress、noProgressRuns | 最大無進展計數；每段連續無進展的長度 |
| 席位：turns、decisions、noAttackTurns、noDamageTurns、damageDealt / Received、cardsByDefinition、endTurnReasons、budgetExhaustions、fallbacks | 同上，依席位 |

## 2. END_TURN 原因（agent 端，只記錄實際決策路徑）

| 原因 | 何時 |
|---|---|
| `AP_EXHAUSTED` | AP = 0 時選 END_TURN |
| `ONLY_END_TURN` | 候選中除 END_TURN 外沒有可評分的行動（例如 AP > 0 但所有棋子已行動、手牌不可用） |
| `RANDOM_POLICY` | RANDOM 抽到 END_TURN |
| `DRAW_PREFERRED` | END_TURN 的回合結束預覽為**確定和局**，且它是最高分 |
| `SEARCH_BUDGET_EXHAUSTED` | 搜尋預算耗盡後的目前最佳是 END_TURN |
| `SANDBOX_UNAVAILABLE` / `POLICY_FALLBACK` | 安全 fallback 路徑 |
| `END_TURN_HIGHEST_SCORE` | 其餘情況：END_TURN 就是評估最高的選項（另記 `endTurnMargin` = 與次佳的分差）。**不**推測更細的原因 |

PR #5（Experiment A）沒有這些欄位，報表中顯示為 `UNCLASSIFIED`。

## 3. 和局訊號（非互斥）與分類

只對和局計算；多個訊號可同時成立。分類：0 個訊號 → `UNKNOWN`；1 個 → 該訊號；≥ 2 → `MULTIPLE_FACTORS`。

| 代號 | 訊號 | 門檻（暫定） |
|---|---|---|
| A | `EARLY_STAGNATION` | 第一次 HP 傷害在第 15 回合以後，或整場沒有 |
| B | `AP_UNDERUTILIZATION` | 完成回合的 AP 使用率 < 60% |
| C | `REPETITIVE_BOARD` | 同一個**公開盤面**（行動方 + 所有棋子的種類 / 位置 / HP / 護盾）在回合開始出現 ≥ 3 次。只是診斷，**不是**三次重複規則（規則沒有新增） |
| D | `DEFENSIVE_DEADLOCK` | 最後一段無進展期間雙方都沒有任何攻擊 |
| E | `SHIELD_STAGNATION` | 最後一段無進展期間有 ≥ 2 次攻擊被護盾完全吸收 |
| F | `LACK_OF_OFFENSIVE_MOBILITY` | 終局時至少一方只剩主帥 |
| G | `EXTREME_FORMATION_LIMITATION` | 極端陣容組（Host 旗標） |
| H | `SEARCH_BUDGET_LIMITATION` / `POLICY_PASSIVITY` / `RANDOM_POLICY` | 任何決策耗盡預算 / ≥ 50% 的 END_TURN 是 `END_TURN_HIGHEST_SCORE` 且完成回合 AP 使用率 < 80% / 有 RANDOM 參與（Host 旗標） |

## 4. 結果摘要（IN manifest，A → B → C；OOS 見比較報告）

- 和局數 40 → 42 → 36；`AP_UNDERUTILIZATION` 39 → 42 → 11；`POLICY_PASSIVITY`（A 不可計算）B 33 → C 7；`REPETITIVE_BOARD` 36 → 38 → 29；`DEFENSIVE_DEADLOCK` 40 → 42 → 36。
- 解讀：C 主要消除了「有 AP 卻不用」的和局；**剩下的和局主要是 D + C 型**：雙方都把棋子留在對方攻擊範圍外、最後 20 回合沒有任何攻擊、盤面反覆出現。這類和局不再主要是 AP 閒置：C 的 32 場非 RANDOM D 型和局中，25 場的 AP 使用率 ≥ 60%（範圍 0.52–0.87）— 棋子在移動，但沒有交戰。
- `DRAW_PREFERRED` 15 次：落後或均勢的一方在 count 19 時選擇接受和局，符合 §10 的設計（勝 > 和；落後時和 > 繼續）。
- `SHIELD_STAGNATION` 在 A / B / C 都沒有出現；`UNKNOWN` 也沒有出現。
- 未驗證的假設（需要 1D.2 的大量樣本或對手回合搜尋才能檢驗）：剩餘的對峙可能來自「單步評估看不到對手下回合的反擊以外的長期計畫」— 雙方都判定先進入對方射程是不利的（attackPressure 的敵方權重 1 > 我方 0.5）。這是**假設**，本階段沒有驗證，也沒有為此調整權重。

## 5. 卡牌使用診斷（C，IN manifest，96 場）

單位說明：`opportunityDecisions` = 「決策 × 手上該卡 instance」中該卡有合法 PLAY_CARD 的次數（同一張卡在一個回合的多個決策會重複計算）；`exclusiveNotPlayed` 依序歸類為 NO_ELIGIBLE_UNIT（沒有該兵種）→ INSUFFICIENT_AP → NO_LEGAL_TARGET_OR_PATH → LEGAL_NOT_CHOSEN（專屬效果合法但沒被選）。

| 卡 | 抽到 | 專屬合法機會 | 打出（專屬 / 通用） | 轉換 | HP 傷害 / 擊殺 | 主要未使用原因 |
|---|---:|---:|---:|---:|---:|---|
| ARROW_VOLLEY | 847 | 1,026 | 12 / — | 500 | 29 / 9 | 無目標 3,843、AP 不足 2,000、合法未選 1,014 |
| CAVALRY_CHARGE | 535 | 1,105 | 210 / — | 210 | 273 / 83 | 無目標或路徑 1,315、合法未選 895 |
| HEAVY_STRIKE | 590 | 338 | 153 / — | — | 415 / 142 | **AP 不足 1,657**（需要 2 AP，只在回合第一個動作前可用） |
| FORTIFY | 889 | 1,545 | 80 / 601 | — | — | 合法未選 1,465 |

- **ARROW_VOLLEY（萬箭齊發）**：一次額外探查（30 場非 RANDOM 矩陣對局、每隔一場取樣，逐決策檢查合法宣告；探查程式未提交）：231 個「專屬效果合法」的決策中，**218 個（94%）只有一名弓兵能射擊**，此時萬箭 = 一次普通攻擊 + 消耗一張卡，評估自然偏好普通攻擊並保留 / 轉換卡牌；13 個決策有兩名弓兵能同時射擊，其中 3 次被選。結論（行為觀察，非平衡結論）：低使用率主要來自**陣型 / 位置條件很少成立**（兩名弓兵同時在射程 2–3），不是評估錯誤；轉換 500 次是在牌無用時的合理選擇。
- **CAVALRY_CHARGE（鐵騎衝鋒）**：專屬使用 210 次、擊殺 83 次，是傷害效率最高的卡之一；同時也被轉換 210 次（無騎兵或無目標時）。沒有需要修正的跡象。
- **HEAVY_STRIKE（重擊）**：2 AP 的限制使它只能是回合的唯一行動；「AP 不足」是規則本身的結果，不是 AI 問題。打出時擊殺率高（142 / 153）。
- **FORTIFY（堅守陣地）**：通用效果（任何己方棋子 +1 護盾）601 次遠多於專屬（步兵 +2）80 次；DEFENSIVE 偏好最高。護盾沒有形成和局訊號 E。
- 規則與卡牌數值**沒有**修改；以上只記錄 AI 行為。

## 6. Archer Pressure（1D.1a 只分析；1D.3a 已以實驗 profile 實作，見 ARCHER_PRESSURE_PROFILE.md）

BALANCE_SIMULATION_SPEC §3 列出的 Archer Pressure AI（弓兵保持距離 2~3、躲避十字相鄰）在 1D.1 / 1D.1a 都**沒有實作**（T-1D1-9、T-1D1a-12）。

- 現有評估已能部分表達：engagement 以正式射程（曼哈頓 2–3）計算弓兵「到可射擊位置」的步數；attackPressure 對敵方近戰威脅扣分；萬箭 / 轉陣有卡牌偏好。缺少的是「**保持在敵方近戰射程外但在己方射程內**」的明確特徵（kiting），以及弓兵集中以觸發萬箭雙射的位置獎勵（§5 顯示雙射條件很少成立）。
- 極端陣容 archer-heavy（I0 / A4 / C2）在 IN：A 2 勝；C 1 勝 1 和。樣本太小，無法判斷弓兵流在目前 AI 下是否被低估。
- 若 1D.3 的 Experiment B（弓兵）需要，建議以 `StrategyConfig` 權重 + 一個新的「射程帶」特徵實作，並在調參組 / 驗證組分離下評估；不應以修改規則來補償 AI。

## 7. 隱私
- 主機分析與 agent 診斷分離：`MatchAnalytics` 只由 Host 呼叫，輸出不進入 `AgentContext`。agent 端診斷（END_TURN 原因、分差、`turnEndDraw`、工作量）只由 agent 自己的計算得出，受「相同 context + 不同隱藏資訊 → 位元組相同」測試保護。
- 診斷模式 OFF / SUMMARY / DETAILED 不改變行動或 AI 亂數（單元測試 + 整場行動序列測試）。

## 8. Engagement 診斷（Phase 1D.3a）
- 主機端、唯讀：`src/game/experiment/engagement-analytics.ts`，`execution.engagementDiagnostics: true` 時在結果加上 `engagement` 區塊（schema 1，每席 31 個計數，見 EXPERIMENT_REPORT_SPEC §9）。關閉時結果與 digest 和以前逐位元組相同；開啟時除該區塊外相同（228 / 228 歷史場次、單元測試）。
- 只用 Host 的完整狀態計算，**不**進入 AgentContext，也不呼叫 agent。啟發式欄位（創造攻擊的移動、暴露主帥的移動、朝敵營移動、反覆移動）沿用 AI 評估的 `computeReach` / `threatOn` / `captureReach`，標示為啟發式。
- 單場深入分析：`scripts/simulator/case-study.ts` 以 DETAILED 診斷重跑指定 case（先確認 digest 與存檔相同），輸出 END_TURN 原因、反覆移動 vs END_TURN 的分數差、volley 決策、最後一段無進展期間的合法攻擊。1D.3a 的發現見 AI_CALIBRATION_REPORT §2。
