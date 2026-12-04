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
- 每位玩家自己的 30 張牌（`GameState.players[seat]`）。CardInstance ID 的生成方式見 §11（Phase 1B.1 起為不透明 ID）。
- 手牌陣列順序就是「取得順序」（GAME_RULES §5.3 的 `acquiredSeq`）：抽牌一律 append；超時自動棄牌取 index 0 起。不需要另存序號。
- 卡牌只在三個區域之間移動，Engine 沒有任何建立或銷毀卡牌的路徑；`validateGameState` 每次檢查：每席 30 張、各卡種張數 == ruleset、id 唯一、id 屬於該席。

## 3. PRNG

- 演算法：**mulberry32**（32-bit 狀態，所有 uint32 都是合法狀態）。輸出與參考實作逐位相同（測試鎖定 seed 1 的前 5 個值）。
- `randomInt(state, n)`：rejection sampling（`limit = 2^32 − 2^32 mod n`），無取模偏差。
- 雙席獨立串流：`deriveSeatRngState(matchSeed, seat) = fmix32(seed XOR 常數[seat])`；一方洗牌不會改變另一方的未來。
- RNG 狀態只存在 `PlayerState.rngState`，所有使用都回傳新狀態；沒有全域狀態、沒有 `Math.random`。
- 每席另有一條**卡牌 ID 串流**（`deriveSeatCardIdRngState`，不同 salt），只在建牌庫時用來產生 ID，與洗牌串流完全分離（§11）。
- **不是密碼學安全的 PRNG**，也不是防作弊機制。它只保證決定性與可重播；32-bit seed 可被暴力搜尋，因此正式線上競技**不能**只靠隱藏 seed（Phase 5 必要工作見 TECHNICAL_SPEC §9.1）。目前防止玩家預測牌序靠的是「seed 與 rngState 永遠不送到客戶端」，而完整的玩家狀態投影（`projectPlayerState`）尚未實作（Phase 1C）。
- `ENGINE_RANDOM_VERSION`（目前 2）標示所有決定性亂數契約（PRNG、串流衍生、洗牌、卡牌 ID 方案）；存在 `GameState.engineRandomVersion`，`validateGameState` 要求等於目前版本。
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

### 5.1 已確認的規則（DECISION_LOG Q16、Q17，Phase 1B.1 確認）
1. **堅守陣地通用效果只能給己方存活棋子**（Q16，CARD_CATALOG 已同步）。敵方 → `UNIT_NOT_OWNED`；不存在 → `UNIT_NOT_FOUND`。
2. **鐵騎衝鋒終點為敵方本陣時，`targetId` 必須為 `null`**（Q17）：不攻擊、立即獲勝、正常消耗卡牌與 1 AP。帶目標 → `INVALID_CARD_PARAMS`；終點不是本陣卻沒有目標 → `CHARGE_TARGET_REQUIRED`。每個合法衝鋒因此只有一種寫法（合法查詢的完整性可測）。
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
| `getNextCardChoices(…, mode, prefix)` | `{choices, canFinish}`：下一步可選的 `UNIT` / `CELL` / `TARGET` 與「目前前綴是否已是完整合法宣告」 |
| `getLegalCardTargets(…, prefix)` | 下一步可選的單位 / 目標 id（`null` = 衝鋒攻陷本陣不需目標） |
| `getLegalCardDestinations(…, prefix)` | 下一步可選的格子（(y, x) 排序） |
| `validateCardAction(state, rules, input)` | 只接受卡牌 Action 的 `validateAction` |
| 內部：`enumerateLegalCardPlays` / `hasLegalCardPlay` | 完整合法宣告清單 / 是否存在（AI、模擬器） |

### 8.1 Legal Card Query Contract（Phase 1B.1 F02）
- **先驗證、再讀取**：每個查詢一開始就執行與 `applyAction` 相同的 `checkActionContext`（完整 `validateGameState`、版本、階段、回合階段、行動方），**每個查詢只做一次**；通過之後才讀取 `state.players[seat]`。seat 不是 0/1、card id 不是字串、mode 不合法也直接回傳空結果。
- 無法查詢時：陣列 → `[]`；布林 → `false`；部分選擇 → `{ choices: [], canFinish: false }`。不拋例外（即使 `players` 長度錯誤、缺席位、手牌有空洞或 `null`）。
- 驗證後以內部 `CardQuery` context 結算候選（`resolvePlayCardInContext`），不為每個候選重新驗證完整狀態；沒有公開的 skipValidation 參數。
- **Soundness / Completeness**：列出的每個宣告都通過 `validateAction`；任何通過 `validateAction` 的 `PLAY_CARD` 都會被列出。測試以**獨立的暴力 oracle**（含不存在的 id 與棋盤外座標）逐一比對 10 種卡 × 2 種 mode。
- **部分選擇**：每種效果的 params 線性化為選擇序列（衝鋒 = 單位 → 格子 → 目標；行軍 = 單位 → 格子 →〔單位 → 格子〕）。下一步選項由完整合法集合推得，因此：每個被提供的選項都能完成（沒有死路）、每個合法宣告的每個前綴都可達、非法 / 過長 / 格式錯誤 / 種類不相容的前綴回傳 `{[], false}`。
- **穩定排序、無重複**：`UNIT`（依 id）< `CELL`（依 (y, x)）< `TARGET`（`null` 在前，再依 id）。
- **Choice key**：以 JSON tuple（`["TARGET", null]` vs `["TARGET", "null"]`）比較，`null` 與字串 `"null"` 永不混淆。
- **低風險預先過濾**（不改變結果集合）：卡牌所需兵種、已移動 / 已攻擊（依效果）、AP 不足直接回傳空、找到第一個合法宣告即停止（`hasLegalCardPlay`）。

### 8.2 Benchmark（`npm run bench`，`tests/bench/legal-card-queries.perf.ts`）
環境：Node v22.23.5，Linux 雲端工作區，2 vCPU Intel Xeon @ 2.10GHz。場景：中盤 10 枚棋子、8 張手牌、2 AP。每項 3 次暖身後量測 30 次（n=30），單位 ms。

| 查詢 | 1B.1 前 mean / median | 1B.1 後 mean / median |
|---|---|---|
| `getPlayableCards` | 7.25 / 5.18 | 2.44 / 1.95 |
| `enumerateLegalCardPlays` PINCER | 0.73 / 0.70 | 0.93 / 0.75 |
| `enumerateLegalCardPlays` MARCH | 4.91 / 4.73 | 2.29 / 2.07 |
| `enumerateLegalCardPlays` ARROW_VOLLEY | 2.40 / 2.38 | 0.42 / 0.39 |
| `enumerateLegalCardPlays` CAVALRY_CHARGE | 4.49 / 4.23 | 1.91 / 1.72 |
| `enumerateLegalCardPlays` MOBILIZE | 0.84 / 0.81 | 0.83 / 0.90 |
| `enumerateLegalCardPlays` REPOSITION | 11.04 / 10.92 | 3.26 / 2.65 |
| `getNextCardChoices` CAVALRY_CHARGE [unit, cell] | 3.86 / 3.66 | 2.78 / 2.68 |

雲端共享機器上的單次量測有雜訊（PINCER 的差異在雜訊範圍內）；僅供量級參考。完整效能最佳化留待 Phase 1D。

## 9. 錯誤碼（Phase 1B 新增）
`STATE_VERSION_OVERFLOW`、`CARD_NOT_IN_HAND`、`INVALID_CARD_MODE`、`INVALID_CARD_PARAMS`、`INVALID_CARD_TARGET`（兵種不符）、`DUPLICATE_UNIT`、`CHARGE_TARGET_REQUIRED`、`CONVERSION_ALREADY_USED`、`NOT_CONVERTIBLE`、`NO_CARD_TO_DRAW`、`INVALID_DISCARD_SELECTION`、`STALE_TIMEOUT`、`INVALID_SETUP`。

## 10. Runtime Input Validation（Phase 1B.1 F01）
公開的玩家 Action 輸入型別是 `unknown`。所有守衛集中在 `domain/input.ts`：
- **物件**：plain record（prototype 為 `Object.prototype` 或 `null`）；只看 own enumerable string keys，且必須**剛好**等於 schema；有 symbol key 即拒絕。class instance、Date、陣列都不是 record。
- **陣列**：必須是真正的**稠密**陣列：以索引迴圈逐項檢查 `Object.hasOwn(arr, i)`，空洞、`undefined`、`null`、錯誤型別、巢狀格式錯誤、未知欄位都使整個輸入被拒。刻意**不用** `map` / `some` / `every` / `filter` 解析輸入（它們會略過空洞）。
- 適用範圍：`MARCH` / `REPOSITION` 的 `moves`、`ARROW_VOLLEY` 的 `attacks`、`PINCER` 的 `attackerIds`、`SELECT_DISCARDS` 的 `cardInstanceIds`（長度上限 64，實際張數由規則檢查）、所有座標物件。
- 錯誤碼契約不變：外層形狀 → `MALFORMED_ACTION`；卡牌 params → `INVALID_CARD_PARAMS`；`SELECT_DISCARDS` 的重複 / 非手牌 id → `INVALID_DISCARD_SELECTION`。
- 不在 `applyAction` 外層加 try/catch：解析器本身對 JSON-like 輸入保證不拋例外。
- **不支援**（資料契約外）：Proxy、會執行程式的 getter。伺服器在進入 Engine 前應只傳入 `JSON.parse` 產生的資料。
- 回歸（以舊程式碼實測）：修正前 `input-hardening.test.ts` 有 9 個案例失敗 — MARCH `new Array(1)`、ARROW_VOLLEY 稀疏、「前合法後空洞」、「前空洞後合法」4 例在結算中拋出 `TypeError`；REPOSITION `new Array(2)` 回傳錯誤的 `DUPLICATE_UNIT`；symbol key 與 class instance params 被接受；SELECT_DISCARDS 稀疏陣列回傳 `INVALID_DISCARD_SELECTION` 而非格式錯誤；`Date` 等非 plain 物件通過外層解析。修正後全部回傳正確錯誤碼、原 state reference、零副作用。

## 11. CardInstance Identity（Phase 1B.1 F05，`ENGINE_RANDOM_VERSION = 2`）
- ID 格式：`s{seat}-` + 8 位十六進位（例 `s0-9f3a01c2`）。Seat prefix 不敏感，保證雙席 ID 不相交。
- 生成：每席獨立的**卡牌 ID 串流**（`deriveSeatCardIdRngState(seed, seat)`）連續抽 uint32；與洗牌用的牌庫串流分離，因此 ID **不編碼**卡種、初始牌庫位置、洗牌後位置或抽牌順序。
- 流程：先把隨機 ID 依 ruleset 卡種順序附到 30 張牌上（ID 的**值**是隨機的，順序不帶資訊），再用牌庫串流洗牌（與 version 1 相同的 Fisher–Yates）。
- 碰撞：若抽到已用過的值就抽下一個（決定性）；測試以人工重複序列驗證。
- ID 在洗牌、重洗、抽牌、棄牌過程中**永不改變**；卡牌守恆、所有權、唯一性由 `validateGameState` 檢查。
- 不使用 `Math.random`、`Date.now`、`crypto.randomUUID`、全域計數器。
- **相容性**：version 1（PR #3 @4bbd369）以洗牌後位置指派 `s{seat}-01..30`。version 2 的牌庫串流與洗牌演算法不變，所以**相同 seed 的卡種順序與 version 1 完全相同**（測試鎖定），只有 ID 不同。Replay 尚未推出，version 1 的狀態會因 `engineRandomVersion` 不符而被 `validateGameState` 拒絕，不會被誤用。
- 測試 fixture（`testing/fixtures.ts`）預設使用可讀的 `s{seat}-01..30`（**只限測試**，會洩漏卡種）；隱私測試使用 `opaqueIds: true` 走真正的生成器。
- 這**不是**防作弊機制：持有 seed 的人可以重算全部 ID。

