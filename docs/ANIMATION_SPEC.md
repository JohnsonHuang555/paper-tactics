# 動畫設計系統與實作交接（ANIMATION_SPEC）— Phase 2 Addendum

> 風格：**Modern Ink-wash Tactical Combat（現代水墨戰棋）**。快、清楚、不遮擋戰術資訊；沒有全螢幕長特效。
> 原型：`design/prototype/src/anim.ts`（動畫佇列與效果元件）、`showcase.ts`（展示資料）；Animation Showcase 頁 `#/animations`（只從原型導覽進入，不在玩家主畫面）。
> 匯出：`python3 design/screenshots/record.py` → `showcase-all.mp4`（全部示範依序 1×）、`mobile-battle.mp4`（Mobile 實戰：萬箭齊發 → 騎兵擊殺 → 結束回合 → AI 回合）、29 個 `anim-*.gif`。
> 相關：[DESIGN_SYSTEM.md](DESIGN_SYSTEM.md)、[UI_PROTOTYPE_SPEC.md](UI_PROTOTYPE_SPEC.md)、[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md)。規則以 GAME_RULES / CARD_CATALOG 為準；**引擎沒有任何修改**。

> **V2.1 更新（現行）**：出牌 = 手牌浮起 `cardLift` 80ms → 飛向效果落點 `cardFly` 200ms → 放大＋水墨印記 `cardStamp` 140ms（與效果重疊）→ 卡牌縮小飛入棄牌堆（不阻塞）；小型卡名 Banner 保留。受擊與傷害重疊：傷害阻塞 0.45×（擊殺 0.15×）`damage`，陣亡只阻塞 0.4× `death`。單次出牌實測 0.57~0.73 秒（正常速度）。實作：`anim.ts` `castCard` / `anchor`。
>
> **V2 更新（已被 V2.1 取代）**：`CARD_PLAYED` 不再在棋盤中央顯示卡名橫幅，改為小卡從手牌（對手：手牌 HUD）飛到棋盤邊緣，效果播完後飛入該方棄牌堆（`fx-play`，420ms；簡化模式省略）。見 [UX_REFINEMENT_V2.md](UX_REFINEMENT_V2.md) §5。

## 1. 架構：事件驅動

```
權威端                              渲染層
Game Engine ── applyMatchAction ──▶ Projected Events（projectEventsForPlayer，只含該席位可見資訊）
                                         │
                                         ▼
                                   Animation Queue（Stage.play：依事件順序播放）
                                         │  讀事件欄位改寫
                                         ▼
                                   Presentation State（PUnit 暫存：位置、HP、護盾、存活）
                                         │  播完或略過
                                         ▼
                                   正式 PlayerView（直接覆蓋，不做任何推算）
```

規則：

1. **動畫不決定任何規則**：位移路徑來自 `UNIT_MOVED.path`，傷害、相剋、卡牌加成、護盾吸收、剩餘 HP 來自 `DAMAGE_RESOLVED`，陣亡來自 `UNIT_REMOVED`，勝負來自 `GAME_FINISHED`。動畫程式碼裡沒有任何傷害或 AP 計算。
2. **正式狀態與顯示狀態分開**：引擎套用動作後，面板（AP、手牌、棄牌堆、紀錄、孤王倒數）立刻顯示正式 PlayerView；棋盤上蓋一層 fx 圖層播放暫存的 Presentation State（原棋子暫時隱藏）。播完或略過就移除 fx 圖層，棋盤即為正式狀態。
3. **跳過與重新同步**：任何時候「略過」＝中止佇列 → 移除 fx 圖層 → 直接顯示最新 PlayerView。重新連線同理：只渲染最新 PlayerView，不補播歷史事件。
4. **資訊安全**：對手抽牌只有 `CARDS_DRAWN_COUNT` → 只畫牌背。戰術轉換：持有者看到替換卡正面，對手只看到牌背 + 來源卡進棄牌堆（公開資訊）。佈陣鎖定動畫只蓋在自己的佈陣區；亮陣動畫只使用亮陣後的公開資料。
5. **孤王時刻**不是引擎事件：由 `getLoneKingCountdowns` 前後比較推導（新增 COUNTING → 觸發；回合開始且 `remainingOwnTurns === 1 && includesCurrentTurn` → 最後回合警告），與畫面使用同一份公式。
6. **多效果卡中途終局**：引擎在終局後不產生後續事件，佇列在 `GAME_FINISHED` 後也停止，因此後續效果的動畫自然不會播放（Showcase「多效果卡中途終局（夾擊）」示範）。

## 2. 共用動畫元件（Effect Primitives）

十張卡與四種攻擊都由下列元件組合，不需要獨立的動畫系統。

| 元件 | 視覺 | 觸發事件 |
|---|---|---|
| `move` | 棋子沿引擎路徑逐格滑動；騎兵長距離 / 疾行加速度線與殘影；轉陣旋身；被阻擊停下時「阻擊」標記 | `UNIT_MOVED` |
| `melee-slash` | 攻擊者前撲（距離 34%）→ 墨刃筆畫（stroke-dashoffset），顏色＝攻擊方 | `UNIT_ATTACKED`（步兵）+ `DAMAGE_RESOLVED` |
| `seal-strike` | 主帥前撲 → 「王」印章蓋下 + 斜刃 | 主帥攻擊 |
| `arrow` | 弧線箭矢（8 段關鍵影格，箭頭隨切線旋轉）；萬箭齊發每枚弓兵 3 支錯開 70ms | 弓兵攻擊 |
| `charge` | 騎兵長距離撲擊（62%）+ 速度線 + 橫掃雙刃 | 騎兵攻擊 |
| `impact` | 受擊抖動與閃白、傷害數字（−N / 0）、「相剋 +1」「卡牌 +N」標籤、HP 方點更新、護盾「擋 N」— **全部重疊播放** | `DAMAGE_RESOLVED` |
| `heavy` | 粗墨刃 + 震波環 + 棋盤輕震（只在卡牌加成 ≥ 2） | `cardBonus ≥ 2` |
| `double` | 雙重墨刃（卡牌加成 = 1） | `cardBonus = 1` |
| `death` | 墨暈擴散 + 棋子傾斜、模糊、褪色 | `UNIT_REMOVED` |
| `shield-up` | 雙線圓環展開 + 盾徽章彈出 | `SHIELD_GRANTED` |
| `shield-expire` | 盾徽章直接移除（不阻塞） | `SHIELD_EXPIRED` |
| `card-cast` | 卡名橫幅（類型色條、AP、專屬 / 通用）在棋盤上緣淡入，持續到該卡效果結束 | `CARD_PLAYED` |
| `card-fly` | 小卡從牌庫飛到手牌（抽）、從手牌飛到棄牌堆（棄 / 轉換）；對手只有牌背 | `CARDS_DRAWN(_COUNT)`、`CARDS_DISCARDED`、`TACTICAL_CONVERTED` |
| `ap-tick` | AP 區浮出「−N AP」（不阻塞） | `AP_SPENT` |
| `turn-banner` | 棋盤中央橫幅「你的回合 / 對手的回合・第 N 回合」，左進右出 | `TURN_STARTED` |
| `lone-king` | 孤王主帥環圈 + 「孤」橫幅；最後回合為斜紋深朱版 | 由倒數契約推導 |
| `finale` | 斬首：全盤墨刃；和局：墨色淡鋪；最後印章「斬首 / 攻陷 / 孤王 / 和 / 降 / 負」 | `GAME_FINISHED` |
| `lock-stamp` | 「鎖」印章蓋在己方佈陣區 | 本地鎖定成功後 |
| `reveal-bloom` | 雙方棋子由墨暈中浮現（逐枚錯開 45ms）+ 先後手印章 | 亮陣畫面 |
| `select` / `hint` | 選取：金環彈起；合法移動圓圈依距離由近而遠淡入（每格 25ms） | UI 本地狀態（非事件） |
| `result` | 結算面板上浮 + 勝 / 敗 / 和印章蓋下 | 結算畫面 |

## 3. 時間規格表（ms）

正常 = 1×；快速 = ×0.5；簡化 = 只保留必要回饋（見 §5）。原型常數：`anim.ts` 的 `TIMING`。

| 動作 | Brief 建議 | 原型正常 | 快速 | 簡化 |
|---|---:|---:|---:|---|
| 棋子選取 | 80–120 | 100（彈起） | 100 | 無動畫 |
| 合法移動提示 | — | 160 + 25 × 距離 | 同左 | 無動畫 |
| 棋子移動 | 150–350 | 150 + 60 × (格數 − 1)，上限 350 | ×0.5 | 120 直線 |
| 騎兵高速移動（疾行、≥ 2 格） | — | 260 | 130 | 120 |
| 近戰攻擊（主帥 / 步兵） | 250–400 | 320（命中點 140） | 160 | 略過前撲 |
| 弓兵攻擊 | 300–500 | 420（飛行 300） | 210 | 略過箭矢 |
| 騎兵突擊 | 350–500 | 460（命中點 240） | 230 | 略過前撲 |
| 出牌 | 350–500 | 420（等待 55% 後接效果） | 210 | 略過橫幅 |
| 傷害數字 | 300–600 | 480（顯示 670，與 HP / 護盾重疊） | 240 | 數字 + HP 更新 |
| 護盾取得 / 吸收 | — | 320 | 160 | 只更新徽章 |
| 棋子陣亡 | 350–500 | 420 | 210 | 200 淡出 |
| 抽牌 / 棄牌 | — | 300（每張錯開 80） | 150 | 略過 |
| 戰術轉換 | — | 抽 300 → 入棄牌堆 250 → 「轉換已使用」 | ×0.5 | 略過 |
| AP 消耗 | — | 200（浮字 600，不阻塞） | 同左 | 略過 |
| 回合切換 | 200–350 | 300（橫幅顯示 660） | 150 | 略過（文字直接更新） |
| 佈陣鎖定 | — | 420（印章停留 840） | 420 | 略過 |
| 亮陣 | — | 700 + 45 × 序號 | 260 + 22 × 序號 | 略過 |
| 孤王觸發 | 400–600 | 520 | 260 | 橫幅保留（重要資訊） |
| 孤王最後回合 | — | 460 | 230 | 橫幅保留 |
| 終局演出 | 800–1,500 | 1,200 | 600 | 500 印章 |
| 結算印章 | — | 500 | 200 | 無動畫 |

**重疊原則**：受擊抖動、墨刃、傷害數字、HP、護盾在同一時間點開始；佇列只等待「傷害 × 0.75」（擊殺時 × 0.5，接著播陣亡），不把每個效果串成長等待。AP 浮字、護盾到期、抽牌飛行不阻塞佇列。

## 4. 播放順序（由事件順序決定）

| 玩家操作 | 引擎事件順序 → 動畫 |
|---|---|
| 基本移動 | `AP_SPENT`（AP −1）→ `UNIT_MOVED`（move） |
| 基本攻擊 | `AP_SPENT` → `UNIT_ATTACKED`（前撲 / 箭矢）→ `DAMAGE_RESOLVED`（impact）→ [`UNIT_REMOVED`（death）] → [`GAME_FINISHED`（finale）] |
| 出牌 | `CARD_PLAYED`（card-cast）→ `AP_SPENT` → 該卡的原子事件 → 橫幅淡出 |
| 戰術轉換 | `CARDS_DRAWN`（替換卡飛入手牌）→ `TACTICAL_CONVERTED`（來源卡飛入棄牌堆 →「轉換已使用」） |
| 結束回合 | [`CARDS_DISCARDED`] → `TURN_ENDED` → `TURN_STARTED`（turn-banner）→ `SHIELD_EXPIRED` → `CARDS_DRAWN` / `CARDS_DRAWN_COUNT` → [孤王最後回合警告] |
| 擊殺最後一枚普通兵 | … `UNIT_REMOVED` → 孤王觸發（主帥環圈 + 橫幅） |
| 終局 | `GAME_FINISHED` → finale → 結算面板（上浮 + 印章） |

## 5. 四種兵種攻擊與十張卡牌

| 對象 | 組合 | 事件（CARD_CATALOG 對應） |
|---|---|---|
| 主帥攻擊 | seal-strike + impact | 八方向相鄰 |
| 步兵近戰 | melee-slash + impact | 十字相鄰 |
| 弓兵射擊 | arrow ×1 + impact | 距離 2–3，可越過棋子 |
| 騎兵突擊 | charge + impact | 十字相鄰 |
| 破軍 ASSAULT | card-cast → 攻擊者原攻擊 + **double**（「卡牌 +1」） | 一次攻擊，CardBonus +1 |
| 重擊 HEAVY_STRIKE | card-cast → 原攻擊 + **heavy**（震波、棋盤輕震，「卡牌 +2」） | 一次攻擊，CardBonus +2 |
| 夾擊 PINCER | card-cast → 第一枚攻擊 → 第二枚攻擊（依事件順序）；第一擊擊殺目標時第二擊沒有事件 → 不播放；斬首則終局 | 兩枚依序攻擊同一目標 |
| 調兵 MOBILIZE | card-cast → move（騎兵 ≥ 2 格自動高速） | 一枚 Normal Move |
| 行軍 MARCH | card-cast → move × 1–2（依宣告順序） | 1–2 枚步兵十字 1 格 |
| 疾行 GALLOP | card-cast → 高速 move（速度線、殘影；阻擊停下標記） | 騎兵直線 1–4 |
| 轉陣 REPOSITION | card-cast → 旋身 move × 1–2 | 1–2 枚弓兵八方向 1 格 |
| 萬箭齊發 ARROW_VOLLEY | card-cast → 每枚弓兵 arrow × 3（集火）→ impact，依序；目標已移除時引擎取消後一擊 → 不播放 | 1–2 枚弓兵各攻擊一次 |
| 鐵騎衝鋒 CAVALRY_CHARGE | card-cast → 高速 move → charge + impact；終點為敵方本陣 → move → finale（不攻擊） | 移動後立即攻擊 |
| 堅守陣地 FORTIFY | card-cast → shield-up | 步兵 2 護盾 / 通用 1 護盾 |

## 6. 播放模式、鎖定與計時

- 模式：**正常 1×**、**快速 2×**、**簡化**（只保留：移動 120ms 直線、傷害數字、HP 更新、陣亡淡出、孤王橫幅、終局印章）。設定頁、AI 狀態列、動畫狀態膠囊、Showcase 都能切換；切換即時影響尚未播放的步驟。
- `prefers-reduced-motion: reduce` 或設定「減少動態」→ 強制簡化（CSS 動畫一併關閉）。
- **輸入鎖定**：播放期間棋盤、手牌、操作按鈕降為 50% 並顯示 `progress` 游標，`<main aria-busy="true">`，棋盤下方膠囊「動畫播放中・輸入暫停」＋ 速度切換 ＋「略過 ⏭」。點擊只接受：略過、速度、離開（會先略過）。**不可能重複提交**。
- **計時不因動畫暫停**：回合計時照常走；動畫不能延長正式回合時間（略過可以立刻取回操作）。
- AI 回合：每個 AI 決策 = 一次「快照 → 引擎 → 事件 → 播放」；思考間隔依模式 520 / 220 / 0 ms。可用快速或簡化加速。
- 本機雙人：換手遮蔽時不播放（遮蔽本身就是回合切換）；下一位玩家從最新 PlayerView 開始。

## 7. Desktop / Mobile

- 同一套元件與時間；尺寸隨 `--cell` 縮放（印章、橫幅、箭矢皆以格寬計算）。
- Desktop：動畫膠囊浮在棋盤下緣；卡名橫幅在棋盤上緣。Mobile：膠囊在棋盤下方一列；橫幅字級縮小；固定操作列在播放時呈鎖定外觀。
- 動畫只在棋盤範圍與 HUD 小區域內發生（卡牌飛行除外），不覆蓋手牌與面板資訊。

## 8. Animation Showcase（`#/animations`）

33 個示範，各自可播放、重設，並可「依序播放全部」；模式切換：正常 / 快速 / 簡化。除了佈陣鎖定、亮陣與三個結算畫面這 5 個純介面示範，其餘 28 個全部由引擎建立狀態並執行真實動作：

- 基本操作：選取與合法移動提示、棋子移動（含 AP）、回合切換與抽牌。
- 四種兵種攻擊：主帥、步兵（相剋）、弓兵（相剋 + 護盾）、騎兵（擊殺）。
- 十種卡牌：各一。
- 傷害・護盾・陣亡：護盾完全吸收、陣亡。
- 抽牌・棄牌・轉換：戰術轉換、棄牌。
- 佈陣與亮陣：鎖定、亮陣。
- 孤王倒數：觸發、最後回合警告。
- 終局：斬首、攻陷本陣、多效果卡中途終局（夾擊）、孤王倒數判負、和局。
- 結算畫面：勝、敗、和。

## 9. Phase 3 實作交接

1. **佇列輸入**：權威端每次回應帶 `{ view: PlayerView, events: PlayerEvent[] }`。渲染層在套用新 view 前，保存前一個 view 的單位清單作為 Presentation State 的起點。
2. **Presentation reducer**：每個事件一個純函式 `(pres, event) → pres'`（位置、HP、護盾、移除），動畫只是 reducer 之間的過場。原型 `Stage.step()` 可直接作為對照表。
3. **事件覆蓋表**：處理 `CARD_PLAYED`、`AP_SPENT`、`UNIT_MOVED`、`UNIT_ATTACKED`、`DAMAGE_RESOLVED`、`UNIT_REMOVED`、`SHIELD_GRANTED`、`SHIELD_EXPIRED`、`CARDS_DRAWN`、`CARDS_DRAWN_COUNT`、`TACTICAL_CONVERTED`、`CARDS_DISCARDED`、`TURN_STARTED`、`GAME_FINISHED`；其他事件（`TURN_ENDED`、`DISCARD_REQUIRED`、`TURN_TIMED_OUT`、`AFK_COUNT_UPDATED`、`DECK_*` 等）只進戰鬥紀錄。未知事件：忽略並在播完後同步。
4. **略過 / 重新連線 / 落後**：佇列可中止；中止即丟棄 Presentation State。若權威端在播放中又推來新事件（例如對手回合），先播完或略過目前批次，再處理下一批；佇列過長（> 3 批）時自動切換快速。
5. **技術建議**：WAAPI 或 CSS transition 即可；避免 canvas 全畫面重繪。fx 圖層 `pointer-events: none`。所有時間乘上模式係數，單一常數表。
6. **無障礙**：`aria-busy` 與狀態膠囊；重要結果（擊殺、孤王、終局）同時寫入 `aria-live` 的戰鬥紀錄；簡化模式不得移除資訊，只移除動態。
7. **測試**：(a) 每張卡與攻擊：事件 → reducer 結果必須等於新 PlayerView 的單位清單；(b) 中途終局：`GAME_FINISHED` 之後沒有動畫；(c) 對手視角從不出現對手抽到的卡名；(d) 略過後畫面與最新 PlayerView 一致；(e) 動畫期間點擊不產生動作。原型已用 Playwright 驗證：Desktop 與 Mobile 各一局 vs AI（快速模式）打到結算，0 頁面錯誤、0 次引擎拒絕；本機雙人遮蔽時 DOM 無手牌。

## 10. 待 Design Review

| # | 選擇 | 替代方案 |
|---|---|---|
| A1 | 動畫期間面板立即顯示正式數值（AP、手牌），只有棋盤延後 | 面板也跟著動畫逐步更新 |
| A2 | 簡化模式保留孤王橫幅與終局印章（屬於資訊） | 簡化模式全部略過 |
| A3 | 萬箭齊發每枚弓兵 3 支箭（純視覺，傷害仍是一次攻擊） | 1 支箭 |
| A4 | 本機雙人換手時不播放對手最後的動作 | 遮蔽前先播完 |

## 11. Phase 3C 正式產品實作（2026-12-11）

> 正式產品的動畫系統。上面 §1–§9 是 Phase 2 原型的設計；本節說明實際程式碼與它的差異。

### 11.1 架構與資料流

```
Game Engine ─▶ LocalMatchController ─▶ 投影事件（per viewer；seq + action batch）
                                         │ Match View Store（正式 PlayerView，立即更新）
                                         ▼
                         AnimationDirector（ui/model/animation-director.ts，訂閱 View Store）
                                         │ Presentation Store queue（enqueue 一次；director 獨占 dequeue）
                                         ▼
                         buildSteps（ui/model/animation-timeline.ts：事件 → 步驟；reduceStep = Presentation reducer）
                                         ▼
                         Presentation board（顯示用單位、隱藏單位、作用中效果、新抽到的牌）
                                         ▼
                         Board + FxLayer（React；CSS / Web Animations API，只動 transform / opacity）
```

- **Action Batch**：Runtime 每次記錄一個引擎結果（一個操作或一個系統命令）就遞增 `batch`，同批事件共用；投影事件 `ProjectedEventEntry` 多了這個公開欄位（不含遊戲資料）。Director 一次播放一批。
- **Authoritative vs Presentation**：面板（AP、手牌、回合、計時、結果）一律是正式 PlayerView。棋盤在播放時顯示 Presentation board（播放前的單位，逐步套用 reducer）；佇列清空、略過、失敗或卸載時改回正式 PlayerView。Presentation 永不寫回 View / Interaction Store，也不計算任何傷害、AP 或勝負。
- **Pre / Post 狀態**：Director 保存「已排入事件結尾的單位」（tail）。新事件到達時，從 tail（前一個畫面的單位）開始建立步驟，所以已被正式移除的棋子仍能播放陣亡。
- **戰況紀錄**：自己的游標讀 `runtime.getEvents`，不和動畫搶同一個破壞性佇列。

### 11.2 步驟（全部數值來自事件欄位）

| 事件 | 步驟 | 效果 |
|---|---|---|
| `CARD_PLAYED` | CAST | 卡牌從手牌位置（提交前保存的 DOM 矩形；對手從棋盤敵方邊緣）飛向第一個行動單位，水墨印記、卡名小橫幅 |
| `UNIT_MOVED` | MOVE | 沿 `path` 逐格（WAAPI）；騎兵 ≥ 2 格或疾行有速度殘影；`stoppedByZoneOfControl` 顯示「阻擊」 |
| `UNIT_ATTACKED` | ATTACK | 主帥 / 步兵前撲 34% + 墨刃；騎兵 62% + 殘影；弓兵箭矢從攻擊者飛向目標 |
| `DAMAGE_RESOLVED` | DAMAGE | 受擊環；`−hpLoss`；`擋 absorbed`；全部被吸收時只顯示護盾、不顯示 HP 損失；相剋 / 卡牌加成標籤；護盾破裂 |
| `UNIT_REMOVED` | DEATH | 墨暈 + 棋子傾斜淡出 |
| `SHIELD_GRANTED` / `SHIELD_EXPIRED` | SHIELD / SHIELD_OFF | 護盾環 + 「盾 N」/ 直接移除 |
| `CARDS_DRAWN` / `CARDS_DRAWN_COUNT` | DRAW | 己方新牌在手牌中淡入；對手只顯示張數與牌背 |
| `TACTICAL_CONVERTED` | CONVERT | 「⇄ 戰術轉換 0 AP：來源 → 替換」（替換卡只在持有者視角） |
| `CARDS_DISCARDED` | DISCARD | 公開的卡名 |
| `TURN_STARTED` | TURN | 棋盤中央回合橫幅 |
| `GAME_FINISHED` | FINISH | 終局印章（斬首 / 攻陷 / 孤王 / 降 / 逾時 / 和），之後才顯示結算 |

引擎在終局後不產生事件、被取消的攻擊沒有事件，所以「夾擊第一擊擊殺」「萬箭齊發第一箭終局」「衝鋒攻陷本陣不攻擊」都自然不會播放多餘動畫（皆有測試）。

### 11.3 生命週期與隔離

- 每個 Director 綁定一個 event stream（runtime instance + generation + viewer），建立時 `markThrough` 目前 seq：**不重播歷史**（重新訂閱、Strict Mode 重掛、換手後新玩家都從最新畫面開始）。
- 每個計時 callback 檢查 token；`skip` / `dispose` 會遞增 token。不同 stream 的快照被忽略；Presentation Store 的 `setBoard` / `markThrough` 只接受目前 stream。舊 callback 因此無法更新新對局、還原上一位玩家的資料或清除新的選取。
- 失敗（任何例外）→ 計數並略過 → 顯示正式畫面；結算一定會出現。
- 背景分頁（hidden）→ 立即略過。
- BattleScreen 以 stream 為 key，對局重置或換手時元件與 Director 一併重建。

### 11.4 速度、略過、輸入

- 設定：正常（預設）、快速（約 2×）、簡化（只保留移動 120ms、傷害數字、陣亡、護盾、終局）、關閉；存在 Preferences。設定頁「減少動態」或系統 `prefers-reduced-motion` → 簡化（關閉仍是關閉）。
- 播放中棋盤、手牌與拖曳暫停（`aria-busy`）；操作列出現「動畫播放中・速度・略過 ⏭」；略過立即顯示正式 PlayerView。
- 時間（正常）：CAST 等待 300 / 顯示 560；移動 150 + 60 ×（格數 − 1）上限 350，高速 260；近戰 160 / 320；箭矢 300 / 420；衝鋒 240 / 460；傷害 280（擊殺 120）/ 720；陣亡 200 / 440；護盾 300 / 480；回合 420 / 720；終局 1200 / 1400。一般出牌 + 攻擊實測 ≈ 1.0 秒（正常）、0.6 秒（快速），包含批次結尾最多 160ms 的收尾。

### 11.5 計時與 AI 播放政策

- 沒有 Presentation Barrier：Runtime 與 AI 從不等待動畫。動畫不暫停、不延長正式計時，也不阻止 Timeout；Timeout 發生時 Runtime 先結算，Director 接著播放（或追上）新事件，舊操作因 F01 身分檢查不會進入新回合。
- AI 每個正式操作是一批，依序播放。輪到玩家但仍有待播批次時，速度 ×0.35；待播 > 2 批時 ×0.5；超過 6 批時最舊的批次直接套用、不播放（不跳過正式結算，只跳過演出）。

### 11.6 已知限制 / Phase 3D 交接

- 孤王觸發、佈陣鎖定、亮陣、AP 浮字未在本階段播放動畫（AP 等面板依 A1 立即顯示正式值）。
- 卡牌飛行的起點是提交前的手牌位置；若之後版面大幅位移，飛行只是起點略偏，不影響結果。
- 沒有逐裝置 FPS 量測；只使用 transform / opacity、每步一次 store 更新、效果數量有上限。
- Phase 3D 可直接沿用：`AnimationDirector`（可注入時間）、`buildSteps` / `reduceStep`、Presentation board 契約與 `FxLayer`。


## 12. Phase 3C.1 動畫可靠性與戰鬥手感（2026-12-11，同一 PR #13）
沒有修改 Engine 規則、兵種 / 卡牌數值、孤王、AI、正式計時政策；沒有模擬（0 場）。

- **F01 Director 隔離（stream + owner）**：Presentation Store 新增 `owner` 世代與 `claim(stream)` / `owns({stream, owner})`。Director 建立時取得 owner；`dequeue` / `skip` / `setBoard` / `markThrough` 都必須帶相符的 stream 與 owner，否則不做任何事。同一 stream 重建 Director 時新的 owner 較大，舊 Director 自動失去所有權。舊 Director 的 `dispose` 只清自己的計時器、訂閱與資料；只有仍是擁有者時才清 Store。計時器回呼檢查 token、disposed 與所有權。`reset` 不歸零 owner（單調遞增）。
- **F02 播放中改速度**：切到「關閉」立即略過（清計時器、效果、殘影、佇列，顯示正式畫面；若已終局則顯示結算）。正常 / 快速 / 簡化從下一個步驟生效。關閉 → 正常不會重播關閉期間的任何事件。
- **F03 Render 層失敗**：`FxLayer` 以 `safeAnimate()` 包住 WAAPI（不存在 → `WAAPI_UNSUPPORTED`、丟例外 → `WAAPI_THREW`），並以 `FxBoundary` 錯誤邊界接住 Render 例外（`FX_RENDER_ERROR`）。錯誤透過 `onError` → `director.renderFailed(stream, owner)`；驗證 stream / owner 後略過並設 `renderDisabled`，該局後續一律即時套用。不等待 `Animation.finished`；棋子不會被永久隱藏。
- **F04 隱藏分頁**：Director 可注入 `isHidden`。隱藏期間事件即時套用（不累積佇列、`queuedThrough` 追上正式狀態），回到分頁不重播；終局結算照常出現。
- **F05 輪到玩家的等待上限**：`HUMAN_TURN_BUDGET_MS = 1000`（UX 設定，不是規則）。輪到己方時若還在演出，最多 1 秒後安全略過；手動略過保留。己方攻擊不算積壓。輸入政策：動畫播放中，所有提交（棋盤、手牌、戰術轉換、結束回合、棄牌確認、終局卡）都被拒並提示「動畫播放中，請稍候或略過」；**投降** 例外，先略過再提交。結束回合與棄牌確認按鈕在播放中停用。
- **F06 響應式卡牌飛行**：提交時保存起點矩形與 viewport（寬高、捲動）；飛行開始時才讀目標。起點超過 `CAST_ORIGIN_TTL_MS = 4000` 或 viewport 改變（尺寸變化、捲動超過 24px）→ 不飛行，直接出現印章；飛行中 resize / scroll / orientationchange → 取消飛行。印章與戰鬥效果照常。
- **F07 清理**：`played` 紀錄在正式環境限制為 64 筆（`historyLimit`）。出牌被拒時移除 cast 起點；OFF、略過、dispose、失敗時清除全部 cast。效果、freshCards、計時器、WAAPI 動畫在 unmount / 略過時取消。不保存本機雙人的私有資料。
- **手感**：卡牌施放改為 彈出 → 飛行 → 落定；HP 只在 DAMAGE 步驟才變；騎兵移動加入加速曲線與殘影（`.fx-ghost` / `data-fx="trail"`），步兵 / 主帥改用帶回彈的步伐，兩者明顯不同。

## 13. Phase 3D 補充（F08–F10）
- **F08**：Presentation Store 的播放操作（`markThrough` / `setBoard` / `dequeue` / `skip`）的 Guard 改為必填；只有 `claim` 取得的目前 owner 能使用。`reset(stream)` 只給 `bindMatchStores`（新對局 / 換 viewer）。
- **F09**：命中點 `impactFraction(style) = blockMs / showMs`（箭 300/420、騎兵 240/460、近戰 / 主帥 160/320）。攻擊特效用線性時間與分段 easing，箭矢抵達與近戰最遠點正好在 DAMAGE 步驟開始；刀光 CSS 以 `--slash-delay` 對齊。FAST 兩者同比例縮短；SIMPLE / OFF 不畫攻擊特效。
- **F10**：卡牌飛行期間，`<details>` toggle 與棋盤 / 頁面尺寸變化（ResizeObserver）也會取消飛行，印記與後續棋盤效果保留；無逐幀量測。
