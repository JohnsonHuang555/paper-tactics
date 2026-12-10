# Phase 3 Implementation Plan

> Phase 3 = Playable Local Prototype（DEVELOPMENT_PLAN）。拆成 3A（本 PR）與 3B。設計基準：Gameplay UX V2.1（已通過 Design Review）。

## Phase 3A — Local Game Runtime & v1.4 Playtest Ruleset（本 PR，完成，等待 Code Review）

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

## Phase 3B — Playable Battle UI（下一階段，尚未開始）

依 [PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md) §0（H2–H8）與 [DESIGN_INDEX.md](DESIGN_INDEX.md) 的 V2.1 設計稿：

1. 正式畫面：首頁、對局設定（規則版本、模式、回合時間 ∞/30/45/60/90）、秘密佈陣（拖放 / 點擊、預設陣型、預算）、亮陣、戰鬥、結算、規則頁、設定。
2. 棋盤優先操作：選卡（點擊 / 桌面拖曳）→ 棋盤高亮 → 最後合法目標即出牌；效果不同才顯示小選單；「完成出牌」；⇄ 0 AP；目標預估（傷害 / 擊殺、剋 +1、盾 n）與方向箭頭；Esc / 空白取消。合法性一律來自 `getLegalActions` / `getNextCardChoices`，「效果相同」以預覽比對（需新增 Runtime 端預覽查詢：對副本 dry-run，見下方待辦）。
3. 動畫系統：Presentation Store 播放器（V2.1 出牌：浮起 80 → 飛向落點 200 → 印記 140 重疊；攻擊 / 傷害重疊；正常 / 快速 / 簡化；略過後狀態一致）。
4. Mobile 版面（390 / 360px 棋盤不位移；選單浮在手牌上方）。
5. 本機雙人換手遮罩（遮罩時不渲染任何私密資料）。
6. 無障礙（格子 button、aria-label、鍵盤、`role=status`）。
7. E2E：把 `design/screenshots/v2_acceptance.py` 的 28 項改寫成對正式 UI 的 Playwright 測試。

Phase 3B 需要的 Runtime 小擴充（不改規則）：

- `previewAction(seat, action)`：對權威狀態副本試算，只回單位 HP / 護盾差異、位移與結果（原型 `authority.ts preview` 的正式版），供「效果是否相同」與目標預估。
- 孤王倒數：Snapshot 附 `getLoneKingCountdowns` 結果（公開資料）。

## 不在 Phase 3 範圍

Supabase、線上對戰、積分排位、AI 重新校準、正式平衡實驗（含 v1.4-playtest 的正式驗證）。
