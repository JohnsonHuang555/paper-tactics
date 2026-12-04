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

## Phase 1B — Cards, Deck & Turn Lifecycle（尚未開始）
- **前置**：Phase 1A PR 經 review 並 merge。
- **交付**：PlayerState、注入式 RNG、牌庫 / 抽牌 / 棄牌 / 手牌上限、`PLAY_CARD`（10 種卡專屬 / 通用效果）、戰術轉換、完整 TURN_START / ACTION / DISCARD / TURN_END、護盾到期、hpOnly 和局計數、AFK、投降；TESTING_SPEC §4.5~4.8。

## Phase 1C — Deployment, AI & Simulator（尚未開始）
- **交付**：秘密佈陣與自動補足、`projectPlayerState`、replay、AI 策略、模擬器與 BALANCE_SIMULATION_SPEC 的實驗。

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

## Phase 2 — Prototype Design
- **前置**：Phase 1 Engine API 穩定（`getLegalActions`、`projectPlayerState` 介面不再變動）。
- **交付**：Claude Design 製作首頁、模式選擇、教學、秘密佈陣、等待、亮陣、戰鬥棋盤、卡牌操作、回合提示、結算；Desktop / Mobile。
- **驗收**：每個畫面對應 Engine 的狀態與錯誤碼；佈陣介面涵蓋 GDD §8.3 全部 15 項需求。

## Phase 3 — Playable Local Prototype
- **前置**：Phase 2 設計確認。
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
