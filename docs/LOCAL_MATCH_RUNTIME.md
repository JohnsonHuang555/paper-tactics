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
| `getSnapshot(viewer)` | 不可變、在變更前回傳同一物件（`useSyncExternalStore` 安全） |
| `subscribe(listener)` | 任何變更後通知；巢狀變更合併為一次通知 |
| `submitAction(seat, action, {expectedViewVersion?, clientActionId?})` | 見下表 |
| `getLegalActions(seat)` | **只回本機玩家座位**（PvAI 的 AI 座位回 `[]`，避免洩漏其手牌） |
| `getNextCardChoices(seat, cardId, mode, prefix)` | 正式 `getNextCardChoices`（只限本機玩家、戰鬥中） |
| `getEvents(viewer, afterSeq)` | 逐座位投影事件，`seq` 從 1 連續 |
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
