# Local Match Runtime（Phase 3A）

> 對象：Phase 3B 起的前端實作與 Code Review。程式：`src/features/match/runtime/`（純 TypeScript，無 React / DOM）、`src/features/match/browser/`（瀏覽器接線）、`src/features/match/store/`（Zustand）。
> 設計依據：Gameplay UX V2.1（已通過 Design Review，見 [DESIGN_INDEX.md](DESIGN_INDEX.md)）、[PHASE3_FRONTEND_HANDOFF.md](PHASE3_FRONTEND_HANDOFF.md)。

## 1. 角色與邊界

```
UI（React，Phase 3B）
  │  只拿：RuntimeSnapshot（PlayerView、viewVersion、deadline、awaiting）、合法操作、投影事件
  ▼
MatchRuntime 介面（runtime-types.ts）────────────── 未來 RemoteRuntime 實作同一介面
  ▲
LocalMatchController（local-match-controller.ts）
  ├─ 唯一持有權威 MatchState（private 欄位，不回傳）
  ├─ 正式 Engine：createMatch / applyMatchAction / applyMatchSystemCommand
  │              createAgentContext / getNextCardChoices / projectPlayerState / projectEventsForPlayer
  ├─ TimerController（timer-controller.ts）：Deployment / Reveal / Turn deadline → 正式系統指令
  └─ AiRunner（ai-runner.ts）：InlineAiRunner 或瀏覽器 WorkerAiRunner
```

- **所有規則判斷都來自正式 Engine**；Controller 只決定順序、誰可以送出、何時到期，以及 AI 座位何時要決策。
- 本機資訊隔離是**架構邊界**，不是防作弊：整場對局在玩家裝置上執行。線上安全需後續 Phase 的伺服器端 Runtime。

## 2. Match Settings（match-settings.ts）

| 欄位 | 型別 / 值 | 預設 |
|---|---|---|
| `mode` | `PLAYER_VS_AI` \| `HOT_SEAT` | `PLAYER_VS_AI` |
| `rulesetId` | `v1.4-playtest` \| `v1.3` | `v1.4-playtest`（本機遊玩預設；**正式規則仍是 v1.3**） |
| `turnTime` | `{kind:'UNLIMITED'}` \| `{kind:'SECONDS', seconds: 30\|45\|60\|90}` | 45 秒 |
| `deploymentSeconds` | 固定 `60` | 60 |
| `ai` | `{seat, profileId:'BASELINE_1D1B'}`（只在 PLAYER_VS_AI） | seat 1 |
| `seeds?` | `{match: uint32, ai: uint32}` | 由 Host 以 `crypto.getRandomValues` 產生 |

- `parseMatchSettings(unknown)` 驗證並凍結；未知欄位、未知規則、`0` / 負數 / 非選項秒數、HOT_SEAT 帶 AI 皆拒絕，**不自動修正**。不限時以明確 kind 表示，從不用 `0`。
- 對局開始後設定不可改（凍結物件存於 Controller；`resetMatch()` 以同一設定開新局）。
- **回合時間是 Host / Session Policy**，不在 Ruleset 中：Ruleset content hash 不變；Replay 記錄的是 Host 送出的 `TIMEOUT` 系統指令，不記錄政策，所以歷史 Replay 不受影響。`rules.turn.turnSeconds = 30` 是引擎沿用的歷史欄位，引擎本身從不讀它。
- `publicSettings()` 去掉 seeds，Snapshot 只含公開設定。

## 3. Timer Controller（timer-controller.ts）

- 正式時間來源是**絕對 deadline**（注入的單調時鐘 `TimeSource.now()`；瀏覽器用 `performance.now()`）。剩餘時間 = `deadlineAt − now()`；**沒有**每秒減一的計數。
- 每個時段有 key：`g{generation}:deployment`、`g{generation}:reveal`、`g{generation}:turn:{turnNumber}:{seat}`。
  - 同 key = 同一時段：ACTION → DISCARD 沿用同一 deadline（**DISCARD 與 ACTION 共用**）。
  - 新 key（換手、新對局、重置）= 新 deadline，從現在起算。
- 到期時送出正式系統指令：`DEPLOYMENT_TIMEOUT`（60 秒）、`REVEAL_COMPLETE`（Ruleset 的 3 秒，不受回合時間設定影響）、`TIMEOUT{matchId, turnNumber, seat}`（沿用既有語意：AFK 計數、DISCARD 自動處理，皆由 Engine 決定）。
- **不限時**：BATTLE 不建立 deadline → 不會有回合 `TIMEOUT`、不會有超時造成的 AFK 判負。孤王倒數（5 個己方完整回合）、20 回合無進展和局、60 回合上限都是 Engine 規則，照常運作（有測試）。
- AP 歸零不自動結束回合（Controller 從不代送 `END_TURN`；AI 座位例外見 §5）。

保證與處理：

| 情況 | 處理 |
|---|---|
| 過期 callback | 每次 `sync` / `dispose` 遞增 generation；舊 callback 比對失敗直接忽略 |
| 重複 timeout | 每個 deadline 只觸發一次（`fired`）；Engine 也會以 `STALE_TIMEOUT` 拒絕過期指令 |
| 玩家操作與到期同時 | `submitAction` 先 `timer.check()`；`now ≥ deadline`（含等於）→ 先套用 timeout，回 `TIMEOUT`，操作不執行 |
| 回合切換 / DISCARD | 見上方 key 規則 |
| 對局重開 | `startMatch` / `resetMatch`：取消 AI 請求、generation+1、舊 deadline 作廢 |
| 對局結束 | FINISHED 無 deadline；排程計時器數為 0（有測試） |
| React Strict Mode / 元件卸載 | Controller 在 effect 建立、cleanup `dispose()`：清除計時器、終止 Worker、移除 listener；二次 mount 只剩一個活的 Runtime |
| 背景分頁節流 | 計時器回呼可能晚到，但 deadline 不延長：任何操作前、`visibilitychange` / `focus` 時 `poll()` 都會檢查並立即套用到期；早到的回呼會重新排程（最少 1 ms，避免空轉） |

## 4. Runtime 介面（runtime-types.ts）

| 方法 | 說明 |
|---|---|
| `startMatch(settings)` / `resetMatch()` | 建立新局（凍結設定）；重置 = 同設定、新 seeds（設定固定 seeds 時相同） |
| `getSnapshot(viewer)` | 深度凍結、該 viewer 可見內容不變時回傳同一物件（`useSyncExternalStore` 安全）；**只有本機玩家座位**得到私有投影，AI 座位與非法值得到公開觀戰投影（§9.3） |
| `subscribe(listener, viewer?)` | 帶 viewer：只有該 viewer 的 Snapshot 改變才通知（玩家 UI 使用）；不帶：任何變更（開發工具）。重入變更後會再通知一輪（§9.8） |
| `submitAction(seat, action, {expectedViewVersion?, clientActionId?})` | 見下表 |
| `getLegalActions(seat)` | **只回本機玩家座位**（PvAI 的 AI 座位回 `[]`，避免洩漏其手牌） |
| `getNextCardChoices(seat, cardId, mode, prefix)` | 正式 `getNextCardChoices`（只限本機玩家、戰鬥中） |
| `getEvents(viewer, afterSeq)` | 逐 viewer 投影事件（深度凍結），`seq` 從 1 連續；`eventStream`（世代 + viewer）不同時 `seq` 不可比較；viewer 規則同 `getSnapshot` |
| `now()` / `poll()` / `dispose()` | 顯示用時鐘 / 立即檢查期限 / 結束一切 |

`SubmitResult`：

| status | 時機 | 是否改變狀態 |
|---|---|---|
| `ACCEPTED` | Engine 接受；附本操作對提交座位的投影事件與新 `viewVersion` | 是 |
| `REJECTED` | Engine 拒絕（附 Engine error code）、輸入格式錯、Runtime 未執行（`NOT_RUNNING`） | 否（不耗 AP、卡牌） |
| `STALE` | `expectedViewVersion` 不符（`VIEW_VERSION`）或 `clientActionId` 重複（`DUPLICATE`） | 否 |
| `WRONG_SEAT` | 非本機玩家座位、`action.seat` 不符、非自己回合（Engine `NOT_YOUR_TURN`） | 否 |
| `TIMEOUT` | deadline 已過：先套用 timeout，操作不執行 | 只有 timeout |

`viewVersion` 只由提交座位可見的資訊組成：佈陣 = 自己的 revision + 是否鎖定（對手的動作**不會**改變它，避免秘密佈陣洩漏對手活動）；亮陣 = 固定；戰鬥 = 公開版本號。都帶 generation，重置後舊版本必定失效。

## 5. AI Host Integration（ai-runner.ts、browser/worker-ai-runner.ts、browser/ai.worker.ts）

- AI 請求只包含：`AgentContext`（PlayerView + 合法操作）、公開 `rulesetId`、獨立 Agent RNG 狀態、`StrategyConfig`（預設 `BASELINE_1D1B` = 1D.1b BALANCED，未重新校準）、`requestId` / `generation` / `viewVersion`。**不含 MatchState、Match Seed、Engine RNG**（有測試掃描）。
- 瀏覽器預設 `WorkerAiRunner`：決策在 Web Worker 執行，不阻塞主執行緒；Worker 無法啟動或錯誤時退回同執行緒 `InlineAiRunner`。最短顯示延遲 350 ms（只為 UI 節奏）。
- 生命週期：狀態改變（viewVersion 不同）→ 取消舊請求；重置 / 新局 / dispose → 取消並丟棄；答案回來時再次比對 generation、requestId、viewVersion，不符一律丟棄（`staleAiResults` 計數）。答案仍經正式 Engine 驗證；非法或無法決策時，以決定性的安全操作（END_TURN / LOCK / AUTO_COMPLETE / SELECT_DISCARDS）避免不限時對局卡住。
- 沒有新增搜尋演算法，也沒有調整權重。

## 6. PlayerView 邊界

- UI（含 Zustand store）只接觸 `RuntimeSnapshot`、合法操作與投影事件。
- 秘密佈陣：Snapshot 只有自己的 `own` 與公開的 `locked`；對手兵種、數量、剩餘軍備、位置都不在 Snapshot、事件或 viewVersion 中（測試：三種不同 AI 陣型給人類玩家的 view + 事件逐字相同）。
- 戰鬥：不含對手手牌內容、牌庫順序、正式 RNG、Match Seed（測試掃描 key 與字串）。
- `getDevDiagnostics()`（含 seed、MatchState 版本、驗證結果）只有建構時 `devDiagnostics: true` 才可用，只給 `/dev/runtime` 的「開發診斷」區塊；不屬於玩家資料契約。

## 7. 投影事件與動畫契約

Runtime 逐座位保存 `projectEventsForPlayer` 的結果並編號。V2.1 動畫需要的事件都已存在，不需新增結算事件系統：

| V2.1 需求 | Engine 事件 |
|---|---|
| Card Played | `CARD_PLAYED`（definitionId、mode；對手的 cardInstanceId 為 null） |
| Unit Moved | `UNIT_MOVED`（from、to、path、stoppedByZoneOfControl） |
| Unit Attacked | `UNIT_ATTACKED` |
| Damage Resolved / Shield Absorbed | `DAMAGE_RESOLVED`（baseDamage、counterBonus、cardBonus、absorbedDamage、hpLoss、remainingHp、remainingShield、killed） |
| Shield Applied / Expired | `SHIELD_GRANTED`、`SHIELD_EXPIRED` |
| Unit Removed | `UNIT_REMOVED` |
| Tactical Conversion | `TACTICAL_CONVERTED`、`CARDS_DRAWN`（自己）/ `CARDS_DRAWN_COUNT`（對手） |
| Turn Changed | `TURN_ENDED`（endedBy PLAYER / TIMEOUT）、`TURN_STARTED`、`TURN_TIMED_OUT` |
| Game Finished | `GAME_FINISHED` |

已知缺口（不阻塞，Phase 3B 處理方式）：`CARD_PLAYED` 不帶目標參數 → 出牌動畫的落點由後續事件推得（原型 `anim.ts` `anchor()` 已驗證）；孤王倒數沒有專屬事件 → 由 `getLoneKingCountdowns` 前後比較推得（原型做法）。

## 8. 使用方式

```ts
const rt = new LocalMatchController({ time: browserTimeSource, entropy: browserEntropy, aiRunner: new WorkerAiRunner(browserTimeSource) });
rt.startMatch({ mode: 'PLAYER_VS_AI', rulesetId: 'v1.4-playtest', turnTime: { kind: 'SECONDS', seconds: 45 } });
const snap = rt.getSnapshot(0);
rt.submitAction(0, { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'BALANCED' }, { expectedViewVersion: snap.viewVersion });
```

React：`useMatchRuntime()` / `useRuntimeSnapshot()` / `useRemainingMs()`（`browser/use-match-runtime.ts`）。測試：`ManualTimeSource`（假時鐘，可模擬背景分頁）。

## 9. Phase 3A.1 — Runtime Reliability & Information Boundary（Code Review 修正）

### 9.1 AI Deadline（F01）
- AI 結果與真人操作遵守同一個 deadline。`onAiResult` 依序：(1) 比對 generation、requestId、AI 是否仍需行動、AI viewVersion，不符即丟棄；(2) `timer.check()` —— `now ≥ deadline`（含等於）時**先套用正式 timeout**；(3) timeout 會改變狀態，所以**重新比對**全部條件，不符即丟棄；(4) 才更新 Agent RNG 與執行操作。
- 結果：過期 AI 結果不會修改 GameState 或 Agent RNG（下一回合的請求仍帶同一個 RNG 狀態，有測試），也不能作用到下一回合。佈陣 60 秒期限同樣有效；不限時無 deadline，AI 任何時候回答都有效；ACTION / DISCARD 共用期限不變。

### 9.2 Worker Crash Recovery 與 Watchdog（F02、F06）
- `WorkerAiRunner` 移到 `runtime/worker-ai-runner.ts`（純 TS，透過可注入的 `AiWorkerPort` 與 Scheduler），瀏覽器檔只負責 `new Worker(new URL('./ai.worker.ts', import.meta.url))`。
- 每個請求連同 callback 保存在表中，直到回答、取消或 dispose。
- 故障 → 終止 Worker，**所有尚未回答**的請求轉交既有 `InlineAiRunner`：Worker 無法建立（`START`）、`postMessage` 拋出（`POST_MESSAGE`）、`error`（`ERROR`）、`messageerror`（`MESSAGE_ERROR`）、格式錯誤的回覆（`MALFORMED`）、Watchdog 逾時（`WATCHDOG`）。已在最短顯示延遲中的已回答請求照常送出，不重算。
- 不重複推進 Agent RNG：fallback 用同一個請求（同一個 RNG 輸入），死掉的 Worker 之後的訊息一律忽略，Controller 只採用一次結果；不重複提交：每個請求最多一次 `onResult`；已取消的請求從表中移除，fallback 不會讓它復活。
- AI 例外（`decide` 內 try/catch）回傳明確失敗 `AI_ERROR`；Controller 對失敗結果執行 AI 座位自己的合法安全操作（END_TURN / SELECT_DISCARDS / LOCK / AUTO_COMPLETE），不限時對局不會卡住。
- **Watchdog = 10 秒**，只是技術故障保護，不是回合計時：AI_BENCHMARK_REPORT 中 BASELINE（BALANCED）在高分支盤面約 30~105 ms，最慢的 TACTICAL 最大約 760 ms；10 秒約為最慢觀測值的 13 倍，保留慢速手機空間。
- Timer 生命週期：每個請求同時最多一個計時器（Watchdog 或最短顯示延遲 350 ms，UI 節奏不變）；`cancel()` / `dispose()` 清除全部計時器與 Worker；`cancel()` 後絕不呼叫 `onResult`；重置對局時舊 callback 不會復活（測試：`time.pending === 0`）。

### 9.3 PlayerView API Boundary（F03）
- 一般玩家 API（`getSnapshot` / `getEvents` / `subscribe(…, viewer)`）只對**本機玩家座位**回傳私有投影。PLAYER_VS_AI 的 AI 座位、非法 viewer（2、-1、字串、null…）一律得到明確的**公開觀戰投影**（`viewer: 'SPECTATOR'`，`own: null`、不含任何 `CARDS_DRAWN`），**不會**默認成 Seat 0。AI 在 Seat 0 或 Seat 1 都有測試。
- HOT_SEAT：兩個座位都是本機玩家，允許受控的視角切換；這是本機輪流操作，**不是防作弊**，不需要帳號或伺服器授權。
- 秘密佈陣期間：`revision` 改為**逐 viewer**，只有該 viewer 可見內容改變才遞增；通知也只送給內容改變的 viewer；`awaiting` 只用公開的鎖定旗標。因此 AI 的隱藏佈陣編輯不會造成玩家端 revision 變化或通知（有測試）。
- 開發診斷維持獨立（只有建構時 `devDiagnostics: true`），不含任何 PlayerView、手牌或佈陣。

### 9.4 AI Seat Validation（F04）
- AI 回傳的操作必須 `action.seat === aiSeat`，在交給 Engine 前檢查（Engine 允許非行動方的秘密佈陣操作與投降，所以不能只靠 Engine）。不符 → 不執行、記錄 `rejectedAiActions`、走 AI 座位的合法 fallback（從不包含 SURRENDER）。Engine 拒絕的非法操作同樣走 fallback。

### 9.5 Hot-seat Store 切換契約（F05）
- `MatchViewState.viewer` 只能和 `view` 在同一次 `applySnapshot` 更新（沒有單獨的 `setViewer`），不存在可觀測的 viewer / view 不一致狀態。
- `bindMatchStores(runtime, {view, interaction, presentation}, viewer)` 回傳 `switchViewer` / `submit` / `unbind`。換視角或重置（`eventStream` 改變）時，**先**清 Interaction（選取、未完成宣告）與 Presentation（佇列、快照、事件游標），**再**以一次更新切換 View Store，並清除 `lastSubmit`；不保留前一位玩家的手牌、卡牌 Instance ID 或抽牌事件。`submit` 一律附上目前的 `expectedViewVersion`。
- Presentation Store 的佇列與游標綁定 `stream`（= `eventStream`，世代 + viewer）；不同 stream 的事件會先重設，序號不會跨對局或跨視角重用。
- 正式全螢幕換手遮罩是 Phase 3B。

### 9.6 Snapshot Immutability（F07）
- 建立新 Snapshot 時以投影產生的全新物件深度凍結（含 `humanSeats` 複本、`settings`、`view`）；事件紀錄寫入時即凍結，`getEvents` 回傳新陣列但元素凍結；`ACCEPTED` 結果中的事件也凍結。外部修改會丟 TypeError，不會影響 Controller 或快取。Snapshot 只在內容改變時重建，不在每次 `getSnapshot()` 深拷貝。

### 9.7 CI Timeout
- `a full PLAYER_VS_AI match runs to a result` 在 CI 的 coverage 步驟以 6.7 秒完成但超過預設 5 秒；本機重現：一般 1.45 秒、coverage 2.3 秒，是固定種子、有 400 步上限的完整對局，**不是卡住**。只對三個完整對局整合測試設 `{ timeout: 30_000 }`（保留 400 步上限與「必須正常結束」斷言），其他單元測試維持預設；Coverage 門檻不變。
- Next.js production build 改為獨立 job（`web-build`），不再因 coverage 步驟失敗而被跳過。

### 9.8 其他契約確認
- `clientActionId` 改為依座位與對局隔離（`${seat}:${id}`，新對局重置）。
- 跨對局舊操作：`expectedViewVersion` 帶世代，重置後必定 STALE（有測試）。玩家 UI 必須永遠送出 `expectedViewVersion`（`bindMatchStores().submit` 自動附上）；只送 `clientActionId` 只能擋同 id 重送。
- 重入通知：listener 在通知中造成變更時，結束後會再跑一輪，所有訂閱者最後都拿到最新 Snapshot（先前版本會讓先被通知者停在過期 Snapshot，已修正）。
- 動畫佇列：依 `eventStream`（對局世代 + viewer）與事件序號隔離（§9.5）。
