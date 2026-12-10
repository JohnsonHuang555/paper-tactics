# UI 原型規格與操作說明（UI_PROTOTYPE_SPEC）— Phase 2

> 動畫（Phase 2 Addendum）：[ANIMATION_SPEC.md](ANIMATION_SPEC.md)；Animation Showcase `#/animations`。
> 設計輸入：[UI_DESIGN_BRIEF.md](UI_DESIGN_BRIEF.md)（規則以 [GAME_RULES.md](GAME_RULES.md)、[CARD_CATALOG.md](CARD_CATALOG.md) 為準）。設計系統：[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)。實作交接：[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md)。
> 原型：`design/prototype/dist/paper-tactics-prototype.html`（單一檔案，離線可開）。原始碼：`design/prototype/src/`。PNG：`python3 design/screenshots/capture.py` 產生 81 張（Desktop 57、Mobile 24）。
> **原型不是產品程式碼**：沒有 React、沒有後端、沒有 Supabase。它直接打包正式引擎（Ruleset v1.3），所有合法操作、預覽與結果都由引擎判定。

> **V2 更新**：出牌流程、回合時間與騎兵真人測試規則見 [UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md)。下方 08「卡牌模式選擇」與 09「多步驟清單 + 提交」為 V1 設計，V2 已改為棋盤優先流程（模式選單只在效果不同時出現）。

## 1. 原型如何保證「符合正式規則」

| 需要 | 來源（全部是既有引擎 API） |
|---|---|
| 畫面上的一切資料 | `projectPlayerState(match, rules, viewer)`（PlayerView） |
| 可移動格、可攻擊目標、可用卡牌 / 模式、多步驟的每一步、可棄牌組合 | `createAgentContext(...).legalActions`（引擎對該席位的完整合法動作列舉） |
| 傷害 / 護盾 / 擊殺 / 立即勝利預覽 | 在權威端以 `applyMatchAction` 對副本試算，只回傳公開結果（HP、護盾、位置、勝負） |
| 戰鬥紀錄、傷害浮字 | `projectEventsForPlayer`（投影後事件） |
| 孤王倒數顯示 | `getLoneKingCountdowns(view, rules)` |
| 情境棋盤 | 引擎測試建構器 `createBattleState` 建立，再經 `validateMatchState` 驗證；後續操作一律由引擎執行 |
| AI | `chooseAgentAction`（BALANCED 預設設定 = `BASELINE_1D1B`），輸入只有 AgentContext |

原型的 `authority.ts` 扮演「權威端」：只有它持有 MatchState；渲染層（`main.ts`）只拿到上表的結果。這正是 UI_DESIGN_BRIEF §0 要求的分層，Phase 3 以伺服器或 Web Worker 取代即可。

驗證：建置時檢查卡牌文字的張數 / AP 與 v1.3 一致；Playwright 端對端點擊（vs AI，Desktop 與 Mobile 各一局打到結算）0 個頁面錯誤、0 次引擎拒絕；本機雙人遮蔽時 DOM 中沒有手牌、玩家 2 佈陣前看不到任何對手棋子。

## 2. 互動流程（原型可完整操作）

| 流程 | 入口 | 步驟 |
|---|---|---|
| A | 主畫面 → 單人對戰 | 對局設定 → 開始 → 佈陣（選兵種 → 點格子；或預設陣型 / 自動補足）→ 確認鎖定 → 等待對手 → 3 秒亮陣（先後手）→ 戰鬥 |
| B | 原型導覽 → 中盤（`#/s/midgame`） | 點己方棋子 → 圓圈移動 / 角框攻擊 → 攻擊確認（預覽）→ AP 減少 → 結束回合 → AI 逐步行動 → 輪到你 |
| C | 同上 | 點卡牌 → （兩種用法才有）模式選擇 → 依步驟在棋盤選棋子 / 終點 / 目標 → 最終預覽 → 提交 |
| D | `#/s/ap-zero` | AP 0：基本動作停用、卡牌顯示「AP 不足」→ 萬箭齊發 → 戰術轉換 0 AP → 確認（抽 → 入棄牌堆 → 額度用完）→ 結束回合 → 手牌 7 張 → 棄牌 1 張 |
| E | `#/s/lk-1` | 孤王最後一回合警告 → 主帥攻擊相鄰 1 HP 敵帥 → 勝利；或直接結束回合 → 孤王倒數判負 |
| F | 主畫面 → 本機雙人 | 玩家 1 佈陣鎖定 → 全螢幕遮蔽「交給玩家 2」→ 玩家 2 確認 → 玩家 2 佈陣 → 亮陣 → 每次換手重新遮蔽 |

鍵盤：棋盤格是按鈕，可 Tab 進入、方向鍵移動、Enter 選取；Esc 取消選取 / 關閉面板。

## 3. 畫面規格（對應 Phase 2 需求 Screen 01–16）

### 01 主畫面（`desktop-home` / `mobile-home`）
四個入口：單人對戰、本機雙人、遊戲規則、設定。線上對戰、積分排位以虛線、鎖頭、「尚未開放」呈現，不可點。無商城、任務、帳號。頁尾提供「原型導覽」（審查用入口，正式版移除）。

### 02 對局設定（`setup-ai` / `setup-hotseat`）
模式分段控制；規則版本固定「v1.3」；AI：標準 AI（BASELINE_1D1B），難度欄位為停用的「尚未定義（預留）」——**不把六種策略當難度**。本機雙人：延長測試時間標示為待確認設定。

### 03 軍備與佈陣（`deployment-empty` / `deployment` / `mobile-deployment`）
- 點數表（剩餘 / 20、進度條、棋子 n/7、「不必用完全部點數」）、四種兵種方塊（HP、成本、數量 / 上限、停用原因：已達上限 / 點數不足 / 已達 7 枚）。
- 操作：選兵種 → 合法格出現虛線方框（引擎 `PLACE_UNIT` 列舉；主帥只在最後一排）；點已放置的棋子 → 可移動到其他合法格或「移除」。預設陣型（均衡 / 鐵壁 / 突擊 / 箭雨）、自動補足、清空。**復原（Undo）停用並標「待開發」**。
- 敵方兩排以斜紋遮蔽並標「敵方佈陣區・完全隱藏」；頂列只顯示「對手佈陣中 / 對手已確認」。
- Desktop 只做點擊放置（拖放為 Phase 3 可選增強，Mobile 不依賴拖放）。

### 04 等待與亮陣（`deployment-waiting` / `reveal`）
鎖定後操作區換成「已鎖定，等待對手確認」。雙方鎖定 → 同時亮陣：雙方兵力、本陣、先後手印章（先 / 後）、3 秒進度條。佈陣超時文案：「自動補足並鎖定（不判負）」。

### 05 戰鬥主畫面（`battle` / `battle-1280` / `mobile-battle` / `mobile-battle-360`）
頂列：選單、行動方膠囊、全域回合「第 N / 60 回合（雙方合計）」、無進展 n/20、回合計時、投降。左欄：對手與己方（存活兵力、手牌數、牌庫數、可展開的公開棄牌堆）＋對局資訊（規則、模式、先手、本陣座標）。右欄：回合狀態（AP 菱形、戰術轉換是否可用、一行提示）、操作面板（所選棋子 / 卡牌宣告 / 攻擊確認 / 棄牌）、戰鬥紀錄。底部：手牌與結束回合。
- 己方永遠在下方；Seat 0 的世界座標上下翻轉顯示（x 不鏡像，見 §5 D1）。本陣格以框線與「本陣 / 敵營」標示，主帥離開後仍固定。
- 先手第 1 回合：回合面板顯示「先手第 1 回合只有 1 AP」。AP 0：顯示「AP 0 不會自動結束回合」，結束回合按鈕變墨底「AP 已用完」。

### 06 選取與基本操作（`select-*`、`acted`、`ap-zero`、`win-attack`、`win-base`）
- 選取：金色外環；面板顯示 HP、護盾、移動 / 攻擊 / 相剋規則、可行動數量或不可行動原因（AP 不足 / 已移動 / 已攻擊 / 非你的回合）。
- 移動 = 空心圓；攻擊 = 角框；立即勝利 = 星形「勝」（斬首）/「陷」（攻陷本陣）徽章。騎兵被選取時顯示敵方步兵的阻擊格（斜線）。
- 點攻擊目標 → 攻擊確認面板：雙方棋子、相剋 +1、護盾徽章、引擎試算（HP、護盾吸收、擊殺、立即勝利）→「確認攻擊（1 AP）」或「攻擊・立即勝利」。設定可關閉「攻擊前確認」。
- 點合法移動格立即移動（包括攻陷本陣：格子已有「陷」徽章預告）。

### 07 手牌與卡牌詳情（`card-detail` / `mobile-card-detail`）
精簡卡面：類型色條（攻擊朱、移動靛、戰術赭）、類型、AP 圓章、卡名、短效果、第二種用法（或「單一效果」）、適用兵種；右下 ⓘ 開完整詳情（專屬 / 第二種用法各自 AP、適用兵種、使用條件、牌組張數）。不可用時灰底 + 原因。

### 08 卡牌模式選擇（`card-selection` / `card-mode-blocked`）
只有行軍、疾行、轉陣、萬箭齊發、鐵騎衝鋒、堅守陣地顯示模式選擇；破軍、重擊、夾擊、調兵點選後直接進入目標選擇。萬箭齊發 / 鐵騎衝鋒：「專屬效果 1 AP」與「戰術轉換 0 AP」並列，後者靛藍淡底。專屬不可用時顯示原因，但**戰術轉換仍可選**。

### 09 多步驟卡牌（`pincer`、`march`、`reposition`、`gallop`、`volley`、`volley-preview`、`charge`、`charge-base`）
宣告面板：步驟清單（已完成 ✓ + 所選內容、目前步驟金色、待選灰色）、下一步提示（可選數量）、棋盤上的已選編號與下一步虛線環、最終預覽（引擎試算）、上一步 / 取消 / 提交。可選第二枚（行軍、轉陣、萬箭齊發）時顯示「可再選…或直接提交」。鐵騎衝鋒終點為敵方本陣時直接可提交、預覽「立即勝利：攻陷本陣」。**提交前不消耗 AP 或卡牌**（只有提交才送出動作）。Mobile：提交 / 上一步 / 取消移到固定操作列。

### 10 戰術轉換（`conversion` / `conversion-done`）
面板列出順序：①從牌庫抽 1 張替換卡（牌庫空時先洗回既有棄牌堆）②來源卡進入公開棄牌堆 ③本回合額度用完。確認後提示同順序，新卡標「新」（只有持有者看得到），回合面板「戰術轉換 本回合已使用」。

### 11 棄牌階段（`discard` / `mobile-discard`）
「8 張 → 留下 6 張・已選 n / 2」、規則說明（共用回合期限、超時棄最早取得、不可行動、可投降）。最早取得的 k 張卡底部標「超時將棄」。選取的卡上浮並蓋「棄」印。確認按鈕只在數量正確時可用。

### 12 孤王倒數（`lone-king*`）
資料一律來自 `getLoneKingCountdowns`。橫幅：孤印章、主句、副句（反擊仍可獲勝 + 全域截止回合）、右側大數字 +「己方回合 / 對手回合」。情境：己方進入（toast + 「下個回合開始」不含本回合）、敵方進入、剩 5、最後一回合（斜紋 + 深朱）、雙方孤王（兩條）、DISCARD 中的最後回合、回合上限先到（灰色虛線、顯示上限前回合數）、反攻勝利、倒數判負。開局僅主帥：無任何倒數或警告。

### 13 AI 回合（`ai-turn`）
棋盤上方 AI 狀態列：思考中（脈動）/ 執行行動、「輸入已鎖定」、速度 1× / 2× / 即時。手牌標「對手回合」鎖頭；結束回合位置換成虛線「AI 行動中」。每個 AI 動作逐一播放（棋子滑動、傷害浮字、紀錄新增）。AI 手牌只顯示張數。回到玩家時 toast「輪到你了」。

### 14 本機雙人遮蔽（`hotseat-mask` / `hotseat-p2-deploy`）
全螢幕墨底、玩家編號印章、「請將裝置交給 玩家 2」、「前一位玩家的手牌與操作已隱藏」、確認按鈕「我是玩家 2・開始」。遮蔽期間 DOM 只渲染遮蔽畫面。

### 15 結算（`result-*` / `mobile-result*`）
勝（金印「勝」）/ 敗（朱印「敗」）/ 和（灰印「和」）；原因中文 + 代碼（7 種）；對局總回合（雙方合計）、雙方存活兵力、孤王資訊；虛線「待實作（需安全事件紀錄）」區塊說明擊殺數、總傷害、關鍵回合不在 PlayerView；再來一局、回主選單、觀看 Replay（停用預留）、查看棋盤。Mobile 為底部滑出面板。

### 16 規則與設定（`rules` / `settings`）
規則：目錄 + 四兵種迷你棋盤（移動圓圈 / 攻擊角框）、相剋、回合與 AP、十種卡牌、護盾、戰術轉換、本陣與勝負、孤王倒數（強調「己方回合不是總回合」）、和局。設定：動畫速度、攻擊前確認、音效（預留）、高對比、大字、減少動態，以及原型專用「暫停計時」。不含新手教學。

### 動畫（Phase 2 Addendum，`anim-*` / `animation-showcase`）
所有戰鬥畫面的操作（含 AI 回合）都經過事件驅動動畫：快照 → 引擎 → 投影事件 → 動畫佇列 → 正式 PlayerView。播放期間棋盤下方顯示「動畫播放中・輸入暫停」與速度、略過；控制項呈鎖定外觀。佈陣鎖定有「鎖」印章、亮陣有墨暈浮現、結算有印章。Showcase 頁 33 個示範可單獨播放與切換模式。規格見 ANIMATION_SPEC。

### Developer Balance Sandbox（`dev-sandbox`）
只從原型導覽進入，主畫面不顯示。所有控制停用；列出 Ruleset、雙方陣型（F06 / F07）、固定 Seed、AI vs AI、Replay 檢視；註明數值編輯需先以 `rulesetIssues()` 等驗證。

## 4. PNG 清單

`design/screenshots/png/`（ZIP：`paper-tactics-phase2-png.zip`；88 張）。動畫影片與 GIF：`design/screenshots/video/`（ZIP：`paper-tactics-phase2-animation.zip`）。Desktop 1440×900（另有 `desktop-battle-1280` 為 1280×720）；Mobile 390×844 @2x（另有 `mobile-battle-360` 為 360×780）。規則、設計系統、流程、導覽為整頁截圖。

Desktop：home、setup-ai、setup-hotseat、deployment-empty、deployment、deployment-waiting、reveal、battle、battle-1280、select-king、select-infantry、select-archer、select-cavalry、acted、ap-zero、win-attack、win-base、card-detail、card-selection、card-mode-blocked、pincer、march、reposition、gallop、volley、volley-preview、charge、charge-base、conversion、conversion-done、discard、lone-king、lone-king-self-enter、lone-king-enemy-enter、lone-king-final、lone-king-both、lone-king-discard、lone-king-turn-limit、lone-king-exempt、ai-turn、hotseat-mask、hotseat-p2-deploy、result-win-king、result-win-base、result-lk-counter、result-lk-timeout、result-surrender、result-afk、result-draw-noprogress、result-draw-turnlimit、surrender-dialog、rules、settings、design-system、screen-flow、review-index、dev-sandbox、animation-showcase、anim-card-cast、anim-arrow-impact、anim-showcase-lone-king、anim-showcase-finale。

Mobile：home、setup-ai、deployment、reveal、battle、battle-360、select-archer、unit-sheet、card-selection、card-detail、volley、charge-base、conversion、discard、lone-king、lone-king-final、lone-king-both、ai-turn、hotseat-mask、log-sheet、result、result-win、rules、design-system、animation-showcase、anim-card-cast。

## 5. 需要 Design Review 決定的設計選擇

| # | 選擇 | 理由 | 替代方案 |
|---|---|---|---|
| D1 | 視角只做**上下翻轉**（Seat 0 的 y 反轉，x 不鏡像） | 與引擎預設陣型的「玩家相對座標 x 不鏡像」一致，雙方看到同一個預設陣型長得一樣 | 180° 旋轉（像實體棋盤對坐） |
| D2 | 敵我以形狀區分：己方圓形、敵方圓角方形印章 | 色弱可辨、黑白截圖可辨 | 同形狀不同外框 |
| D3 | 基本攻擊預設「先預覽再確認」；移動點擊即執行 | 攻擊不可逆且有數值結果；移動有明確的格子提示 | 兩者都確認 / 都不確認（設定可切換攻擊） |
| D4 | Mobile 固定操作列依情境變成提交 / 確認按鈕 | 確認按鈕永遠在拇指區，不必捲動 | 浮動面板內按鈕 |
| D5 | 單一效果卡點選後直接進入目標選擇，詳情用 ⓘ | 依需求「避免無意義步驟」 | 先開詳情再使用 |
| D6 | 戰鬥紀錄顯示自己抽到的卡名（只有自己的投影事件含卡名） | 幫助理解戰術轉換結果；對手只看到張數 | 不顯示抽牌 |
| D7 | 結算畫面不推算擊殺數等歷史資料 | PlayerView 沒有，避免捏造（UI_DESIGN_BRIEF §12） | Phase 3 接安全事件紀錄後補上 |
| D8 | 本機雙人遮蔽期間原型暫停計時 | 正式計時政策未定（UI_DESIGN_BRIEF §13 待確認） | 遮蔽期間照常計時 |

## 6. 原型限制（不屬於設計，Phase 3 處理）

- 情境棋盤的牌庫順序來自測試建構器（未洗牌），只用於展示；正式對局（主畫面進入）使用真正洗牌。
- 計時由瀏覽器計時器驅動（伺服器權威計時在 Phase 5）；情境預設暫停計時。超時時原型直接送出引擎的 `TIMEOUT` / `DEPLOYMENT_TIMEOUT` 系統命令。
- 本機雙人兩位玩家依序佈陣，但引擎只有一個共用的 60 秒佈陣期限；原型在換手時重設畫面計時。正式政策待定。
- AI 在主執行緒同步計算（每步數十毫秒）；Phase 3 應放到 Web Worker。
- 介面以字串模板渲染，只作參考，不是正式元件架構。
- 字體：原型內嵌 Noto Serif CJK TC 粗體的字元子集（SIL OFL 1.1），正式版需完整字型與授權聲明。
