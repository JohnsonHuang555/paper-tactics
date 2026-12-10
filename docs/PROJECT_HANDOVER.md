# Project Handover — 紙上談兵 Paper Tactics

> 簡短導覽，細節一律連到原文件。最後更新：Phase 1D.3b.1（2026-12-10）。

## 目前狀態
- 規則 / 數值：Ruleset `v1.2-baseline`（[GAME_RULES.md](GAME_RULES.md)、[DECISION_LOG.md](DECISION_LOG.md) §3）。1D.3a 沒有修改。
- 版本：`ENGINE_VERSION` phase-1c、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` **1D.3a**。
- 已完成：引擎（1C）、AI（1D.1–1D.1b）、模擬器（1D.2–1D.2b）、AI 校準（1D.3a、1D.3a.1）、規則敏感度與正式平衡實驗（1D.3b）、Review 修正（1D.3b.1：孤王終局驗證、陣容分數排除鏡像、ruleset 契約、截止回合上下限；待 review）。
- 最新階段：**Phase 1D.3b**——分支 `feat/phase-1d3b-balance-experiments`（PR 見 CHANGELOG / PR 描述）。正式規則**未修改**；建議見 [RULESET_RECOMMENDATION.md](RULESET_RECOMMENDATION.md)（首選：孤王倒數 5 回合，**尚未批准**，等待使用者決定；1D.3b.1 重新驗證後仍通過護欄）。
- 下一步：使用者決定正式規則 → （若批准）新 ruleset 版本與新的正式基準 → Phase 2。**不要**自行進入 Phase 2。

### 1D.3b 實驗狀態與 checkpoint
| 實驗 | 狀態 | 結果目錄（gitignored） |
|---|---|---|
| Screening / 邊界 / 卡牌交叉 / 確認 / 跨 profile | 完成 | `reports/1d3b/screen/<experimentId>/`；摘要 `docs/reports/balance-1d3b/` |
| 組合規則 | 未執行（§6.4 不成立） | — |
| 正式 7,200 場 | **完成** 7,200 / 7,200（digest `dcd60a37…`） | `reports/1d3b/formal/formal-s1-formation-7200/`；摘要 `docs/reports/balance-1d3b/formal-7200*` |

正式實驗已完成；需要重新產生摘要時（若中斷則先 resume；殘留 lock 須在確認沒有 simulator 行程後人工刪除）：
```
npm run sim:resume -- --checkpoint reports/1d3b/formal/formal-s1-formation-7200 --workers 2 --allow-large
npx tsx scripts/simulator/balance-report.ts --run reports/1d3b/formal/formal-s1-formation-7200 --out docs/reports/balance-1d3b/formal-7200.json --md docs/reports/balance-1d3b/formal-7200.md
```

## 從哪裡讀起
| 主題 | 文件 |
|---|---|
| 遊戲設計 / 規則 | [GDD.md](GDD.md)、[GAME_RULES.md](GAME_RULES.md)、[CARD_CATALOG.md](CARD_CATALOG.md) |
| 引擎 | [ENGINE_IMPLEMENTATION.md](ENGINE_IMPLEMENTATION.md)、[TURN_ENGINE_IMPLEMENTATION.md](TURN_ENGINE_IMPLEMENTATION.md)、[REPLAY_SPEC.md](REPLAY_SPEC.md) |
| AI | [AI_STRATEGY_SPEC.md](AI_STRATEGY_SPEC.md)、[AI_EVALUATION_SPEC.md](AI_EVALUATION_SPEC.md)、[AI_SEARCH_SPEC.md](AI_SEARCH_SPEC.md)、[AI_DRAW_DIAGNOSTICS.md](AI_DRAW_DIAGNOSTICS.md) |
| 平衡實驗（1D.3b） | [BALANCE_EXPERIMENT_PLAN.md](BALANCE_EXPERIMENT_PLAN.md)、[BALANCE_EXPERIMENT_REPORT.md](BALANCE_EXPERIMENT_REPORT.md)、[LONE_KING_EXPERIMENT.md](LONE_KING_EXPERIMENT.md)、[RULESET_SENSITIVITY_REPORT.md](RULESET_SENSITIVITY_REPORT.md)、[RULESET_RECOMMENDATION.md](RULESET_RECOMMENDATION.md) |
| AI 校準（1D.3a） | [AI_CALIBRATION_PLAN.md](AI_CALIBRATION_PLAN.md)、[AI_CALIBRATION_REPORT.md](AI_CALIBRATION_REPORT.md)、[ARCHER_PRESSURE_PROFILE.md](ARCHER_PRESSURE_PROFILE.md) |
| 模擬器 / 實驗 | [SIMULATOR_IMPLEMENTATION.md](SIMULATOR_IMPLEMENTATION.md)、[EXPERIMENT_CONFIG_SPEC.md](EXPERIMENT_CONFIG_SPEC.md)、[EXPERIMENT_REPORT_SPEC.md](EXPERIMENT_REPORT_SPEC.md)、[BALANCE_SIMULATION_SPEC.md](BALANCE_SIMULATION_SPEC.md) |
| 測試 | [TESTING_SPEC.md](TESTING_SPEC.md) |
| 決策與變更 | [DECISION_LOG.md](DECISION_LOG.md)、[CHANGELOG.md](CHANGELOG.md) |

## 常用指令
- 檢查：`npm run format:check && npm run lint && npm run typecheck && npm test`；覆蓋率 `npm run test:coverage`（門檻 90 / 85 / 90 / 90）；`npm run smoke:ai`。
- 模擬：`npm run sim:validate|manifest|run|resume|report -- --config <file>`；大型 manifest 需要 `--allow-large`。
- 校準設定：`npx tsx scripts/simulator/calibration-configs.ts [--selected CANDIDATE_X]`；比較：`npx tsx scripts/simulator/calibration-report.ts --base L=dir --variant L=dir`；單場重跑分析：`scripts/simulator/case-study.ts`。

## 工作慣例
- 文件繁體中文、程式英文；feature branch + PR，由 Johnson review 後合併，不直接 push main、不自行 merge。
- 不在未經決策的情況下修改正式數值；所有實驗結果需可由 config + seed 重現。

## 配對比較（1D.3a.1 起）
- 任何兩組結果的比較都必須經 `pairRuns`（`src/game/simulator/statistics/pairing.ts`）驗證；預設 STRICT，部分結果只能用 `--partial`，並標記為非正式證據。契約與欄位：[EXPERIMENT_REPORT_SPEC.md §10](EXPERIMENT_REPORT_SPEC.md)。

## 剩餘問題（細節見 AI_CALIBRATION_REPORT §10、§12）
- P0：無。P1：無（1D.3a.1 的 F01–F03 已修正）。
- P2：卡牌攻擊機會沒有獨立指標；watchdog 逾時無法決定性重現；分層 bootstrap 只依陣型對戰分層（1D.3b 已加入分層與 Holm）。
- 規則：即使採用孤王倒數，和局仍約 29 %（雙方仍有軍隊的僵局）；主帥 HP 3 未經獨立確認；**陣容失衡**：F06 弓騎混合分勝負勝率 93.4 %、F07 步騎混合 1.8 %（正式 7,200 場）。
- baseline AI 和局率約 56 %；主要假說為一步視野與殘局攻擊力不足（需 1D.3b 驗證）。
- CANDIDATE_A 降低和局但未通過事先規則；需新的獨立驗證才可採用。
