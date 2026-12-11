# Phase 3 Implementation Plan

> Phase 3 = Playable Local Prototype（DEVELOPMENT_PLAN）。拆成 3A（PR #11，已合併）、3B（本 PR）與 3C（動畫系統）。設計基準：Gameplay UX V2.1（已通過 Design Review）。

## Phase 3A — Local Game Runtime & v1.4 Playtest Ruleset（PR #11，已合併）

| # | 項目 | 狀態 | 位置 |
|---|---|---|---|
| 1 | 正式前端專案環境（Next.js / React / TS / Tailwind / Zustand） | ✅ | [FRONTEND_ARCHITECTURE.md](FRONTEND_ARCHITECTURE.md) |
| 2 | Ruleset `v1.4-playtest`（Engine，保留 v1.3 / v1.2-baseline / 實驗規則） | ✅ | `src/game/config/v1.4-playtest.ts` |
| 3 | Local Match Controller | ✅ | `src/features/match/runtime/local-match-controller.ts` |
| 4 | Match Runtime API | ✅ | `runtime-types.ts` |
| 5 | 回合 / 佈陣 / 亮陣計時器（deadline 制、不限時） | ✅ | `timer-controller.ts` |
| 6 | PlayerView 與合法操作查詢 | ✅ | Controller |
| 7 | 安全事件投影 | ✅ | Controller `getEvents` |
| 8 | AI Host Integration（Web Worker） | ✅ | `ai-runner.ts`、`browser/` |
| 9 | 前端狀態管理邊界（三個 store） | ✅ | `store/` |
| 10 | Runtime Debug Page | ✅ | `/dev/runtime` |
| 11 | 測試與文件 | ✅ | [TESTING_SPEC.md](TESTING_SPEC.md) §24、[LOCAL_MATCH_RUNTIME.md](LOCAL_MATCH_RUNTIME.md) |

## Phase 3B — Core Battle Interaction & Player UI（本 PR，完成，等待 Code Review）

正式入口：`npm run dev`（或 `npm run build && npm run start`）→ `http://localhost:3000/`。

| # | 項目 | 狀態 | 位置 |
|---|---|---|---|
| 0 | PR #11 P2：F08 Worker 回應完整驗證、F09 過期提交結果、F10 動畫 stream 隔離 | ✅ | `runtime/ai-runner.ts`（`isAiDecisionResponse`）、`store/match-view-store.ts`、`store/presentation-store.ts`、Controller instance id |
| 1 | 首頁（單人 / 本機雙人 / 規則 / 設定；線上、積分「尚未開放」） | ✅ | `src/app/page.tsx` |
| 2 | 對局設定（v1.4-playtest 預設 / v1.3；不限時 / 30 / 45 預設 / 60 / 90；佈陣固定 60） | ✅ | `ui/setup-screen.tsx`（開始後凍結於 Runtime Match Settings） |
| 3 | 秘密佈陣（預設陣型、自動補齊、放置 / 移動 / 移除 / 清除 / 確認、倒數；桌面點擊 + 拖放、手機點擊） | ✅ | `ui/deployment-screen.tsx`、`ui/model/deployment-model.ts` |
| 4 | 亮陣（3 秒）與戰鬥版面（V2.1 外觀；己方永遠在下方） | ✅ | `ui/battle-screen.tsx`、`ui/board.tsx`、`ui/model/board-coords.ts`、`ui/game.css` |
| 5 | 基本棋子操作（兩下完成、無確認；移動 / 攻擊標記形狀不同；已動 / 已攻 / AP 不足 / 立即獲勝） | ✅ | `ui/model/unit-flow.ts` |
| 6 | 棋盤優先出牌（10 種卡；效果不同才顯示選單；完成出牌；衝鋒攻陷本陣不問目標） | ✅ | `ui/model/card-flow.ts`（`getNextCardChoices` + 合法操作 + 預覽） |
| 7 | 桌面拖曳 / 手機點擊；非法放下不消耗；Esc / 空白取消；防重複提交 | ✅ | `ui/use-pointer-drag.ts`、`ui/model/intent.ts` |
| 8 | 傷害預覽（基礎 / 相剋 / 卡牌 / 護盾 / 實際損失 / 擊殺） | ✅ | Runtime `previewAction`（引擎副本試算） |
| 9 | 0 AP 戰術轉換快捷鈕 | ✅ | `ui/hand.tsx` |
| 10 | 計時（∞ / 秒數）、結束回合、棄牌階段 | ✅ | `battle-screen.tsx` |
| 11 | 提交安全（stream / viewer / viewVersion / clientActionId） | ✅ | `ui/model/intent.ts` |
| 12 | 本機雙人換手遮罩（佈陣與每次換手） | ✅ | `ui/match-app.tsx` |
| 13 | AI 回合（思考中 / AI 行動紀錄 / 結束） | ✅ | Worker AI；事件經 Presentation Store → 戰況紀錄 |
| 14 | 孤王倒數顯示（`getLoneKingCountdowns`） | ✅ | `battle-screen.tsx` |
| 15 | 結算（勝 / 負 / 和、正式原因、總回合、存活兵力、再來一局、回首頁；投降確認） | ✅ | `battle-screen.tsx` `ResultDialog` |
| 16 | 規則頁、設定頁（預設規則 / 時間 / 減少動態，只影響之後的對局） | ✅ | `src/app/rules`、`src/app/settings` |
| 17 | 測試與瀏覽器驗收 | ✅ | [TESTING_SPEC.md](TESTING_SPEC.md) §26、`scripts/web/product-acceptance.py` |

### 與 V2.1 設計稿的差異（不改規則）
- 效果選單（堅守陣地等）放在手牌旁的操作區，而不是浮在棋盤上：保證不遮住合法目標（§8 要求）。
- 傷害明細在桌面右側面板（滑鼠移到目標時）；手機只顯示目標上方的預估標籤（−n / 擊殺、剋 +n、盾 n）。
- 方向線為虛線（無箭頭頭部）；目標 ≤ 4 個時全部顯示，否則只顯示滑鼠所在目標。
- 出牌飛行、水墨印記、攻擊 / 傷害數字 / 死亡動畫屬 Phase 3C；目前用戰況紀錄文字呈現 AI 與己方行動。
- 手機版沒有左右面板：雙方兵力 HP 直接看棋子，孤王倒數顯示在棋盤下方。

### 已知限制
- 本機資訊隔離是架構邊界，不是防作弊（同一瀏覽器記憶體）。
- 本機雙人遮罩期間計時不暫停（沿用既有計時規則，未新增規則）；遮罩中若對方超時，遮罩對象會跟著改變。記為 UX 待觀察。
- 結算不含歷史統計（需要安全事件紀錄；未自行發明統計）。
- 10 種卡的瀏覽器驗收使用 `?scenario=`（僅開發頁開啟時有效）載入引擎驗證過的準備局面，在同一個正式戰鬥畫面操作；一般對局隨機手牌無法保證每種卡。
- 瀏覽器驗收需要 Playwright + Chrome，未進 CI。

## Phase 3B.1 — Interaction Reliability & Mobile UX Refinement（同一 PR #12）

| Finding | 修正 | 檔案 | 回歸測試 |
|---|---|---|---|
| F01 原始操作身分 | 操作開始時建立 `OperationOrigin`（stream / viewer / viewVersion / clientActionId），提交只用它 | `ui/model/intent.ts`、`store/interaction-store.ts`（`origin`）、`store/match-view-store.ts`、`ui/match-app.tsx`、`battle-screen.tsx`、`deployment-screen.tsx` | `phase3b1.test.ts` F01（7）；瀏覽器：過期投降確認、跨對局 |
| F02 拖曳生命週期 | `DragTracker` session；檢視改變 / 超時 / 重置 / Esc / pointercancel / 失焦 / 卸載即取消 | `ui/model/drag-session.ts`、`ui/use-pointer-drag.ts` | `phase3b1.test.ts` F02（4）；瀏覽器：拖曳中超時、Esc、連續拖曳 |
| F03 逐目標預覽 | `targetSummary` / `cardSummary` / `chipsFor` 只讀引擎預覽 | `ui/model/preview-summary.ts`、`battle-screen.tsx` | A–F（6）；瀏覽器：萬箭齊發雙目標 |
| F04 衝鋒瞄準 | `actingPosition`：宣告的終點 | `ui/model/card-flow.ts`、`board.tsx`（終點標記） | 3 項；瀏覽器：線段起點座標 |
| F05 不完整預覽 | 只有完整合法宣告顯示數字；預覽失敗不視為等價 | `card-flow.ts` `finish` | 1 項 |
| F06 Mobile 版面 | 單欄 + 底部固定操作列 | `ui/game.css`、`battle-screen.tsx` | 瀏覽器幾何：無橫向捲動、棋盤完整、棋盤→手牌 ≤ 90px（實測 68px）、按鈕 ≥ 44px、選卡不移動棋盤、選單不遮棋盤 |
| F07 Mobile 資訊 | 敵方摘要列、手牌 / 轉換列、可展開戰況 | `battle-screen.tsx`、`game.css` | 瀏覽器：摘要列存在、孤王倒數 |

新增開發局面 `volley`（雙目標預覽驗收）。換手遮罩期間計時不暫停仍是 UX 待觀察項目。

## Phase 3C — Animation & Combat Feedback（PR #13，已合併；含 Phase 3C.1）

實作與政策見 [ANIMATION_SPEC.md](ANIMATION_SPEC.md) §11。十種卡牌、四種攻擊、傷害 / 護盾 / 陣亡、抽棄牌與戰術轉換、AI 回合、終局、速度設定與略過皆已完成；同時修正 PR #12 P2 F08–F10。

## Phase 3C 原始交接（已完成）

交接：Phase 3B 已把安全投影事件依 stream 送進 Presentation Store（`enqueue` 只接受目前 stream，舊 stream 不會切換或還原資料），目前直接 `dequeue` 成戰況文字。Phase 3C 改為依 [ANIMATION_SPEC.md](ANIMATION_SPEC.md) 播放（出牌飛行、水墨印記、攻擊 / 箭雨 / 衝鋒、傷害數字、護盾、死亡、結算），播放期間以 `snapshot` 呈現事件前畫面；播放只讀事件，**不得**再次結算。

## Phase 3D — Playable MVP & Deployment Readiness（分支 `feat/phase-3d-playable-mvp`，等待 Code Review）

定位：**Paper Tactics — Local Playtest MVP**（v0.1.0）。以驗收、修正、部署準備為主，沒有新增大型功能；規則、數值、AI、計時政策、AnimationDirector 架構都沒有修改；沒有模擬（0 場）。

### PR #13 P2 後續
- **F08 強制動畫所有權**：Presentation Store 的 `markThrough` / `setBoard` / `dequeue` / `skip` 一律需要 `PlaybackGuard {stream, owner}`（只有目前 owner 可用），沒有無 Guard 的播放 API；`reset(stream)` 是 Runtime / Store Binding（`bindMatchStores`）專用的正式重置。
- **F09 命中同步**：攻擊特效改為線性時間 + 分段 easing，箭矢抵達 / 近戰最遠點正好在 `blockMs / showMs`（= DAMAGE 步驟開始、HP 改變、命中特效出現的時間）；刀光依同一時間點平移。FAST 等比例縮短；SIMPLE / OFF 不畫攻擊特效，HP 仍只在 DAMAGE 步驟改變。正式結算從不等待 `Animation.finished`。
- **F10 卡牌飛行期間的版面變動**：除了 3C.1 的 resize / scroll / 旋轉，`<details>` 展開收合（敵方棄牌資訊、手機戰況）與棋盤 / 頁面尺寸變化（ResizeObserver，忽略首次回報）也會取消飛行；印記與棋盤效果保留。全為事件驅動，沒有逐幀 DOM 量測。出牌後手牌不再溢出時，手牌捲動不會發生，飛行不受影響。

### 小幅玩家介面改善
- 首頁顯示 `Local Playtest MVP v0.1.0` 與本機試玩說明；對局設定 v1.4-playtest 說明加上「尚未完成平衡驗證」；對局設定新增「遊戲規則」入口（另開分頁）。
- 新增玩家用錯誤頁（`src/app/error.tsx`：重試 / 返回首頁，不顯示開發訊息）與 404 頁（`src/app/not-found.tsx`，`/dev/*` 在正式環境也顯示此頁）；對局無法開始時顯示「無法開始對局」恢復畫面（不再丟出未處理的例外）。
- 用詞統一：結算「返回首頁」。

### 部署（Vercel Playtest）
- 現況：沒有 `vercel.json`、沒有 Vercel 專案設定；`package.json` `engines.node` 為 `>=22.13.0 <23`（Vercel 會用 Node 22）；`package-lock.json`；`npm run build` = `next build`；不需要任何環境變數。
- 正式環境不設定 `PAPER_TACTICS_DEV_PAGES` → `/dev/runtime` 回 404、`?scenario=` 被忽略。
- 步驟見 [PROJECT_HANDOVER.md](PROJECT_HANDOVER.md)「Vercel 部署」。

### 已完成驗收 / 尚未完成
- 瀏覽器（Chromium / Google Chrome）：正式入口完整單人對局（Desktop 1440、Mobile 390 不限時、Desktop 1280 v1.3 + Worker 無法建立）打到自然終局 → 再來一局；本機雙人完整對局（雙方秘密佈陣、21 次換手、遮罩無資訊、換手後無舊動畫、遮罩期間計時不暫停）；F09 / F10；OS 減少動態（360 px）；正式建置（無開發頁）的路由、重新整理、Worker、靜態資源、開發頁封鎖。其他既有各組回歸。細節：[TESTING_SPEC.md](TESTING_SPEC.md) §30。
- **未驗證**：真實 iPhone / Mobile Safari、WebKit（環境無法下載 Playwright WebKit）、Firefox、實際 Vercel 部署。iOS Safe Area / `dvh` 只做了 CSS 檢查與 Chromium 行動裝置模擬，不代表真機通過。

## Phase 3.1（下一階段，尚未開始）— 真人測試與平衡調整
依 [PLAYTEST_GUIDE.md](PLAYTEST_GUIDE.md) 進行 5～10 場真人試玩 → 彙整 `PLAYTEST_REPORT.md` → 依回饋修正 P0 / P1 操作問題，平衡觀察只作為假說，需另行驗證後才可調整數值。**不要**自行進入。

## 不在 Phase 3 範圍

Supabase、線上對戰、積分排位、AI 重新校準、正式平衡實驗（含 v1.4-playtest 的正式驗證）。
