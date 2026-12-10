# Project Handover — 紙上談兵 Paper Tactics

> 簡短導覽，細節一律連到原文件。最後更新：Phase 1D.3a（2026-12-10）。

## 目前狀態
- 規則 / 數值：Ruleset `v1.2-baseline`（[GAME_RULES.md](GAME_RULES.md)、[DECISION_LOG.md](DECISION_LOG.md) §3）。1D.3a 沒有修改。
- 版本：`ENGINE_VERSION` phase-1c、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` **1D.3a**。
- 已完成：引擎（1C）、AI（1D.1–1D.1b）、模擬器與實驗基礎設施（1D.2–1D.2b）、AI 校準（1D.3a，待 review）。
- 下一步：Phase 1D.3b（規則敏感度實驗）→ 正式 7,200 場（**尚未執行**）。計畫：[DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md)。

## 從哪裡讀起
| 主題 | 文件 |
|---|---|
| 遊戲設計 / 規則 | [GDD.md](GDD.md)、[GAME_RULES.md](GAME_RULES.md)、[CARD_CATALOG.md](CARD_CATALOG.md) |
| 引擎 | [ENGINE_IMPLEMENTATION.md](ENGINE_IMPLEMENTATION.md)、[TURN_ENGINE_IMPLEMENTATION.md](TURN_ENGINE_IMPLEMENTATION.md)、[REPLAY_SPEC.md](REPLAY_SPEC.md) |
| AI | [AI_STRATEGY_SPEC.md](AI_STRATEGY_SPEC.md)、[AI_EVALUATION_SPEC.md](AI_EVALUATION_SPEC.md)、[AI_SEARCH_SPEC.md](AI_SEARCH_SPEC.md)、[AI_DRAW_DIAGNOSTICS.md](AI_DRAW_DIAGNOSTICS.md) |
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

## 已知風險（細節見 AI_CALIBRATION_REPORT §10）
- baseline AI 和局率約 56 %；主要假說為一步視野與殘局攻擊力不足（需 1D.3b 驗證）。
- CANDIDATE_A 降低和局但未通過事先規則；需新的獨立驗證才可採用。
