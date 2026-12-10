# 開發計畫（DEVELOPMENT_PLAN）

## Phase 0 — GDD Review & Balance Analysis（PR #1）
- **交付**：`docs/` 規格文件、`scripts/analysis/` 分析腳本與輸出。
- **狀態**：完成。

## Phase 0.1 — Ruleset Finalization（PR #1 追加 commit）
- **交付**：`v1.2-baseline` 規格；DECISION_LOG Q1~Q15；CHANGELOG；Sequential Atomic Action Search（relaxed-model）；卡牌效用 A/B 指標與戰術轉換分析；35 個 unittest；`analysis-ci.yml`。
- **驗收**：所有 P0 Resolved；CI 通過（unit tests、報告可重現、同 seed 輸出一致）；文件與 `rulesets.py` 數值一致（由測試強制）。
- **狀態**：完成，等待 PR review。**不進入 Phase 1，直到 PR 被確認。**

## Phase 1A — Core Game Engine（本 PR：`feat/phase-1a-core-game-engine`）
- **實際完成範圍**：TypeScript 專案（strict、Vitest、ESLint、Prettier、npm lockfile、Node 22 LTS）、`src/game/` 純 TS 決定性 Engine：Ruleset `v1.2-baseline`、Domain Models、座標系統、四兵種移動（含內部 NORMAL / REPOSITION / GALLOP profile 查詢）、路徑與佔位驗證、步兵阻擊、四兵種攻擊範圍、兵種相剋、傷害與護盾吸收、棋子移除、斬首 / 攻陷本陣勝負、`BASIC_MOVE` / `BASIC_ATTACK` 原子行動與驗證順序、不可變狀態轉移、決定性事件、State Version；單元 / 回歸 / Python 交叉驗證測試；`engine-ci.yml`；Dockerfile + compose.yaml；`docs/ENGINE_IMPLEMENTATION.md`。
- **位置調整**：TECHNICAL_SPEC 建議的 `packages/engine` monorepo 結構延後；Phase 1A 以單一 package 的 `src/game/` 實作（Engine 本身無任何 runtime dependency，日後可原封不動搬入 `packages/engine`）。
- **未包含**：見 ENGINE_IMPLEMENTATION §14。
- **狀態**：完成，等待 PR review。

## Phase 1A.1 — State Validation & API Consistency（同一 PR #2）
- **範圍**：修正 review 的四項 P1：F01 首回合 AP 上限、F02 兵種護盾上限、F03 戰鬥中存活軍隊上限、F04 executable query 與 validator 一致；另補強列舉 / safe integer / 結果一致性驗證、`grantShield` 上限檢查、架構（無循環）測試。
- **未改變**：任何遊戲規則、ruleset 數值、公開 API（`getExecutableMoves` / `getExecutableAttackTargets` 名稱與型別不變，只移到 `engine/executable-actions.ts` 匯出）。
- **狀態**：完成，等待重新 review。

## Phase 1B — Card System & Turn Engine（`feat/phase-1b-card-and-turn-engine`，新 PR）
- **實際完成範圍**：Card Instance / PlayerState、seeded PRNG（mulberry32，per-seat 串流）、建牌庫 / 洗牌 / 抽牌 / 中途重洗 / 棄牌、10 種卡專屬與通用效果、戰術轉換、`PLAY_CARD` 原子交易（失敗完整回滾、勝利提前結束、AP 只扣一次）、完整回合引擎（createBattle、TURN_START / ACTION / DISCARD / TURN_END、手牌上限、SELECT_DISCARDS、trusted TIMEOUT 與 stale 防護、護盾到期）、hpOnly 和局（20 / 60）、AFK（3）、投降、合法卡牌查詢（含部分選擇）、私密事件標記、`validateGameState` 擴充、版本溢位拒絕；`CARD_ENGINE_IMPLEMENTATION.md`、`TURN_ENGINE_IMPLEMENTATION.md`。
- **未改變**：任何 ruleset 數值、兵種、卡牌、軍隊點數、勝負條件。
- **實作釐清（待確認，非 Blocking）**：堅守陣地通用效果只能給己方棋子；鐵騎衝鋒攻陷本陣時 `targetId` 必須為 `null`；DISCARD 與 ACTION 共用 30 秒期限；投降在 BATTLE 任何時刻（含 DISCARD）可用。
- **狀態**：完成，等待 PR review。**不進入 Phase 1C，直到 PR 被確認。**

## Phase 1B.1 — Card & Turn Engine Hardening（同一 branch / PR #3）
- **範圍**：PR #3 Code Review 的五項 P1：F01 稀疏陣列與 runtime 輸入驗證、F02 合法卡牌查詢先驗證狀態 + typed choice key、F03 END_TURN 放棄 AP / DISCARD AP = 0、F04 終局 Result Invariant Matrix、F05 不透明 CardInstance ID 與玩家事件投影。
- **產品決策**：PR #3 的四項釐清確認為 DECISION_LOG Q16–Q19，已同步 GAME_RULES / CARD_CATALOG。
- **未改變**：任何 ruleset 數值、兵種、卡牌、軍隊點數、勝負條件；同 seed 的牌庫卡種順序與 1B 相同（只有 ID 改變，`ENGINE_RANDOM_VERSION` 1 → 2）。
- **狀態**：完成，等待重新 Review。**不進入 Phase 1C，直到 PR #3 被確認。**

## Phase 1C — Deployment Engine & Player State Projection（`feat/phase-1c-deployment-engine`，新 PR）
- **實際完成範圍**：外層 `MatchState`（DEPLOYMENT / REVEAL / BATTLE / FINISHED）、`createMatch`、7 種佈陣 Action、部分 / 完整佈陣驗證、4 種固定預設陣型、決定性自動補足（與 Python 參考 cross-validation）、手動鎖定、trusted `DEPLOYMENT_TIMEOUT` / `REVEAL_COMPLETE`、同步亮陣、獨立先手串流、永久本陣、延續版本的戰鬥初始化、`projectPlayerState`、佈陣事件投影（fail-closed）、AI 資訊邊界（`createAgentContext`）、Replay（schema v1）、`validateMatchState`、Phase 1B.1 P2-A 計數器不變式。文件：`DEPLOYMENT_ENGINE_IMPLEMENTATION.md`、`PLAYER_STATE_PROJECTION.md`、`REPLAY_SPEC.md`。
- **未包含（改到 Phase 1D）**：AI 戰術搜尋、AI 對戰模擬器、BALANCE_SIMULATION_SPEC 的正式實驗、canonical card action 去重（P2-B）。
- **未改變**：任何 ruleset 數值、兵種、卡牌、軍備、勝負條件、秘密佈陣核心規則；`ENGINE_RANDOM_VERSION` 仍為 2。
- **狀態**：完成，等待 PR review。**不進入 Phase 1D，直到 PR 被確認。**

## Phase 1C.1 — Match Hardening & AI Readiness（同一 branch / PR #4）
- **完成範圍**：F01 AI 查詢三層架構（移除每個候選的完整交易，與正式 resolver 共用資格檢查，legacy oracle 比對 + benchmark）；F02 REVEAL 整體棋子集合驗證；F03 `validateMatchState` 結構層 + 領域層、永不丟例外；F04 安全限制文件化；F05 Replay 資源限制；F06 MVP 政策記錄；F07 canonical action 延到 1D。新文件 `AI_INTEGRATION_SPEC.md`。
- **未包含**：AI 策略 / 搜尋、模擬、平衡數據、UI、Supabase、CSPRNG。規則與數值不變。
- **狀態**：完成，等待重新 review。**不進入 Phase 1D，直到 PR 被確認。**

## Phase 1D — AI & Balance Simulator（拆成三階段）

### Phase 1D.1 — AI Strategy Engine（本階段，完成，等待 review）
- **完成範圍**：P2-01 實驗 Ruleset 預設陣型驗證；P2-02 Replay recorder 邊界；Strategy API、獨立 AI 亂數、Action Policy、佈陣三模式、局勢評估、威脅分類、卡牌效用、Canonical Action、觀察式 Search Sandbox、Beam Search、診斷、六種策略、96 場 smoke、benchmark。文件：AI_STRATEGY_SPEC、AI_EVALUATION_SPEC、AI_SEARCH_SPEC、AI_BENCHMARK_REPORT。
- **未包含**：Batch Simulator、worker、實驗排程、7,200 場實驗、勝率結論、UI、Supabase、任何規則 / 數值修改。

### Phase 1D.1a — AI Decision Hardening & Draw Diagnostics（本階段，完成，等待 review；同一 PR #5）
- **完成範圍**：F01 AP 機會成本 / 進展急迫度 / 和局感知回合結束（`evaluationModel = TURN_END_1D1A`）；F02 嚴格 FIXED_* 佈陣 + Host 陣型驗證；F03 生成預算與決定性工作量；F04 獨立於預算的立即勝利偵測；F05 合併語意分開回報；F06 嚴格設定驗證；F07 AgentContext 契約；主機端和局診斷與逐卡統計；Paired experiment A / B / C（96 場調參組）+ A / C（96 場固定驗證組）；benchmark 擴充。文件：AI_DRAW_DIAGNOSTICS、AI_SMOKE_COMPARISON_REPORT。
- **未包含**：Phase 1D.2 simulator / worker / 批次、7,200 場實驗、規則或數值修改、Archer Pressure 實作、UI。

### Phase 1D.1b — Search Budget Boundary Fix（本階段，完成，等待 review；同一 PR #5）
- **完成範圍**：F08 所有搜尋預算改為真正的硬上限（先取得額度才做工作；卡牌候選原子消耗 generated + dry-run）；F09 轉換後必然和局時不計卡牌效用；F10 記錄 1D.2 的 manifest 去重要求；`AI_POLICY_VERSION = '1D.1b'`；96 場 IN smoke 重跑（含 Budget Violation 量測）；針對性 budget benchmark。
- **未包含**：OOS 重跑、480 場對照重跑、權重調整、1D.2。

### Phase 1D.2 — Battle Simulator & Experiment Infrastructure（本階段，完成，等待 review）
- **完成範圍**：正式 headless match runner（8 種狀態分類、safety limits、每決策預算監控、先手與陣容驗證）；嚴格 experiment config；決定性 manifest（unique case id、canonical input key、重複偵測、鏡像、席位 × 先手平衡、CRN、seed 碰撞偵測）；experimental ruleset registry；八種參考陣容；worker pool；統計（三種勝率定義、Wilson CI、陣容 / 策略 / matchup / ruleset / 卡牌 / 和局）；JSON / CSV / Markdown；replay 取樣與 O(n) 累積器；checkpoint / resume / retry / restart；失敗重現；CLI；Pilot A（144）/ B（84）/ C（72 + 負面範例）；7,200 manifest dry run；1 / 2 / 4 worker benchmark。文件：SIMULATOR_IMPLEMENTATION、EXPERIMENT_CONFIG_SPEC、EXPERIMENT_REPORT_SPEC、SIMULATOR_BENCHMARK_REPORT、SIMULATOR_PILOT_REPORT。
- **F10 已解決**：Unique Case ID、Canonical Experiment Input Key、Duplicate Detection、Seed Management、Seat / First-player Balance、Mirror Match Handling、Independent / Paired Sample Accounting 全部實作於 `src/game/simulator/`。
- **未包含**：正式 7,200 場實驗、任何數值修改、Archer Pressure、AI 重新校準、MCTS、UI。

### Phase 1D.2a — Simulator Reliability & Data Integrity（本階段，完成，等待 review；同一 PR #6）
- **完成範圍**：F01 JSONL 中斷尾端以位元組實際修復（驗證後才修改）；F02 共用的結果執行期驗證（身分、結構、統計、重算 digest），用於 checkpoint 載入、worker 結果接受、報表載入與聚合輸入；F03 worker pool 集中 idempotent abort、協定驗證、可注入 worker factory；F04 輸出目錄所有權標記、realpath / symlink 檢查、安全 restart、fresh run 不追加、單一寫入者 lock 與 stale lock 政策；F05 競賽 / 行為 / 失敗樣本範圍與分母；F06 checkpoint schema v2 嚴格解析與相容政策；F07 雜湊型 artifact 檔名；§11 resume / retry 沿用子集合選擇。
- **驗證**：Experiment A（1 / 2 / 4 workers digest 相同）、B（resume → 中斷 → resume 越過壞尾端，digest = 未中斷）、C（故障注入）、D（7,200 manifest dry run，hash 不變）；Pilot C 完整重跑 digest 與 1D.2 相同；300 筆歷史結果通過新驗證並重建出相同報表。
- **未包含**：正式 7,200 場、數值 / AI 修改、逐場 watchdog（記錄為後續項目）。

### Phase 1D.2b — Persistence & Concurrency Boundary Fix（本階段，完成，等待 review；同一 PR #6）
- **完成範圍**：F08 lock 改為 fail-closed（不自動刪除過期 lock、嚴格 lock schema、ESRCH / EPERM 診斷、取得失敗的安全處理、多行程競爭測試）、子集合選擇於 lock 與所有權驗證後讀取、已知結果檔類型檢查；F09 巢狀 analytics / 卡牌 / 和局 / 陣容 / 預算 / 政策驗證；F10 完整寫入契約。
- **F11 Watchdog 延後到 Phase 1D.3a**（設計見 SIMULATOR_IMPLEMENTATION §8.11）。
- **未包含**：正式 7,200 場、數值 / AI 修改。

### Phase 1D.3a — AI Calibration & Combat Engagement（本階段，完成，等待 review）
- **完成範圍**：worker watchdog；驗證器補強（陣容成本 / 位置重建、BUDGET_VIOLATION 證據）；engagement 診斷；`TURN_END_1D3A` 評估模型與三個 Balanced 候選、ARCHER_PRESSURE profile；事先寫定的校準計畫；tuning 192 場、獨立驗證 288 場、交叉驗證 48 場、弓兵驗證 56 場；正式 7,200 manifest dry run。
- **結果**：正式預設 AI 不變（BASELINE_1D1B）。CANDIDATE_A 在獨立驗證降低和局率但未通過事先規則（AI_CALIBRATION_REPORT）。
- **未包含**：正式 7,200 場、任何遊戲數值修改、搜尋修改。

### Phase 1D.3a.1 — Paired Experiment Statistical Integrity（本階段，完成，等待 review；同一 PR #7）
- **完成範圍**：配對契約與身分驗證（F01）、配對完整性與 STRICT / PARTIAL 模式（F02）、對數空間 exact McNemar（F03）、bootstrap 輸入契約與總和比率、worker shutdown watchdog（F04）、基本動作指標語意（F05）。以既有原始結果重建 tuning / validation 比較，數值與 1D.3a 相同。
- **未包含**：重新校準、profile / 數值修改、分層 bootstrap、多重比較校正、正式 7,200 場。

### Phase 1D.3b — Ruleset Sensitivity & Formal Balance Experiments（本階段，完成，等待 review）
- **完成範圍**：前置修正（worker 終止未確認即停止、ruleset 差異白名單、分層 bootstrap、Holm、N/A p 值）；事前實驗計畫；實驗性孤王終局（立即判負 / 倒數）完整整合、ZoC patch、endgame 診斷；screening 1,056 場、初始孤王邊界 96、卡牌 AP 交叉 128、獨立確認 1,152、跨 profile 384；正式 7,200 場基準（baseline）。
- **結果**：孤王倒數（A1–A3）通過獨立確認與跨 profile；建議使用者考慮批准 A3（倒數 5 回合）。其他變體不建議或證據不足。正式規則未修改。
- **未包含**：正式規則變更（等待使用者決定）、Phase 2。

### Phase 1E — Ruleset v1.3 Finalization（本階段，完成，等待 review）
- **完成範圍**：使用者批准 A3 → 新正式 ruleset `v1.3`（= `v1.2-baseline` + 孤王倒數 5 個己方回合，正式欄位 `Ruleset.loneKing`）；新對局預設 v1.3；`v1.2-baseline` 與所有實驗 ruleset 保留、hash 不變；replay 拒絕跨版本；模擬結果記錄 ruleset id 與內容 hash；v1.3 ≡ `exp-lk-5` 等價測試；20 場小型相容性模擬；`docs/UI_DESIGN_BRIEF.md`。
- **Phase 1E.1（同一 PR #9）**：UI 設計交接修正——孤王倒數顯示契約與共用純函式 `getLoneKingCountdowns`、戰術轉換順序、卡牌模式選擇、資訊邊界、線上架構改為 Server-authoritative（引用 Q15）、沙盒自訂 ruleset 驗證需求。沒有修改 Engine 判負語意，沒有新增模擬。
- **未包含**：v1.3 正式 7,200 場平衡驗證（延後）、F06 / F07 陣容失衡處理（交給真人遊玩）、主帥 HP 3、任何其他規則變更、UI 實作、Phase 2。

### Phase 1D.3b（原建議，保留對照）
- 主帥 HP、只剩主帥的殘局、無進展 / 回合上限門檻、步兵 ZoC、ARROW_VOLLEY AP 效率的敏感度實驗（experimental rulesets，CRN 配對，使用 `RULESET_COMPARISON` 契約）；以 BASELINE 與 CANDIDATE_A 交叉確認。採用 CANDIDATE_A 需新的獨立 seed 驗證。
- 統計前置：分層 bootstrap（cell × 席位 × 先手）與多重比較校正。

### Phase 1D.3 — Balance Experiments（尚未開始）
8 種陣容完整配對、7,200 場基準、先後手、數值敏感度、卡牌 AP、兵種成本、主帥 HP、和局與龜縮、Ruleset 評估。調參樣本與驗證樣本必須分開。
- **前置：AI 校準（必須在正式 7,200 場之前）**
  - **Balanced AI Calibration**：Pilot A 的 BALANCED vs BALANCED 和局率約一半，鏡像配對大量和局（SIMULATOR_PILOT_REPORT）。條件式勝率會被「雙方都不交戰」主導；先以獨立調參組校準（剩餘和局主要是 DEFENSIVE_DEADLOCK + REPETITIVE_BOARD，AI_DRAW_DIAGNOSTICS §4），再凍結權重。
  - **Archer Pressure Strategy Profile**：以 StrategyConfig 權重 + 射程帶特徵實作（AI_DRAW_DIAGNOSTICS §6），只用於 Experiment B / G。
  - **多策略交叉驗證**：每個陣容結論至少以 2 種非 RANDOM 策略重複，結論方向不一致時不得宣稱陣容強弱。
  - **調參樣本與驗證樣本隔離**：調參用一個 `masterSeed`，驗證用另一個事先固定、從未看過的 `masterSeed`；驗證組不得回頭調參。
  - **獨立 Seed 驗證**：同一設定以至少兩個 `masterSeed` 重跑，報告差異。
  - **兵種與卡牌敏感度分析**：Experiment A~G 以 experimental ruleset registry（CRN 配對）執行；比較使用配對差的 bootstrap CI 與多重比較校正（BALANCE_SIMULATION_SPEC §7），不合併不同 ruleset 的樣本。
- **執行**：`formal-s1-formation-7200.json` 的 manifest 已固定（hash 釘在 `experiment-manifest.test.ts`）；正式執行需 `--allow-large`，預估時間見 SIMULATOR_BENCHMARK_REPORT。
- **資料完整性前置（1D.2a 已完成）**：結果驗證、JSONL 修復、單一寫入者、安全 restart（SIMULATOR_IMPLEMENTATION §8）。正式執行請使用新的、空的 `--out` 目錄；長時間執行時中斷後以 `sim:resume` 繼續。
- **正式執行前置**：逐場牆鐘 watchdog 已於 Phase 1D.3a 完成。執行中斷留下的 lock 需人工確認後刪除。

### 原 Phase 1D 交付清單（保留供對照）
- **交付**：以 `createAgentContext` 為唯一入口的 AI 策略、對戰模擬器、BALANCE_SIMULATION_SPEC 實驗、合法卡牌查詢效能最佳化與 canonical action 去重（canonical key、語意去重、搜尋分支縮減、對應、一致性測試；AI_INTEGRATION_SPEC.md §9）。
- **Replay 保留政策**：只保留摘要、代表性、異常與失敗對局的 Replay（REPLAY_SPEC.md §8）。

## Phase 1（總體驗收，涵蓋 1A~1C）— Game Engine & Simulator

- **前置依賴**：
  - PR #1 經你 review 並 merge（不由我 merge）。
  - 無 Blocking Decision（Phase 0.1 結束時為 0）。
  - Q15 技術棧已確認：TypeScript Engine + Next.js + Supabase。
- **交付**：
  1. `packages/engine`：TECHNICAL_SPEC §2~6 全部 API，含戰術轉換、DISCARD 階段、hpOnly 和局、AFK 計數與 TIMEOUT 身分；RulesetConfig `v1.2-baseline`、`v1.1-original`、`v1.0-original`。
  2. `packages/ai`：Random、Aggressive、Defensive、Cavalry Rush、Archer Pressure、Balanced、Tactical。
  3. `packages/sim`：CLI、worker 平行、CSV/JSON/Markdown 報表、BALANCE_SIMULATION_SPEC §6 全部指標。
  4. 測試：TESTING_SPEC §4.1~4.8 全部案例、§3 不變式 fuzz、golden replays。
  5. 第一輪報告：S0、S1、S1c、S1b，以及 Experiment A~G。
- **驗收**：
  - 單元測試全數通過，Engine 行覆蓋率 ≥ 90%、分支 ≥ 85%。
  - S0 100,000 場 0 例外、0 不變式違反、非法操作成功率 0%。
  - 相同 seed replay hash 一致；Engine 0 runtime dependency。
  - Phase 0.1 的 witness 序列（`output/v1.2-baseline/cavalry_rush*.json`）在正式 Engine 中重播皆合法（交叉驗證簡化模型）。
  - 模擬報告附樣本數、seed、CI、AI 限制，並標示為條件式勝率。
- **Blocking Conditions**：出現新的 P0 規格矛盾 → 回到 DECISION_LOG 記錄並停下等待決策。

## Phase 2 — Prototype Design（下一階段：Claude Design）
- **前置**：Phase 1 Engine API 穩定（`getLegalActions`、`projectPlayerState` 介面不再變動）；Phase 1E PR review 通過。設計輸入：[UI_DESIGN_BRIEF.md](UI_DESIGN_BRIEF.md)（Ruleset v1.3，含孤王倒數 UI）。
- **交付**：Claude Design 製作首頁、模式選擇、教學、秘密佈陣、等待、亮陣、戰鬥棋盤、卡牌操作、回合提示、結算；Desktop / Mobile。
- **驗收**：每個畫面對應 Engine 的狀態與錯誤碼；佈陣介面涵蓋 GDD §8.3 全部 15 項需求。
- **Phase 2 完成內容（等待 Design Review）**：Desktop / Mobile 設計、設計系統、畫面流程、元件狀態、可操作互動原型（打包正式引擎；流程 A–F、39 個情境）、81 張 PNG、規格與操作說明、Phase 3 交接（UI_PROTOTYPE_SPEC、DESIGN_SYSTEM、PHASE3_FRONTEND_HANDOFF）。新手教學不在本階段範圍。

## Phase 3 — Playable Local Prototype
- **拆分**：Phase 3A（Local Game Runtime & v1.4 Playtest Ruleset，本 PR，完成，等待 Code Review）→ Phase 3B（正式戰鬥 UI、動畫、E2E）。細節：[PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md)。
- **前置**：Phase 2 設計確認（Gameplay UX V2.1 已通過 Design Review）。
- **交付**：Next.js 本機雙人（同一裝置）對戰，串接正式 Engine；Zustand 只存 UI 狀態與 Engine 回傳的 state。
- **驗收**：Playwright E2E 完成一場完整對局（斬首、攻陷、和局各一）。

## Phase 4 — AI & Tutorial
- **前置**：Phase 1 模擬確認 Balanced AI 在 F01 鏡像下對 Random 勝率顯著 > 90%（AI 有效性門檻）。
- **交付**：Web Worker AI、三段難度、新手引導（3 分鐘學會規則的腳本化教學）。
- **驗收**：AI 單回合決策 ≤ 500 ms（中階手機）；教學完成率追蹤事件。

## Phase 5 — Online Multiplayer
- **前置**：計時方案（TECHNICAL_SPEC §8.4）確認；Supabase 專案建立。
- **交付**：好友房、伺服器權威 Action API、PlayerView 投影、RLS、計時（惰性 + 領取 + 清掃）、重連。
- **驗收**：TESTING_SPEC §4.6 全數通過；斷線 30 秒內重連可繼續。

## Phase 6 — Public Beta
- 真人對局資料回饋平衡；效能與操作體驗。驗收：真人先手勝率與模擬差異 < 5 個百分點，否則回到 Phase 1 調參。

## Phase 7 — Ranked Mode
- 配對、積分（Glicko-2 建議）、段位、賽季、排行榜。

## 依賴圖
```
Phase 0.1（PR #1）──► Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 4
                 │                         └────► Phase 5 ──► Phase 6 ──► Phase 7
                 └── 模擬結果回饋 RulesetConfig（任何階段）
```
