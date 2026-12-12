# Project Handover — 紙上談兵 Paper Tactics

> 簡短導覽，細節一律連到原文件。最後更新：V2-C.2（2026-12-12）。

## V1 / V2 開發狀態

| 線 | 狀態 | 文件 |
|---|---|---|
| **V1**（`v1.2-baseline` / `v1.3` 正式 / `v1.4-playtest`） | **已完成並凍結**：Phase 3D Local Playtest MVP（PR #14 已合併）。V1 Engine、Ruleset、Replay、7,200 場紀錄全部保留；V1 只做必要修正，不再加功能。 | 本文件以下各節、[GAME_RULES.md](GAME_RULES.md)、[CARD_CATALOG.md](CARD_CATALOG.md) |
| **V2**（Ruleset `v2.0`「卡牌驅動戰棋」） | **V2-C.2 防禦、戰術卡與狀態效果**（分支 `feat/v2-c2-defense-tactics-status`，等待 Code Review）：已實作 **29 / 36** 種卡（V2-B 12 種、V2-C.1 11 種已合併；V2-C.2 新增救援、鐵壁、固若金湯、邊打邊退、奮勇、連環計）、狀態系統（`statuses` + `engine/status.ts`，SHIELD 整合、VALOR）、F01 卡牌實例身分、F02 牌組正規化、F03 狀態感知閘門；F04（V2-D AI 需 lazy 候選列舉）只記錄。已決議 OD 15 項，其餘 9 項待決。V2 只有純 TypeScript 引擎與測試：沒有玩家入口（`V2_BALANCED` 仍含未實作卡牌而無法開局）、沒有 UI / Runtime / AI / Replay V2、沒有模擬。剩 7 種（偵察、整軍、五種天災）與 FOG / FROST 屬 V2-C.3，需等待本 PR Review 與使用者指示。 | [v2/](v2/)：GAME_RULES_V2、CARD_CATALOG_V2、AP_AND_DECK_SPEC_V2、STATUS_EFFECTS_V2、DEFAULT_DECKS_V2、ENGINE_ARCHITECTURE_V2、AI_MIGRATION_PLAN_V2、BALANCE_HYPOTHESES_V2、TESTING_SPEC_V2、DEVELOPMENT_PLAN_V2、OPEN_DECISIONS_V2 |

- 使用者在 V1 真人試玩後，決定把遊戲重新定位為卡牌驅動的策略戰棋（玩家不能直接移動 / 攻擊，所有行為由卡牌觸發；AP 1→10 成長；36 種卡牌）。
- V1 與 V2 以「規則家族」隔離（ENGINE_ARCHITECTURE_V2 §5）：V1 Ruleset 物件與內容雜湊不變；V2 程式放在 `src/game/v2/`，只共用純函式（幾何、移動、ZoC、傷害、佈陣、孤王公式、PRNG）。
- V1 的 7,200 場模擬不能作為 v2.0 的平衡證據；V2 平衡目前只有紙面假說（BALANCE_HYPOTHESES_V2）。
- V2 階段：V2-B 核心引擎（已合併）→ V2-C.1 進階移動 / 攻擊卡（已合併）→ V2-C.2 防禦 / 戰術 / 狀態（本 PR）→ V2-C.3 偵察 / 整軍 / 天災 / 狀態 / 選牌 → V2-D AI 與小規模驗證 → V2-E UI / AP 水晶 / 動畫 → V2-F Playable MVP → V2.1 牌組編輯器（DEVELOPMENT_PLAN_V2）。**不要**自行進入下一階段。

## V1 狀態（Phase 3D：Local Playtest MVP）
- **Paper Tactics — Local Playtest MVP v0.1.0**（PR #14，已合併）。完整單人對戰與本機雙人對戰可從正式入口玩到結算；本機預設 `v1.4-playtest`（未完成平衡驗證），保留 `v1.3` 對照；預設 45 秒；AI `BASELINE_1D1B`。
- 正式玩家入口：`/`（單人對戰 `/play?mode=ai`、本機雙人 `/play?mode=hotseat`、規則 `/rules`、設定 `/settings`）。開發頁 `/dev/runtime` 與 `?scenario=` 只有 `next dev` 或設定 `PAPER_TACTICS_DEV_PAGES=1` 時開放。
- 本機啟動：`npm ci` → `npm run dev`（開發，`http://localhost:3000/`）；正式建置 `npm run build && npx next start`。
- 真人試玩：[PLAYTEST_GUIDE.md](PLAYTEST_GUIDE.md)（5～10 場、每場回饋表、Bug 格式）。
- 細節：[PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md) Phase 3D；驗收：[TESTING_SPEC.md](TESTING_SPEC.md) §30。
- **未完成**：真實 iPhone / Mobile Safari、WebKit、Firefox 驗收；實際 Vercel 部署（由 Johnson 依下方步驟操作）。
- 原定的 Phase 3.1（V1 真人測試與平衡調整）已由 V2 重新定位取代；V1 保持可玩，作為對照與回歸基準。

## Vercel 部署（Playtest）
目前沒有 Vercel 專案設定，也不需要 `vercel.json`、資料庫或環境變數。
1. 登入 Vercel → **Add New… → Project** → Import Git Repository → 選 `JohnsonHuang555/paper-tactics`（第一次需授權 Vercel GitHub App 讀取此 repo）。
2. Framework Preset：**Next.js**（自動偵測）。Root Directory：`./`。Build Command：預設（`npm run build`）。Install Command：預設（偵測到 `package-lock.json` → `npm install`／`npm ci`）。Output：預設。
3. Node.js 版本：Vercel 會依 `package.json` `engines.node`（`>=22.13.0 <23`）使用 22.x；若專案設定顯示其他版本，在 Settings → Build & Deployment → Node.js Version 選 22.x。
4. Environment Variables：**不要設定任何變數**。特別是不要設定 `PAPER_TACTICS_DEV_PAGES`（設定後會開放開發頁與測試局面）。
5. Deploy。Production Branch 預設 `main`；其他分支 / PR 會得到 Preview 網址（可用來在合併前試玩）。
6. 部署後檢查：首頁底部顯示 `Local Playtest MVP v0.1.0`；`/dev/runtime` 回 404；單人對戰能打完一局（AI 會在 Web Worker 執行）。
免費（Hobby）方案即可，不需要購買任何服務。

## 先前狀態
- 規則 / 數值：**正式 Ruleset `v1.3`**（Phase 1E）= `v1.2-baseline` + 孤王倒數 5 個己方回合（[GAME_RULES.md §7.6](GAME_RULES.md)、[DECISION_LOG.md §5.12](DECISION_LOG.md)）。新對局預設 `DEFAULT_RULESET = V1_3`。`v1.2-baseline` 保留為歷史版本（所有 1D 實驗、7,200 場基準、測試 fixture 預設），可照常驗證與 replay；replay 拒絕跨版本。
- **v1.3 沒有做正式 7,200 場平衡驗證**；v1.3 與 A3（`exp-lk-5`）行為等價由測試證明（`tests/game/regression/ruleset-v1.3.test.ts`、`tests/simulator/ruleset-v1.3-sim.test.ts`）。
- 版本：`ENGINE_VERSION` phase-1c、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` 1D.3a、預設 AI `BASELINE_1D1B`（皆未變）。
- 已完成：引擎（1C）、AI（1D.1–1D.1b）、模擬器（1D.2–1D.2b）、AI 校準（1D.3a、1D.3a.1）、規則敏感度與正式平衡實驗（1D.3b、1D.3b.1）、正式化 v1.3 與 UI 設計需求（1E / 1E.1，PR #9 已合併）。
- 最新階段：**Phase 2 UI/UX 設計與互動原型**——分支 `design/phase-2-ui-prototype`，等待 Design Review。原型：`design/prototype/dist/paper-tactics-prototype.html`（打包正式引擎，所有操作由引擎判定）；文件：[UI_PROTOTYPE_SPEC.md](UI_PROTOTYPE_SPEC.md)、[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)、[ANIMATION_SPEC.md](ANIMATION_SPEC.md)（Addendum：事件驅動動畫與 Showcase `#/animations`）、[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md)；PNG 以 `python3 design/screenshots/capture.py` 產生（不進 git，以 ZIP 分享）。規則、數值、引擎、AI 皆未修改。
- **Gameplay UX Refinement V2**（第一次真人試玩後，同一 PR #10）：回合時間設定（不限時／30／45 預設／60／90）、棋盤優先出牌流程（不先選模式、最後一下即出牌、效果不同才顯示小選單、⇄ 0 AP 快捷轉換、拖曳、預覽傷害與方向線）、出牌小卡飛行動畫、騎兵基礎移動 1~2 格的**真人測試規則 `v1.4-playtest`**（只在 `design/prototype/src/rulesets.ts`，未經平衡驗證，產品使用前需同步到 `src/game/config` 並保留 v1.3）。驗證：`npm run design:check`（騎兵回歸，真引擎）、`python3 design/screenshots/v2_acceptance.py`（21 項實際操作驗收）。細節：[UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md)。正式引擎、v1.3、AI、模擬皆未修改。目前等待第二次真人試玩。
- **Gameplay UX V2.1**（Design Review F01–F05 修正，同一 PR #10）：回合時間設計稿統一、單行提示與目標預估、出牌「飛向目標＋水墨印記」動畫（約 0.5~0.8 秒）、Mobile 選卡版面穩定（390 / 360px）、騎兵 A/B/C 情境。交付物以 `design/screenshots/v21_deliver.py` 產生（只含受影響畫面）。Phase 3 必做項目見 [PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md) §0（特別是 H1：騎兵 v1.4-playtest 需同步正式引擎、不可修改 v1.3）。目前等待最後一次 Design Review。
- **Phase 3A — Local Game Runtime & v1.4 Playtest Ruleset**（分支 `feat/phase-3a-local-game-runtime`，疊在 PR #10 上；等待 Code Review）。Gameplay UX V2.1 已通過 Design Review（[DESIGN_INDEX.md](DESIGN_INDEX.md)）。
  - 前端：Next.js 16 App Router + React 19 + Tailwind 4 + Zustand 5（[FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md)）；`npm run dev` / `npm run build`。
  - **`v1.4-playtest` 已進正式 Engine**：與 v1.3 唯一差異 = 騎兵 Basic Move 直線 1~2 格；Engine、合法移動、AgentContext、AI（含 Immediate Win、Search Sandbox）、PlayerView、Replay、Simulator 都用同一物件（有測試）。**未經正式平衡驗證**；正式 `DEFAULT_RULESET` 仍是 v1.3，本機遊玩預設 v1.4-playtest。
  - Local Match Runtime（[LOCAL_MATCH_RUNTIME.md](LOCAL_MATCH_RUNTIME.md)）：`LocalMatchController`（唯一持有 MatchState）、MatchRuntime 介面、deadline 制計時器（45 秒預設、不限時）、PlayerView / 合法操作 / 事件投影、Web Worker AI、三個 Zustand store；開發頁 `/dev/runtime`（只在 `next dev`）。
  - **Phase 3A.1（同一 PR #11，Code Review 修正）**：AI 遵守 deadline（過期結果不改狀態 / RNG）、Worker 崩潰 / 無回應復原（10 秒 Watchdog、fallback、不重複 RNG / 提交）、AI 座位與非法 viewer 只得公開投影、AI 操作座位驗證、本機雙人 Store 原子換手、AI 計時器生命週期、Snapshot / 事件深度凍結、CI 逾時（只對完整對局測試設 30 秒）與 Next build 獨立 job。細節：[LOCAL_MATCH_RUNTIME.md](LOCAL_MATCH_RUNTIME.md) §9。
  - PR #11 疊在 PR #10 上（base `design/phase-2-ui-prototype`）；#10 合併後再把 #11 的 base 改為 main（需確認 rebase、無重複設計檔、無衝突、最新 CI）。
  - PR #10、#11 已合併到 main。
- **Phase 3B — Core Battle Interaction & Player UI**（分支 `feat/phase-3b-core-battle-interaction`，等待 Code Review）。
  - 正式入口：`npm run dev` → `http://localhost:3000/`（單人對戰 / 本機雙人 / 遊戲規則 / 設定）。
  - 先修 PR #11 的 P2：F08（Worker 回覆驗證）、F09（過期提交結果）、F10（Presentation stream 隔離、eventStream instance id）。
  - 介面由 Runtime 驅動：合法操作、`getNextCardChoices`、新增的 `previewAction`（引擎副本試算）；UI 沒有規則公式。棋盤優先出牌支援十種卡；本機雙人全螢幕換手遮罩；AI 回合；孤王倒數；結算。
  - 驗收：`scripts/web/product-acceptance.py`（正式建置 + `PAPER_TACTICS_DEV_PAGES=1`）。細節與已知限制：[PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md) Phase 3B。
  - **Phase 3B.1（同一 PR #12，Code Review 修正）**：操作綁定原始 View Identity（F01）、拖曳 session 生命週期（F02）、逐目標傷害預覽（F03）、衝鋒瞄準起點（F04）、不完整宣告 / 模式等價（F05）、Mobile 版面與資訊（F06 / F07）。細節：[PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md) Phase 3B.1。
  - PR #12 已合併。
- **Phase 3C — Animation & Combat Feedback**（分支 `feat/phase-3c-animation-combat-feedback`，等待 Code Review）：事件驅動動畫（Action Batch → AnimationDirector → Presentation board → FxLayer）、十種卡牌與四種攻擊、傷害 / 護盾 / 陣亡、抽棄牌、戰術轉換、AI 回合演出、終局、速度設定（正常 / 快速 / 簡化 / 關閉）與略過；修正 PR #12 P2 F08–F10。細節：[ANIMATION_SPEC.md](ANIMATION_SPEC.md) §11。
  - **Phase 3C.1（同一 PR #13，Code Review 修正）**：Director stream + owner 隔離（F01）、播放中改速度（F02）、Render 層失敗恢復（F03）、隱藏分頁（F04）、輪到玩家 1 秒等待上限與播放中輸入政策（F05）、響應式卡牌飛行（F06）、清理（F07）；出牌 / 受擊 / 騎兵手感。細節：[ANIMATION_SPEC.md](ANIMATION_SPEC.md) §12。
  - 下一步：等待 Review；**不要**自行進入 Phase 3D。
- （Phase 2 時的下一步）Design Review 決定 UI_PROTOTYPE_SPEC §5 的 D1–D8 → Phase 3（Playable Local Prototype）。**不要**自行進入 Phase 3。
- UI 交接要點（細節見 UI_DESIGN_BRIEF）：
  - 渲染層只讀 PlayerView 與投影事件；合法操作查詢目前需要權威狀態，由權威端（伺服器 / 本機權威模組）計算後交給畫面——此分層是 Phase 3 工作。
  - 孤王倒數一律用 `getLoneKingCountdowns`；「在己方回合成為孤王」在正式規則中不可達。
  - 線上為 Server-authoritative（既有決策 Q15：TypeScript Engine + Next.js + Supabase）；**沒有 Go 後端**（那是舊 repo paper-warfare 的設計）。
  - 待開發：佈陣 Undo、結算畫面的歷史細節（需安全事件紀錄）、佈陣 / 亮陣投降（O-1C-2）、hot-seat 測試用回合時間（需決策）。Phase 3 待辦清單見 PHASE3_FRONTEND_HANDOFF §7。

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
| UI 設計需求（Phase 2 輸入） | [UI_DESIGN_BRIEF.md](UI_DESIGN_BRIEF.md) |
| 前端 / Runtime（Phase 3A） | [FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md)、[LOCAL_MATCH_RUNTIME.md](LOCAL_MATCH_RUNTIME.md)、[PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md)、[DESIGN_INDEX.md](DESIGN_INDEX.md) |
| UI 設計與原型（Phase 2） | [UI_PROTOTYPE_SPEC.md](UI_PROTOTYPE_SPEC.md)、[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)、[ANIMATION_SPEC.md](ANIMATION_SPEC.md)、[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md)、`design/prototype/README.md` |
| 測試 | [TESTING_SPEC.md](TESTING_SPEC.md) |
| 決策與變更 | [DECISION_LOG.md](DECISION_LOG.md)、[CHANGELOG.md](CHANGELOG.md) |

## 常用指令
- 前端：`npm run dev`（玩家入口 `/`；Debug：`/dev/runtime`）、`npm run build`、瀏覽器檢查 `python3 scripts/web/runtime-smoke.py`、玩家介面驗收 `python3 scripts/web/product-acceptance.py`。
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
- Phase 3 已知限制：本機資訊隔離只是架構邊界，不是防作弊；`v1.4-playtest` 未平衡驗證；動畫播放在 Phase 3C；本機雙人遮罩期間計時不暫停（UX 待觀察）；結算無歷史統計；瀏覽器驗收需 Playwright + Chrome，未進 CI。
- P2：卡牌攻擊機會沒有獨立指標；watchdog 逾時無法決定性重現；分層 bootstrap 只依陣型對戰分層（1D.3b 已加入分層與 Holm）。
- 規則（v1.3 後仍未解決）：和局仍約 29 %（雙方仍有軍隊的僵局）；主帥 HP 3 未經獨立確認（不採用）；**陣容失衡**：F06 弓騎混合分勝負勝率 93.4 %、F07 步騎混合 1.8 %（正式 7,200 場，v1.2-baseline）——交給真人遊玩；初始 King-only 豁免需真人驗證；v1.3 正式基準延後。
- baseline AI 和局率約 56 %；主要假說為一步視野與殘局攻擊力不足（需 1D.3b 驗證）。
- CANDIDATE_A 降低和局但未通過事先規則；需新的獨立驗證才可採用。
