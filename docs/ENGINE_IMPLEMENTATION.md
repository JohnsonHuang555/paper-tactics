# Engine Implementation — Phase 1A / 1B

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md`）。本文件描述 `src/game/` 的實作與邊界。
> Phase 1A = 決定性的核心規則引擎：棋盤、移動、阻擊、攻擊、傷害、護盾、移除、勝負、原子行動。
> Phase 1B = 卡牌系統（`CARD_ENGINE_IMPLEMENTATION.md`）與完整回合引擎（`TURN_ENGINE_IMPLEMENTATION.md`）：牌庫、決定性 PRNG、10 種卡、戰術轉換、回合生命週期、手牌上限、超時、AFK、和局、投降。
> **仍不含**：秘密佈陣、自動補足、`projectPlayerState`、replay、AI、模擬器、UI、線上（Phase 1C 以後）。

## 1. 模組架構

```
src/game/
├── index.ts                 公開 API（唯一對外出口）
├── domain/                  型別：Position、Unit、GameState/TurnState、GameAction、GameEvent、GameError、ActionResult
├── config/                  Ruleset 型別、deepFreeze、v1.2-baseline（唯一隨 Engine 發佈的 ruleset）、limits（由 ruleset 推導的上限）
├── board/                   座標驗證、鄰格、距離、直線路徑、occupancy（由 units 推導）
├── movement/                Movement Profile 解析、路徑規劃、合法移動、可執行移動、Zone of Control
├── combat/                  Attack Profile、威脅格 / 目標 / 可執行目標、傷害、護盾
├── random/                  (1B) mulberry32 PRNG、Fisher–Yates（純函式、可序列化狀態）
├── cards/                   (1B) deck-manager、card-registry、card-resolution（原子交易）、tactical-conversion、legal-card-actions
├── view/                    (1B.1) event-projection；(1C) player-view：projectPlayerState（allowlist）
├── deployment/              (1C) geometry、army（部分 / 完整驗證、枚舉）、presets、auto-complete（純函式）
├── match/                   (1C) match-engine（createMatch / applyMatchAction / applyMatchSystemCommand）、deployment-actions、match-validation、parse-match-input
├── replay/                  (1C) Replay schema v1：record / serialize / parse / replayGame
├── ai/                      (1C) agent-context：AI 資訊邊界（trusted host 產生觀察與合法行動）
├── turn/                    (1B) turn-manager：createBattle、TURN_START/END、END_TURN、SELECT_DISCARDS、TIMEOUT、SURRENDER、AFK / 和局
├── engine/                  parse-action、eligibility（共用前置驗證）、atomic（可信任原子效果）、basic-actions、resolve（dispatcher）、
│                            validate-action、apply-action（applyAction / applyTimeout / createBattle）、executable-actions、victory-resolver、state-validation
└── testing/fixtures.ts      測試專用：建立 BATTLE 狀態（含 canonical 牌庫）、模擬「對手跳過」的下一個己方回合（不對外輸出）
```

依賴方向：`domain` ← `config` ← `board` ← `movement` / `combat` ← `engine`(atomic/eligibility) ← `cards` / `turn` ← `engine`(resolve/apply/validate) ← `index`；`random` 不依賴任何模組。下層（domain/config/board/movement/combat/random）不得 import `engine`、`cards`、`turn` 或 `testing`；`cards` / `turn` 不得 import 公開驅動程式（apply/validate/resolve），且不得有循環依賴（`tests/game/regression/architecture.test.ts` 以靜態 import 圖檢查）。Engine 沒有任何 runtime dependency。

## 2. 純度與決定性
- 禁止：React、Zustand、Next.js、DOM、Browser API、Node.js API、資料庫、網路、`Math.random`、`Date.now`、`new Date`、`crypto.randomUUID`、可變全域狀態。
- 強制方式（三層）：
  1. `tsconfig.engine.json`：只用 `lib: ES2022`、`types: []` 編譯 `src/game`（沒有 DOM 或 Node 型別可用）。
  2. ESLint（`src/game/**`）：`no-restricted-globals`、`no-restricted-properties`、`no-restricted-imports`。
  3. 測試靜態掃描 `src/game/**/*.ts` 原始碼（`ruleset-and-api.test.ts`）。
- Ruleset 為 deep-frozen 常數；任何寫入會丟出 `TypeError`（已測試）。
- 所有清單查詢以 `(y, x)` 排序；事件順序固定。唯一的隨機來源是 Phase 1B 的 seeded PRNG：狀態存在 `GameState.players[seat].rngState`，相同 seed + 相同 Action 序列 → 相同狀態與事件（property test 以固定 seed 重播驗證）。

## 3. Domain Model

```ts
interface Unit { id; owner: Seat; type: UnitType; position: Position; hp; maxHp; shield }   // 只存活棋子
interface TurnState {
  activeSeat; turnNumber; phase: TurnPhase; actionPoints;
  movedUnitIds: readonly string[]; attackedUnitIds: readonly string[];   // 每回合使用紀錄的唯一來源
  hadProgressThisTurn: boolean;                                          // hpOnly
}
interface GameState {
  matchId; rulesetVersion; stateVersion; phase: GamePhase; turn: TurnState;
  units: readonly Unit[];                    // 唯一的棋盤資料（無第二份 board 陣列）
  bases: readonly [Position, Position];      // 固定本陣，index = seat
  result: GameResult | null;
}
```
- 移動 / 攻擊紀錄**只**存在 `TurnState`，Unit 上沒有對應欄位，避免兩份狀態不同步。
- 死亡棋子直接從 `units` 移除，並同時從 `movedUnitIds` / `attackedUnitIds` 清除。
- GameState 不含任何 UI 資訊（選取、hover、動畫、modal）。
- `GameResult` 定義了所有規則中的原因（`KING_KILLED`、`BASE_CAPTURED`、`SURRENDER`、`AFK`、`DRAW_*`），但 Phase 1A **只會產生** `KING_KILLED` 與 `BASE_CAPTURED`。

### 與 TECHNICAL_SPEC 的差異（Phase 1A 的調整）
| TECHNICAL_SPEC | Phase 1A | 原因 |
|---|---|---|
| `PlayerTurnState.actionPoints` 在每位玩家下 | `GameState.turn.actionPoints`（只有 active seat） | 只有行動方有 AP；Phase 1B 加入 `PlayerState` 時再放入每位玩家的 `tacticalConversionUsed` 等欄位 |
| `unitFlags: Record<id, {moved, attacked}>` | `movedUnitIds` / `attackedUnitIds` 排序陣列 | 序列化決定性、易於比對 |
| 錯誤碼清單 | 新增 `MALFORMED_ACTION`、`INVALID_STATE`、`DESTINATION_OCCUPIED`、`INVALID_MOVE_MODE` | 嚴格輸入驗證；區分「終點被佔」與「路徑被擋」 |
| Unit 無 `maxHp` | 有 `maxHp` | Phase 1A 需求；`validateGameState` 檢查 `maxHp` = ruleset HP |

## 4. Public API（`src/game/index.ts`）

| 類別 | 函式 |
|---|---|
| Ruleset | `V1_2_BASELINE`、`DEFAULT_RULESET` |
| Board | `isInsideBoard`、`isSamePosition`、`getUnitAt`、`getUnitById`、`isOccupied`、`getOrthogonalNeighbors`、`getDiagonalNeighbors`、`getEightDirectionNeighbors`、`manhattanDistance`、`chebyshevDistance`、`getStraightLinePath`、`comparePositions` |
| Movement（幾何查詢） | `resolveMovementProfile`、`getMovementPath`、`validateMovementPath`、`getLegalMoves`、`getZoneOfControlCells`、`isInEnemyZoneOfControl`、`getFirstZoneOfControlStop` |
| Combat（幾何查詢 / 預覽） | `getAttackProfile`、`getThreatenedCells`、`isTargetInAttackRange`、`getLegalAttackTargets`、`getCounterBonus`、`calculateDamage` |
| Engine | `parseAction`、`validateAction`、`applyAction`、`getExecutableMoves`、`getExecutableAttackTargets`、`resolveVictory`、`validateGameState` |
| Cards（1B，查詢） | `getPlayableCards`、`getAvailableCardModes`、`getNextCardChoices`、`getLegalCardTargets`、`getLegalCardDestinations`、`validateCardAction`、`isPrivateEvent` |
| Trusted（1B，只給伺服器 / 模擬器） | `createBattle`（持有秘密 seed）、`applyTimeout`（期限由伺服器判定） |

**刻意不公開**（測試 `public API boundary` 鎖定）：`getTurnActionPointLimit` / `getUnitShieldLimit` / `validateArmyLimits`（`config/limits.ts`）、`checkActionContext` / `checkUnitEligibility`（`engine/eligibility.ts`）、`computeDamage`（任意卡牌加成）、`resolveDamage`（直接改 HP）、`grantShield`（直接設定護盾）、`planMovement`（任意 profile）、`createBattleState` / `nextOwnTurnForTesting`（建立狀態、重置回合）、`deepFreeze`。沒有任何公開方式可以增加 AP、重置行動次數或強制移動。

Phase 1B 追加的「刻意不公開」：`atomicMove` / `atomicAttack` / `atomicShield`（不扣 AP 的效果）、`drawCards` / `discardCards` / `createDeck` / `shuffleDeck` / `reshuffleDiscardPile`（任意抽牌、換手牌、洗牌）、`startTurn` / `completeTurn`（任意重置回合、補 AP）、`resolvePlayCard*`、`enumerateLegalCardPlays`（內部，AI/模擬器用）、`nextUint32` / `randomInt` / `deriveSeatRngState` / `shuffle`（任意 RNG 結果）。測試鎖定這份清單。

### 結果型別
```ts
type ActionResult =
  | { ok: true;  state: GameState; events: readonly GameEvent[] }
  | { ok: false; error: GameError; state: GameState /* 原物件 */; events: readonly [] };
```

## 5. Action Validation Order

Phase 1A 的公開 Action 為 `BASIC_MOVE {type, seat, unitId, destination}` 與 `BASIC_ATTACK {type, seat, unitId, targetId}`；Phase 1B 追加 `PLAY_CARD`、`TACTICAL_CONVERSION`、`END_TURN`、`SELECT_DISCARDS`、`SURRENDER`（驗證順序見 CARD / TURN 文件）。`TIMEOUT` 不是玩家 Action（`applyAction` 回傳 `MALFORMED_ACTION`），只能經由 trusted `applyTimeout`。`parseAction` 要求**欄位完全相符**：任何多餘欄位（`damage`、`cardBonus`、`counterBonus`、`targetHp`、`remainingHp`、`movementProfile`、`maxDistance`、`mode`…）→ `MALFORMED_ACTION`。

| 順序 | 檢查 | 錯誤碼 |
|---:|---|---|
| 0 | 格式 / 狀態不變式 / 版本可遞增 | `MALFORMED_ACTION` / `INVALID_STATE` / `STATE_VERSION_OVERFLOW` |
| 1 | 對局未結束 | `GAME_FINISHED` |
| 2 | Game Phase = BATTLE | `INVALID_PHASE` |
| 3 | Turn Phase = ACTION | `INVALID_TURN_PHASE` |
| 4 | seat = activeSeat | `NOT_YOUR_TURN` |
| 5 | 棋子存在 | `UNIT_NOT_FOUND` |
| 6 | 棋子屬於該 seat | `UNIT_NOT_OWNED` |
| 7 | AP 足夠（各 1） | `INSUFFICIENT_AP` |
| 8 | 本回合尚未移動 / 攻擊 | `ALREADY_MOVED` / `ALREADY_ATTACKED` |
| 9 | 目標：座標合法 / 非自己 / 存在 / 非友軍 | `INVALID_POSITION` / `INVALID_TARGET` / `TARGET_NOT_FOUND` / `FRIENDLY_TARGET` |
| 10 | 路徑 / 射程 | `ILLEGAL_DESTINATION` / `DESTINATION_OCCUPIED` / `PATH_BLOCKED` / `ZOC_VIOLATION` / `TARGET_OUT_OF_RANGE` |

已結束的對局（phase `FINISHED`）回傳 `GAME_FINISHED` 而不是一般的 `INVALID_PHASE`，因此第 1、2 步的順序與需求文件相反；這是刻意的，讓錯誤碼更明確。

## 6. Movement Strategy

| 兵種 | BASIC / NORMAL | 內部專用 profile |
|---|---|---|
| 王 | `KING_STEP`：八方向 1 | — |
| 步 | `ORTHOGONAL_STEP`：十字 1 | — |
| 弓 | `DIAGONAL_STEP`：斜向 1 | `REPOSITION`：八方向 1 |
| 馬 | BASIC `CAVALRY_LINE_1`；NORMAL `CAVALRY_LINE_3` | `GALLOP`：`CAVALRY_LINE_4` |

- `MovementProfile` 是 ruleset 內的**內部規則資料**，玩家無法提交。`BASIC_MOVE` 永遠使用該兵種的 BASIC profile。NORMAL / REPOSITION / GALLOP 只能經由查詢函式（`getLegalMoves(…, mode)`）使用，直到 Phase 1B 卡牌授權。
- `planMovement`：座標合法 → 非原地 → 為直線（或單步）→ 方向符合 profile → 距離 ≤ 上限 → 逐格：有棋子（終點：`DESTINATION_OCCUPIED`；中途：`PATH_BLOCKED`），非終點的第一個阻擊格 → `ZOC_VIOLATION`。
- **Geometric / Tactical**（`getLegalMoves`）只看棋盤；**Executable**（`getExecutableMoves`）再加上 phase、回合、所有權、AP、移動次數。

## 7. Zone of Control
- 阻擊格 = **存活**敵方步兵的十字鄰格（由 `state.units` 即時計算，沒有快取，因此步兵被移除的同一個行動之後立即消失）。
- 只對 `zoneOfControlApplies` 的 profile 生效（騎兵所有模式）；起點不檢查；進入的第一個阻擊格即為唯一可停的最遠格；終點恰為阻擊格時事件標記 `stoppedByZoneOfControl: true`；終點是敵方本陣時照常攻陷。

## 8. Attack Strategy
| 兵種 | Profile |
|---|---|
| 王 | `CHEBYSHEV` 1 |
| 步 / 馬 | `MANHATTAN` 1 |
| 弓 | `MANHATTAN` 2~3（含斜角相鄰，無視阻擋，無 LoS） |

- **Threatened Cells**：幾何範圍（含空格）。**Attack Targets**：範圍內敵方棋子。**Executable Attack Targets**：再加上 phase、回合、所有權、AP、攻擊次數。

## 9. Damage & Shield
```
rawDamage      = baseDamage + counterBonus + cardBonus      // BASIC_ATTACK 的 cardBonus 恆為 0
absorbedDamage = min(shield, rawDamage)
hpLoss         = min(hp, rawDamage − absorbedDamage)         // overkill 不計入
remainingHp    = hp − hpLoss ≥ 0；remainingShield ≥ 0；killed = remainingHp == 0
```
- 非整數或負數輸入丟出 `RangeError`（不會產生 NaN / Infinity）。
- `hadProgressThisTurn` 只在 `hpLoss ≥ 1` 時設為 true；完全被護盾吸收不算。
- 護盾的授權、到期與清除屬於 Phase 1B；本階段只有吸收、扣除與內部 `grantShield`（max，不疊加）。

## 10. Event Ordering
| 行動 | 事件 |
|---|---|
| BASIC_MOVE | `AP_SPENT` → `UNIT_MOVED`（from / to / path / stoppedByZoneOfControl）→ [`GAME_FINISHED`] |
| BASIC_ATTACK | `AP_SPENT` → `UNIT_ATTACKED` → `DAMAGE_RESOLVED`（完整傷害拆解）→ [`UNIT_REMOVED`] → [`GAME_FINISHED`] |
| PLAY_CARD（1B） | `CARD_PLAYED` → `AP_SPENT` → 原子事件（宣告順序；`SHIELD_GRANTED` 等）→ [`GAME_FINISHED`] |
| TACTICAL_CONVERSION（1B） | [`DECK_SHUFFLED`] → `CARDS_DRAWN`（私密）→ `TACTICAL_CONVERTED` |
| END_TURN（1B） | `DISCARD_REQUIRED` ‖ [`AFK_COUNT_UPDATED`] → `TURN_ENDED` → (`TURN_STARTED` → `SHIELD_EXPIRED`* → [`DECK_SHUFFLED`] `CARDS_DRAWN`) ‖ `GAME_FINISHED` |
| SELECT_DISCARDS（1B） | `CARDS_DISCARDED` → 同 END_TURN 的回合結束事件 |
| TIMEOUT（1B，trusted） | `TURN_TIMED_OUT` → [`CARDS_DISCARDED`] → 回合結束事件 |
| SURRENDER（1B） | `PLAYER_SURRENDERED` → `GAME_FINISHED` |

`GAME_FINISHED` 若存在必為最後一個事件。UI 不得自行計算傷害或勝負，只讀事件。

## 11. Victory Resolution
`resolveVictory(state, actingSeat)` 在每個原子行動後執行，先檢查行動方：
- 對方沒有存活的王 → `KING_KILLED`。
- 行動方有棋子站在對方**固定**本陣 → `BASE_CAPTURED`（只有合法移動的終點能讓棋子站在那裡；有守軍時不可移入；擊殺守軍不算；經過不算）。
勝負成立 → `phase = FINISHED`、`result` 設定；之後任何 Action → `GAME_FINISHED`。

## 12. State Version
每個成功的公開 Action（以及 trusted TIMEOUT）`stateVersion + 1`（不論產生幾個事件）；`stateVersion ≥ Number.MAX_SAFE_INTEGER` 時拒絕（`STATE_VERSION_OVERFLOW`），查詢回傳空結果；失敗的 Action 回傳**原本的 state 物件**，版本不變、無事件。成功結果是全新的 deep-frozen 物件（先完整複製再凍結，因此不會凍結或修改呼叫端傳入的物件）。

## 12A. GameState Runtime Invariants（Phase 1A.1）

`validateGameState(state, rules)` 的輸入契約：**已具備 GameState 結構**的物件（由本 Engine 或受信任的 loader 產生）。它在執行期檢查所有欄位的**值**（不依賴 TypeScript 型別），但不是任意 `unknown` JSON 的 schema 驗證器；未來的 replay / DB loader 必須先驗證結構。它從不修改或 clamp 輸入，只回傳問題清單。

| 類別 | 規則（全部由 ruleset 推導，不 hard-code） |
|---|---|
| 列舉 | `phase` ∈ 4 種 GamePhase；`turn.phase` ∈ 4 種 TurnPhase；`activeSeat`、`owner`、`winner` ∈ {0,1}；`result.kind` ∈ {WIN, DRAW}；reason 屬於對應列舉；`hadProgressThisTurn` 為 boolean |
| 數值 | `stateVersion` 為非負 safe integer；`turnNumber` 為 ≥1 safe integer；`hp` 為 1..ruleset HP 的 safe integer，`maxHp` = ruleset HP；位置為棋盤內整數 |
| **AP（F01）** | `0 ≤ actionPoints ≤ getTurnActionPointLimit(rules, turnNumber)`；全域 `turnNumber === 1` 為 `firstTurnActionPoints`（1），其餘為 `actionPoints`（2）。後手第一次行動是 turn 2，享有正常 2 AP。拒絕 NaN、Infinity、小數、負數 |
| **護盾（F02）** | `0 ≤ shield ≤ getUnitShieldLimit(rules, type)`：步兵 = max(專屬, 通用) = 2，其他 = 通用 = 1 |
| **軍隊（F03）** | 每個 seat 的存活棋子經 `validateArmyLimits`：總數 ≤ `army.maxUnits`（7）、王 ≤ `army.kingCount`、各兵種 ≤ `maxCount`、成本 ≤ `army.budget`（20）。不要求滿編、不要求用完預算、不要求每種兵、不要求留在佈陣區；只有主帥也合法 |
| 主帥 | `BATTLE` 時每方恰好 1 王；`FINISHED` 允許合法的主帥死亡結果 |
| 棋盤 | id 唯一、無重疊、本陣在主帥列、每回合紀錄只指向 active seat 的存活棋子 |
| 結果一致性 | 未結束：無 result、沒有棋子站在敵方本陣；結束：必有 result。`KING_KILLED`：敗方無王、勝方有王。`BASE_CAPTURED`：勝方有棋子在敵方本陣、雙方王都在。`SURRENDER` / `AFK` / `DRAW_*` 在 Phase 1A 沒有 resolver，只檢查結構，不會被任何程式碼產生 |
| DEPLOYMENT / REVEAL | 只套用上述通用檢查；完整佈陣狀態模型留待 Phase 1C |

`grantShield(rules, unit, value)`（內部）現在需要 ruleset，超過該兵種上限即丟出 `RangeError`，避免 Phase 1B 的卡牌錯誤產生非法狀態。

## 12B. Executable Query 契約與共用資格驗證（Phase 1A.1）

| 層級 | 函式 | 考慮 |
|---|---|---|
| Geometric / Tactical | `getLegalMoves`、`getMovementPath`、`getThreatenedCells`、`getLegalAttackTargets` | 只看棋盤、兵種、路徑、阻擊、射程；不要求輪到該玩家、不要求 AP、不驗證整個狀態。可用於 UI 威脅範圍、AI 評估、簡化棋盤分析、Python 交叉驗證 |
| Executable | `getExecutableMoves`、`getExecutableAttackTargets`（`engine/executable-actions.ts`） | 另外考慮：完整 GameState 合法性、Game Phase、Result、Turn Phase、Active Seat、所有權、AP、行動次數 |

**契約**（`executable-consistency.test.ts` 以窮舉驗證）：
- **Soundness**：每個結果轉成 BASIC action 後一定通過 `validateAction`。
- **Completeness**：對合法 Battle State，每個通過 `validateAction` 的 BASIC action 都在結果中。
- 非法 GameState 或資格不符 → 回傳 `[]`（公開型別不變）；詳細原因用 `validateGameState` / `validateAction` 取得。

**共用資格驗證**（`engine/eligibility.ts`，內部）：
- `checkActionContext(state, rules, seat)`：`INVALID_STATE` → `GAME_FINISHED` → `INVALID_PHASE` → `INVALID_TURN_PHASE` → `NOT_YOUR_TURN`。**每次呼叫只執行一次完整 GameState 驗證。**
- `checkUnitEligibility(state, rules, seat, unitId, kind)`：`UNIT_NOT_FOUND` → `UNIT_NOT_OWNED` → `INSUFFICIENT_AP` → `ALREADY_MOVED` / `ALREADY_ATTACKED`。
- `validateAction` 與兩個 executable query 都呼叫這兩個函式，再各自使用同一個 movement / attack primitive（`planMovement` + BASIC profile、`getLegalAttackTargets`）。驗證順序與錯誤碼與 Phase 1A 相同。
- 依賴：`engine/executable-actions` → `engine/eligibility` → `engine/state-validation` → `config/limits`；`movement` / `combat` 不再依賴 engine，沒有循環。

**效能**（實測，非估計）：本沙箱 Node 22.23.5，RICH 測試盤面（13 枚棋子），每個己方棋子輪流呼叫 `getExecutableMoves` + `getExecutableAttackTargets`，20,000 次 × 3 輪：
| 版本 | 每組（moves + targets）平均 |
|---|---:|
| Phase 1A（`21006cf`，不驗證整體狀態） | 11.6 / 18.3 / 17.2 µs |
| Phase 1A.1（每個 query 驗證一次） | 35.5 / 28.4 / 30.4 µs |
增加的時間來自每個 query 一次的完整狀態驗證（每組兩次）；格子 / 目標迴圈內沒有重複驗證。若 Phase 1C 的 AI 需要更高吞吐量，可提供「一次驗證、多次查詢」的內部 API，但不提供跳過驗證的入口。

## 12C. Result Invariant Matrix（Phase 1B.1 F04）
`validateGameState` 對每種終局原因檢查**快照不變式**（`engine/state-validation.ts` 的 `validateResult`，註解內有完整表格）：

| 原因 | 主帥 | 敵方本陣被佔 | 儲存的回合階段 | 其他 |
|---|---|---|---|---|
| KING_KILLED | 勝方存活、敗方不存在 | 無 | ACTION | 勝方 = activeSeat |
| BASE_CAPTURED | 雙方存活 | 只有勝方佔領 | ACTION | 勝方 = activeSeat |
| SURRENDER | 雙方存活 | 無 | ACTION / DISCARD | 勝方可為任一席（可在對手回合投降） |
| AFK | 雙方存活 | 無 | ACTION | 敗方 = activeSeat、敗方計數 = 3、勝方 < 3 |
| DRAW_NO_PROGRESS | 雙方存活 | 無 | ACTION | 無進展計數 = 20 |
| DRAW_TURN_LIMIT | 雙方存活 | 無 | ACTION | turnNumber = 60、無進展計數 < 20 |

所有原因共通：只有 AFK 敗方的計數可以達到門檻；無進展計數只有 `DRAW_NO_PROGRESS` 可以等於門檻；無進展計數 ≤ **已完成**的回合數（回合進行中 = `turnNumber − 1`；AFK / DRAW 於 TURN_END 結束 = `turnNumber`）；`kind` 與 `reason` 必須相符；winner 必須是 0 或 1。
第 60 回合中的斬首、攻陷、投降、以及第 60 回合 AFK 都是合法終局（不因 turnNumber = 60 而被視為和局）。

**三種不變式的區分**
- *Snapshot invariants*：只看單一 GameState 即可判斷（上表、卡牌守恆、手牌上限、DISCARD AP = 0…）。由 `validateGameState` 檢查，**本階段完成**。
- *Transition invariants*：一次轉移前後的關係（版本 +1、失敗不改變任何東西、`GAME_FINISHED` 最後、AFK / 和局判定順序）。由 Engine 實作保證並以測試（含固定 seed 的隨機序列）驗證，**本階段完成**。
- *Replay invariants*：完整歷史的因果（誰投降、哪個 Action 擊殺主帥）。**無法**只從最終 GameState 證明，需要 Replay Loader 重播 Action 序列；留待後續階段。

## 13. 測試方式
```bash
npm ci
npm run format:check && npm run lint && npm run typecheck
npm run test            # 單元 + 回歸 + 交叉驗證
npm run test:coverage   # 門檻：lines/statements/functions 90%、branches 85%
```
| 檔案 | 內容 |
|---|---|
| `tests/game/board/board.test.ts` | 角 / 邊 / 中央、越界、NaN、Infinity、小數、重疊、重複 id、距離、直線路徑、狀態不變式 |
| `tests/game/movement/movement.test.ts` | 四兵種移動、profile、排序、geometric vs executable、偽造 Gallop |
| `tests/game/movement/zone-of-control.test.ts` | 阻擊回歸清單（無 / 單一 / 重疊 / 起點 / 連續 / 己方 / 非騎兵 / 步兵死亡 / 本陣） |
| `tests/game/movement/exhaustive.test.ts` | 49 起點 × 7 profile 對照 Python；單一阻擋物（所有同線組合）；單一敵方步兵（49×48 組） |
| `tests/game/combat/attack.test.ts` | 49 起點 × 4 兵種威脅格對照 Python；目標與可執行目標 |
| `tests/game/combat/damage.test.ts` | 16 組傷害矩陣（手寫規格 + Python）、+1/+2、護盾、overkill、clamp、非法數值 |
| `tests/game/engine/actions.test.ts` | 驗證順序與每個錯誤碼、偽造欄位、AP、行動次數、版本、進展旗標 |
| `tests/game/engine/victory-and-events.test.ts` | 斬首、攻陷本陣各情境、事件順序與內容 |
| `tests/game/regression/ruleset-and-api.test.ts` | TS ruleset == Python snapshot、凍結、公開 API 清單、純度掃描 |
| `tests/game/regression/determinism-and-witnesses.test.ts` | 決定性、不可變性、Python witness 重播 |
| `tests/game/engine/state-invariants.test.ts` | F01 首回合 AP、F02 護盾上限、F03 軍隊上限、列舉 / 數值 / 結果一致性、helper 使用自訂 ruleset |
| `tests/game/engine/executable-consistency.test.ts` | F04：7 個情境 × 雙方 seat × 每枚棋子，executable 結果 == `validateAction` 窮舉結果；非法狀態與不符資格回傳 `[]` |
| `tests/game/regression/architecture.test.ts` | 靜態 import 圖：無循環、分層方向正確 |
| `tests/game/random/prng-and-deck.test.ts`（1B） | mulberry32 參考值、uint32、rejection sampling 均勻性、shuffle、建牌庫 / 抽牌 / 重洗 / 棄牌 / 守恆檢查 |
| `tests/game/cards/card-effects.test.ts`（1B） | 10 種卡 × 專屬 / 通用效果、錯誤碼、驗證順序 |
| `tests/game/cards/transaction-and-conversion.test.ts`（1B） | 原子交易回滾、AP 只扣一次、提前勝利、不可變性；戰術轉換全部邊界 |
| `tests/game/cards/legal-queries.test.ts`（1B） | 合法卡牌查詢 vs 獨立暴力 oracle（soundness + completeness）、部分選擇 |
| `tests/game/turn/turn-lifecycle.test.ts`（1B） | createBattle、回合生命週期、手牌上限 / DISCARD、護盾到期、TIMEOUT（stale / 自動棄牌 / AFK）、和局、投降、版本溢位 |
| `tests/game/engine/state-invariants-1b.test.ts`（1B） | Phase 1B 不變式逐條反例 |
| `tests/game/engine/parse-action-1b.test.ts`（1B） | 新 Action 的嚴格解析（拒絕注入欄位） |
| `tests/game/regression/complete-matches.test.ts`（1B） | 8 個完整對局回歸 + 6 個固定 seed 的隨機合法序列（每步檢查不變式、重播一致） |
| `tests/game/engine/input-hardening.test.ts`（1B.1） | F01：稀疏陣列、`undefined` / `null` / 錯誤型別 / 未知欄位、PINCER 與 SELECT_DISCARDS，全部不拋例外且零副作用 |
| `tests/game/cards/legal-queries-hardening.test.ts`（1B.1） | F02：16 種非法狀態及非法 seat / 卡牌 / mode 下所有查詢回傳空、前綴驗證、`null` vs `"null"`、衝鋒、多步移動、每張卡的選擇樹走訪 |
| `tests/game/turn/discard-ap.test.ts`（1B.1） | F03：END_TURN 後 DISCARD AP = 0、DISCARD 拒絕戰鬥操作、超時、投降；AFK 計數語意 |
| `tests/game/engine/result-matrix.test.ts`（1B.1） | F04：14 個合法終局、29 個矛盾終局、無進展計數快照不變式 |
| `tests/game/view/card-identity-and-privacy.test.ts`（1B.1） | F05：不透明 ID、決定性、version 1 卡種順序相容、碰撞處理、事件投影隱私 |
| `tests/game/regression/hardening-scenarios.test.ts`（1B.1） | 情境 A–E 端到端回歸 |

## 16. Phase 1B.1 Hardening 摘要
- **F01**：`domain/input.ts` 提供不拋例外的 runtime 守衛（plain record、精確欄位、稠密陣列）；所有公開 Action 解析器改用它（詳見 CARD_ENGINE_IMPLEMENTATION §10）。
- **F02**：合法卡牌查詢先做一次 `checkActionContext` 才讀取玩家資料；`validateGameState` 對缺席位、非陣列牌區、空洞 / `null` 卡牌也不再拋例外；typed choice key（CARD_ENGINE_IMPLEMENTATION §8.1）。
- **F03**：END_TURN 放棄 AP；DISCARD 狀態 AP 必須為 0（TURN_ENGINE_IMPLEMENTATION §2）。
- **F04**：Result Invariant Matrix 與無進展計數快照不變式（§12C）。
- **F05**：不透明 CardInstance ID（`ENGINE_RANDOM_VERSION = 2`，`GameState.engineRandomVersion`）與 `projectEventsForPlayer`（CARD_ENGINE_IMPLEMENTATION §11、TURN_ENGINE_IMPLEMENTATION §8）。
- 公開 API 新增：`projectEventsForPlayer`、型別 `PlayerEvent` / `ViewerSeat`。`GameState` 新增 `engineRandomVersion`。

## 17. Phase 1C 摘要
- 完整對局生命週期：`MatchState`（DEPLOYMENT / REVEAL / BATTLE / FINISHED），見 DEPLOYMENT_ENGINE_IMPLEMENTATION.md。Phase 1A / 1B 的 `GameState` 與 API 不變；`createBattle` 內部新增延續版本的 `createBattleAtVersion`（不公開）。
- 玩家資料唯一出口：`projectPlayerState` / `projectEventsForPlayer`（PLAYER_STATE_PROJECTION.md）。事件投影改為 fail-closed：未知事件型別丟棄。
- Replay：REPLAY_SPEC.md。
- `validateGameState` 追加（1B.1 P2-A）：AFK / DRAW 終局 AP 必須為 0、AFK 不得有玩家行動、AFK 計數 ≤ 已完成己方回合數（先手 = ⌈完成回合 / 2⌉、後手 = ⌊完成回合 / 2⌋；回合中途結束的結果不計入當前回合）。
- 分層（architecture test）：`deployment` 屬於下層（不得 import engine / cards / turn / view / match / replay / ai）；`view` 只依賴 domain / config；`match` 不 import replay / ai；`replay` 不 import ai。

## 18. Phase 1C.1 摘要
- `eligibility.ts` 拆出 `checkTurnContext`（`checkActionContext` 去掉整體驗證的便宜部分）；`executable-actions.ts` 新增 `executableMovesInContext` / `executableAttackTargetsInContext`；`legal-card-actions.ts` 新增 `legalCardPlaysInContext`。公開 API 的行為不變（仍先完整驗證），新函式**不公開**，只供 trusted query host（`AI_INTEGRATION_SPEC.md`）在同一狀態驗證一次後使用。
- `validateMatchState(input: unknown)`：結構層 + 領域層，對 JSON 相容輸入永不丟例外；REVEAL 整體棋子集合驗證（DEPLOYMENT_ENGINE_IMPLEMENTATION.md §10）。`validateGameState` 不變（仍以「已具 GameState 形狀」為輸入契約；MatchState 結構層負責 battle 的形狀）。
- `createAgentContext` 回傳 result union；新增錯誤碼 `INVALID_SEAT`。
- Replay：`ReplayLimits`、`DEFAULT_REPLAY_LIMITS`、錯誤碼 `REPLAY_LIMIT_EXCEEDED`（REPLAY_SPEC.md §8）。
- 規則、數值、`ENGINE_RANDOM_VERSION`、`ENGINE_VERSION` 皆不變。

## 19. Phase 1D.1 摘要
- 新增 AI 策略引擎（`src/game/ai/`，見 AI_STRATEGY_SPEC / AI_EVALUATION_SPEC / AI_SEARCH_SPEC）。Engine 規則、數值、`ENGINE_RANDOM_VERSION = 2`、`ENGINE_VERSION = 'phase-1c'` 皆不變。
- 內部拆分（不公開，API 測試鎖定）：`resolveBasicActionInContext`（`basic-actions.ts`）、`enumerateBattleActions`（`agent-context.ts`）。公開 `resolveBasicAction` / `createAgentContext` 行為不變。
- P2-01：`presetIssues`、`hypotheticalUnits`；`checkPreset` 驗證完整預設陣型；空白佈陣在固定均衡陣不合法的實驗 Ruleset 下走一般補足演算法；`placementsForComposition`。
- P2-02：`recordStep` 的 `limits` 參數。
- `BattleView.turn` 新增兩個公開布林值（PLAYER_STATE_PROJECTION §8）。
