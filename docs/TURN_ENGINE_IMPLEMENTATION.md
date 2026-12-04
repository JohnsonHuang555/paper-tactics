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
- 手牌 > 6 → 進入 `DISCARD`，事件 `DISCARD_REQUIRED{count}`；回合尚未結束。
- 否則 → TURN_END。

### DISCARD（`SELECT_DISCARDS {cardInstanceIds}`）
- 只在 DISCARD 階段接受；必須剛好 `hand − 6` 張、彼此不同、都在自己手牌中，否則 `INVALID_DISCARD_SELECTION`。
- 此階段其他 Action（出牌、轉換、移動、END_TURN）→ `INVALID_TURN_PHASE`；`SURRENDER` 仍可。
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
- `hadPlayerActionThisTurn` 由任何**成功**的 `BASIC_MOVE`、`BASIC_ATTACK`、`PLAY_CARD`、`TACTICAL_CONVERSION`、`END_TURN`、`SELECT_DISCARDS` 設定。被拒絕的 Action 不算。
- 玩家主動 END_TURN（含之後在 DISCARD 超時）不是 AFK。
- 計數器範圍 0..2；只有 AFK 判負的輸家可以是 3（`validateGameState` 檢查）。

## 5. 和局（hpOnly）
- 進展 = 本回合任一棋子實際損失 ≥ 1 HP（含擊殺）。護盾吸收、移動、出牌、轉換都不是進展。
- `noProgressTurnCount` 在 BATTLE 中 < 20；`DRAW_NO_PROGRESS` 時 = 20。
- `DRAW_TURN_LIMIT` 只在第 60 回合結束時成立，且此時 no-progress 規則不成立（兩者同時成立 → `DRAW_NO_PROGRESS`）。

## 6. 投降（`SURRENDER {type, seat}`）
- BATTLE 中**任何時刻**都可（含對手回合、DISCARD 階段；GAME_RULES §7.3「任何時刻（含對手回合）」）。
- 結果：對手 `WIN/SURRENDER`；事件 `PLAYER_SURRENDERED` → `GAME_FINISHED`。
- 已結束 → `GAME_FINISHED`；DEPLOYMENT / REVEAL → `INVALID_PHASE`（佈陣中投降屬於 Phase 1C）。

## 7. 驅動程式與版本
- `applyAction(state, rules, input)`：parse → dispatch（`engine/resolve.ts`）→ 成功時附加 `GAME_FINISHED`（若本次轉移結束對局，永遠最後）→ `stateVersion + 1` → 完整複製後 deep-freeze（事件也複製後凍結，不會凍結呼叫端的物件）。
- `validateAction` 走**同一條** resolve 路徑，只是丟棄結果；因此驗證與執行不可能分歧。回傳型別改為 `{ok:true} | {ok:false, error}`（Phase 1A 的 `plan` 是內部細節，已移除）。
- 所有改變狀態的輸入（玩家 Action 與 TIMEOUT）共用前置檢查：`INVALID_STATE` → `STATE_VERSION_OVERFLOW`（`stateVersion ≥ MAX_SAFE_INTEGER` 時拒絕，因為 +1 會失去精度）。

## 8. 事件與私密資訊
| 事件 | 可見性 |
|---|---|
| `CARDS_DRAWN{seat, cards, visibility:'OWNER_ONLY'}` | **只給 seat 本人**（`isPrivateEvent` 回傳 true） |
| `DECK_INITIALIZED` / `DECK_SHUFFLED` | 公開（只含張數，不含順序） |
| `CARD_PLAYED` / `TACTICAL_CONVERTED` / `CARDS_DISCARDED` | 公開（打出 / 棄掉的牌本來就公開） |
| 其他 | 公開 |
`rngState` 與 seed 不在任何事件中。Phase 1C 的 `projectPlayerState` 與事件過濾必須依 `isPrivateEvent` 對另一席隱藏抽到的牌，並隱藏對手的手牌、雙方牌庫順序與 `rngState`。

## 9. Phase 1C 整合注意
1. 佈陣 / 亮陣完成後呼叫 `createBattle`；本陣 = 亮陣時主帥的位置。
2. `projectPlayerState(state, seat)`：移除對手 `hand` 內容（保留張數）、雙方 `deck` 順序（保留張數）、雙方 `rngState`。
3. 模擬器 / AI 可使用內部 `enumerateLegalCardPlays`、`getExecutableMoves`、`getExecutableAttackTargets`；超時由模擬器以 `applyTimeout` 注入。
4. `testing/fixtures.ts` 的 `nextOwnTurnForTesting` 只保留給 Phase 1A 的舊測試；新測試使用 `END_TURN`。
