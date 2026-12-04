# Turn Engine Implementation — Phase 1B

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md` §5、§7）。本文件描述 `src/game/turn/turn-manager.ts` 與相關的 `engine/` 驅動程式。

## 1. 對局初始化（`createBattle(rules, setup)`，trusted）

```ts
interface BattleSetup {
  matchId: string;
  seed: number;          // uint32，秘密
  firstSeat: Seat;
  units: readonly Unit[];          // 佈陣 / 亮陣完成後的棋子
  bases: readonly [Position, Position]; // = 亮陣時各自主帥的位置
}
```
1. 驗證 setup（`INVALID_SETUP`）：matchId 非空、seed 為 uint32、firstSeat 為 0/1、本陣在棋盤上且是該席主帥的位置、每枚棋子滿血、無護盾、位於己方佈陣列；最後整個狀態必須通過 `validateGameState`（軍隊上限、每席一個主帥…）。
2. 每席：`deriveSeatRngState(seed, seat)` → 建 30 張牌並洗牌（`DECK_INITIALIZED`、`DECK_SHUFFLED{INITIAL}`）。
3. 每席抽初始手牌 4 張（`CARDS_DRAWN`，私密）。
4. 全域第 1 回合給 `firstSeat`：AP 1、抽 2。
5. `stateVersion = 0`。

佈陣、亮陣、自動補足屬於 Phase 1C；`createBattle` 只是它們的終點介面。

## 2. 回合階段

```
TURN_START → ACTION → (DISCARD) → TURN_END
```
- 儲存的 BATTLE 狀態只會是 `ACTION` 或 `DISCARD`。`TURN_START` / `TURN_END` 在同一個 Engine 轉移內完成，**永不儲存**（`validateGameState` 拒絕）。
- `turnNumber` 為全域回合（雙方合計，從 1 開始）；`activeSeat = firstSeat`（奇數回合）或另一席（偶數回合），`validateGameState` 檢查。

### TURN_START（`startTurn`，內部）
1. 重設每回合紀錄：`movedUnitIds`、`attackedUnitIds`、`hadProgressThisTurn`、`tacticalConversionUsed`、`hadPlayerActionThisTurn`。
2. 清除**該席**棋子的護盾（護盾效期 = 持有者下一個回合開始）→ 每枚 `SHIELD_EXPIRED`。
3. AP = `getTurnActionPointLimit(rules, turnNumber)`（第 1 回合 1，其餘 2）。
4. 抽 2 張（第 1 回合 `firstTurnDraw`，v1.2 也是 2）。
事件：`TURN_STARTED` → `SHIELD_EXPIRED`* → [`DECK_SHUFFLED`] `CARDS_DRAWN`。

### ACTION
接受 `BASIC_MOVE`、`BASIC_ATTACK`、`PLAY_CARD`、`TACTICAL_CONVERSION`、`END_TURN`、`SURRENDER`。AP 0 不會自動結束回合。ACTION 中手牌最多 8 張（上一回合結束 ≤ 6 + 抽 2；戰術轉換不改變張數）。

### END_TURN
- 成功時**立即放棄所有剩餘 AP**（`actionPoints = 0`）並設定 `hadPlayerActionThisTurn = true`（Phase 1B.1 F03、DECISION_LOG Q18）。
- 手牌 > 6 → 進入 `DISCARD`，事件 `DISCARD_REQUIRED{count}`；回合尚未結束：不抽牌、不換手、不重置 HP 進展、不延長期限。
- 否則 → TURN_END。
- 放棄 AP **不是**使用 AP：不發 `AP_SPENT`，也沒有額外事件；只增加一次 `stateVersion`。UI 一律以最新 `GameState.turn.actionPoints` 顯示 AP（END_TURN 後為 0）。

```
ACTION (AP 2, hand 8) ──END_TURN──▶ DISCARD (AP 0, hand 8) ──SELECT_DISCARDS──▶ TURN_END ──▶ 對方 ACTION (AP 2)
```

### DISCARD（`SELECT_DISCARDS {cardInstanceIds}`）
- 只在 DISCARD 階段接受；必須剛好 `hand − 6` 張、彼此不同、都在自己手牌中，否則 `INVALID_DISCARD_SELECTION`。
- 此階段其他 Action（移動、攻擊、出牌、轉換、END_TURN）→ `INVALID_TURN_PHASE`；`SURRENDER` 仍可。
- DISCARD 狀態不變式（`validateGameState`）：`actionPoints === 0`、`hadPlayerActionThisTurn === true`、`activeSeat` 與回合奇偶一致、`handLimit < 手牌 ≤ handLimit + 每回合抽牌數`。
- 依指定順序入棄牌堆（`CARDS_DISCARDED{reason:'HAND_LIMIT'}`）→ TURN_END。

### TURN_END（`completeTurn`，內部）
1. AP 歸零。
2. **AFK**：本回合因超時結束且沒有任何成功的玩家行動 → `consecutiveAfkTimeouts + 1`；否則歸零。值改變時發 `AFK_COUNT_UPDATED`。
3. 和局計數（只在 AFK 未判負時更新，GAME_RULES §7.4 的單一更新點）：`noProgressTurnCount = hadProgressThisTurn ? 0 : +1`。
4. `TURN_ENDED{seat, turnNumber, endedBy, hadProgress, noProgressTurnCount}`。
5. 結果判定（優先序）：AFK 達 3 → 對手 `WIN/AFK` ＞ `noProgressTurnCount ≥ 20` → `DRAW_NO_PROGRESS` ＞ `turnNumber ≥ 60` → `DRAW_TURN_LIMIT`。
6. 沒有結果 → 對方 TURN_START（`turnNumber + 1`）。

斬首 / 攻陷本陣在行動當下就結算（每個原子效果之後），永遠早於 TURN_END，因此「勝利 ＞ AFK ＞ 和局」自然成立。結束時儲存的 turn 紀錄為該回合（AP 0、phase ACTION）。

## 3. 超時（`applyTimeout(state, rules, command)`，trusted）

```ts
interface TimeoutCommand { type: 'TIMEOUT'; matchId: string; turnNumber: number; seat: Seat }
```
- 由可信任的控制者（伺服器 / 模擬器）在 `serverTime ≥ deadline` 時發出。**Engine 不讀時鐘**；線上計時的正確性與安全性是 Phase 5 伺服器的責任，本階段沒有完成。
- `applyAction` 拒絕 `TIMEOUT`（`MALFORMED_ACTION`）：玩家無法讓自己或對手超時。
- 身分 `{matchId, turnNumber, seat}` 必須與目前回合完全相同，否則 `STALE_TIMEOUT` 且狀態不變；因此遲到或重複的計時器永遠不會結束較新的回合（同一指令第二次送出 = stale）。
- 對局已結束 → `GAME_FINISHED`。
- ACTION 與 DISCARD **共用同一個 30 秒期限**（GAME_RULES §5.3 只有一個 `turnDeadline`）；手牌 > 6 時自動棄掉最早取得的牌（`CARDS_DISCARDED{reason:'TIMEOUT_HAND_LIMIT'}`），不自動出牌或攻擊。
- 事件：`TURN_TIMED_OUT{afk}` → [`CARDS_DISCARDED`] → TURN_END 事件 → [下一回合事件 | `GAME_FINISHED`]。

## 4. AFK
- `hadPlayerActionThisTurn` 由任何**成功**的 `BASIC_MOVE`、`BASIC_ATTACK`、`PLAY_CARD`、`TACTICAL_CONVERSION`、`END_TURN`、`SELECT_DISCARDS` 設定。被拒絕的 Action 不算（不能中斷連續 AFK）。
- 玩家主動 END_TURN（含之後在 DISCARD 超時）不是 AFK。
- **語意**：`consecutiveAfkTimeouts` = 「已完成的己方回合」中連續 AFK Timeout 的次數。它只在 TURN_END 更新一次（GAME_RULES §7.3 的「有效行動 → 歸零」在該回合結束時生效）。因此回合進行中，即使已有有效行動，儲存值仍是上一個回合結束時的值；中途投降或立即獲勝時保留該值（< 3），與結果不矛盾（測試覆蓋）。
- 計數器範圍 0..2；只有 AFK 判負的輸家可以是 3，且獲勝方必須 < 3（`validateGameState` 檢查）。

## 5. 和局（hpOnly）
- 進展 = 本回合任一棋子實際損失 ≥ 1 HP（含擊殺）。護盾吸收、移動、出牌、轉換都不是進展。
- `noProgressTurnCount` 在 BATTLE 中 < 20；`DRAW_NO_PROGRESS` 時 = 20。
- `DRAW_TURN_LIMIT` 只在第 60 回合結束時成立，且此時 no-progress 規則不成立（兩者同時成立 → `DRAW_NO_PROGRESS`）。

## 6. 投降（`SURRENDER {type, seat}`）
- BATTLE 中**任何時刻**、任一方都可（含己方 / 對手回合、ACTION / DISCARD；DECISION_LOG Q19）。
- 結果：對手 `WIN/SURRENDER`；事件 `PLAYER_SURRENDERED` → `GAME_FINISHED`。
- 已結束 → `GAME_FINISHED`；DEPLOYMENT / REVEAL → `INVALID_PHASE`（佈陣中投降屬於 Phase 1C）。

## 7. 驅動程式與版本
- `applyAction(state, rules, input)`：parse → dispatch（`engine/resolve.ts`）→ 成功時附加 `GAME_FINISHED`（若本次轉移結束對局，永遠最後）→ `stateVersion + 1` → 完整複製後 deep-freeze（事件也複製後凍結，不會凍結呼叫端的物件）。
- `validateAction` 走**同一條** resolve 路徑，只是丟棄結果；因此驗證與執行不可能分歧。回傳型別改為 `{ok:true} | {ok:false, error}`（Phase 1A 的 `plan` 是內部細節，已移除）。
- 所有改變狀態的輸入（玩家 Action 與 TIMEOUT）共用前置檢查：`INVALID_STATE` → `STATE_VERSION_OVERFLOW`（`stateVersion ≥ MAX_SAFE_INTEGER` 時拒絕，因為 +1 會失去精度）。

## 8. 事件：內部權威事件 vs 玩家事件（Phase 1B.1 F05）
`applyAction` / `applyTimeout` / `createBattle` 回傳的是**內部權威事件**（含 CardInstance ID、抽到的牌、完整結算資料），給 Engine、Replay、伺服器稽核、模擬器與除錯使用，**不得直接送給玩家**。送給玩家的必須經過 `projectEventsForPlayer(events, viewerSeat)`（`src/game/view/event-projection.ts`）：

| 內部事件 | 持有者看到 | 對手 / 觀戰者看到 |
|---|---|---|
| `CARDS_DRAWN` | `CARDS_DRAWN{seat, cards}`（ID + 卡種） | `CARDS_DRAWN_COUNT{seat, count}`（只有張數，手牌數 UI 仍可更新） |
| `CARD_PLAYED` | 卡種 + mode + 自己的 `cardInstanceId` | 卡種 + mode，`cardInstanceId: null` |
| `CARDS_DISCARDED` | 卡種 + 自己的 ID | 卡種（棄牌堆公開，GAME_RULES §6.3），`cardInstanceIds: null` |
| `TACTICAL_CONVERTED` | 來源卡種 + 來源 ID | 來源卡種（來源卡進公開棄牌堆），`sourceCardInstanceId: null`；替換牌只出現在持有者的 `CARDS_DRAWN` |
| `DECK_INITIALIZED` / `DECK_SHUFFLED` | 張數（無順序） | 同左 |
| 其他（移動、攻擊、傷害、護盾、回合、AFK、投降、結束） | 公開 | 公開 |

- 投影是 **allowlist**：每個玩家事件逐欄建構，不 spread 內部事件；日後內部事件新增欄位不會自動外洩（測試鎖定）。
- `viewerSeat` 不是 0 或 1（`'SPECTATOR'`、2、`'0'`、`null`…）→ 觀戰者視角，沒有任何私密資料。
- 純函式、決定性、不修改輸入、輸出不與輸入共用物件。
- `rngState` 與 seed 不在任何事件中。
- `isPrivateEvent` **不是**資訊隔離機制（公開事件也帶有需要依觀看者過濾的欄位）；保留只為相容。
- 尚未完成：**GameState** 的玩家投影（隱藏對手手牌、雙方牌庫順序、`rngState`）屬於 Phase 1C 的 `projectPlayerState`。目前不得把完整 `GameState` 送給玩家。

## 9. Phase 1C 整合注意
1. 佈陣 / 亮陣完成後呼叫 `createBattle`；本陣 = 亮陣時主帥的位置。
2. `projectPlayerState(state, seat)`：移除對手 `hand` 內容（保留張數）、雙方 `deck` 內容與順序（保留張數）、雙方 `rngState`、對手所有 CardInstance ID；棄牌堆只給卡種。事件一律經 `projectEventsForPlayer`。
3. 模擬器 / AI 可使用內部 `enumerateLegalCardPlays`、`getExecutableMoves`、`getExecutableAttackTargets`；超時由模擬器以 `applyTimeout` 注入。
4. `testing/fixtures.ts` 的 `nextOwnTurnForTesting` 只保留給 Phase 1A 的舊測試；新測試使用 `END_TURN`。
