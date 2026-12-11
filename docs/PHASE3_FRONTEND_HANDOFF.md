# Phase 3 前端實作交接（PHASE3_FRONTEND_HANDOFF）

> 對象：Phase 3（Playable Local Prototype）的前端實作。輸入：[UI_PROTOTYPE_SPEC.md](UI_PROTOTYPE_SPEC.md)（畫面與互動）、[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)（token 與元件）、[UI_DESIGN_BRIEF.md](UI_DESIGN_BRIEF.md)（需求與資訊邊界）。
> **設計版本：Gameplay UX V2.1**（最後一次 Design Review 前）。V2 / V2.1 的變更與理由見 [UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md)；本文件 §0 列出 Phase 3 必須照做的部分。
> Phase 2 原型（`design/prototype/`）是**行為參考**，不是要沿用的程式碼。技術棧依 DECISION_LOG Q15（TypeScript Engine + Next.js + Supabase）；Phase 3 只做本機可玩版本，不接 Supabase、不部署。

## 1. 架構（必須保留的分層）

```
┌──────────── 權威端（Phase 3：Web Worker；Phase 5：伺服器）────────────┐
│ MatchState（唯一持有者）                                              │
│ applyMatchAction / applyMatchSystemCommand / createMatch              │
│ createAgentContext(state, rules, seat).legalActions                   │
│ projectPlayerState / projectEventsForPlayer                           │
│ 預覽：applyMatchAction 於副本試算 → 只回傳公開差異                     │
│ AI：chooseAgentAction（BASELINE_1D1B = BALANCED 預設設定）            │
└────────────────────────────── 訊息 ─────────────────────────────────┘
          ↓ PlayerView + legalActions + 投影事件 + 預覽     ↑ MatchAction
          （投影事件 → 動畫佇列 → Presentation State → PlayerView；見 ANIMATION_SPEC §1、§9）
┌──────────────────────────── 渲染層（React）──────────────────────────┐
│ 只讀上面的資料；不 import MatchState / GameState / deck / seed          │
│ 共用純函式：getLoneKingCountdowns、cards.ts 的宣告步驟（declaration）   │
└──────────────────────────────────────────────────────────────────────┘
```

原型對應檔：`design/prototype/src/authority.ts`（權威端介面形狀）、`cards.ts`（宣告步驟）、`main.ts`（畫面）。

### 權威端訊息（建議介面，與原型 LocalHost 相同）

| 方法 | 回傳 | 說明 |
|---|---|---|
| `view(seat)` | `PlayerView` | 每次動作後推送給該席位 |
| `legal(seat)` | `MatchAction[]` | 只在該席位可操作時計算（DEPLOYMENT / 自己的 BATTLE 回合） |
| `apply(action)` | `{ok} \| {ok:false, code, message}` | 引擎拒絕時狀態不變，UI 顯示訊息並重新同步 |
| `preview(action)` | `{deltas, moved, result} \| null` | 只含公開資訊（HP、護盾、位置、勝負）；不得包含抽牌 |
| `log(seat)` | `PlayerEvent[]` | `projectEventsForPlayer` 的累積結果 |
| `revealComplete / turnTimeout / deploymentTimeout` | — | 權威端計時器觸發的系統命令 |
| `aiStep(seat)` | 動作 | 一次一個決策，方便逐步播放 |

## 2. 畫面 → 引擎 API 對照

| UI 需要 | 取得方式 |
|---|---|
| 可放置格 / 可移動到的佈陣格 | `legalActions` 中的 `PLACE_UNIT`、`MOVE_DEPLOYED_UNIT` |
| 預設陣型 / 自動補足 / 鎖定是否可用 | `APPLY_FORMATION_PRESET`、`AUTO_COMPLETE_DEPLOYMENT`、`LOCK_DEPLOYMENT` 是否在列表中 |
| 棋子可移動格 / 可攻擊目標 | `BASIC_MOVE` / `BASIC_ATTACK`（依 `unitId` 篩選） |
| 立即勝利徽章 | 對該候選動作呼叫 `preview`，`result.kind === 'WIN' && winner === viewer` |
| 卡牌可用 / 模式可用 | `PLAY_CARD`（`cardInstanceId` + `mode`）、`TACTICAL_CONVERSION` |
| 多步驟每一步的選項、能否提交 | `cards.ts`：`declaration(cardCandidates(legal, id, mode), picks)` → `next`、`complete` |
| 棄牌組合 | `SELECT_DISCARDS`（找與選取集合相同的那一個） |
| 結束回合 / 投降 | `END_TURN`、`SURRENDER` |
| AP、已移動、已攻擊、轉換是否已用、階段 | `PlayerView.turn` |
| 手牌數、牌庫數、棄牌堆 | `PlayerView.seats[s]`；自己的手牌 `PlayerView.own.hand`（取得順序） |
| 孤王倒數 | `getLoneKingCountdowns(view, rules)`（唯一公式來源） |
| 戰鬥紀錄 / 浮字 / 動畫 | 投影事件：`UNIT_MOVED`（含 path、被阻擊）、`DAMAGE_RESOLVED`、`UNIT_REMOVED`、`CARD_PLAYED`、`TACTICAL_CONVERTED`、`CARDS_DRAWN(_COUNT)`、`CARDS_DISCARDED`、`TURN_STARTED/ENDED`、`TURN_TIMED_OUT`、`GAME_FINISHED` |
| 不可用原因文字 | 由 PlayerView 推導（AP < 成本、已移動、已攻擊、轉換已用、階段），找不到時「沒有合法目標」；**合法性本身只看 legalActions** |

## 0. Gameplay UX V2.1 — Phase 3 必須實作 / 同步

| # | 項目 | 原型參考 | Phase 3 做法 |
|---|---|---|---|
| H1 | ✅ **Phase 3A 已完成**：騎兵基礎移動 1~2 格（`v1.4-playtest`）已進正式 Engine（`src/game/config/v1.4-playtest.ts`，v1.3 未修改；回歸測試 `tests/game/regression/ruleset-v1.4-playtest.test.ts`）。以下為原始描述：只存在原型 | `design/prototype/src/rulesets.ts`、`checks/cavalry-v14.ts` | 若最後 Review 採用：在 `src/game/config/` **新增** Ruleset（v1.3 不可修改），把 `checks/cavalry-v14.ts` 的 14 項轉成 `tests/game/regression/` 正式測試（含 AI、PlayerView、Replay 版本相容），並決定是否需要小型固定種子模擬。未同步前，產品預設仍是 v1.3。 |
| H2 | 回合時間設定（不限時／30／45 預設／60／90；佈陣 60） | `main.ts` `phaseSeconds` / `resetTimer` | 權威端的 session 設定，不寫進 Ruleset；不限時 = 權威端從不送 `TIMEOUT`（不會 AFK 判負）；孤王倒數與回合上限照常。 |
| H3 | 棋盤優先出牌：兩種模式取合法動作聯集、最後合法目標即送出、效果不同才顯示小選單、多棋子卡「完成出牌」 | `cards.ts` `allCardCandidates` / `declaration().completes`；`main.ts` `advanceCard` / `finishCard` | 見 §3 狀態機；「效果相同」以 AP 與權威端預覽比對（UX_REFINEMENT_V2 §3.1）。 |
| H4 | 提示只有一行（選擇攻擊者 / 指定攻擊目標 / 選擇移動位置 …） | `main.ts` `cardPrompt` | Desktop 在出牌匣，Mobile 在狀態列；不在其他地方重複。 |
| H5 | 目標旁的預估（傷害 / 擊殺、剋 +1、盾 n）與攻擊方向箭頭 | `boardHTML` 的 `m-est` / `m-aim` | 數值一律來自權威端預覽。 |
| H6 | 出牌動畫：手牌浮起 → 飛向目標 → 放大＋水墨印記 → 效果 → 進棄牌堆 | `anim.ts` `castCard`，ANIMATION_SPEC §3 V2.1 | 單次出牌約 0.5~0.8 秒（實測 0.57~0.73 秒）；不做全螢幕卡牌。 |
| H7 | Mobile 版面穩定：選卡不插入面板，選單浮在手牌上方，棋盤位置不變（390 / 360px 驗證） | `.m-pop`、mobile `actionBar` | 以 Playwright 斷言棋盤 bounding box 不變。 |
| H8 | Desktop 拖曳卡牌（放下 = 選該棋子）；Mobile 以點擊為主 | `main.ts` pointer handlers | 拖曳只是點擊之外的增強。 |

## 3. 互動狀態機（戰鬥，V2.1）

```
idle ──點己方棋子──▶ unitSelected ──點移動格──▶ apply(BASIC_MOVE) ──▶ unitSelected
  ▲                     │ 點攻擊目標（不再確認；設定可開「攻擊前確認」）
  │                     ▼
  │                apply(BASIC_ATTACK)
  │
  ├─點卡牌 / 拖曳卡牌 ──▶ declaring(ANY | EXCLUSIVE, picks=[])
  │      （萬箭齊發 / 鐵騎衝鋒：EXCLUSIVE；只能轉換時 → converting）
  │                    │ 點棋盤（next 之一）→ picks.push
  │                    │   next 為空且有完整動作 → 效果相同：apply(PLAY_CARD)
  │                    │                       → 效果不同：choosingEffect（小選單）→ apply
  │                    │   完整但還能加第二枚 → 顯示「完成出牌」
  │                    │ 上一步 → picks.pop（空 → 取消）
  ├─卡旁 ⇄ 0 AP ──▶ apply(TACTICAL_CONVERSION)
  └─ Esc / 取消 / 點空白處（已選步驟時需點兩次）◀──┘
END_TURN → (手牌 > 6) discarding ──選滿──▶ apply(SELECT_DISCARDS)
對手 / AI 回合：所有輸入鎖定，只能查看（點棋子看詳情、看卡牌詳情、看棄牌堆）
本機雙人：每次 activeSeat 改變 → handOffMask（不渲染任何私密資料）→ 確認 → 以新席位渲染
```

## 4. 元件清單（建議拆分）

`AppShell`、`HomeMenu`、`MatchSetup`、`DeploymentScreen`（`BudgetMeter`、`UnitTypeTile`、`PresetList`、`DeployBoard`）、`RevealScreen`、`BattleScreen`（`TopBar`、`SideStrip`、`Board`、`Cell`、`Piece`、`CellMarker`（move / attack / win / zoc / pick / next / base / place）、`LoneKingBanner`、`AiStatusBar`、`TurnPanel`、`UnitPanel`、`ModeChooser`、`DeclarationPanel`、`PreviewList`、`AttackConfirm`、`DiscardPanel`、`Hand`、`CardFace`、`CardDetail`、`EndTurnButton`、`BattleLog`）、`BottomSheet`、`Dialog`、`Toast`、`HandOffMask`、`ResultPanel`、`RulesPage`（`MiniGrid`）、`SettingsPage`。各元件狀態見 DESIGN_SYSTEM §5–§6。

## 5. 版面與 Token

- Token 直接取自 `design/prototype/src/styles.css` 的 `:root`（色彩、字體、圓角、陰影）；建議轉成 Tailwind / CSS Modules 變數，名稱保持一致。
- 斷點 760px；Desktop 三欄（292 / 彈性 / 336）+ 底部手牌；Mobile 單欄 + 固定操作列（`env(safe-area-inset-bottom)`）。
- 棋盤格寬以 CSS 計算（可用高度扣除頂列、手牌、橫幅後 ÷ 7），橫幅增加時自動縮小，確保棋盤完整可見。

## 6. 無障礙需求

- 每個格子是 `<button>`，`aria-label` 包含座標、棋子、HP、護盾、本陣、可移動 / 可攻擊 / 立即勝利 / 阻擊格。方向鍵在棋盤內移動焦點，Enter 選取，Esc 取消。
- 動態訊息（提示、AI 狀態、孤王倒數、toast）使用 `role="status"` / `aria-live="polite"`；投降確認用 `alertdialog`。
- 對比：見 DESIGN_SYSTEM §2。設定：高對比、大字、減少動態、攻擊前確認、動畫速度。
- 不依賴 hover：所有資訊都可以點擊取得（Mobile 用 Bottom Sheet）。

## 7. 待辦與風險（Phase 3 前需決定或實作）

| 優先 | 項目 | 備註 |
|---|---|---|
| P0 | 權威端與渲染層分離（Web Worker 承載引擎與 AI） | 原型在主執行緒；正式版不可讓渲染層持有 MatchState |
| P1 | 安全事件紀錄（投影事件累積與保存），供結算統計與 Replay | 結算的擊殺數 / 總傷害 / 關鍵回合目前標「待實作」 |
| ✅ | H1：騎兵 v1.4-playtest 同步正式引擎（Phase 3A 完成） | 仍未經平衡驗證，不可宣稱已平衡 |
| P1 | 計時：權威端計時器 + 超時系統命令（含 V2.1 回合時間選項與不限時）；本機雙人遮蔽期間計時政策 | 原型遮蔽期間暫停（D8，待決定） |
| P1 | Design Review 決定 D1–D8（UI_PROTOTYPE_SPEC §5） | 特別是 D1 視角 |
| P2 | 佈陣 Undo | 引擎沒有對應動作；可用 UI 操作歷史重送，或提出引擎需求 |
| P2 | Desktop 拖放佈陣 | 只能是點擊放置之外的增強 |
| P2 | 佈陣 / 亮陣是否可投降（DECISION_LOG O-1C-2）、是否公開「超時自動補足」（O-1C-3） | 目前：不可投降、不公開 |
| P2 | AI 難度定義 | 目前只有標準 AI；設定頁欄位預留 |
| P2 | 音效 | 設定預留 |
| P2 | 完整字型與授權聲明 | 原型只內嵌子集 |

## 8. 動畫

事件驅動動畫的完整交接（佇列輸入、Presentation reducer、事件覆蓋表、略過 / 重新連線、模式與鎖定、測試）見 [ANIMATION_SPEC.md](ANIMATION_SPEC.md) §9。原型對照：`design/prototype/src/anim.ts`（`Stage`）、`main.ts` 的 `markAnim` / `playPending`。

## 9. 測試建議

- 以 Playwright 重現流程 A–F（原型的 `design/screenshots/capture.py` 與 Phase 2 端對端點擊可作為起點），斷言：0 次引擎拒絕、遮蔽時 DOM 無手牌、對手回合輸入鎖定。
- 視覺回歸：沿用 Phase 2 畫面 PNG；V2.1 受影響畫面以 `design/screenshots/v21_deliver.py` 產生的版本為準（舊版設計稿已被取代）。
- V2 / V2.1 行為：`design/screenshots/v2_acceptance.py`（28 項，含 390 / 360px 版面穩定）可直接改寫為 Phase 3 E2E。
- 單元測試：宣告步驟（`declaration`）對每張卡的 `next` / `complete`；`getLoneKingCountdowns` 已有引擎測試，UI 只測顯示文字。

## 10. Phase 3B 實作狀態（2026-12-11）

§0 的 H2–H8 與 §2–§6 的畫面已在正式產品實作（不是原型）：首頁、設定、秘密佈陣、亮陣、戰鬥（棋盤優先出牌、拖曳 / 點擊、預估、⇄ 0 AP、完成出牌、效果選單）、本機雙人遮罩、AI 回合、孤王倒數、結算、規則與設定頁。對照與差異見 [PHASE3_IMPLEMENTATION_PLAN.md](PHASE3_IMPLEMENTATION_PLAN.md) Phase 3B。§1 的「預覽」已實作為 Runtime `previewAction`。原型的狀態管理沒有被沿用；只沿用文案（`ui/model/text.ts`）與視覺 token / 元件樣式（`ui/game.css`）。

Phase 3C（動畫）交接：Presentation Store 的契約（stream 隔離、seq 去重、`snapshot` = 事件前畫面）保持不變；播放器只讀投影事件，不得再次結算或查詢隱藏資料。
