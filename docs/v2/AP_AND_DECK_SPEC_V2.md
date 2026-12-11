# AP 與牌庫規格 V2（AP_AND_DECK_SPEC_V2）— Ruleset `v2.0`

> **狀態：V2-A 規格草案（2026-12-12；V2-A.1、V2-A.2 修正同日）。** 標記：**【已批准】**、**【暫定】**、**【待決 OD-xx】**（見 [OPEN_DECISIONS_V2.md](OPEN_DECISIONS_V2.md)）。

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
  // 抽牌批次隔離區（只在一次抽牌批次內存在；持久狀態恆為空）見 §3.2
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

### 3.2 抽牌批次演算法（V2-A.1 F02：統一批次隔離）
一次「抽 N 張有效卡牌」= 一個**批次**。以下四種卡牌在本批次內**不參與洗牌、不會被檢查或抽到**：

| 卡牌 | 所在位置 | 何時進入棄牌堆 |
|---|---|---|
| 1. 整軍**主動棄置**的手牌 | 批次隔離區 `isolated`（批次開始前放入，宣告順序） | 批次結束時（第 1 段） |
| 2. **所需己方兵種不存在**而自動棄置的牌 | 批次隔離區（檢查順序） | 批次結束時（第 2 段） |
| 3. **手牌已滿**而燒掉的有效牌 | 批次隔離區（檢查順序，與 2 交錯） | 批次結束時（第 2 段） |
| 4. 正在結算的**來源卡**（軍令、補給、整軍本身） | **結算區**（`resolving`，獨立於批次隔離區） | 卡牌效果完成後，最後（第 3 段） |

V2-A.2（F08）：來源卡**不在**批次隔離區內；它從宣告成功起就在結算區，效果完成（含抽牌批次結束）之後才單獨進入棄牌堆，因此一定排在所有隔離牌之後。

```
draw_batch(seat, N, preIsolated):            # preIsolated = [整軍棄置的牌…]（依宣告順序）
  isolated = [...preIsolated]                # 來源卡不在這裡：它在結算區，最後才進棄牌堆
  got = 0
  reshuffled = false
  while got < N:
    if deck 空:
      if discardPile 空 or reshuffled: break # 無牌可抽 → 正常停止（§3.5）
      deck = shuffle(discardPile, seat RNG)；discardPile = []；reshuffled = true
      emit DECK_SHUFFLED(RESHUFFLE, size)
    card = deck.pop_top()                    # 每張實例在本批次只被檢查一次
    if 無效(card):                            # §4
      isolated.push(card)；emit CARD_AUTO_DISCARDED(card)      # 不計入 got
      continue
    got += 1                                 # 滿手燒掉的有效牌也計入抽牌次數【已批准】
    if hand.length ≥ 8:
      isolated.push(card)；emit CARD_BURNED(card)
    else:
      hand.push(card)；emit CARDS_DRAWN(card, OWNER_ONLY)
  discardPile.push(...isolated)              # 批次結束：依進入隔離區的順序
  return got
# 卡牌效果完成後（結算交易的最後一步）：discardPile.push(sourceCard)
```

**進入棄牌堆的正式順序**：
1. 整軍主動棄置的牌，依宣告順序；
2. 自動重抽與滿手燒牌，依檢查順序（兩者交錯）；
3. 來源卡最後進入棄牌堆（獨立於批次隔離區，在效果完成後）。
自然抽牌與起始手牌沒有來源卡，也沒有預先隔離的牌，只有第 2 段。

```
resolve_draw_card(seat, card, N, regroupDiscards = []):   # 軍令 N=2、補給 N=3、整軍 N=|discards|
  hand.remove(card)；resolving = card                      # 結算區
  for d in regroupDiscards: hand.remove(d)                  # 整軍：宣告順序；emit CARDS_DISCARDED（公開）
  draw_batch(seat, N, preIsolated = regroupDiscards)        # 第 1、2 段在批次結束時進棄牌堆
  discardPile.push(resolving)；resolving = null             # 第 3 段：來源卡最後
```

**每張實例最多檢查一次**：洗牌只會使用「批次開始前已在棄牌堆」的牌；本批次檢查過的牌不是進了手牌，就是進了隔離區，兩者都不會回到牌庫。因此一個批次最多洗牌一次（`reshuffled` 旗標只是把這個性質寫明），最多檢查 `deck + discardPile`（批次開始時）張。

**測試（V2-B，Python 紙面模型已先實作同一演算法，`scripts/analysis/tests/test_v2_paper_math.py`）**：
| 情境 | 預期 |
|---|---|
| 手牌 7、抽 3、牌庫只有 2 張有效牌（其餘無效） | 第 1 張進手（8 張）、第 2 張燒掉並計數、無效牌隔離；共抽到 2；守恆 |
| 手牌已滿、牌庫耗盡 | 洗棄牌堆一次；有效牌全部燒掉並計數；不會第二次洗牌 |
| 無效牌與燒牌混合 | 每張只檢查一次；隔離順序 = 檢查順序 |
| 棄牌堆全部無效 | 洗牌後全部隔離；抽到 0；正常停止 |
| 整軍不能立即抽回剛棄置的牌 | 牌庫與棄牌堆只有剛棄置的牌時抽到 0 |
| 資源牌不能在自身結算中被抽回 | 牌庫與棄牌堆皆空時軍令抽到 0，軍令最後才進棄牌堆 |
| 卡牌數量守恆 | 任意序列後 `deck + hand + discard (+ choiceZone)` = 30 |
| 軍令含無效重抽（V2-A.2） | 棄牌堆順序 = 無效牌（檢查順序）→ 軍令 |
| 補給含滿手燒牌（V2-A.2） | 棄牌堆順序 = 自動重抽 / 燒牌（檢查順序）→ 補給 |
| 整軍同時有主動棄置、自動重抽（V2-A.2） | 棄牌堆順序 = 主動棄置（宣告順序）→ 自動重抽 → 整軍 |
| 同批次不能抽回來源卡及隔離牌（V2-A.2） | 只有批次開始前已在棄牌堆的牌會被洗回；另一張同名實體可以抽到，來源卡本身不行 |

### 3.3 無限重抽防護【已批准】
- 由 §3.2 的隔離區保證：每張實例在一個批次內最多檢查一次，迴圈必定結束。
- 例：只剩主帥時，牌庫與棄牌堆只剩無效牌 → 全部進隔離區後停止，少抽。

### 3.4 手牌上限【已批准】
- 手牌上限 8，在**每次把牌放進手牌時**檢查；超過時棄置新牌（公開）。
- V1 的回合結束 DISCARD 階段與超時自動棄牌**移除**。
- 偵察：打出偵察時偵察已離開手牌（手牌 ≤ 7），選到的牌一定放得下。
- 整軍：先棄置 1~2 張（進入隔離區）再抽同樣張數，不會超過上限；剛棄置的牌不會在同一批次被抽回（§3.2）。

### 3.5 無有效卡牌【已批准：正常停止】
- 牌庫與棄牌堆都沒有有效卡時批次停止，實際抽到的張數少於 N；不是錯誤、不重試。
- 軍令 / 補給 / 整軍的**合法性不得依牌庫或棄牌堆的內容**（有沒有有效牌）而改變：那是持有者也看不到順序的資訊，判斷它需要讀取權威牌庫，並會讓錯誤碼洩漏資訊（§6.8、CARD_CATALOG_V2 §2.12）。【已決議 OD-08，2026-12-12：恆可使用，預覽只依公開張數提示「可能抽不到」】

### 3.6 卡牌實體守恆【已批准】
任何持久狀態：`deck + hand + discardPile + choiceZone = 牌組張數`（30）；交易內另加 `resolving` 與 `aside`。每個 `CardInstance.id` 恰好出現在一個區域。V2-B 以 property test 驗證。

## 4. 有效卡牌與自動重抽

### 4.1 定義【已批准】
- **無效卡牌** = 卡牌需要的己方兵種（CARD_CATALOG_V2 §1「需要兵種」欄）在抽牌當下**沒有任何一枚存活**。
- 判定依據：抽牌當下該席的存活棋子（起始手牌時 = 亮陣後的軍隊）。
- **只在抽到的那一刻檢查**。已在手中的牌後來變無效（例如最後一枚騎兵陣亡後手上的疾行）**不**免費替換，留在手中。【已批准】
- **不因以下原因重抽**：AP 不足、位置、射程不足、目標滿血、暫時沒有合法目標、只剩一枚己方棋子（夾擊、換防）、寒霜 / 迷霧造成暫時不能用。【已批准】
- 適用：起始手牌、自然抽牌、軍令、補給、整軍。【已批准】偵察的處理見 §6.3。

### 4.2 需要兵種一覽
| 需要 | 卡牌 |
|---|---|
| 步 | 行軍、橫掃千軍、堅守陣地 |
| 弓 | 轉陣、萬箭齊發、精準射擊 |
| 馬 | 疾行、鐵騎衝鋒 |
| 步 / 弓 / 馬 任一（非主帥） | 固若金湯（V2-A.1 F01：只剩主帥時抽到即自動重抽） |
| 王 / 步 / 馬 任一 | 重擊（主帥存活時恆有效） |
| 無 | 其餘 25 種 |

完整的「抽牌有效性 vs 出牌合法性」對照（36 種）見 CARD_CATALOG_V2 §1.1。

是否把「至少兩枚己方棋子」（夾擊、換防）等數量條件納入：【已決議 OD-02，2026-12-12：採用推薦】（推薦：不納入，依已批准文字只看兵種）。

### 4.3 公開性
自動重抽棄置的牌進入公開棄牌堆。是否在事件中標示「因無效而棄置」：【已決議 OD-03，2026-12-12：採用推薦】（推薦：公開事件 `CARD_AUTO_DISCARDED`，對手看到卡種；這只透露已公開的盤面資訊與牌組內容）。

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
  sourceCardId: string;        // 偵察本身（PLAY_CARD 交易結束時已最後進入棄牌堆）
  options: CardInstance[];     // = choiceZone，依牌庫原順序（頂端在前）
  selectable: string[];        // 可選的 card id（§6.3）
  pickCount: 1;
}
```
- 存在 `pendingChoice` 時，回合階段為 `CARD_CHOICE`；只接受該席的 `CHOOSE_CARD` 與任一方的 `SURRENDER`，其他行動回 `CHOICE_PENDING`。【已批准：玩家必須完成選擇才能繼續其他操作】
- `pendingChoice` 只存在於權威狀態；PlayerView 只給持有者 `options` 內容（§6.5）。

### 6.2 結算流程（V2-A.2 F09：完整偽程式碼）
以下標【待決 OD-04 / OD-05 / OD-06】的分支採用目前的**推薦方案**；使用者決議後依決議修改。

```
# ---- 1. PLAY_CARD(SCOUT)：一個交易
resolve_scout(seat, scout):
  hand.remove(scout)；resolving = scout；currentAP −= 1
  if deck.length == 0 and discardPile.length > 0:            # 牌庫為空時洗回【OD-04】
    deck = shuffle(discardPile, seat RNG)；discardPile = []    # 偵察在結算區，不參與
    emit DECK_SHUFFLED(RESHUFFLE, size)
  k = min(3, deck.length)                                     # 牌庫不足三張：只看現有的【OD-04】
  choiceZone = deck.take_top(k)                               # 依原順序（頂端在前），從牌庫移出
  selectable = [c.id for c in choiceZone if 有效(c)]          # §4 的兵種判定【OD-05】
  emit SCOUT_RESOLVED { seat, looked: k }                     # 公開；持有者另收 OWNER_ONLY 的選項
  if k == 0:                                                  # 牌庫與棄牌堆都空
    finish_choice(seat, picked = null)
  elif selectable is empty:                                   # 全部選項無效【OD-05】
    finish_choice(seat, picked = null)
  else:                                                       # 至少一張有效選項
    pendingChoice = { choiceId, seat, source: 'SCOUT', sourceCardId: scout.id,
                      options: choiceZone, selectable, pickCount: 1 }
    turn.phase = CARD_CHOICE
  discardPile.push(resolving)；resolving = null               # 來源卡在本交易最後進棄牌堆（持久狀態沒有結算區）

# ---- 2. 完成選擇（玩家、超時或投降共用）
finish_choice(seat, picked):                                  # picked = CardInstance | null
  if picked != null: choiceZone.remove(picked)；hand.push(picked)   # 偵察已離開手牌 → 手牌 ≤ 7，一定放得下
  deck.push_bottom(...choiceZone)                             # 其餘依原順序（原較上面者在前）放到底部
  emit CARD_CHOSEN { seat, picked: picked ? 1 : 0, returnedToBottom: choiceZone.length }   # 公開
  if picked != null: emit CARD_TAKEN { seat, card: picked } (OWNER_ONLY)
  choiceZone = []；pendingChoice = null                        # choiceZone 清理
  if turn.phase == CARD_CHOICE: turn.phase = ACTION

# ---- 3. 玩家選擇
CHOOSE_CARD(seat, choiceId, cardInstanceId):                  # 驗證見 §6.6
  finish_choice(seat, choiceZone.find(cardInstanceId))

# ---- 4. 超時（有限時；與 ACTION 共用回合期限）【OD-06】
TIMEOUT during CARD_CHOICE:
  finish_choice(seat, choiceZone.first(c => c.id in selectable))   # 最上面的可選牌；不使用 RNG
  → 照常 TURN_END

# ---- 5. 投降（CARD_CHOICE 期間任一方）
SURRENDER during CARD_CHOICE:
  finish_choice(pendingChoice.seat, picked = null)            # 選項全部依原順序回到牌庫底部
  → result = 投降方判負；FINISHED
```
- 不變式：CARD_CHOICE 期間 `deck + hand + discardPile + choiceZone = 30`；其他任何持久狀態 `choiceZone = []`、`resolving = null`，`deck + hand + discardPile = 30`。投降、超時、選擇三條路徑都經過 `finish_choice`，因此對局結束時沒有卡牌留在 choiceZone。
- 「牌庫底部」= `deck` 陣列尾端。
- 牌庫只有 1~2 張時只看 1~2 張；不足 3 張時是否先洗棄牌堆補足：【待決 OD-04】（推薦：**不**補足，只看牌庫現有的；牌庫為 0 才洗）。

### 6.3 有效性與偵察
偵察不是「抽牌」，而是「查看並選擇」。看到的無效牌如何處理：【待決 OD-05】。推薦：
- 無效牌照樣顯示，但**不可選**；未選的牌（含無效牌）全部依原順序回到牌庫底部，不自動棄置。
- 若全部選項無效 → `selectable` 為空：不進入 CARD_CHOICE，全部放回底部，`CARD_CHOSEN { picked: 0 }`，偵察照常消耗。

### 6.4 取消、超時與決定性預設【待決 OD-06，以下為推薦】
- **取消**：不提供。偵察一旦結算，玩家已看到牌庫頂端的私有資訊，撤銷會造成資訊不一致；而且 AP 與卡牌在宣告時已消耗（CARD_CATALOG_V2 §2.11）。
- **有限時**：與 ACTION 共用同一個回合期限（不延長、不另開倒數）。【已批准】期限到時依 §6.2 第 4 步：自動選 `selectable` 中**最上面**（牌庫原順序最前）的一張，其餘依原順序到底部，接著照常 TURN_END。不使用 RNG，完全決定性。
- **不限時**：沒有期限，玩家自由選擇（可以一直停在 CARD_CHOICE）。【已批准】
- **投降**：CARD_CHOICE 期間可投降；依 §6.2 第 5 步，選項全部回到牌庫底部後對局結束，卡牌守恆。
- **AFK**：打出偵察本身是有效玩家行動，因此超時不算 AFK Timeout。

### 6.5 資訊隔離【已批准】
- 持有者：PlayerView 提供 `pendingChoice.options`（卡種與 ID）與 `selectable`。
- 對手：只看到公開事件 `SCOUT_RESOLVED { seat, looked: k }` 與之後的 `CARD_CHOSEN { seat, picked: 0 | 1, returnedToBottom }`；看不到卡種、看不到哪張被選、看不到牌庫順序。
- 其他牌庫位置不會因偵察洩漏（只移動頂端 k 張）。
- 觀戰 / 本機雙人換手遮罩：同 V1 規則，換手後只投影給當前持有者。

### 6.6 CHOOSE_CARD 驗證
- `pendingChoice` 存在、`seat` 相符、`choiceId` 相符（舊選擇或重送 → `STALE_CHOICE`）、`cardInstanceId ∈ selectable`。
- 被拒絕的選擇不改變狀態。

### 6.7 Replay【暫定】
- 偵察的 `PLAY_CARD` 與之後的 `CHOOSE_CARD` 各是一筆玩家 `ACTION` 紀錄；超時預設選擇屬於 `TIMEOUT` 系統指令的決定性結算，不另記選擇。
- `pendingChoice` 是 GameState 的一部分，因此 stateDigest 涵蓋它；重播時同樣的輸入序列必定得到同樣的選項（RNG 只在洗牌時使用）。
- 回放給玩家看的「公開回放」只包含 §6.5 的公開事件。

### 6.8 資訊安全（V2-A.1 F06）
- 偵察的 Preview 是**隱藏資訊預覽**（CARD_CATALOG_V2 §2.12 B），只回傳安全摘要（V2-A.2 F09）：
  | 欄位 | 計算（只用公開張數） | 意義 |
  |---|---|---|
  | `mayEnterChoice` | `deck.length + discardPile.length > 0` | **可能**進入 CARD_CHOICE；不代表一定進入（選項可能全部無效，那是隱藏資訊） |
  | `looked` | 牌庫 > 0：`min(3, deck.length)`；牌庫 = 0：`min(3, discardPile.length)` | 會看到的張數（確定，可由公開張數推導） |
  | `handDelta` | `−1 + (0 或 1)` | 手牌數變化範圍 |
- 預覽**不得**讀取真實牌庫內容（卡種、順序、有效性）來決定任何欄位，也**不**回傳真實選項。
- 真實選項只在正式結算後、透過持有者自己的 PlayerView 提供。
- 公開事件的形狀不依選項內容而變：`SCOUT_RESOLVED { seat, looked }`、`CARD_CHOSEN { seat, picked: 0|1, returnedToBottom }`。`picked` 本來就可由公開的手牌數推導；對手無法從事件得知卡種或哪一張被選。
- 錯誤碼只依公開資訊或持有者自己的資訊（例如 `CARD_NOT_SELECTABLE` 只回給持有者）。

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
