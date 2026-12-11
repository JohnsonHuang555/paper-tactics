# Design Index — Gameplay UX V2.1（已通過 Design Review）

> 設計交付：`paper-tactics-gameplay-ux-v2.1.zip`（22 PNG、7 MP4、7 GIF、`paper-tactics-prototype-v2.1.html`）。
> 大型影片與 ZIP 不進 Git；可由 `python3 design/screenshots/v21_deliver.py` 從原型重新產生（輸出 `design/screenshots/v2.1/`，已 gitignore）。
> HTML Prototype 只作為設計與互動參考：**不得**把它的 Mock 規則、Mock 狀態或內嵌腳本當作正式 Engine。正式規則只來自 `src/game`。

| 版本 | 狀態 | 文件 |
|---|---|---|
| Phase 2（V1） | 已被取代 | [UI_PROTOTYPE_SPEC.md](UI_PROTOTYPE_SPEC.md)、[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md) |
| Gameplay UX V2 | 已被 V2.1 取代（部分沿用） | [UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md) §1–§7 |
| **Gameplay UX V2.1** | **現行，Design Review 通過** | [UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md) §8、[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md) §0、[ANIMATION_SPEC.md](ANIMATION_SPEC.md)（V2.1 更新） |

## 優先參考（V2.1）

| 檔名 | 類型 | 內容 / Phase 3B 用途 |
|---|---|---|
| `png/desktop-setup-timer.png` | PNG | 對局設定：規則版本 + 回合時間 不限時 / 30 / 45（預設）/ 60 / 90 |
| `png/mobile-setup-timer.png` | PNG | 同上（Mobile，整頁） |
| `png/desktop-card-target.png` | PNG | 選卡 → 選攻擊者 → 目標上方預估（擊殺 / 剋 +1）與方向箭頭 |
| `png/mobile-card-target.png` | PNG | 同上（Mobile 390px；提示在狀態列、按鈕在固定操作列） |
| `png/mobile360-fortify-mode.png` | PNG | 堅守陣地效果選單（護盾 +2 / +1），浮在手牌上方，360px |
| `png/desktop-cavalry-a-open.png` | PNG | 騎兵 v1.4-playtest：空曠地形 1~2 格 |
| `png/desktop-cavalry-b-blocked.png` | PNG | 騎兵：中間有棋子不可穿越 |
| `png/desktop-cavalry-c-zoc.png` | PNG | 騎兵：第一格阻擊即停止 |
| `video/desktop-card-drag.mp4` | MP4 | 桌面拖曳卡牌到棋子（放下 = 選取） |
| `video/anim-assault-cast.mp4` | MP4 | 破軍出牌動畫（浮起 → 飛向目標 → 印記 → 攻擊 / 傷害重疊） |
| `video/anim-arrow-volley-cast.mp4` | MP4 | 萬箭齊發出牌動畫 |

其餘 V2.1 交付：`desktop-setup-timer-unlimited`、`desktop-setup-hotseat-timer`、`mobile-setup-timer-unlimited`、`*-unlimited-match`、`*-card-select`、`desktop-card-hover`、`*-fortify-mode`、`mobile360-card-target`、`mobile-cavalry-*`（PNG）；`desktop-card-flow`、`mobile-card-flow`、`desktop-unlimited-match`、`desktop-cavalry-abc`（MP4 / GIF）。

## 交接要點

- 色彩 token 已帶入 `src/app/globals.css`（paper / ink / own / enemy / gold / warn）。
- 規則差異已正式進 Engine：`v1.4-playtest`（騎兵基礎移動 1~2 格），原型改為 re-export Engine 物件，兩者不會分歧。
- 互動與動畫的實作規格：PHASE3_FRONTEND_HANDOFF §0（H2–H8）、ANIMATION_SPEC（V2.1 時間軸）。
