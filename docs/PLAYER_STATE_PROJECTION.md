# Player State & Event Projection — Phase 1C

> 本文件定義玩家可收到的資料。權威的 `MatchState`、內部事件與 Replay 紀錄包含 seed、RNG 狀態、秘密陣型與手牌，**永遠不得**直接送給玩家。實作：`src/game/view/player-view.ts`、`src/game/view/event-projection.ts`、`src/game/ai/agent-context.ts`。

## 1. 原則
- `projectPlayerState(state, rules, viewer)` 與 `projectEventsForPlayer(events, viewer)` 是玩家資料的唯一出口。
- **Allowlist**：每個 View / 事件都逐欄建構；不 spread 權威狀態、不用「刪掉幾個欄位」的 blacklist。內部狀態日後新增欄位不會自動外洩（測試以額外欄位驗證）。
- 輸出不與輸入共用物件；不修改輸入；決定性。
- `viewer` 必須由**伺服器**依登入身分與對局參與者決定，不能信任客戶端。`0` / `1` 以外的值（含 `'SPECTATOR'`、`2`、`'0'`、`null`）一律視為觀戰者，只看公開資訊。
- 永不包含：seed、任何 RNG 狀態、任何牌庫順序（含自己的）、對手手牌內容與 CardInstance ID、對手秘密陣型、unit-id 計數器、對手的編輯 revision。
- `rules` 參數只用來計算自己的軍備使用量（成本來自 ruleset），不洩漏資料。

## 2. `PlayerView`（discriminated union）

### DEPLOYMENT — `DeploymentView`
| 欄位 | 可見性 |
|---|---|
| `phase`、`matchId`、`rulesetVersion`、`durationSeconds` | 公開 |
| `locked: [seat0, seat1]` | 公開：雙方是否已確認（對手只知道這一點） |
| `own`：自己的棋子、各兵種數、棋子數、已用 / 剩餘 / 總預算、主帥位置、候選本陣、是否鎖定、自己的 revision | 只給自己；觀戰者為 `null` |

對手**不可**得知：棋子位置、種類、數量、已用 / 剩餘軍備、主帥位置、候選本陣、unit id、是否套用某預設陣型、自動補足結果、編輯歷史。

### REVEAL — `RevealView`
完整棋盤（id、種類、位置、HP、護盾）、雙方本陣、雙方各兵種數、已決定的先手、`revealSeconds`、`publicVersion`（0）。不含 seed、RNG、牌庫（尚未建立，不偽造）、編輯歷史、內部計數器。

### BATTLE / FINISHED — `BattleView`
| 公開 | 只給自己 | 永不 |
|---|---|---|
| 所有存活棋子（HP、護盾）、雙方本陣、先手、回合（行動方、回合數、階段、AP、已移動 / 已攻擊、戰術轉換是否已用）、無進展計數、雙方手牌數 / 牌庫數 / 棄牌堆卡種 / AFK 計數、結果 | 自己的手牌（含 CardInstance ID）、自己的棄牌堆（含 ID） | 對手手牌內容與 ID、任何牌庫順序（自己的也只有張數）、RNG、seed |

FINISHED 採保守政策：未使用的手牌與牌庫**不**因對局結束而公開；賽後公開需要另外的產品決策。

## 3. 事件投影

內部事件 → 玩家事件（`projectEventsForPlayer`）：

| 事件 | 擁有者 | 其他人（對手 / 觀戰） |
|---|---|---|
| `UNIT_DEPLOYED`、`DEPLOYED_UNIT_MOVED`、`DEPLOYED_UNIT_REMOVED`、`DEPLOYMENT_CLEARED`、`FORMATION_PRESET_APPLIED`、`DEPLOYMENT_AUTO_COMPLETED` | 完整內容 | **不送任何東西**（也不轉成「新增一枚棋子」之類的計數事件） |
| `MATCH_CREATED`、`DEPLOYMENT_STARTED`、`DEPLOYMENT_LOCKED`、`DEPLOYMENT_TIMED_OUT` | 公開 | 公開（超時事件不說明誰被自動補足） |
| `FORMATIONS_REVEALED`、`BASES_INITIALIZED`、`FIRST_SEAT_SELECTED`、`BATTLE_STARTED` | 公開 | 公開 |
| `CARDS_DRAWN` | 卡牌 | `CARDS_DRAWN_COUNT`（張數） |
| `CARD_PLAYED` / `CARDS_DISCARDED` / `TACTICAL_CONVERTED` | 含自己的 ID | 只有卡種（Phase 1B.1） |
| 其他戰鬥事件 | 公開 | 公開 |

**Fail-closed**：投影 switch 不認得的事件型別一律丟棄（回傳 `null`），不會原樣轉發。新增內部事件時必須同時加入投影與測試。

超時是否公開：GAME_RULES 未定義誰被自動補足是否要告知對手，因此只公開 `DEPLOYMENT_TIMED_OUT` 與各席 `DEPLOYMENT_LOCKED`。對手原本就看得到「哪一席在超時前已鎖定」（鎖定狀態是公開的），所以能推論誰在超時時才鎖定；兵種、位置與補足內容不會外洩。

## 4. Metadata 洩漏分析

| Metadata | 風險 | 處理 |
|---|---|---|
| 權威 `stateVersion` | 佈陣期間每次秘密編輯 +1，對手可藉版本跳動得知對方編輯次數 | `DeploymentView` **不含**任何版本；自己的 `revision` 只給自己 |
| 事件數量 | 對手若收到「某事件」就能計數 | 秘密編輯事件對其他人完全不送 |
| 全域 unit id 序號 | 會洩漏敵方放置次數 | 各席獨立計數器 + 鍵控雙射，id 不是連續序號；自己的 id 與對手編輯次數無關（non-interference 測試） |
| 亮陣後的 `stateVersion` | 等於雙方佈陣編輯總數 + 戰鬥行動數 | 公開 `publicVersion = 權威版本 − revealVersion`（REVEAL 時為 0） |
| 錯誤碼 | 用對手 id 試探 | 對手 id 與不存在 id 同為 `UNIT_NOT_FOUND` |
| 自動補足結果 | 可推論對手是否超時 | 補足明細只給擁有者 |

**Non-interference 測試**：兩組不同的敵方秘密陣型（不同兵種、不同編輯次數與順序），其他公開資訊相同 → 己方 `PlayerView` 與己方事件投影**位元組完全相同**。

**版本與 CAS（Phase 5）**：權威版本仍然每次 +1（Engine 內部一致性不變）。伺服器在 DEPLOYMENT 依權威版本序列化同一對局的 Action（CAS 只在伺服器內部進行，不需要客戶端提供版本；客戶端以自己的 `revision` 同步）；BATTLE 中客戶端送 `publicVersion`，伺服器以 `revealVersion + publicVersion` 換算權威版本做 CAS。

## 5. 公開版本
- DEPLOYMENT：無版本。
- REVEAL / BATTLE / FINISHED：`publicVersion = getMatchStateVersion(state) − revealVersion`。

## 6. 資訊公開政策（MVP 建議政策，DECISION_LOG T-1C1-4 / T-1C1-5）
- 超時自動補足：只公開「已鎖定」的狀態，不告知對手是否超時、補了什麼。
- FINISHED：不公開未使用的手牌、牌庫順序、seed、RNG、佈陣編輯歷史。
- 以上是**目前建議的 MVP 政策**，不是永久規則；公開 Replay 功能前再決定。
- `projectPlayerState` 的輸入契約：**有效的** `MatchState`（Host 先 `validateMatchState`；`createAgentContext` 內建此步驟）。無效 viewer（非 0 / 1）一律視為 spectator，不給任何私人資料。

## 7. AI Hidden Information Boundary
> Phase 1C.1：完整規格移到 `AI_INTEGRATION_SPEC.md`（三層查詢架構、benchmark、non-interference 測試、安全限制）。`createAgentContext` 改回傳 `{ok, context} | {ok:false, error}`。
- AI Strategy **不得**取得 `MatchState`。可信任的 Host 呼叫 `createAgentContext(state, rules, seat)` 產生：
  - `observation = projectPlayerState(state, rules, seat)`；
  - `legalActions`：該席目前所有可送出的 Action（Phase 1C.1 起不再逐一跑 `applyMatchAction`，而是與正式 resolver 共用資格檢查；測試以 legacy oracle 證明清單完全相同）。
- 合法行動只依賴該席可知的資訊：DEPLOYMENT 只看自己的陣型（測試：不同敵方陣型 → 完全相同的合法行動清單）；BATTLE 依公開棋盤 + 自己的手牌 / AP。
- 涵蓋的行動族：DEPLOYMENT（鎖定、自動補足、清空、4 種預設、每兵種 × 每佈陣格放置、每枚己方棋子移除 / 移動）；BATTLE（投降、END_TURN、基本移動 / 攻擊、所有合法卡牌宣告、戰術轉換、DISCARD 時所有棄牌組合）。
- Phase 1D 若需推測對手未知手牌，必須從公開資訊集合（手牌數、已公開棄牌、牌組組成）獨立抽樣，不得讀取真實隱藏資料。
- 卡牌宣告的 canonical 去重（多步卡牌提前勝利時，未執行的尾端步驟會讓不同宣告產生同一結果）屬於 Phase 1D 搜尋最佳化；目前 Replay 保留原始被接受的宣告，提前勝利規則不變（Phase 1B.1 P2-B）。

## 8. 尚未完成（Phase 5）
身分驗證、參與者驗證（決定 `viewer`）、伺服器權威狀態、只把 `PlayerView` 送到前端、私密狀態儲存、RLS、CSPRNG、安全重連。**前端不得下載完整 `MatchState`**，玩家也不得自行指定 `viewer` 取得對手資訊。

## 8. Phase 1D.1 新增欄位
`BattleView.turn` 新增兩個**公開**布林值：`hadProgressThisTurn`（本回合是否有棋子失去實際 HP，和局規則用）與 `hadPlayerActionThisTurn`（行動方本回合是否已有有效行動，AFK 規則用）。兩者都是雙方都能觀察到的事實；加入它們是為了讓 AI 的觀察式 sandbox 能從 view 重建結構合法的盤面（`AI_SEARCH_SPEC.md` §2）。沒有新增任何私人資訊。
