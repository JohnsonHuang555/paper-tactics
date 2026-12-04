# Engine Implementation — Phase 1A

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md`）。本文件描述 `src/game/` 的實作與邊界。
> Phase 1A = 決定性的核心規則引擎：棋盤、移動、阻擊、攻擊、傷害、護盾、移除、勝負、原子行動。**不含**卡牌、抽牌、完整回合、佈陣、AI、線上。

## 1. 模組架構

```
src/game/
├── index.ts                 公開 API（唯一對外出口）
├── domain/                  型別：Position、Unit、GameState/TurnState、GameAction、GameEvent、GameError、ActionResult
├── config/                  Ruleset 型別、deepFreeze、v1.2-baseline（唯一隨 Engine 發佈的 ruleset）、limits（由 ruleset 推導的上限）
├── board/                   座標驗證、鄰格、距離、直線路徑、occupancy（由 units 推導）
├── movement/                Movement Profile 解析、路徑規劃、合法移動、可執行移動、Zone of Control
├── combat/                  Attack Profile、威脅格 / 目標 / 可執行目標、傷害、護盾
├── engine/                  eligibility（共用資格驗證）、validateAction、applyAction、executable-actions、resolveVictory、validateGameState
└── testing/fixtures.ts      測試專用：建立 BATTLE 狀態、模擬「對手跳過」的下一個己方回合（不對外輸出）
```

依賴方向：`domain` ← `config` ← `board` ← `movement` / `combat` ← `engine` ← `index`。下層不得 import `engine` 或 `testing`，且不得有循環依賴（`tests/game/regression/architecture.test.ts` 以靜態 import 圖檢查）。Engine 沒有任何 runtime dependency。

## 2. 純度與決定性
- 禁止：React、Zustand、Next.js、DOM、Browser API、Node.js API、資料庫、網路、`Math.random`、`Date.now`、`new Date`、`crypto.randomUUID`、可變全域狀態。
- 強制方式（三層）：
  1. `tsconfig.engine.json`：只用 `lib: ES2022`、`types: []` 編譯 `src/game`（沒有 DOM 或 Node 型別可用）。
  2. ESLint（`src/game/**`）：`no-restricted-globals`、`no-restricted-properties`、`no-restricted-imports`。
  3. 測試靜態掃描 `src/game/**/*.ts` 原始碼（`ruleset-and-api.test.ts`）。
- Ruleset 為 deep-frozen 常數；任何寫入會丟出 `TypeError`（已測試）。
- 所有清單查詢以 `(y, x)` 排序；事件順序固定；無任何隨機來源。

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

**刻意不公開**（測試 `public API boundary` 鎖定）：`getTurnActionPointLimit` / `getUnitShieldLimit` / `validateArmyLimits`（`config/limits.ts`）、`checkActionContext` / `checkUnitEligibility`（`engine/eligibility.ts`）、`computeDamage`（任意卡牌加成）、`resolveDamage`（直接改 HP）、`grantShield`（直接設定護盾）、`planMovement`（任意 profile）、`createBattleState` / `nextOwnTurnForTesting`（建立狀態、重置回合）、`deepFreeze`。沒有任何公開方式可以增加 AP、重置行動次數或強制移動。

### 結果型別
```ts
type ActionResult =
  | { ok: true;  state: GameState; events: readonly GameEvent[] }
  | { ok: false; error: GameError; state: GameState /* 原物件 */; events: readonly [] };
```

## 5. Action Validation Order

公開 Action 只有 `BASIC_MOVE {type, seat, unitId, destination}` 與 `BASIC_ATTACK {type, seat, unitId, targetId}`。`parseAction` 要求**欄位完全相符**：任何多餘欄位（`damage`、`cardBonus`、`counterBonus`、`targetHp`、`remainingHp`、`movementProfile`、`maxDistance`、`mode`…）→ `MALFORMED_ACTION`。

| 順序 | 檢查 | 錯誤碼 |
|---:|---|---|
| 0 | 格式 / 狀態不變式 | `MALFORMED_ACTION` / `INVALID_STATE` |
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

`GAME_FINISHED` 若存在必為最後一個事件。UI 不得自行計算傷害或勝負，只讀事件。

## 11. Victory Resolution
`resolveVictory(state, actingSeat)` 在每個原子行動後執行，先檢查行動方：
- 對方沒有存活的王 → `KING_KILLED`。
- 行動方有棋子站在對方**固定**本陣 → `BASE_CAPTURED`（只有合法移動的終點能讓棋子站在那裡；有守軍時不可移入；擊殺守軍不算；經過不算）。
勝負成立 → `phase = FINISHED`、`result` 設定；之後任何 Action → `GAME_FINISHED`。

## 12. State Version
每個成功的公開 Action `stateVersion + 1`（不論產生幾個事件）；失敗的 Action 回傳**原本的 state 物件**，版本不變、無事件。成功結果是全新的 deep-frozen 物件（先完整複製再凍結，因此不會凍結或修改呼叫端傳入的物件）。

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

### 與 Phase 0 Python 模型的交叉驗證
- `scripts/analysis/export_fixtures.py` 從 Python 參考實作匯出 `fixtures/`（ruleset snapshot、移動、攻擊、傷害矩陣、no-card witness）；analysis-ci 驗證重新匯出的結果與提交的版本相同。
- TS 測試的預期值來自 Python fixtures、手寫規格表或測試內獨立 oracle，不由被測函式產生。
- Witness：Python relaxed-model（防守方不行動、只用 BASIC 行動）找到的最早勝利序列，在 TS Engine 中逐步重播；兩個模型都判定為合法且在相同回合勝利。這只驗證**規則一致性**，不代表完整實戰。
- 結果：未發現差異。Python 模型沒有攻擊方主帥，重播時在第 0 列加一個不干擾的主帥；這是模型差異，不是規則差異。

## 14. 本階段尚未實作
卡牌（`PLAY_CARD`、卡牌授權的 NORMAL / REPOSITION / GALLOP 移動、+1/+2 加成、夾擊、萬箭齊發、鐵騎衝鋒、堅守陣地）、抽牌 / 棄牌 / 手牌上限、戰術轉換、完整回合生命週期（TURN_START / DISCARD / TURN_END、換手、護盾到期）、和局計數與判定、AFK、投降、秘密佈陣與自動補足、AI、模擬器、UI、Supabase、線上。

## 15. Phase 1B 整合方式
1. 新增 `PlayerState`（手牌、牌庫、棄牌、`tacticalConversionUsed`、`consecutiveAfkTimeouts`）與注入式 RNG（seed → 可序列化狀態）。
2. 新增 Action：`PLAY_CARD`（含 mode 與參數）、`TACTICAL_CONVERSION`、`END_TURN`、`SELECT_DISCARDS`、`TIMEOUT`（由伺服器發出）。`parseAction` 依 type 擴充嚴格 schema。
3. 卡牌效果由 Engine 內部授權：例如調兵 → `planMovement(…, rules.units[t].movement.normal)`；破軍 → `computeDamage(…, 1)`。這些內部函式仍不對外輸出。
4. 多原子行動卡牌：每個原子行動後呼叫 `resolveVictory`；勝負成立即丟棄剩餘效果（與目前單一行動相同的機制）。
5. 回合生命週期：TURN_START 清除到期護盾、以 `getTurnActionPointLimit(rules, turnNumber)` 重設 AP 與每回合紀錄；TURN_END 依 `hadProgressThisTurn` 更新和局計數、AFK 判定。
7. 卡牌給予護盾一律經 `grantShield(rules, …)`；新的狀態欄位（手牌、牌庫、PlayerState）必須同步加入 `validateGameState`，並讓 `checkActionContext` / `checkUnitEligibility` 成為卡牌 Action 的共用前置驗證，避免 executable query 與 validator 再次分歧。
8. `SURRENDER` / `AFK` / `DRAW_*` 的 resolver 實作時，在 `validateResult` 補上對應的一致性檢查。
6. 取代 `testing/fixtures.ts` 中的 `nextOwnTurnForTesting`；測試改用正式回合流程。
