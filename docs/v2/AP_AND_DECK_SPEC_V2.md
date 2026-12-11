# AP 與牌庫規格 V2（AP_AND_DECK_SPEC_V2）— Ruleset `v2.0`

> **狀態：V2-A 規格草案（2026-12-12）。** 標記：**【已批准】**、**【暫定】**、**【待決 OD-xx】**（見 [OPEN_DECISIONS_V2.md](OPEN_DECISIONS_V2.md)）。

## 1. 每位玩家保存的狀態

```ts
interface PlayerStateV2 {
  // AP【已批准】
  ownTurnNumber: number;          // 已開始的己方回合數；佈陣後為 0，第 1 個己方回合開始時變 1
  maxAP: number;                  // = min(ownTurnNumber, 10)
  currentAP: number;              // 本回合剩餘可用 AP（含背水一戰暫時 AP）
  lastStandUsedThisTurn: boolean;
  // 卡牌區域
  deck: CardInstance[];           // index 0 = 頂端
  hand: CardInstance[];           // 取得順序
  discardPile: CardInstance[];    // 公開
  resolving: CardInstance | null; // 正在結算的卡（只在一次結算交易內存在；持久狀態恆為 null）【暫定】
  choiceZone: CardInstance[];     // 偵察看到、尚未決定的牌（只在 CARD_CHOICE 存在）【暫定】
  // 其他（沿用 V1）
  consecutiveAfkTimeouts: number;
  rngState: number;               // mulberry32，各席獨立
}
```
`ownTurnNumber` 是每位玩家自己的計數，與全域 `turnNumber`（雙方合計，用於 60 回合上限、孤王截止回合）分開。

## 2. AP【已批准】

| 規則 | 說明 |
|---|---|
| 上限公式 | `maxAP = min(ownTurnNumber, 10)` |
| 第一個己方回合 | AP 1（先手、後手相同；不再使用 V1 的「全域第 1 回合特殊 AP」） |
| 回合開始 | `currentAP = maxAP` |
| 不累積 | TURN_END 時剩餘 AP 清零 |
| 永久上限 | 10 |
| 背水一戰 | `currentAP += 2`，可以超過 `maxAP`；不增加下回合 `maxAP`；每個己方回合限一次 |
| AP 為 0 | 不自動結束回合；仍可使用合法的 0 AP 卡牌 |

範例：先手 = 全域回合 1、3、5…，`ownTurnNumber` 1、2、3…；後手 = 全域回合 2、4、6…，`ownTurnNumber` 也是 1、2、3…。全域第 19 回合（先手第 10 個己方回合）先手首次達到 AP 10，後手在全域第 20 回合達到。

不變式（V2-B 測試）：`0 ≤ currentAP`；沒有用背水一戰時 `currentAP ≤ maxAP`；用了則 `currentAP ≤ maxAP + 2`；`maxAP = min(ownTurnNumber, 10)`；非 ACTION / CARD_CHOICE 的持久狀態中 `currentAP` 屬於下一個行動方。

## 3. 抽牌

### 3.1 時機【已批准】
1. **起始手牌**：雙方佈陣鎖定、亮陣完成（REVEAL_COMPLETE）後，雙方各抽 5 張（一個批次）。
2. **自然抽牌**：每個己方回合開始抽 1 張，**包含第一個己方回合**。因此先手第一回合有 6 張手牌。
3. **卡牌抽牌**：軍令 2、補給 3、整軍 k（各一個批次）。

### 3.2 抽牌批次演算法【已批准的規則 + 暫定的實作順序】
一次「抽 N 張有效卡牌」= 一個**批次**：
```
aside = []                                   # 本批次自動重抽棄置的牌（暫置區）
got = 0
while got < N:
  if deck 空:
    if discardPile 空: break                 # 無牌可抽，正常停止（§3.5）
    deck = shuffle(discardPile)；discardPile = []   # 用該席 RNG；aside 不參與
    emit DECK_SHUFFLED(RESHUFFLE)
  card = deck.pop_top()
  if 無效(card):                              # §4：所需己方兵種不存在
    aside.push(card)；emit CARD_AUTO_DISCARDED(card)   # 不計入 got
    continue
  got += 1
  if hand.length ≥ 8:
    discardPile.push(card)；emit CARD_BURNED(card)     # 滿手，直接棄置新牌【已批准】
  else:
    hand.push(card)；emit CARDS_DRAWN(card, OWNER_ONLY)
discardPile.push(...aside)                   # 批次結束才進棄牌堆【已批准：本批次自動重抽的卡牌不得立刻再次參與洗牌】
```
- 無效牌**不計入**抽牌數；滿手棄置的有效牌**計入**（那一抽已經發生）。【暫定，與已批准規則一致：先判斷有效性，再判斷手牌上限】
- 正在結算的卡牌在結算區，不在牌庫也不在棄牌堆，因此不可能在自己的抽牌效果中被抽回。【已批准】

### 3.3 無限重抽防護【已批准】
- 同一批次自動重抽棄置的牌進入 `aside`，直到批次結束才進棄牌堆；洗牌時 `aside` 不參與。
- 因此一個批次最多檢查 `deck + discardPile` 張牌：每張最多看一次，迴圈必定結束。
- 例：均衡牌組的「僅主帥」陣容（只剩主帥時）抽牌，牌庫與棄牌堆只剩無效牌 → 全部移到 `aside` 後停止，少抽。

### 3.4 手牌上限【已批准】
- 手牌上限 8，在**每次把牌放進手牌時**檢查；超過時棄置新牌（公開）。
- V1 的回合結束 DISCARD 階段與超時自動棄牌**移除**。
- 偵察：打出偵察時偵察已離開手牌（手牌 ≤ 7），選到的牌一定放得下。
- 整軍：先棄置 1~2 張再抽同樣張數，不會超過上限。

### 3.5 無有效卡牌【已批准：正常停止】
- 牌庫與棄牌堆都沒有有效卡時批次停止，實際抽到的張數少於 N；不是錯誤、不重試。
- 軍令 / 補給在可預見「一張都抽不到」時是否仍可使用：【待決 OD-08】（推薦：可以使用；UI 預覽顯示「可能抽不到牌」）。

### 3.6 卡牌實體守恆【已批准】
任何持久狀態：`deck + hand + discardPile + choiceZone = 牌組張數`（30）；交易內另加 `resolving` 與 `aside`。每個 `CardInstance.id` 恰好出現在一個區域。V2-B 以 property test 驗證。

## 4. 有效卡牌與自動重抽

### 4.1 定義【已批准】
- **無效卡牌** = 卡牌需要的己方兵種（CARD_CATALOG_V2 §1「需要兵種」欄）在抽牌當下**沒有任何一枚存活**。
- 判定依據：抽牌當下該席的存活棋子（起始手牌時 = 亮陣後的軍隊）。
- **只在抽到的那一刻檢查**。已在手中的牌後來變無效（例如最後一枚騎兵陣亡後手上的疾行）**不**免費替換，留在手中。【已批准】
- **不因以下原因重抽**：AP 不足、射程不足、暫時沒有合法目標、寒霜 / 迷霧造成暫時不能用。【已批准】
- 適用：起始手牌、自然抽牌、軍令、補給、整軍。【已批准】偵察的處理見 §6.3。

### 4.2 需要兵種一覽
| 需要 | 卡牌 |
|---|---|
| 步 | 行軍、橫掃千軍、堅守陣地 |
| 弓 | 轉陣、萬箭齊發、精準射擊 |
| 馬 | 疾行、鐵騎衝鋒 |
| 王 / 步 / 馬 任一 | 重擊（主帥存活時恆有效） |
| 無 | 其餘 26 種 |

是否把「至少兩枚己方棋子」（夾擊、換防）等數量條件納入：【待決 OD-02】（推薦：不納入，依已批准文字只看兵種）。

### 4.3 公開性
自動重抽棄置的牌進入公開棄牌堆。是否在事件中標示「因無效而棄置」：【待決 OD-03】（推薦：公開事件 `CARD_AUTO_DISCARDED`，對手看到卡種；這只透露已公開的盤面資訊與牌組內容）。

## 5. 牌庫

- 雙方使用相同的牌組定義（v2.0 = 預設均衡牌組，DEFAULT_DECKS_V2），各自以自己的 RNG stream 洗牌。【暫定，與 V1 相同】
- 卡牌實體 ID 在初始洗牌**之後**分配（不洩漏卡種），沿用 V1 `generateCardIds`。
- 牌庫耗盡 → 棄牌堆洗回牌庫（該席 RNG），`aside` 與結算區除外。【已批准】
- 牌組大小與每張卡的張數上限屬於牌組規則，V2.1 牌組編輯器前固定為預設牌組：【待決 OD-24】。

## 6. 選牌契約 CARD_CHOICE（偵察）

### 6.1 狀態
```ts
interface PendingCardChoice {
  choiceId: string;            // `${matchId}:${turnNumber}:${seq}`，決定性
  seat: Seat;
  source: 'SCOUT';
  sourceCardId: string;        // 偵察本身（已在棄牌堆）
  options: CardInstance[];     // = choiceZone，依牌庫原順序（頂端在前）
  selectable: string[];        // 可選的 card id（§6.3）
  pickCount: 1;
}
```
- 存在 `pendingChoice` 時，回合階段為 `CARD_CHOICE`；只接受該席的 `CHOOSE_CARD` 與任一方的 `SURRENDER`，其他行動回 `CHOICE_PENDING`。【已批准：玩家必須完成選擇才能繼續其他操作】
- `pendingChoice` 只存在於權威狀態；PlayerView 只給持有者 `options` 內容（§6.5）。

### 6.2 結算流程
```
PLAY_CARD(SCOUT) 驗證成功 → 扣 1 AP，偵察進結算區
  k = min(3, deck.length)
  若 k = 0 且棄牌堆非空 → 先洗棄牌堆成牌庫（偵察不在其中）再取【待決 OD-04】
  choiceZone = deck 頂端 k 張（從牌庫移出）
  偵察 → 棄牌堆（公開）
  若 k = 0 → 沒有選擇，直接結束（偵察照常消耗）
  否則 → pendingChoice，階段 = CARD_CHOICE
CHOOSE_CARD(choiceId, cardInstanceId) → 驗證（§6.6）
  選中的牌 → 手牌；其餘依原順序放到牌庫底部【已批准】
  pendingChoice = null，回到 ACTION
```
- 「牌庫底部」= `deck` 陣列尾端，依原本的上下順序（原較上面者在前）。
- 牌庫只有 1~2 張時只看 1~2 張；牌庫不足 3 張時是否先洗棄牌堆補足：【待決 OD-04】（推薦：**不**補足，只看牌庫現有的；牌庫為 0 才洗）。

### 6.3 有效性與偵察
偵察不是「抽牌」，而是「查看並選擇」。看到的無效牌如何處理：【待決 OD-05】。推薦：
- 無效牌照樣顯示，但**不可選**；未選的牌（含無效牌）全部依原順序回到牌庫底部，不自動棄置。
- 若 3 張全部無效 → `selectable` 為空：不進入 CARD_CHOICE，全部放回底部，偵察照常消耗（預覽會提示可能發生）。

### 6.4 取消、超時與決定性預設【待決 OD-06，以下為推薦】
- **取消**：不提供。偵察一旦結算，玩家已看到牌庫頂端的私有資訊，撤銷會造成資訊不一致；而且 AP 與卡牌在宣告時已消耗（§2.11）。
- **有限時**：與 ACTION 共用同一個回合期限（不延長、不另開倒數）。【已批准】期限到時：
  1. 自動選 `selectable` 中**最上面**（牌庫原順序最前）的一張；其餘依原順序到底部。
  2. 接著照常 TURN_END。
  此預設不使用 RNG，完全決定性。
- **不限時**：沒有期限，玩家自由選擇（可以一直停在 CARD_CHOICE）。【已批准】
- **投降**：CARD_CHOICE 期間可投降；對局結束，`choiceZone` 不再有意義（狀態仍守恆：保留在 choiceZone，或依推薦放回牌庫底部後結束）。
- **AFK**：打出偵察本身是有效玩家行動，因此超時不算 AFK Timeout。

### 6.5 資訊隔離【已批准】
- 持有者：PlayerView 提供 `pendingChoice.options`（卡種與 ID）與 `selectable`。
- 對手：只看到公開事件 `SCOUT_RESOLVED { seat, looked: k }` 與之後的 `CARD_CHOSEN { seat, returnedToBottom: k−1 }`；看不到卡種、看不到哪張被選、看不到牌庫順序。
- 其他牌庫位置不會因偵察洩漏（只移動頂端 k 張）。
- 觀戰 / 本機雙人換手遮罩：同 V1 規則，換手後只投影給當前持有者。

### 6.6 CHOOSE_CARD 驗證
- `pendingChoice` 存在、`seat` 相符、`choiceId` 相符（舊選擇或重送 → `STALE_CHOICE`）、`cardInstanceId ∈ selectable`。
- 被拒絕的選擇不改變狀態。

### 6.7 Replay【暫定】
- 偵察的 `PLAY_CARD` 與之後的 `CHOOSE_CARD` 各是一筆玩家 `ACTION` 紀錄；超時預設選擇屬於 `TIMEOUT` 系統指令的決定性結算，不另記選擇。
- `pendingChoice` 是 GameState 的一部分，因此 stateDigest 涵蓋它；重播時同樣的輸入序列必定得到同樣的選項（RNG 只在洗牌時使用）。
- 回放給玩家看的「公開回放」只包含 §6.5 的公開事件。

## 7. 回合開始與結束（AP / 牌庫部分）

```
TURN_START(seat):
  p.ownTurnNumber += 1
  p.maxAP = min(p.ownTurnNumber, 10)
  p.currentAP = p.maxAP
  p.lastStandUsedThisTurn = false
  清除 seat 棋子的護盾（STATUS_EFFECTS_V2）
  抽 1 張（§3.2，一個批次）
TURN_END(seat):
  p.currentAP = 0（含暫時 AP）
  清除 seat 的奮勇；解除作用於 seat 本回合的迷霧 / 寒霜
  AFK → 孤王倒數 → 和局 → 換手
```

## 8. 錯誤碼（V2-B 新增或改義）

| 代碼 | 意義 |
|---|---|
| `INSUFFICIENT_AP` | `currentAP < cost` |
| `LAST_STAND_ALREADY_USED` | 本回合已用背水一戰 |
| `CHOICE_PENDING` | 有待完成的選牌，只能 CHOOSE_CARD / SURRENDER |
| `NO_PENDING_CHOICE` | 沒有選牌卻送出 CHOOSE_CARD |
| `STALE_CHOICE` | `choiceId` 不符 |
| `CARD_NOT_SELECTABLE` | 選了不在 `selectable` 的牌 |
| `ACTION_NOT_IN_RULESET` | 在 v2.0 送出 V1 的 `BASIC_MOVE` / `BASIC_ATTACK` / `TACTICAL_CONVERSION` / `SELECT_DISCARDS` |
