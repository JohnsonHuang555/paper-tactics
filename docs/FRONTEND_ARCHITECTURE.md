# Frontend Architecture（Phase 3A / 3B）

> Next.js App Router + React + TypeScript + Tailwind CSS + Zustand。Phase 3A 只建立基礎與 Runtime；正式戰鬥 UI 在 Phase 3B 依 Gameplay UX V2.1 實作。

## 1. 版本（依現有環境選擇，未升級任何既有依賴）

| 套件 | 版本 | 備註 |
|---|---|---|
| next | 16.5.1 | App Router、Turbopack（預設） |
| react / react-dom | 19.3.1 | Strict Mode 開啟 |
| zustand | 5.1.0 | 只用 `zustand/vanilla`（store 可在測試 / 非 React 環境使用） |
| tailwindcss / @tailwindcss/postcss | 4.3.5 | `src/app/globals.css` `@theme` 帶入 V2.1 色彩 token |
| @types/react / @types/react-dom | 19.3.3 / 19.3.0 | |

既有 TypeScript 6.0.3、ESLint 10、Vitest 5、Prettier 3、tsx、Python 分析、Simulator、Docker CI 全部保留，版本不變（lockfile 中既有套件 0 個版本變動）。

## 2. 目錄

```
src/
  game/                       正式 Engine（純 TS；不得引入 React / Next / Zustand / DOM — ESLint + tsconfig.engine.json）
  features/match/
    runtime/                  Local Match Runtime（純 TS；時間 / 熵注入；ESLint 禁 DOM、timer、Date、React）
    store/                    Zustand stores（vanilla；同上限制）
    browser/                  瀏覽器接線：時間來源、真實 Web Worker 工廠（+ 開發用崩潰注入）、React hooks
    dev/                      /dev/runtime 的 Debug 元件（開發用）
    ui/                       Phase 3B 玩家介面
      model/                  純 TS（同 runtime 的 ESLint 限制、有單元測試）：board-coords、card-flow、
                              unit-flow、deployment-model、intent、event-text、preferences、text（V2.1 文案）
      *.tsx / *.ts            React 元件：match-app、setup / deployment / battle / settings screen、
                              board、hand、use-pointer-drag、use-preferences；game.css（V2.1 視覺）
  app/                        Next.js App Router
    layout.tsx, page.tsx      根版面、首頁（玩家入口）
    play/page.tsx             對局（?mode=ai | hotseat；?scenario= 僅開發頁開啟時有效）
    rules/, settings/         規則頁、設定頁
    dev/                      開發頁面（layout 以 devPagesEnabled() 把關）
      runtime/page.tsx        Runtime Debug Page
```

TypeScript 設定：

| 檔案 | 範圍 | lib |
|---|---|---|
| `tsconfig.json` | engine、runtime、store、`ui/model`、tests | ES2022（無 DOM） |
| `tsconfig.engine.json` | `src/game` | ES2022，無 Node types |
| `tsconfig.web.json` | `src/app`、`src/features`、`next.config.ts` | + DOM、JSX（Next 使用：`typescript.tsconfigPath`） |

`npm run typecheck` 依序檢查以上三個與 simulator、設計原型。

## 3. 資料流

```
Engine ──▶ LocalMatchController ──getSnapshot/subscribe──▶ bindRuntime ──▶ Match View Store ──▶ React
                    ▲                                                     Interaction Store（未提交的選擇）
                    └──────── submitAction / getLegalActions / getNextCardChoices ◀── UI 事件
           previewAction ─▶ 傷害預覽 / 效果是否相同（引擎副本試算，不改狀態）
           getEvents ──▶ Presentation Store（只收目前 stream；Phase 3B 轉成戰況文字，Phase 3C 播放動畫）
```

## 4. Zustand Store 邊界

| Store | 檔案 | 內容 | 不可以 |
|---|---|---|---|
| Match View | `store/match-view-store.ts` | PlayerView、viewer（與 view 同一次更新）、eventStream、mode / 公開設定、Runtime 狀態、deadline、awaiting、最後提交結果 | 存 MatchState、seed、RNG、對手手牌 / 牌庫、秘密佈陣資訊（只由 `bindMatchStores` 從 Snapshot 填入）；單獨改 viewer |
| Interaction | `store/interaction-store.ts` | 選取的棋子 / 卡牌 / 模式（`null` = 尚未決定，V2.1 由棋子決定）、choice prefix、Runtime 回傳的合法下一步、`canFinish`、互動階段 | 自行判斷合法性；viewVersion 改變時自動清空 |
| Presentation | `store/presentation-store.ts` | 動畫佇列（投影事件，依 `stream` + seq 去重）、速度（正常 / 快速 / 簡化）、播放狀態、播放期間顯示的前一個 view | 改變遊戲結果（佇列只含已結算事件）；跨 stream 重用游標 |

三個 store 分開建立（避免單一巨大 store），都不重新實作傷害、移動、AP 或勝負。

**綁定與換手契約（Phase 3A.1）**：`bindMatchStores(runtime, stores, viewer)` 以 viewer 範圍訂閱 Runtime。換視角（本機雙人）或新對局時：先清 Interaction 與 Presentation，再以一次更新把 viewer + view 換到 View Store，並清除 `lastSubmit`。`submit()` 自動帶 `expectedViewVersion`。PLAYER_VS_AI 綁定 AI 座位只會得到公開觀戰投影。細節：[LOCAL_MATCH_RUNTIME.md](LOCAL_MATCH_RUNTIME.md) §9。

## 5. 開發頁面與正式入口

- `/dev/*` 只在 `next dev` 可用；`next build` + `next start` 預設 404，除非執行時設 `PAPER_TACTICS_DEV_PAGES=1`（本機驗證正式建置用）。另設 `robots: noindex`。
- `/` 是玩家入口（Phase 3B）：單人對戰、本機雙人、遊戲規則、設定；線上對戰與積分賽顯示「尚未開放」。
- `next.config.ts` 關閉 `next dev` 自動寫入 `AGENTS.md`（`agentRules: false`、`experimental.agentUpgrade: false`）。

## 6. 指令

```bash
npm ci
npm run dev            # http://localhost:3000（Debug：/dev/runtime）
npm run build          # Next.js production build
npm run start          # 正式建置（PAPER_TACTICS_DEV_PAGES=1 才開放 /dev/*）
npm run lint && npm run typecheck && npm run test && npm run test:coverage
python3 scripts/web/runtime-smoke.py   # /dev/runtime 瀏覽器檢查（需另開 npm run dev；需要 Playwright + Chrome）
PAPER_TACTICS_DEV_PAGES=1 npx next start -p 3200 &   # 正式建置 + 開發頁（給 ?scenario=）
python3 scripts/web/product-acceptance.py --base http://localhost:3200   # 玩家介面驗收（截圖 / 影片）
```

## 7. Phase 3B 玩家介面

- **只用 Runtime 的答案**：棋盤高亮、可選棋子、目標、是否能「完成出牌」來自 `getLegalActions` / `getNextCardChoices`；傷害預估與「兩種效果是否相同」來自 `previewAction`（引擎對權威狀態副本試算，只回公開差異：位移、傷害明細、護盾、移除、勝負；拒絕結束回合 / 戰術轉換 / 投降這類會抽牌或有隱藏後果的操作）。React 與 Zustand 裡沒有傷害、移動、AP 或勝負公式。
- **選擇狀態**：卡牌與棋子的未提交選擇存在 Interaction Store（卡牌 id + 已選 choice）；`flowFrom()` 每次 render 依 Runtime 重新推導模式與下一步。view version 一變（提交、超時、換手、重置）就自動清空，所以舊選擇不會被送進下一回合。
- **提交（3B.1 F01）**：操作在開始時以 `beginOperation` 建立 `OperationOrigin`（stream、viewer、viewVersion、clientActionId）：選棋子 / 選卡存在 Interaction Store 的 `origin`，拖曳存在 drag session，棄牌與投降確認存在元件狀態，一鍵按鈕用該按鈕被畫出時的身分。`createOperationSubmitter` 只在原始身分仍等於目前畫面時送出，並把**原始** view version 交給 Runtime；同一操作只送一次。
- **拖曳（3B.1 F02）**：`ui/model/drag-session.ts` 的 `DragTracker` 管理 session；`use-pointer-drag.ts` 只負責 DOM 事件與取消時機。
- **座標**：`board-coords.ts` 只做畫面轉換（座位 1 旋轉 180°），引擎座標不變。
- **本機雙人**：`match-app.tsx` 以公開 Snapshot 的 `awaiting` 判斷該誰操作；換人時在同一次 render 只畫全螢幕遮罩（不畫棋盤 / 手牌），binding 切到 SPECTATOR，玩家按「我是玩家 X，開始」後才切到該座位的私有投影。
- **AI 回合**：Snapshot `awaiting = AI` 時顯示「AI 思考中」並停用所有戰鬥操作；AI 的公開事件經 Presentation Store 變成戰況紀錄。
- **手機（3B.1 F06 / F07）**：≤ 760px 戰鬥畫面為單欄 flex：頂部（回合 / 上限、AP、時間、投降）→ 敵方摘要（公開資料）→ 棋盤 → 提示 → 手牌（數量、轉換狀態）→ 可展開戰況；主要操作在底部固定操作列（高度以 ResizeObserver 寫入 `--bar-h` 保留空間）；棋盤格寬 = (視窗寬 − 34px) / 7（最大 60px），7×7 完整顯示不需水平捲動；手牌水平捲動（`touch-action: pan-x`）；不依賴 hover；選卡不改變棋盤位置；`viewport-fit=cover` + safe-area。

## 8. Phase 3C 動畫

- `ui/model/animation-timeline.ts`：投影事件（一個 action batch）→ 動畫步驟；`reduceStep` 為 Presentation reducer。
- `ui/model/animation-director.ts`：`AnimationDirector`，訂閱 Match View Store，消費 Presentation Store 佇列，發布 Presentation board；可注入 Clock + Scheduler（測試用 ManualTimeSource）。
- `ui/fx-layer.tsx`：在 `.board` 內以棋盤百分比繪製效果；卡牌飛行為 `position: fixed`，開始時讀取矩形。
- `ui/model/fx-geometry.ts`：座標轉換（不快取）。
- Presentation Store 新增 `board`、`setBoard(stream, …)`、`markThrough(stream, seq)`、速度 `OFF`；仍只接受目前 stream。
- 戰況紀錄使用自己的事件游標；Director 是 Presentation 佇列唯一的消費者。
- 動畫政策（計時、AI、略過、速度）：[ANIMATION_SPEC.md](ANIMATION_SPEC.md) §11。
