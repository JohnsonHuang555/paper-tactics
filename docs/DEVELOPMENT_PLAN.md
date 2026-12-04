# 開發計畫（DEVELOPMENT_PLAN）

## Phase 0 — GDD Review & Balance Analysis（本 PR）
- **交付**：`docs/` 10 份文件、`scripts/analysis/` 6 個腳本與輸出。
- **驗收**：所有統計可由腳本重現；P0/P1/P2 問題皆有重現情境與推薦解。
- **Blocking**：無。
- **狀態**：完成，等待決策。

## Phase 1 — Game Engine & Simulator
- **前置依賴**：
  - 所有 P0 決議（P0-01、P0-02、P0-03、P0-08 需產品決策；其餘採推薦解，除非你提出異議）。
  - P1-01（主帥 HP 基準）與 P1-13（舊 repo `paper-warfare` 的定位）決議。
  - 技術棧確認：舊 repo `paper-warfare` 的設計使用 Go 後端；新規格為 TypeScript Engine + Supabase。
- **交付**：
  1. `packages/engine`：§TECHNICAL_SPEC 2~6 全部 API，`v1.1-original` 與 `v1.1-proposed` 兩個 RulesetConfig。
  2. `packages/ai`：Random、Aggressive、Defensive、Cavalry Rush、Archer Pressure、Balanced、Tactical。
  3. `packages/sim`：CLI、worker 平行、CSV/JSON/Markdown 報表。
  4. 測試：TESTING_SPEC §4.1~4.5 全部案例、§3 不變式 fuzz、golden replays。
  5. 第一輪報告：S0、S1、S1b、S2（`BALANCE_SIMULATION_SPEC.md`）。
- **驗收**：
  - 單元測試全數通過，Engine 行覆蓋率 ≥ 90%、分支 ≥ 85%。
  - S0 100,000 場 0 例外、0 不變式違反、非法操作成功率 0%。
  - 相同 seed replay hash 一致。
  - Engine 套件 0 runtime dependency，lint 規則禁止的 API 0 次出現。
  - 模擬報告附樣本數、seed、CI、AI 限制。
- **Blocking Conditions**：任何 P0 未決議 → 不開始 CardEffectResolver 與 VictoryResolver 的相關部分。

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
P0 決議 ──► Phase 1 ──► Phase 2 ──► Phase 3 ──► Phase 4
                 │                         └────► Phase 5 ──► Phase 6 ──► Phase 7
                 └── 模擬結果回饋 RulesetConfig（任何階段）
```
