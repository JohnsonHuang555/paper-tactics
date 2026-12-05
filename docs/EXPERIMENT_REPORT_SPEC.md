# Experiment Report Specification — Phase 1D.2

> 實作：`src/game/simulator/statistics/*`、`report.ts`（純函式），`scripts/simulator/report-writer.ts`（寫檔）。

## 1. 輸出目錄 `reports/<experimentId>/`（不提交 Git；`/reports/` 在 .gitignore）
| 檔案 | 內容 | 決定性 |
|---|---|---|
| `resolved-config.json` | 原始 config、解析後（含所有預設值）的 config、configHash | ✓ |
| `manifest.json` | 完整 manifest（case、seed、StrategyConfig、hash） | ✓ |
| `checkpoint.json` | 實驗身分 + 已完成 / 失敗的 case id + 狀態（RUNNING / INTERRUPTED / COMPLETE），原子寫入 | ✓（除狀態） |
| `results.partial.jsonl` | 執行中逐場追加的結果（含 timing），resume 的依據 | 依完成順序 |
| `match-results.jsonl` | 每個 case 一行（manifest 順序），含完整 `MatchSimulationResult` 與 totals | ✓ |
| `summary.json` | `aggregate()` 結果 + `resultsDigest` | ✓ |
| `summary.md` | 人工閱讀報告（pilot 標示 *Engineering Pilot — Not Formal Balance Evidence*） | ✓ |
| `matchup-matrix.csv`、`formation-summary.csv`、`strategy-summary.csv`、`card-usage.csv`、`draw-diagnostics.csv` | 固定欄位（§3） | ✓ |
| `performance.json` | 時間、吞吐量、各階段時間、峰值記憶體、worker 使用率 | ✗（非決定性，獨立存放） |
| `failures/<case>.json` | 每個失敗 case 的完整重現檔（§5） | ✓ |
| `replays/<case>.replay.json` | 依 replay policy 保留的 Replay（內部權威資料，含 seed 與隱藏手牌，不是公開 PlayerView） | ✓ |

## 2. 定義（不得混稱為「勝率」）
- **Decisive Win Rate** = Wins / (Wins + Losses)
- **Match Score Rate** = (Wins + 0.5 × Draws) / Completed
- **Draw Rate** = Draws / Completed
- **Completion Rate** = Completed / Attempted
- 分母為 0 → `null`（CSV 空白、Markdown「—」），從不出現 NaN / Infinity。
- **失敗**（任何 status ≠ COMPLETED）只計入 Attempted / Failed / statusCounts / failures，**不**進入任何勝、負、和的分子或分母。
- **鏡像**（同陣容、同策略）：不計入各陣容 / 各策略的勝率（否則必然 50 %），以 `mirrorMatchesExcluded` 列出；在 matchup matrix 中只出現一次，只報告和局率、先手與 seat 0 的勝率。非鏡像 game 在陣容統計中每一方各計一次（一場 = A 一筆、B 一筆）；matrix 的樣本總數等於 case 數，不重複計算。
- **先手 / Seat 0 勝率**：只計分出勝負的對局。
- **回合數**：mean、median、P95（nearest-rank）、min、max；只用完成的對局。
- **AP**：granted / spent / forfeited / unusedAtFinish 加總；`conserved` 檢查 granted = spent + forfeited + unusedAtFinish。

## 3. CSV 欄位
- `matchup-matrix.csv`：ruleset, cell, mirror, a_formation, a_profile, b_formation, b_profile, attempted, completed, failed, a_wins, b_wins, draws, a_decisive_win_rate, a_decisive_win_rate_ci_low, a_decisive_win_rate_ci_high, a_match_score_rate, draw_rate, draw_rate_ci_low, draw_rate_ci_high, first_player_decisive_win_rate, seat0_decisive_win_rate, average_turns
- `formation-summary.csv` / `strategy-summary.csv`：ruleset, id, matches, wins, losses, draws, decisive_win_rate, decisive_win_rate_ci_low, decisive_win_rate_ci_high, match_score_rate, draw_rate, draw_rate_ci_low, draw_rate_ci_high, king_kill_wins, base_capture_wins, average_turns, mirror_matches_excluded, ap_utilization, cards_played（canonical JSON）, budget_exhaustions, budget_violations, max_generated_candidates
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

## 6. 決定性
- `resultsDigest` = SHA-256（manifest 順序的 [caseId, case digest] 列表）。case digest 涵蓋結果的每個欄位，除了 timing 與 replay。相同 manifest、任何 worker 數量、任何完成順序、中斷後 resume → 相同 digest（測試與 CI 驗證）。

## 7. 解讀
- Pilot 與 smoke 結果一律標示 *Engineering Pilot — Not Formal Balance Evidence*。
- 固定陣容的 AI 對戰只產生**條件式**勝率（給定雙方陣容與 AI），不能推論真人陣容選擇。
- 和局率、先手勝率沒有在本階段被要求達到任何目標。
