# Deployment Engine Implementation — Phase 1C

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md` §8、`GDD.md` §6–7）。本文件描述 `src/game/deployment/`、`src/game/match/` 的實作：完整對局生命週期、自由組軍、秘密佈陣、預設陣型、自動補足、鎖定、超時、亮陣、先手、本陣與進入戰鬥。玩家視角投影見 `PLAYER_STATE_PROJECTION.md`，Replay 見 `REPLAY_SPEC.md`。

## 1. Match State Machine

```
createMatch ─▶ DEPLOYMENT ──(雙方 LOCK_DEPLOYMENT，或 DEPLOYMENT_TIMEOUT)──▶ REVEAL
            ──(REVEAL_COMPLETE，trusted)──▶ BATTLE ──(勝負 / 和局 / 投降 / AFK)──▶ FINISHED
```

`MatchState` 是 discriminated union（`src/game/domain/match.ts`），每個階段只帶有該階段存在的資料：

| kind | 內容 | 不存在 |
|---|---|---|
| `DEPLOYMENT` | `deployments[seat] = {units, locked, unitIdCounter, revision}`、`stateVersion` | 本陣、先手、牌庫、結果 |
| `REVEAL` | 雙方完整陣型 `units`、永久 `bases`、`firstSeat`、`revealVersion`、`stateVersion` | 牌庫、手牌、AP |
| `BATTLE` / `FINISHED` | `battle: GameState`（Phase 1B 戰鬥狀態，擁有棋盤、卡牌、版本）、`revealVersion` | — |

所有階段共有 `matchId`、`rulesetVersion`、`engineRandomVersion`、`seed`（秘密）。

**版本所有權**：DEPLOYMENT / REVEAL 由外層 `stateVersion` 擁有；BATTLE / FINISHED 唯一的版本是 `battle.stateVersion`（由 REVEAL 版本 +1 延續，`createBattle` 不再歸零）。以 `getMatchStateVersion` 讀取。**只有一份權威棋盤**：DEPLOYMENT 時在各席 `deployments`，REVEAL 時在 `units`，BATTLE 後只在 `battle.units`。

**技術決策**：保留 Phase 1A / 1B 的 `GameState` 不變，外層新增 `MatchState` 包裝（替代方案：把佈陣欄位塞進 `GameState` → 會迫使 DEPLOYMENT 偽造牌庫、本陣與先手，已排除）。

## 2. Public API

| API | 說明 |
|---|---|
| `createMatch(rules, {matchId, seed})` | DEPLOYMENT、版本 0、雙方空陣。事件 `MATCH_CREATED`、`DEPLOYMENT_STARTED` |
| `applyMatchAction(state, rules, input)` | 唯一的玩家入口：佈陣 Action（DEPLOYMENT）或戰鬥 Action（BATTLE，委派 Phase 1B `applyAction`） |
| `applyMatchSystemCommand(state, rules, input)` | **trusted**：`DEPLOYMENT_TIMEOUT`、`REVEAL_COMPLETE`、`TIMEOUT`（回合） |
| `validateMatchState(state, rules)` | 各階段快照不變式（§10） |
| `getMatchStateVersion(state)` | 權威版本 |
| `validatePartialDeployment` / `validateCompleteDeployment` / `enumerateLegalArmies` | 純查詢 |
| `FORMATION_PRESETS` / `FORMATION_PRESET_IDS` | 預設陣型表 |

結果：成功 → 新的凍結狀態 + 事件，版本 **+1 一次**（包含「第二位鎖定觸發亮陣」與「一次超時補足雙方」）；失敗 → **原本的 state 物件**、錯誤碼、沒有事件，不消耗 Unit ID、不增加 revision、不改變期限、不碰對手。

## 3. Army Validation

數值全部來自 ruleset（`rules.units[t].cost / maxCount`、`rules.army.budget / maxUnits / kingCount`），並重用 Phase 1A.1 的 `validateArmyLimits()`；沒有另一套軍備數值。

| 兵種 | HP | 成本 | 上限 |
|---|---|---|---|
| KING | 4 | 0 | 1 |
| INFANTRY | 4 | 3 | 4 |
| ARCHER | 2 | 3 | 4 |
| CAVALRY | 3 | 4 | 4 |

預算 20、含主帥最多 7 枚；不要求用完點數、不要求所有兵種、允許只有主帥。

- `validatePartialDeployment(units, rules, seat)`（佈陣中）：己方棋子、全新（滿血、護盾 0）、位於己方兩排、主帥在主帥列、不重疊、id 唯一、軍備上限（含主帥 ≤ 1）。**主帥未放置時**：其他棋子 ≤ `maxUnits − kingCount`（6），且主帥列至少留 1 個空格（主帥名額與位置保留）。允許空陣、無主帥、未用點數。
- `validateCompleteDeployment`（可鎖定）：上述 + 恰好 1 枚主帥。
- 戰鬥用的 `validateGameState` 要求雙方主帥都存在，**不**用於未完成的佈陣。
- 7 寬的主帥列上，「≤ 6 枚其他棋子」已保證至少一格空著；位置保留檢查仍獨立存在（`KING_SLOT_RESERVED` 在 v1.2 實際上不可達，保留給其他棋盤尺寸）。

## 4. Deployment Actions

| Action | 欄位（嚴格） | 規則 | 錯誤 |
|---|---|---|---|
| `PLACE_UNIT` | seat, unitType, position | Engine 產生 id / HP / 護盾 / 成本 | `OUTSIDE_DEPLOYMENT_AREA`、`KING_ROW_REQUIRED`、`DESTINATION_OCCUPIED`、`ARMY_LIMIT_EXCEEDED`、`KING_SLOT_RESERVED` |
| `MOVE_DEPLOYED_UNIT` | seat, unitId, position | 任意己方合法空格（不受戰鬥移動規則限制）；id 不變 | 同上 + `UNIT_NOT_FOUND` |
| `REMOVE_DEPLOYED_UNIT` | seat, unitId | 退還點數；主帥可移除後重放（鎖定前必須重放） | `UNIT_NOT_FOUND` |
| `CLEAR_DEPLOYMENT` | seat | 清空己方；不影響對手、不重置期限 | — |
| `APPLY_FORMATION_PRESET` | seat, presetId | 原子取代己方未鎖定陣型；不鎖定 | — |
| `AUTO_COMPLETE_DEPLOYMENT` | seat | §6；保留既有棋子；**不鎖定** | `INVALID_DEPLOYMENT`（理論上不可達） |
| `LOCK_DEPLOYMENT` | seat | 完整驗證；**不補足**（16/20 點照原樣鎖定） | `KING_REQUIRED`、`INVALID_DEPLOYMENT` |

- 全部只在 DEPLOYMENT 且未鎖定時有效：已鎖定 → `DEPLOYMENT_ALREADY_LOCKED`（含重複鎖定，不會重複轉換）；其他階段 → `INVALID_PHASE`；FINISHED → `GAME_FINISHED`。
- 不扣 AP、不算戰鬥行動、不產生 AFK。
- **對手的 unit id 與不存在的 id 回應完全相同**（`UNIT_NOT_FOUND`），錯誤碼不洩漏對手是否有某枚棋子。
- 驗證順序：`MALFORMED_ACTION` → `INVALID_STATE` → `STATE_VERSION_OVERFLOW` → `GAME_FINISHED` / `INVALID_PHASE` → `DEPLOYMENT_ALREADY_LOCKED` → 各 Action 規則。
- Undo：Engine 不保存撤銷歷史；UI 以反向操作（移除 / 移動 / 套用）實作，不可能繞過鎖定、版本或軍備限制。
- 投降：GAME_RULES §7.3 / Q19 只定義 BATTLE 中投降；DEPLOYMENT / REVEAL 中 `SURRENDER` → `INVALID_PHASE`（未定義的產品行為，見 DECISION_LOG O-1C-2）。

### 4.1 Runtime Input（沿用 Phase 1B.1 守衛）
`parse-match-input.ts` 使用 `isPlainRecord`、`hasExactKeys`、`parsePositionInput`、`isNonEmptyString`：未知兵種 / 預設陣型 / seat、非整數座標（NaN、Infinity、小數）、陣列座標、額外欄位（hp、maxHp、shield、cost、owner、id、phase、locked…）→ `MALFORMED_ACTION`。系統 Command 型別送進 `applyMatchAction` → `MALFORMED_ACTION`（玩家無法偽造）。

## 5. Formation Presets

座標為**玩家相對座標**（ry 0 = 主帥列 / 後排，ry 1 = 前排；x 不鏡射；seat 1 以 y → 6 − y 鏡射）。表格依序即建立順序（id 依此順序發出）。BALANCED 為 GAME_RULES §8.3 第 6 步的正式配置；其餘三種為本階段建立並記錄的固定表（Python 參考 `auto_deploy.PRESETS` 同一份，cross-validation 比對）。

| ID | 陣容 | 步 / 弓 / 馬 | 點數 | 配置（seat 0） |
|---|---|---|---|---|
| `BALANCED` | 均衡陣 | 2 / 2 / 2 | 20 | 王 (3,0)；步 (2,1)(4,1)；弓 (2,0)(5,0)；馬 (0,1)(6,1) |
| `DEFENSIVE` | 鐵壁陣 | 4 / 1 / 1 | 19 | 王 (3,0)；步 (2,1)(3,1)(4,1)(1,1)；弓 (4,0)；馬 (6,1) |
| `CAVALRY_RUSH` | 突擊陣 | 0 / 1 / 4 | 19 | 王 (3,0)；弓 (4,0)；馬 (0,1)(6,1)(1,1)(5,1) |
| `ARCHER_PRESSURE` | 箭雨陣 | 2 / 4 / 0 | 18 | 王 (3,0)；步 (2,1)(4,1)；弓 (1,0)(2,0)(4,0)(5,0) |

原則：主帥後排中央；步兵前排 / 主帥前方；弓兵後排，多於一枚時兩種奇偶色都有；騎兵側翼。套用預設：原子取代未鎖定陣型、不碰對手、不扣 AP、不延長時間、不自動鎖定；所有預設陣型都通過完整驗證（測試）。

### 5.1 實驗 Ruleset 下的預設陣型（Phase 1D.1 P2-01）
- 預設陣型是**固定表**。`checkPreset`（正式 resolver 與 AI 查詢共用）現在先以 `presetIssues(rules, seat, presetId)` 對**目前 Ruleset** 驗證整張表是否為合法完整陣型（預算、兵種上限、棋子數、區域、主帥列），再檢查 id 容量；不消耗 unit id、不建立 MatchState。
- 例：騎兵成本 4 → 5 時，均衡陣 = 22 點、突擊陣 = 23 點，兩者都不會出現在 AgentContext，送出也會被 `INVALID_DEPLOYMENT` 拒絕（狀態不變、未消耗 id）。測試：`tests/game/match/experimental-presets.test.ts`（含非 baseline Ruleset 的 legacy oracle 比對）。
- `v1.2-baseline` 下四種預設陣型全部合法，行為不變。

## 6. Auto Fill Algorithm（GAME_RULES §8.3）

`autoCompletePlacements(rules, seat, ownUnits)`（`deployment/auto-complete.ts`）是純函式，**只**讀取己方棋子與 ruleset：不讀對手、seed、先手、時間或操作速度（簽名鎖定為 3 個參數，測試檢查）。與 Python 參考 `scripts/analysis/auto_deploy.py` 逐步相同。

1. 完全空白 → 固定 BALANCED（正式規則）。**實驗用陣型適配政策**（Phase 1D.1 P2-01，DECISION_LOG T-1D1-2）：只有在固定均衡陣在目前 Ruleset **不合法**時，空白佈陣改走下列第 3~6 步的一般演算法（`usedPreset = false`）；`v1.2-baseline` 永遠走固定均衡陣，Python 參考與 cross-validation fixture 不變。
2. 保留所有已放置棋子（不移動、不刪除、不改兵種、不改 id）。
3. 主帥未放置 → 主帥列空格依 `(|x − 3|, x)` 最小（中央優先；等距取 x 較小）；不移動他人騰位置。
4. **兵種組成**：枚舉所有可加入的 (步, 弓, 馬)，最終軍隊必須合法；依序取最大：
   1. 最終使用點數；
   2. 最終普通兵種多樣性（數量 ≥ 1 的兵種數）；
   3. 加入的棋子數（已放置固定，等同最終棋子數）；
   4. 最終 `min(步, 弓, 馬)`；
   5. 加入數量的字典序 步 > 弓 > 馬（加入步兵較多者優先，再比弓、再比馬）。
   第 5 層包含完整加入向量，所以結果唯一（Python 對 65 種已放置組成窮舉證明，TS 逐一比對相同）。
5. **位置**（依 步 → 弓 → 馬 逐枚放置，每枚取排序後第一個空格；全部以玩家相對座標計算）：
   - 步：主帥的前、左、右、後相鄰格（限佈陣區）→ 前排依 `(|x − 3|, x)` → 其餘依 `(前排優先, |x − 3|, x)`。
   - 弓：目標色 = 目前己方弓兵（含已放置與本次已加入）中較少的顏色（相同取偶色，色 = (rx + ry) mod 2）；後排優先再前排；同排依 `(非目標色, |x − 3|, x)`。
   - 馬：前排依 `(−|x − 3|, x)`（邊路優先），再後排同規則。
6. 最終驗證完整佈陣；失敗回報 `INVALID_DEPLOYMENT`，**絕不**偷偷刪除玩家棋子。

可行性：最多 7 枚棋子、14 個佈陣格，加上主帥位置保留，任何合法部分佈陣都能完成（2,000 個固定 seed 隨機盤面 + 520 個 Python 參考盤面驗證；這是驗證，不是對所有棋盤的窮舉證明）。

新增棋子使用與 `PLACE_UNIT` 相同的 id 機制（§8）。相同己方部分配置 → 相同兵種與位置，與敵方陣型、seed、先手無關；新棋子的 **id** 由各席 id 串流產生，因此依 seed 而不同。

## 7. Lock / Deployment Timeout / Reveal / First Seat / Base

**手動鎖定**：完整驗證 → `locked = true`，不補足。鎖定後禁止一切修改，不可解鎖。

**DEPLOYMENT_TIMEOUT** `{type, matchId, phase:'DEPLOYMENT'}`（trusted controller 在 60 秒到期時送出；Engine 不計時）：
1. 身分不符（其他對局、目前不是 DEPLOYMENT、重複送出）→ `STALE_COMMAND`，狀態不變。
2. 已鎖定的席位：原樣保留。
3. 未鎖定的席位：依 §6 **各自獨立**補足（seat 0 的結果不是 seat 1 的輸入）→ 鎖定。
4. 立即亮陣。全部是**一次**轉移、版本 +1。
5. 佈陣超時不算戰鬥 AFK、不判負、不扣軍備、不減手牌、不罰 AP；完全空白也以均衡陣正常開局。

事件：`DEPLOYMENT_TIMED_OUT` →（每個未鎖定席位）`DEPLOYMENT_AUTO_COMPLETED{reason:'TIMEOUT'}`、`DEPLOYMENT_LOCKED` → 亮陣事件。

**亮陣（REVEAL）**：只有雙方都鎖定後，且在讓第二位鎖定的**同一次**轉移中發生：合併雙方棋子 → 本陣 = 各自主帥當下位置 → 先手 → `FORMATIONS_REVEALED`、`BASES_INITIALIZED`、`FIRST_SEAT_SELECTED`。不存在「一方已看到、另一方還沒」的中間狀態。REVEAL 中任何玩家 Action → `INVALID_PHASE`；3 秒由外部 controller 管理。

**先手**：`deriveFirstSeat(seed)`：獨立 salt 的串流 + rejection-sampled `randomInt(·, 2)`。只依 seed：不參考軍備、棋子數、確認速度、陣型或是否超時；不消耗牌庫 / 卡牌 ID 串流。400 個 seed 的統計測試介於 40%–60%。在 REVEAL 才決定並公開。

**永久本陣**：REVEAL 時固定為各自主帥位置；未鎖定時主帥位置只是候選本陣。之後主帥移動、死亡都不改變本陣；不在每回合重算（Scenario D 驗證）。

## 8. Unit ID

- 格式 `u{seat}-` + 8 位十六進位，例如 `u0-25bfe621`。
- 每席獨立計數器 `unitIdCounter`（秘密，不投影）；值 = `fmix32(fmix32(counter ⊕ k1) ⊕ k2)`，k1 / k2 由 seed 與 seat 衍生。fmix32 是 uint32 上的雙射，所以不同計數器永不碰撞、**已刪除棋子的 id 永不重用**，不需要儲存歷史清單。
- 移除後重新放置 → 新 id（含主帥）。套用預設陣型與自動補足也走同一機制。
- id 在移動、鎖定、亮陣、戰鬥初始化中保持不變。
- 各席獨立：一方的編輯次數不影響另一方的 id（不洩漏對手編輯次數）；id 值看起來隨機，不直接編碼本席編輯次數。**這是混淆，不是密碼學**：持有 seed 可反推。
- 非法 Action 不消耗計數器。計數器上限 2³²（`UNIT_ID_EXHAUSTED`）。

## 9. Battle Transition（REVEAL_COMPLETE）

`REVEAL_COMPLETE {type, matchId, phase:'REVEAL'}`（trusted）：重用 Phase 1B `createBattle`（內部 `createBattleAtVersion`），版本延續為 REVEAL 版本 + 1。使用已確認的棋子（同 id、同位置）、永久本陣、先手；初始化雙方獨立 30 張牌組、各抽 4 張、先手第 1 回合再抽 2 張並有 1 AP；後手第一回合 2 AP；AFK 與無進展計數 0。事件：`BATTLE_STARTED` → Phase 1B 初始化事件。

重複 `REVEAL_COMPLETE` → `STALE_COMMAND`：不重新洗牌、抽牌、初始化 HP / AP、不重置版本。

戰鬥期間佈陣 Action → `INVALID_PHASE`；戰鬥 Action 委派 `applyAction`；回合 `TIMEOUT` 委派 `applyTimeout`（DEPLOYMENT / REVEAL 或 matchId 不符 → `STALE_COMMAND`）。

## 10. Match State Validation（`validateMatchState`，Phase 1C.1 強化）

**Runtime contract（F03）**：`validateMatchState(input: unknown, rules)` 對任何 JSON 相容輸入**永不丟例外**，回傳問題清單（空 = 合法）。兩層、依序執行，沒有外層 try/catch 掩蓋錯誤、沒有不安全的型別斷言（領域層只在結構層通過後才把輸入視為 `MatchState`）：

1. **結構層** `validateMatchStateStructure(input: unknown)`（`src/game/match/match-structure.ts`，不公開）：plain object、已知 `kind`、所有後續會讀取的欄位型別正確（string / number / boolean / 物件 / 陣列）、陣列為**稠密**且在結構上限內（棋子 ≤ 256、每個卡牌區 ≤ 1024、id 清單 ≤ 256；`length = 1e9` 的稀疏陣列直接以長度拒絕，不逐格走訪）。BATTLE / FINISHED 在交給 `validateGameState` 前，先檢查 battle 的 units、bases、players（三個卡牌區、AFK、rngState）、turn（含 moved / attacked 清單）、result、版本與 RNG 欄位。結構錯誤時只回傳結構問題，領域層不執行。
2. **領域層**（下表）。

支援的輸入範圍：JSON 相容資料或 Engine 產生的凍結物件。**不支援**：Proxy、會執行程式的 getter、class instance、循環參照（JSON 文件不可能包含）。多餘欄位兩層都忽略（投影是 allowlist，永遠不會轉送）。

| 階段 | 檢查 |
|---|---|
| 共通 | matchId 非空、ruleset / random 版本、uint32 seed |
| DEPLOYMENT | 每席部分佈陣合法（預算、數量、區域、主帥列、不重疊、主帥位置保留）；已鎖定 ⇒ 完整；雙方都鎖定卻仍在 DEPLOYMENT ⇒ 非法；revision / counter 為非負整數；棋子數 ≤ 已發 id 數；id 為本席 id 串流發出（計數器 ≤ 4096 時逐一核對，否則檢查格式）；不跨席重複。**1C.1 新增**：每席 `revision ≤ stateVersion`；`revision₀ + revision₁ = stateVersion`（DEPLOYMENT 的每個成功 Action 恰好是一席的一次編輯，含鎖定；`createMatch` 版本 0；兩席都鎖定的那次轉移直接進 REVEAL，`DEPLOYMENT_TIMEOUT` 也直接進 REVEAL，所以 DEPLOYMENT 快照中等式恆成立）；計數器 > 4096 時，接下來一次最多會發出的 `army.maxUnits` 個 id（預設陣型 / 自動補足 / 超時補足的上限）不得與現有 id 相同 |
| REVEAL（F02） | **先檢查整個棋子集合**再依席分組：owner ∈ {0, 1}（`2`、`-1`、`null`、`"0"`、`0.5` 都拒絕）、兵種、Engine 發出的 id 且前綴符合 owner、在棋盤內、不重疊、id 不重複、HP = maxHp = ruleset、護盾 0；全部通過後「所有棋子 = seat 0 + seat 1」成立，再對每席跑 `validateCompleteDeployment`（區域、主帥列、預算、數量、恰 1 主帥）。本陣：恰好兩格、各在本席主帥列、等於該席主帥的亮陣位置。先手 = seed 推導值、`revealVersion = stateVersion` |
| BATTLE / FINISHED | Phase 1B `validateGameState`（含本陣在主帥列、Result Invariant Matrix）+ kind = battle.phase、matchId / ruleset / random 版本一致、先手 = seed 推導值、`revealVersion < battle.stateVersion` |

**F02 修正的問題**：Phase 1C 的 REVEAL 驗證先 `filter(owner === seat)` 再分席檢查，owner = 2 的棋子不屬於任何一席而被靜默略過；`REVEAL_COMPLETE` 會把它帶進戰鬥。現在整個集合先驗證，`REVEAL_COMPLETE` 對此類狀態回 `INVALID_STATE`、不建立牌庫、不產生事件、不修改輸入。

**永久本陣的三種不變式**（不建立第二份可變棋盤）：
- *Snapshot*：REVEAL / BATTLE / FINISHED 的本陣在各自主帥列（正確的一側）；REVEAL 時等於主帥位置。
- *Transition*：任何 Action / Command 都不改變本陣（Engine 從不寫入 `bases`；情境 F 與 property test 逐步驗證）。
- *Replay*：重播時初始亮陣由 Engine 重新計算本陣 = 當時主帥位置。
- 快照**不能**證明歷史（BATTLE 快照無法得知本陣當初是否是主帥位置）；歷史由 Transition + Replay 保證。

沒有本陣 / 先手 / 牌庫 / 結果的 DEPLOYMENT 由型別保證，並由結構層對 `unknown` 輸入執行。

### 10.1 共用的佈陣資格檢查（Phase 1C.1 F01）
`resolveDeploymentAction` 與 AI 查詢共用 `checkPlacement`、`checkMove`、`checkLock`、`checkPreset`、`checkAutoComplete`、`checkIdCapacity`（`deployment-actions.ts`，不公開）。只有一套規則；查詢不建立棋子、不消耗 id（假想棋子用不屬於 id 格式的 placeholder）、不推進任何串流。

## 11. Cross-validation 與證明範圍

`scripts/analysis/export_fixtures.py` 產生 `fixtures/cross-validation/deployment.json`（Python 獨立參考），TS 測試比對：

| 項目 | 結果 |
|---|---|
| 合法軍隊組成（兩邊各自枚舉，不硬編碼） | 65（集合、成本、棋子數完全相同） |
| 滿編（6 枚非王） | 12 |
| 用滿 20 點 | 5 |
| 飽和（無法再加任何棋子） | 17 |
| 自動補足組成：所有 65 種已放置組成 | 65 / 65 相同 |
| 預設陣型表 | 4 / 4 相同 |
| 自動補足位置：Python 隨機合法部分盤面（每種組成 4 組，固定 seed 20261205），seat 0 與鏡射 seat 1 | 260 × 2 = 520 / 520 相同 |
| TS 獨立 property test：固定 seed 隨機合法部分盤面 | 2,000 盤：全部合法、保留原棋子、決定性、新棋子不重疊 |

**不是**對所有可能棋盤的窮舉證明（只有兵種組成是窮舉）。

## 12. Phase 1D 整合
- AI / 模擬器只透過 `createAgentContext`（`AI_INTEGRATION_SPEC.md`）取得觀察與合法行動。
- 模擬器以 `DEPLOYMENT_TIMEOUT`、`REVEAL_COMPLETE`、`TIMEOUT` 系統 Command 推進時間。
- 平衡模擬的「預設陣容」可直接套用 `APPLY_FORMATION_PRESET`。

## 13. FIXED_COMPOSITION 放置（Phase 1D.1）
`placementsForComposition(rules, seat, composition)`：給定非主帥組成（必須在目前 Ruleset 合法，否則 `ok: false`），從空白佈陣以 §6 第 3、5 步的**同一套**放置規則產生完整陣型（主帥後排中央、步兵靠主帥、弓兵依顏色、騎兵兩翼）。AI 的 `FIXED_COMPOSITION` 佈陣模式使用它（`AI_STRATEGY_SPEC.md` §6）；測試對所有合法 baseline 組成 × 雙方驗證結果合法且組成相同。
