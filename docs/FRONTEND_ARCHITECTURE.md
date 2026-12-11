# Frontend Architecture（Phase 3A）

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
  app/                        Next.js App Router
    layout.tsx, page.tsx      根版面、Phase 3A 佔位首頁
    dev/                      開發頁面（layout 以 devPagesEnabled() 把關）
      runtime/page.tsx        Runtime Debug Page
```

TypeScript 設定：

| 檔案 | 範圍 | lib |
|---|---|---|
| `tsconfig.json` | engine、runtime、store、tests | ES2022（無 DOM） |
| `tsconfig.engine.json` | `src/game` | ES2022，無 Node types |
| `tsconfig.web.json` | `src/app`、`src/features`、`next.config.ts` | + DOM、JSX（Next 使用：`typescript.tsconfigPath`） |

`npm run typecheck` 依序檢查以上三個與 simulator、設計原型。

## 3. 資料流

```
Engine ──▶ LocalMatchController ──getSnapshot/subscribe──▶ bindRuntime ──▶ Match View Store ──▶ React
                    ▲                                                     Interaction Store（未提交的選擇）
                    └──────── submitAction / getLegalActions / getNextCardChoices ◀── UI 事件
           getEvents ──▶ Presentation Store（動畫佇列；Phase 3B 實作播放）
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
- `/` 是 Phase 3A 佔位頁；正式玩家入口在 Phase 3B 建立。
- `next.config.ts` 關閉 `next dev` 自動寫入 `AGENTS.md`（`agentRules: false`、`experimental.agentUpgrade: false`）。

## 6. 指令

```bash
npm ci
npm run dev            # http://localhost:3000（Debug：/dev/runtime）
npm run build          # Next.js production build
npm run start          # 正式建置（PAPER_TACTICS_DEV_PAGES=1 才開放 /dev/*）
npm run lint && npm run typecheck && npm run test && npm run test:coverage
python3 scripts/web/runtime-smoke.py   # 瀏覽器端到端檢查（需另開 npm run dev；需要 Playwright + Chrome）
```
