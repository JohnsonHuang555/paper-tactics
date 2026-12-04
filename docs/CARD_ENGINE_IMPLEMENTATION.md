# Card Engine Implementation — Phase 1B

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md` §6、`CARD_CATALOG.md`）。本文件描述 `src/game/cards/` 與 `src/game/random/` 的實作。
> 回合流程（抽牌時機、手牌上限、超時、和局、AFK、投降）見 `TURN_ENGINE_IMPLEMENTATION.md`。

## 1. 模組

| 檔案 | 內容 | 公開？ |
|---|---|---|
| `random/prng.ts` | mulberry32 PRNG、`randomInt`（rejection sampling）、per-seat seed 衍生 | 否 |
| `random/shuffle.ts` | Fisher–Yates（回傳新陣列 + 新 RNG 狀態） | 否 |
| `domain/card.ts` | `CardInstance`、`PlayerState`、`CardMode` | 型別公開 |
| `cards/deck-manager.ts` | 建牌庫、洗牌、抽牌（含中途重洗）、棄牌、所有權、卡牌守恆檢查 | 否 |
| `cards/card-registry.ts` | 10 種卡的專屬 / 通用效果描述（只描述「做什麼」，數值一律來自 ruleset） | 否 |
| `cards/card-resolution.ts` | `PLAY_CARD` 參數嚴格解析 + 原子交易結算 | 否 |
| `cards/tactical-conversion.ts` | 戰術轉換 | 否 |
| `cards/legal-card-actions.ts` | 合法卡牌查詢、部分選擇 | 查詢公開 |
| `engine/atomic.ts` | 可信任的原子效果：移動 / 攻擊 / 護盾（不扣 AP） | 否 |

依賴方向：`random` 不依賴任何模組；`cards` 只依賴 `domain`/`config`/`board`/`movement`/`combat`/`random` 與 `engine/atomic`、`engine/eligibility`，**不得** import `engine/apply-action`、`engine/validate-action`、`engine/resolve`（architecture test 鎖定）。

## 2. Card Instance 與 PlayerState

```ts
interface CardInstance { readonly id: string; readonly definitionId: CardId }
interface PlayerState {
  readonly deck: readonly CardInstance[];        // index 0 = 牌頂
  readonly hand: readonly CardInstance[];        // 取得順序，index 0 = 最早取得
  readonly discardPile: readonly CardInstance[]; // index 0 = 最早棄的
  readonly consecutiveAfkTimeouts: number;
  readonly rngState: number;                     // uint32，秘密
}
```
- 每位玩家自己的 30 張牌（`GameState.players[seat]`）。id 格式 `s{seat}-{01..30}`，在**洗牌之後**依位置指派，因此 id 不洩漏卡種。
- 手牌陣列順序就是「取得順序」（GAME_RULES §5.3 的 `acquiredSeq`）：抽牌一律 append；超時自動棄牌取 index 0 起。不需要另存序號。
- 卡牌只在三個區域之間移動，Engine 沒有任何建立或銷毀卡牌的路徑；`validateGameState` 每次檢查：每席 30 張、各卡種張數 == ruleset、id 唯一、id 屬於該席。

## 3. PRNG

- 演算法：**mulberry32**（32-bit 狀態，所有 uint32 都是合法狀態）。輸出與參考實作逐位相同（測試鎖定 seed 1 的前 5 個值）。
- `randomInt(state, n)`：rejection sampling（`limit = 2^32 − 2^32 mod n`），無取模偏差。
- 雙席獨立串流：`deriveSeatRngState(matchSeed, seat) = fmix32(seed XOR 常數[seat])`；一方洗牌不會改變另一方的未來。
- RNG 狀態只存在 `PlayerState.rngState`，所有使用都回傳新狀態；沒有全域狀態、沒有 `Math.random`。
- **不是密碼學安全的 PRNG**。它只保證決定性與可重播；防止玩家預測牌序靠的是「seed 與 rngState 永遠不送到客戶端」（Phase 1C 的 `projectPlayerState`、Phase 5 的 secret table）。正式線上對局若需要抗預測，應由伺服器以安全亂數產生 seed。
- 與 TECHNICAL_SPEC 的差異：TECHNICAL_SPEC §3 建議 SplitMix64 / xoshiro128**；本實作改用 mulberry32，理由：單一 uint32 狀態易於驗證與序列化（JSON 安全），JS 實作不需 BigInt。介面相同（可序列化狀態 + 純函式），日後可替換。

## 4. 牌庫操作

| 操作 | 規則 |
|---|---|
| 建牌庫 | 依 ruleset 卡種順序展開 30 張 → Fisher–Yates → 指派 id |
| 抽牌 | 從牌頂（index 0）取出，append 到手牌 |
| 牌庫空 | 抽牌途中牌庫空 → 棄牌堆整疊洗成新牌庫 → 繼續抽。事件：`CARDS_DRAWN`（重洗前的牌）→ `DECK_SHUFFLED{reason:'RESHUFFLE'}` → `CARDS_DRAWN`（其餘） |
| 牌庫與棄牌堆皆空 | 少抽（v1.2 不可能發生：手牌最多 8 張，牌庫 + 棄牌堆至少 22 張） |
| 出牌 | `CARD_PLAYED` 當下卡牌從手牌移到棄牌堆（沒有「結算中」區域）；交易失敗則整個回滾 |
| 棄牌 | 依指定順序 append 到棄牌堆 |

## 5. 卡牌效果

| 卡 | 專屬（`EXCLUSIVE`） | 通用（`GENERIC`） | params |
|---|---|---|---|
| ASSAULT / HEAVY_STRIKE | 一枚己方棋子攻擊一次，CardBonus +1 / +2 | — | `{attackerId, targetId}` |
| PINCER | 兩枚不同己方棋子依序攻擊同一目標 | — | `{attackerIds:[a1,a2], targetId}` |
| MOBILIZE | 任一己方棋子 Normal Move | — | `{unitId, destination}` |
| MARCH | 1~2 枚不同步兵各 Basic（十字 1 格） | Normal Move | `{moves:[{unitId,destination}…]}` / `{unitId,destination}` |
| GALLOP | 一枚騎兵 Gallop（直線 ≤4） | Normal Move | `{unitId, destination}` |
| REPOSITION | 1~2 枚不同弓兵各八方向 1 格 | Normal Move | `{moves:[…]}` / `{unitId,destination}` |
| ARROW_VOLLEY | 1~2 枚不同弓兵各普通攻擊一次 | 戰術轉換（只能用 `TACTICAL_CONVERSION`） | `{attacks:[{attackerId,targetId}…]}` |
| CAVALRY_CHARGE | 一枚未移動也未攻擊的騎兵 Normal Move 後立即攻擊 | 戰術轉換 | `{unitId, destination, targetId \| null}` |
| FORTIFY | 一枚己方步兵 `shield = max(shield, 2)` | 任一枚**己方**棋子（含主帥）`max(shield, 1)` | `{unitId}` |

- params 依「卡種 + mode」選擇 schema，**欄位必須完全相符**；任何多餘欄位（`bonus`、`damage`、`apCost`、`shield`、`maxDistance`…）→ `INVALID_CARD_PARAMS`。外層（`type/seat/cardInstanceId/mode/params`）由 `parseAction` 檢查 → `MALFORMED_ACTION`。
- 所有數值（AP、加成、護盾值、移動距離、射程、相剋）都來自 ruleset 與 card-registry；玩家無法提供。
- 以 `PLAY_CARD` + `GENERIC` 使用萬箭齊發 / 鐵騎衝鋒 → `INVALID_CARD_MODE`（通用效果只能透過 `TACTICAL_CONVERSION`）。沒有通用效果的卡（破軍、重擊、夾擊、調兵）使用 `GENERIC` 同樣 `INVALID_CARD_MODE`。

### 5.1 規則釐清（非玩法變更，實作時採用的解讀，PR 中列出待確認）
1. **堅守陣地通用效果只能給己方棋子**。CARD_CATALOG 寫「任意一枚棋子（含主帥）」；給敵方護盾在規則上沒有意義且會讓護盾到期時間（持有者下一回合）變成對手控制的資源，因此解讀為「任意一枚己方棋子」。敵方 → `UNIT_NOT_OWNED`。
2. **鐵騎衝鋒終點為敵方本陣時，`targetId` 必須為 `null`**。Q3 規定「攻陷本陣不需目標」且攻陷後立即結束、不攻擊；若允許帶目標，宣告會包含一個永遠不結算的攻擊。規定為 `null` 讓每個合法衝鋒只有一種寫法（合法查詢的完整性因此可測）。帶目標 → `INVALID_CARD_PARAMS`；終點不是本陣卻沒有目標 → `CHARGE_TARGET_REQUIRED`。
3. **MARCH / REPOSITION 宣告時**檢查每個單位都存在、屬於己方、兵種正確、終點在棋盤內（即使前一步已攻陷本陣而跳過後一步）。這避免「勝利後的無效宣告」被接受。

## 6. 原子交易（`resolvePlayCard`）

驗證與執行是**同一條程式路徑**：

1. Context：`INVALID_STATE` → `STATE_VERSION_OVERFLOW` → `GAME_FINISHED` → `INVALID_PHASE` → `INVALID_TURN_PHASE` → `NOT_YOUR_TURN`
2. `CARD_NOT_IN_HAND`（只能從自己的手牌出牌；牌庫 / 棄牌 / 對手的卡都不行）
3. `INVALID_CARD_MODE` → `INVALID_CARD_PARAMS` → `INSUFFICIENT_AP`
4. 付費：卡牌移入棄牌堆、扣 AP（**只扣一次**）、`hadPlayerActionThisTurn = true`
5. 在工作副本上依宣告順序執行原子效果（`engine/atomic.ts`）；每一步看到的是上一步之後的盤面。

- 任一步非法 → 回傳錯誤，丟棄工作副本：卡牌、AP、RNG、行動次數、版本、事件全部不變（`applyAction` 回傳**原本的 state 物件**）。
- 某一步造成勝利 → 立即停止結算，卡牌與 AP 仍視為已消耗（合法的提前結束 ≠ 失敗）；`GAME_FINISHED` 是最後一個事件。
- 原子效果不重複扣 AP，但會消耗該棋子的移動 / 攻擊次數（例如萬箭齊發後該弓兵不能再 `BASIC_ATTACK`）。
- 夾擊 / 萬箭齊發：所有宣告的攻擊先在**宣告時盤面**上驗證；結算時若前一擊已移除後一擊的目標，後一擊取消且該攻擊者的攻擊次數**不**消耗（Q2）。
- 鐵騎衝鋒：移動 → 勝負檢查（攻陷即結束，不攻擊）→ 從新位置攻擊 → 勝負檢查。
- 護盾不是 HP 進展；只有實際 HP 損失（含擊殺）會設定 `hadProgressThisTurn`。

事件順序：`CARD_PLAYED` → `AP_SPENT` → 原子事件（宣告順序）→ [`GAME_FINISHED`]。

## 7. 戰術轉換（`TACTICAL_CONVERSION {type, seat, cardInstanceId}`）

驗證順序：context（必須 ACTION 階段、自己回合；AP 0 可）→ `CARD_NOT_IN_HAND` → `NOT_CONVERTIBLE` → `CONVERSION_ALREADY_USED` → `NO_CARD_TO_DRAW`。
執行：先把來源卡從手牌拿出（尚未入棄牌堆）→ 抽 1 張（牌庫空則重洗棄牌堆，此時一定不含來源卡）→ 來源卡入棄牌堆 → `tacticalConversionUsed = true`、`hadPlayerActionThisTurn = true`（不是 HP 進展）。
事件：[`DECK_SHUFFLED`] → `CARDS_DRAWN`（私密）→ `TACTICAL_CONVERTED`。

## 8. 合法卡牌查詢

| 函式 | 回傳 |
|---|---|
| `getPlayableCards(state, rules, seat)` | 手牌中至少有一種合法用法的卡（取得順序） |
| `getAvailableCardModes(state, rules, seat, cardId)` | `{mode, action: 'PLAY_CARD' \| 'TACTICAL_CONVERSION'}[]` |
| `getNextCardChoices(…, mode, prefix)` | 下一步可選的 `UNIT` / `CELL` / `TARGET` 與「目前前綴是否已是完整合法宣告」 |
| `getLegalCardTargets(…, prefix)` | 下一步可選的單位 / 目標 id（`null` = 衝鋒攻陷本陣不需目標） |
| `getLegalCardDestinations(…, prefix)` | 下一步可選的格子 |
| `validateCardAction(state, rules, input)` | 只接受卡牌 Action 的 `validateAction` |

- 實作：以**所有**己方 / 敵方單位 id × 所有棋盤格建構候選，再用與 `applyAction` 相同的交易程式碼逐一結算（只做一次 context 檢查）。因此：
  - **Soundness**：列出的每個宣告都通過 `validateAction`。
  - **Completeness**：任何通過 `validateAction` 的 `PLAY_CARD` 都會被列出。
  - 測試以**獨立的暴力 oracle**（含不存在的 id 與棋盤外座標）逐一比對 10 種卡 × 2 種 mode。
- 部分選擇：每種效果的 params 都線性化為選擇序列（例：衝鋒 = 單位 → 格子 → 目標；行軍 = 單位 → 格子 →〔單位 → 格子〕）。給定前綴後，下一步選項由完整合法集合推得，所以鐵騎衝鋒的目標一定是「從選定終點」可攻擊的敵人。
- 成本：暴力枚舉，代表性中盤（10 枚棋子、8 張手牌）`getPlayableCards` 約 14 ms（本機量測，early-exit 版本）。UI 可依 `stateVersion` 快取；AI / 模擬器可直接用內部 `enumerateLegalCardPlays`。

## 9. 錯誤碼（Phase 1B 新增）
`STATE_VERSION_OVERFLOW`、`CARD_NOT_IN_HAND`、`INVALID_CARD_MODE`、`INVALID_CARD_PARAMS`、`INVALID_CARD_TARGET`（兵種不符）、`DUPLICATE_UNIT`、`CHARGE_TARGET_REQUIRED`、`CONVERSION_ALREADY_USED`、`NOT_CONVERTIBLE`、`NO_CARD_TO_DRAW`、`INVALID_DISCARD_SELECTION`、`STALE_TIMEOUT`、`INVALID_SETUP`。
