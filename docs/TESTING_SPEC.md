# 測試規格（TESTING_SPEC）

> 規則基準：Ruleset `v1.2-baseline`。Engine 測試在 Phase 1 實作；§6 的分析腳本測試已在 Phase 0.1 實作並由 CI 執行。

## 1. 測試分級

| 等級 | 工具 | 範圍 | 執行時機 |
|---|---|---|---|
| L1 Unit | Vitest | Engine 純函數（移動、攻擊、傷害、卡牌、佈陣） | 每次 commit |
| L2 Property / Fuzz | Vitest + fast-check | 隨機合法/非法 Action 序列下的不變式 | 每次 PR |
| L3 Replay Regression | Vitest | 固定 100 個 seed 的 replay hash | 每次 PR |
| L4 Simulation Smoke | `packages/sim` | Random vs Random 10,000 場、0 錯誤 | 每次 PR（規則相關） |
| L5 Component | React Testing Library | 佈陣 UI、卡牌操作 | Phase 2+ |
| L6 E2E | Playwright | 本機對戰、線上對戰、重連 | Phase 3+ / Phase 5 |
| L7 Security | Vitest + Playwright + SQL 測試 | 投影、RLS、冪等、競態 | Phase 5 |

## 2. 測試盤面標記法
以 7 列字串描述棋盤，y=6 在最上方，大寫 = seat 0，小寫 = seat 1：`K/k` 王、`I/i` 步、`A/a` 弓、`C/c` 馬、`.` 空。`B`/`b` 標記本陣（可與棋子並存時以 fixture 參數表示）。Helper：`board(\`...\`)`。

## 3. 不變式（L2，每個 Action 後檢查）
1. 每格最多 1 枚棋子；所有棋子在棋盤內。
2. 每枚棋子每回合 moved/attacked 各 ≤ 1。
3. `ap ≥ 0`；hand ≤ 8（行動中）且回合結束後 ≤ 6。
4. 每位玩家 `hand + deck + discard = 30`，`instanceId` 不重複。
5. `hp > 0` 的棋子才在 `units` 中；王數量 = 1 或對局已結束。
6. `status = FINISHED` 後 `state` 不再變化。
7. 被拒絕的 Action 前後 state 深度相等。
8. `projectPlayerState(s, seat)` 不含對手手牌 `cardId`、對手牌庫、任何 RNG 狀態。

## 4. 測試案例

格式：ID · 前置 · 操作 · 預期。

### 4.1 Movement
| ID | 前置 | 操作 | 預期 |
|---|---|---|---|
| MV-01 | K 在 (3,3)，空盤 | getLegalMoves BASIC | 8 格 |
| MV-02 | K 在 (0,0) | 同上 | 3 格 |
| MV-03 | I 在 (3,3) | BASIC_MOVE → (4,4) | `ILLEGAL_DESTINATION` |
| MV-04 | A 在 (3,3) | BASIC_MOVE → (3,4) | `ILLEGAL_DESTINATION` |
| MV-05 | A 在 (3,3) | 轉陣專屬 → (3,4) | 成功；(3+4) 奇偶改變 |
| MV-06 | A 在 (0,0)，(1,1) 有己方棋子 | getLegalMoves BASIC | 空 |
| MV-07 | C 在 (3,1) | 調兵 → (3,4) | 成功 |
| MV-08 | C 在 (3,1) | 調兵 → (4,3) | `ILLEGAL_DESTINATION`（轉彎 / 斜向） |
| MV-09 | C 在 (3,1)，(3,3) 有棋子 | 調兵 → (3,4) | 失敗（不可穿越）；→ (3,2) 成功 |
| MV-10 | C 在 (3,1) | 調兵 → (3,5) | 失敗（超過 3） |
| MV-11 | C 在 (3,1) | 疾行 → (3,5) | 成功 |
| MV-12 | C 在 (3,1) | 疾行 → (3,6)（距離 5） | 失敗 |
| MV-13 | C 在 (0,3) | 疾行 → (-1,3) | 失敗（邊界） |
| MV-14 | C 在 (3,1)，敵 i 在 (4,3) | 調兵 getLegalMoves 向上 | 只到 (3,2)、(3,3)；(3,3) 標記 `stoppedByZoc` |
| MV-15 | C 在 (3,3)（敵 i 在 (4,3)） | 調兵 → (3,4)、(3,5)、(3,6) | 可離開；若 (3,4) 不是阻擊格則可繼續 |
| MV-16 | C 在 (3,3)，敵 i 在 (4,3) 與 (4,4) | 調兵向上 | 只到 (3,4)（再次阻擊） |
| MV-17 | 兩敵 i 的阻擊區重疊 | getLegalMoves | 與單一阻擊結果相同 |
| MV-18 | 敵 i 阻擊區覆蓋我方 I | 我方 I 移動 | 不受影響（阻擊只影響騎兵） |
| MV-19 | 同一棋子本回合已移動 | 調兵 | `ALREADY_MOVED`，AP 與卡牌不變 |
| MV-20 | 行軍專屬 兩枚 I，第一枚移動後擋住第二枚終點 | PLAY_CARD | `INVALID_SEQUENCE`，無效果 |

### 4.2 Attack
| ID | 前置 | 操作 | 預期 |
|---|---|---|---|
| AT-01 | K (3,3)，敵在 (4,4) | BASIC_ATTACK | 成功，傷害 1 |
| AT-02 | I (3,3)，敵在 (4,4) | BASIC_ATTACK | `ILLEGAL_TARGET` |
| AT-03 | C (3,3)，敵 a 在 (3,4) | BASIC_ATTACK | 傷害 2（相剋） |
| AT-04 | A (3,3)，敵在 (3,4) | BASIC_ATTACK | `ILLEGAL_TARGET`（距離 1） |
| AT-05 | A (3,3)，敵在 (4,4) | BASIC_ATTACK | 成功（斜角相鄰，距離 2） |
| AT-06 | A (3,3)，敵 i 在 (3,6)，中間有棋子 | BASIC_ATTACK | 成功，傷害 2（無視阻擋 + 相剋） |
| AT-07 | A (3,3)，敵在 (3,0)…距離 4 | BASIC_ATTACK | `ILLEGAL_TARGET` |
| AT-08 | I 攻擊 c | — | 傷害 2 |
| AT-09 | 任何兵種攻擊 k；k 攻擊任何兵種 | — | 傷害 1（不參與相剋） |
| AT-10 | 目標 shield 2，受 1 傷 | — | shield 1，HP 不變 |
| AT-11 | 目標 shield 2，受 3 傷 | — | shield 0，HP −1 |
| AT-12 | 敵 k HP 1 | 任意攻擊 | `GAME_FINISHED(KING_KILLED)` |
| AT-13 | 同一棋子本回合已攻擊 | 破軍 | `ALREADY_ATTACKED` |

### 4.3 Deployment
| ID | 情境 | 預期 |
|---|---|---|
| DP-01 | 步 4 + 馬 3 = 24 點 | 預算超出 |
| DP-02 | 7 枚非王棋子 | 數量超出 |
| DP-03 | 弓 5 | 兵種上限 |
| DP-04 | 沒有主帥（鎖定時） | 缺少主帥 |
| DP-05 | 主帥在 y=1（seat 0） | 位置非法 |
| DP-06 | 棋子在 y=2 | 位置非法 |
| DP-07 | 未放主帥、非王棋子已 6 枚 | 主帥列仍保留 ≥ 1 空格（驗證通過） |
| DP-08 | 已放 (0,0,0) 超時 | 補足為 (2,2,2)，位置符合 §8.3 |
| DP-09 | 已放 (2,1,0) 超時 | 補足結果唯一且可重現（§8.3 第 4、5 層） |
| DP-10 | 已放 (0,0,4)（16 點）超時 | 不得移除或替換任何騎兵；補 1 枚（依 tie-break 得步兵） |
| DP-11 | 完全空白 | 套用均衡陣預設位置 |
| DP-12 | 同一輸入跑 1,000 次 | 輸出完全相同 |
| DP-13 | 鎖定前呼叫 `projectPlayerState(s, opponent)` | 不含任何對手佈陣、數量、點數、本陣 |
| DP-14 | 全部 65 種合法數量組合 × 隨機位置 | `autoCompleteDeployment` 永遠成功（無解狀態不存在） |

### 4.4 Victory
| ID | 情境 | 預期 |
|---|---|---|
| VC-01 | 擊殺敵主帥 | KING_KILLED |
| VC-02 | 騎兵移動終點 = 空的敵方本陣 | BASE_CAPTURED |
| VC-03 | 主帥離開本陣 | 本陣位置不變 |
| VC-04 | 敵方本陣有棋子 | 移動目標非法 |
| VC-05 | 騎兵直線經過敵方本陣停在後方 | 無勝負 |
| VC-06 | 鐵騎衝鋒終點 = 敵方本陣 | 立即 BASE_CAPTURED，攻擊不結算，無 UNIT_ATTACKED 事件 |
| VC-07 | 騎兵被阻擊停在敵方本陣 | BASE_CAPTURED |
| VC-08 | 擊殺本陣守軍 | 不立即勝利；下一次合法移動入陣才勝 |
| VC-09 | 我方主帥攻陷敵方本陣 | BASE_CAPTURED |
| VC-10 | 連續 20 回合無進展 | DRAW_NO_PROGRESS（hpOnly） |
| VC-11 | 第 60 回合結束 | DRAW_TURN_LIMIT |
| VC-12 | 第 60 回合中斬首 | KING_KILLED 優先 |
| VC-13 | 投降（含對手回合中） | SURRENDER |
| VC-14 | FINISHED 後任何 Action | `GAME_FINISHED` |
| VC-15 | 連續 3 次 AFK Timeout | AFK（詳見 §4.8） |

### 4.5 Cards & Turn
| ID | 情境 | 預期 |
|---|---|---|
| CT-01 | AP 1 使用重擊 | `INSUFFICIENT_AP` |
| CT-02 | 使用不在手上的 instanceId | `CARD_NOT_IN_HAND` |
| CT-03 | 夾擊第一擊擊殺目標 | 第二擊取消；a2.attacked = false；AP −1；卡牌進棄牌堆 |
| CT-04 | 夾擊兩枚為同一棋子 | 非法 |
| CT-05 | 萬箭齊發只指定 1 弓兵 | 合法，AP −1 |
| CT-06 | 通用效果 vs 專屬效果 | 兩種 mode 各自驗證；不可同時使用 |
| CT-07 | 鐵騎衝鋒終點無目標、非本陣 | 非法 |
| CT-08 | 鐵騎衝鋒已移動過的騎兵 | `ALREADY_MOVED` |
| CT-09 | 堅守陣地專屬於弓兵 | 非法；通用於主帥 → shield 1 |
| CT-10 | 牌庫空、棄牌堆 5 張 | 抽牌觸發重洗事件，抽 2 |
| CT-11 | 牌庫與棄牌堆皆空 | 抽牌 no-op，不報錯 |
| CT-12 | 結束回合手牌 8 | 進入 DISCARD 階段；只接受 SELECT_DISCARDS（2 張）；其他行動 → `NOT_ALLOWED_IN_PHASE` |
| CT-13 | 超時手牌 8 | 自動棄 acquiredSeq 最小的 2 張 |
| CT-14 | 護盾於對手回合後、持有者回合開始時清除 | SHIELD_EXPIRED |
| CT-15 | 先手第 1 回合 | AP 1、手牌 6（Q1） |
| CT-16 | 後手第 1 回合 | AP 2 |
| CT-17 | 相同 seed + 相同 Action 序列 | 相同 state hash 與事件 |
| CT-18 | 剩餘 AP 結束回合 | 下回合 AP 不累積 |

### 4.6 Tactical Conversion
| ID | 情境 | 預期 |
|---|---|---|
| TC-01 | ACTION 階段、手上有萬箭齊發 | 0 AP；抽 1；來源卡進棄牌堆；`tacticalConversionUsed = true` |
| TC-02 | 同回合第二次轉換（另一張鐵騎衝鋒） | `CONVERSION_ALREADY_USED`，狀態不變 |
| TC-03 | AP = 0 時轉換 | 合法 |
| TC-04 | 轉換抽到另一張萬箭齊發 | 本回合不可再轉換 |
| TC-05 | 牌庫空、棄牌堆 3 張 | 先洗棄牌堆（不含來源卡）再抽；來源卡最後入棄牌堆 |
| TC-06 | 牌庫空、棄牌堆空、手上只有來源卡 | `NO_CARD_TO_DRAW`，卡牌與次數不消耗 |
| TC-07 | 轉換破軍 / 調兵 | `NOT_CONVERTIBLE` |
| TC-08 | 對手回合、DISCARD 階段、REVEAL、FINISHED | `NOT_ALLOWED_IN_PHASE` / `NOT_YOUR_TURN` |
| TC-09 | 有弓兵與騎兵的陣容轉換 | 合法（不要求缺少兵種） |
| TC-10 | 轉換後 | 所有棋子 moved/attacked 不變；`hadProgressThisTurn` 不變；deadline 不變 |
| TC-11 | 下一個己方回合 | `tacticalConversionUsed` 重置為 false |
| TC-12 | 對手投影 | 只看到來源卡與手牌數，看不到抽到的牌 |

### 4.7 Draw（hpOnly）
| ID | 情境 | 預期 |
|---|---|---|
| DR-01 | 本回合造成 1 HP 損失 | 回合結束 `turnsWithoutProgress = 0` |
| DR-02 | 攻擊完全被護盾吸收 | 計數 +1 |
| DR-03 | 只有移動、抽牌、轉換、取得護盾 | 計數 +1 |
| DR-04 | 計數 19 → 本回合無進展 | 本回合結束 DRAW_NO_PROGRESS |
| DR-05 | 計數 19 → 本回合有 HP 損失 | 歸零，不和局（無 off-by-one） |
| DR-06 | turnNumber 60 結束、無勝負 | DRAW_TURN_LIMIT |
| DR-07 | turnNumber 60 中斬首 | KING_KILLED |
| DR-08 | 同一回合多次 HP 損失 | 只歸零一次，計數 0 |

### 4.8 AFK
| ID | 情境 | 預期 |
|---|---|---|
| AFK-01 | 整回合無任何有效行動且超時 | `consecutiveAfkTimeouts += 1`，事件 `TURN_TIMEOUT{afk:true}` |
| AFK-02 | 有一次有效行動（含戰術轉換）後超時 | Turn Timeout，計數歸零 |
| AFK-03 | 主動 End Turn | 計數歸零 |
| AFK-04 | 連續第 3 次 AFK Timeout | AFK 判負 |
| AFK-05 | AFK, AFK, 正常回合, AFK | 計數 = 1 |
| AFK-06 | 只送出非法行動後超時 | 算 AFK（非法行動不是有效行動） |
| AFK-07 | 佈陣超時 | 不計入 AFK |
| AFK-08 | 第 3 次 AFK 同時達和局條件 | AFK 判負優先 |
| AFK-09 | 斷線但仍在時限內 | 不判負 |

### 4.9 Server Timeout & Concurrency（Phase 5）
| ID | 情境 | 預期 |
|---|---|---|
| ST-01 | `serverTime == deadline` 時送出行動 | 視為超時：先結算 TIMEOUT，行動 `TURN_EXPIRED` |
| ST-02 | 客戶端在 payload 附上較早的時間 | 被忽略 |
| ST-03 | 交易在等待鎖時跨過 deadline | 取鎖後以 `clock_timestamp()` 判定為超時（不用交易開始時間） |
| ST-04 | 上一回合的 TIMEOUT 在新回合到達 | turnId 不符 → no-op，新回合不受影響 |
| ST-05 | 同一 TIMEOUT 重送 3 次 | 只結算一次 |
| ST-06 | TIMEOUT 與正常 END_TURN 同時 | 恰好一個生效；另一個 no-op 或 `STALE_VERSION` |
| ST-07 | 佈陣 deadline 到期、雙方都未鎖定 | 雙方自動補足、鎖定、亮陣，且只發生一次 |
| ST-08 | 惰性 / 對手領取 / 定期清掃同時觸發 | 結果相同且只結算一次 |

### 4.10 Security（Phase 5）
| ID | 情境 | 預期 |
|---|---|---|
| SC-01 | 非本人回合送 Action | 403 / `NOT_YOUR_TURN` |
| SC-02 | 操作敵方棋子 | `UNIT_NOT_OWNED` |
| SC-03 | 送出對手手牌中的 instanceId | `CARD_NOT_IN_HAND` |
| SC-04 | payload 夾帶 damage 欄位 | 被忽略（schema 拒絕多餘欄位） |
| SC-05 | 重送相同 actionId | 回傳第一次結果，version 不變 |
| SC-06 | expectedVersion 過期 | `STALE_VERSION` |
| SC-07 | 兩個請求同時提交 | 恰好一個成功 |
| SC-08 | TIMEOUT 與玩家 Action 同時 | 恰好一個成功，另一個 `STALE_VERSION` |
| SC-09 | 以對手 JWT 讀取 match_secret_state / 對手 player_view | RLS 拒絕 |
| SC-10 | 佈陣期間訂閱 Realtime | 收不到對手任何佈陣資訊 |
| SC-11 | 重連 | 只收到自己的 PlayerView |
| SC-12 | 對局進行中請求 replay | 拒絕（含 seed） |

## 5. Regression Strategy
1. **Golden replays**：Phase 1 完成時產生 100 個固定 seed（Random AI + Balanced AI 各 50）的 replay 與 hash，存在 `packages/engine/test/golden/`。
2. 任何改變 hash 的 PR 必須：(a) 標註為規則變更；(b) 更新 `rulesetVersion`；(c) 重新產生 golden 並在 PR 描述中說明差異。
3. 分析腳本（`scripts/analysis`）輸出納入 CI 比對：規格數值變更時，腳本輸出差異必須隨 PR 一起更新。
4. 模擬器 S0 縮小版（10,000 場）作為規則 PR 的必跑項目。

## 6. Phase 0.1 分析腳本測試（已實作）

位置：`scripts/analysis/tests/test_rules_and_analysis.py`（unittest，35 項）。執行：
```bash
python3 -m unittest discover -s scripts/analysis/tests -t scripts/analysis -v
```

| 類別 | 主要斷言 |
|---|---|
| Ruleset Config | 三個 ruleset 牌組皆 30 張 / 10 種；v1.2 數值（王 HP 4、夾擊/萬箭 1 AP、轉陣/調兵 3、戰術轉換每回合 1、hpOnly 20/60、AFK 3）；v1.1 對照保留；`CARD_CATALOG.md` 表格與 `GAME_RULES.md` 兵種表和 `rulesets.py` 一致 |
| Army Composition | 65/12/5/17；預設陣容合法；自動補足組成唯一、不超預算 / 數量 / 兵種上限；空白 = 均衡陣；位置合法、決定性、不移動既有棋子；主帥中央優先；不接受敵方資訊 |
| Movement / Parity / ZOC | 王 8/3 格；弓兵只到同色 25/24 格；轉陣可達全盤；騎兵不轉彎、不穿越；阻擊停止、可離開、重疊；v1.0 騎兵可轉彎 |
| Sequential Action Search 最小反例 | 前一枚移開後可經過；前一枚移入後阻擋；步兵死亡立即解除阻擊；夾擊第一擊擊殺不消耗第二枚攻擊次數；衝鋒入陣即勝且無目標非本陣不合法；阻擊格 = 本陣仍攻陷；主帥死亡後無合法行動；每枚棋子每回合 1 次移動；v1.1 夾擊 2 AP；witness 以真實 HP 重播 |
| Deck / Conversion | 超幾何；A/B utility 定義；轉換先抽後棄、不會抽回來源、牌庫空先重洗；被拒絕時狀態不變；MC 同 seed 結果相同 |
| Card Efficiency | v1.1 零收益模式恰為 4 個；v1.2 為 0 |
| Outputs | 每份報告標明自己的 ruleset，版本目錄互不覆蓋 |

CI（`.github/workflows/analysis-ci.yml`）另外驗證：重新產生的報告與提交版本逐位元相同；同 seed 執行兩次輸出相同；任何失敗皆回傳非零 exit code。

## 7. Phase 1A.1 Engine 測試（已實作）

| 檔案 | 案例 |
|---|---|
| `tests/game/engine/state-invariants.test.ts` | **F01**：turn 1 AP 0/1 合法、2 非法；turn 2/3 AP 2 合法；任意回合 AP 3、負數、小數、NaN、±Infinity 非法；非法首回合 AP 的 BASIC_MOVE / BASIC_ATTACK → `INVALID_STATE` 且狀態、AP、版本、事件不變；seat 1 先手時依全域 turnNumber 判定。**F02**：王 0/1 合法、2/999 非法；步兵 0/1/2 合法、3 非法；弓 / 馬 1 合法、2 非法；負數、小數、NaN、Infinity 非法；非法護盾 → `INVALID_STATE`；護盾完全吸收不設定進展。**F03**：均衡、鐵壁、突擊、箭雨、只有主帥、未用完預算合法（雙方 seat）；5 步、5 弓、5 馬（成本 20 仍非法）、4 馬 + 2 步（22 點）、4 步 + 3 弓（8 枚、21 點）、兩王、戰鬥中缺王非法；合法 KING_KILLED 結算與擊殺後剩餘軍隊合法；離開佈陣區合法；非法軍隊 → `INVALID_STATE`。**強化**：列舉、safe integer、結果一致性（含 BASE_CAPTURED、DRAW / SURRENDER 結構）。helper 以自訂 ruleset 驗證確實讀取設定 |
| `tests/game/engine/executable-consistency.test.ts` | **F04**：7 個情境（雙方 seat、首回合 1 AP、AP 0/1/2、已移動 / 已攻擊、阻擊與阻擋、角落 / 邊 / 中央、四兵種）× 雙方 seat × 每枚棋子 + 不存在的 id：`getExecutableMoves` == 49 格（另加 4 個非法座標）逐一 `validateAction` 的結果；`getExecutableAttackTargets` == 所有棋子 id（另加不存在的 id）逐一 `validateAction` 的結果；無重複、(y, x) 排序、不修改輸入。9 種非法狀態 → `[]` 與 `INVALID_STATE`；7 種資格不符 → `[]`；幾何查詢在簡化棋盤上仍可用 |
| `tests/game/regression/architecture.test.ts` | 無循環 import；`domain` / `config` / `board` / `movement` / `combat` 不 import `engine` 或 `testing`；index 不 import fixtures |

## 8. Phase 1B Engine 測試（已實作）

| 規格段落 | 檔案 | 案例 |
|---|---|---|
| A. PRNG | `tests/game/random/prng-and-deck.test.ts` | mulberry32 參考序列（seed 1 前 5 值）、純函式、uint32 驗證、`randomInt` 範圍 / 非法上界 / 7 萬次 χ² 均勻性（固定 seed）、雙席串流不同、非法 seed、shuffle 為排列且不修改輸入 |
| B. 牌庫 | 同上 | 30 張、各卡種張數、洗牌後指派 id、抽牌順序、中途重洗事件順序、兩疊皆空少抽、重洗、棄牌順序、所有權只看手牌、守恆檢查的 5 種違規 |
| C. 卡牌效果 | `tests/game/cards/card-effects.test.ts` | 10 種卡 × 專屬 / 通用：傷害加成、AP、行動次數、夾擊取消、行軍依序結算、疾行 / 轉陣 profile、萬箭齊發集火與兵種限制、衝鋒（移動後攻擊、攻陷本陣不得帶目標、已移動 / 已攻擊）、堅守（2 / 1、不疊加、不可給敵方、非進展）；驗證順序 |
| D. 交易 | `tests/game/cards/transaction-and-conversion.test.ts` | 第二步失敗完整回滾（state 物件、手牌、RNG、版本）、`validateAction` 一致且純、AP 只扣一次且不重複收基本費、勝利提前結束（`GAME_FINISHED` 最後）、行軍勝利後跳過第二步但仍驗證宣告、凍結與不可變 |
| E. 戰術轉換 | 同上 | 0 AP、先抽後棄、每回合一次（兩種來源共用）、不可轉換的卡、牌庫空重洗（不含來源卡）、無牌可抽（實驗 ruleset）、非自己回合 |
| F/G. 回合 | `tests/game/turn/turn-lifecycle.test.ts` | createBattle（手牌 6/4、AP 1、事件順序、決定性、firstSeat 1、9 種非法 setup）、END_TURN 換手、DISCARD 與 SELECT_DISCARDS 全部邊界、護盾到期時機、牌庫耗盡、TIMEOUT stale / 重複 / 非玩家 Action / 自動棄最早 / AFK 計數與重置 / DISCARD 共用期限、3 次 AFK 判負、20 無進展和局與重置、60 回合和局與優先序、AFK ＞ 和局（且不更新計數）、投降（雙方、對手回合、DISCARD、結束後、佈陣中）、版本溢位 |
| H. 查詢 | `tests/game/cards/legal-queries.test.ts` | 10 卡 × 2 mode：`enumerateLegalCardPlays` == 獨立暴力 oracle（含不存在 id、棋盤外座標）、soundness、無重複、不修改輸入；modes / playable（含 AP 0 只剩轉換）；衝鋒目標依選定終點；行軍可結束或選第二枚；非法狀態回傳空 |
| I. 不變式 | `tests/game/engine/state-invariants-1b.test.ts` | 23 種違規逐條（卡牌遺失 / 重複 / 外來、RNG、AFK、手牌上限三種、DISCARD 兩種、暫態 phase、奇偶、firstSeat、60 回合、無進展、旗標型別、AFK / DRAW 結果語意、players 形狀）與合法結束狀態、雙方同時站本陣 |
| 解析 | `tests/game/engine/parse-action-1b.test.ts` | 新 Action 的合法形狀與 16 種注入 / 錯誤形狀 |
| J. 回歸 | `tests/game/regression/complete-matches.test.ts` | 卡牌斬首、衝鋒攻陷、萬箭集火、護盾擋傷與到期、牌庫耗盡重洗、無進展和局、AFK 判負、投降；6 個固定 seed × 160 步隨機合法序列：每步不變式、版本 +1、輸入不變、`GAME_FINISHED` 最後、同 seed 重播完全相同，且序列實際涵蓋出牌、轉換、超時、棄牌、護盾與結束 |
| 架構 / API | `architecture.test.ts`、`ruleset-and-api.test.ts` | `random` 不依賴任何模組；下層不 import engine / cards / turn；cards / turn 不 import 公開驅動程式；公開 API 清單；17 個新的不公開原語 |

## 9. Phase 1B.1 Hardening 測試（已實作）

| 項目 | 檔案 | 案例 |
|---|---|---|
| F01 稀疏陣列 / runtime 輸入 | `tests/game/engine/input-hardening.test.ts` | 規格要求的 18 項：MARCH `new Array(1)`、REPOSITION `new Array(2)`、ARROW_VOLLEY 稀疏、前合法後空洞、前空洞後合法、`undefined` / `null` / 數字 / 字串元素、未知欄位、PINCER 空洞、SELECT_DISCARDS 稀疏 / 非法元素 / 重複 ID；另含巢狀座標、超長清單、array-like、symbol key、class instance、null-prototype（合法）。每案：`validateAction` / `applyAction` 不拋例外、錯誤碼正確、回傳原 state reference、RNG / AP / 手牌 / 棋盤 / 行動次數 / 版本完全不變、payload 不被修改 |
| F02 查詢驗證 | `tests/game/cards/legal-queries-hardening.test.ts` | 16 種非法狀態（players 長度、空洞 / null / undefined 席位、手牌非陣列 / 空洞 / null、ruleset / random 版本、重複棋子 ID、卡牌數量、外來 ID、AP 超出、暫態階段、FINISHED）× 7 個查詢；非法 seat / 非己方回合 / 未持有 / 牌庫中的卡 / 錯誤 mode；DISCARD；AP 不足；非法 / 過長 / 格式錯誤 / 種類不相容前綴；`null` vs `"null"`；衝鋒攻陷本陣與移動後目標；多步移動第一步改變第二步；5 卡 × 2 mode 選擇樹完整走訪（穩定、無重複、無死路、完整） |
| F02 oracle | `tests/game/cards/legal-queries.test.ts`（保留） | 10 卡 × 2 mode 與獨立暴力 oracle 完整比對 |
| F03 DISCARD AP | `tests/game/turn/discard-ap.test.ts` | 2 / 1 / 0 AP END_TURN、HP 進展保留、未超限直接換手、DISCARD 有 AP 非法、拒絕 BASIC_MOVE / BASIC_ATTACK / PLAY_CARD / TACTICAL_CONVERSION / END_TURN、超時自動棄最早兩張且非 AFK、雙方在 DISCARD 投降、版本只 +1、AFK 計數語意 |
| F04 終局矩陣 | `tests/game/engine/result-matrix.test.ts` | 規格 24 項（合法 6 種原因、第 60 回合斬首 / 攻陷 / 投降、AFK 優先、NO_PROGRESS 優先、所有矛盾組合）+ 勝方 / 敗方與 activeSeat、DISCARD 中斬首、雙方 AFK 達門檻、非 AFK 結果帶門檻計數、無進展計數 ≤ 已完成回合 |
| F05 ID 與隱私 | `tests/game/view/card-identity-and-privacy.test.ts` | ID 唯一、雙席不相交、格式、不依牌庫順序、不編碼卡種（40 seeds）、同 seed 重現、version 1 卡種順序相容、重洗不改 ID、碰撞處理；自己 / 對手 / 觀戰 / 非法 viewer 的抽牌、出牌、轉換、棄牌投影；投影純度；allowlist 不轉發未知欄位 |
| 情境 A–E | `tests/game/regression/hardening-scenarios.test.ts` | A 稀疏行軍後合法重送；B DISCARD 超時；C DISCARD 中投降（雙方）；D 第 60 回合卡牌斬首 / 衝鋒攻陷；E createBattle → 出牌 → 轉換 → 棄牌 → 重洗的私密資訊、守恆與決定性 |
| Property | `tests/game/regression/complete-matches.test.ts` | 原 6 seeds × 160 步，另加：每 3 步一個格式錯誤 / 非法 Action 必須安全拒絕且不推進 RNG；DISCARD AP = 0；60 個 ID 全域唯一；每回合戰術轉換 ≤ 1；雙方投影不含對方任何 CardInstance ID |
| Benchmark | `tests/bench/legal-card-queries.perf.ts`（`npm run bench`，不在 `npm test` 中） | 見 CARD_ENGINE_IMPLEMENTATION §8.2 |


## 10. Phase 1C 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| B / D 軍備、預設陣型、自動補足 | `tests/game/deployment/army-and-autofill.test.ts` | 93 | Python ↔ TS 合法軍隊集合 / 成本 / 棋子數；65 / 12 / 5 / 17 兩邊各自計算；4 種預設陣型（雙席合法、GDD 數量、與 Python 表相同、多弓兵雙色）；部分 / 完整佈陣 12 種違規；65 種已放置組成的補足組成與 Python 相同；空白 → BALANCED；520 個 Python 參考盤面（seat 0 + 鏡射 seat 1）位置完全相同；2,000 個固定 seed 隨機部分盤面的 property test（合法、保留、決定性、不重疊）；主帥 tie-break；弓兵奇偶；騎兵側翼；不接受對手資料的簽名 |
| A / C / D / E / F / G 生命週期 | `tests/game/match/lifecycle.test.ts` | 22 | 初始化；放置 / 移動 / 移除退點 / 清空；非法區域、前排主帥、重疊、超預算、第二主帥、第 5 步兵；主帥名額；對手 id 與不存在 id 同一錯誤；重放主帥換新 id；預設陣型不鎖定；鎖定後 7 種操作全部拒絕；鎖定需主帥且不補足；手動補足保留 id 且不鎖定、與對手無關；超時（雙方空白 / 一方鎖定 / 獨立補足 / stale / 重複 / 錯誤 match / 偽造）；超時不算 AFK；亮陣（一方鎖定不亮、同步亮陣、REVEAL 拒絕所有 Action）；400 seeds 先手比例 40–60% 且與陣型無關；戰鬥初始化（30 張、4 / 6 張、1 / 2 AP、id / 位置 / 本陣不變、版本延續、重複 REVEAL_COMPLETE stale）；版本溢位 |
| 狀態驗證 | `tests/game/match/match-validation.test.ts` | 27 | DEPLOYMENT 13 種、REVEAL / BATTLE 8 種非法狀態；1B.1 P2-A（AFK 有玩家行動、AFK / DRAW AP > 0、AFK 計數 vs 先後手已完成回合、第 60 回合立即勝利仍合法） |
| 解析 | `tests/game/match/parse-match-input.test.ts` | 41 | 8 種合法；24 種非法（未知兵種 / 預設、seat、NaN、Infinity、小數、陣列 / 稀疏座標、注入 hp / shield / cost / owner / id / phase / locked、偽造 3 種系統 Command…）皆不改變狀態、不消耗 id；系統 Command 解析 |
| H 隱私 | `tests/game/match/privacy.test.ts` | 11 | 自己的佈陣視角；對手 / 觀戰 / 7 種非法 viewer 看不到秘密陣型、seed、版本、計數器；**non-interference**（兩組不同敵方陣型與編輯歷史 → 位元組相同的己方視角、相同的己方 id）；秘密事件只給擁有者；未知事件 fail-closed；REVEAL / BATTLE / FINISHED 投影；投影為 allowlist 複本；AI 邊界（合法行動與對手陣型無關、全部可接受、不含對手手牌） |
| I Replay | `tests/game/replay/replay.test.ts` | 9 | 完整對局重播位元組相同；決定性；竄改偵測；非法 entry index；版本不相容；結構錯誤；不修改輸入 |
| 完整對局 A–F | `tests/game/regression/match-scenarios.test.ts` | 6 | A 手動佈陣 → 斬首；B 雙方超時；C 手動低支出；D 非中央主帥移動後攻陷本陣；E 隱藏資訊端到端；F 過期系統 Command。全部重播比對 |
| 架構 | `tests/game/regression/architecture.test.ts` | +1 | deployment 下層、view 只依賴 domain / config、match / replay / ai 分層 |

既有測試：保留全部 648 個；其中 16 個因 Phase 1C 調整（含義不變）：公開 API 清單 / 不公開原語清單（2）、分層清單（1）、以及 1B.1 P2-A 新不變式使手工建立的 AFK / DRAW 終局 fixture 需要 AP 0 或足夠的已完成回合數（13）。

## 11. Phase 1C.1 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| F01 optimized vs legacy oracle | `tests/game/ai/agent-context.test.ts` | 37 | 30 個固定狀態 × 雙方（4 兵種、4 預設、空 / 部分 / 預算滿 / 數量滿 / 缺主帥 / 鎖定 / id 耗盡 / 剩 1 id / 版本溢位、REVEAL、真實戰鬥開局 ×4、全部 10 張卡、8 張手牌、AP 0 / 1 / 2、轉換已用、已移動 / 已攻擊、ZoC、護盾、DISCARD、非己方回合、FINISHED）+ 佈陣與戰鬥固定 seed 隨機漫步每一步比對；清單相同（含順序）、無重複、決定性、不修改狀態；`INVALID_SEAT` / `INVALID_STATE`；context 只有 3 個 key；靜態掃描：程式碼不含 `applyMatchAction` / `match-engine`，恰一次 `validateMatchState` |
| F02 / F03 | `tests/game/match/structure-and-reveal.test.ts` | 70 | REVEAL 23 種非法（owner 2 / -1 / null / "0" / 缺 / 0.5、未知兵種、重複 id、重疊、錯邊、主帥前排、未滿血、maxHp、護盾、缺本陣、本陣 ≠ 主帥、本陣不在主帥列、稀疏、null、undefined、多一枚非法 owner、超過軍備、非 Engine id）；41 種畸形 MatchState（null / undefined / 數字 / 字串 / {} / 陣列 / 未知 kind / 缺欄位 / 稀疏陣列 / null 項 / 非整數座標 / 錯誤版本 / 缺 battle / turn / players / units / 卡牌區 / 錯誤 result…）+ 1e9 稀疏陣列；每一種：驗證器不丟例外、`applyMatchAction` 與 3 種系統 Command 回 `INVALID_STATE`、同一參考、無事件、不修改輸入、`createAgentContext` 回 `INVALID_STATE`；DEPLOYMENT revision / id 碰撞不變式 |
| Non-interference | `tests/game/ai/non-interference.test.ts` | 6 | 佈陣：4 種不同敵方陣型 / 歷史 → 己方 context 與可見事件位元組相同；只有鎖定狀態公開；戰鬥：3 seeds × 3 種重新分配對手隱藏手牌 / 牌庫（雙向）→ 相同；observation 不含對手卡牌 id / 己方牌庫 id / seed / RNG；spectator 與無效 viewer；未知事件 |
| Property（固定 seed，非平衡證明） | `tests/game/ai/properties.test.ts` | 10 | 3 場 agent-context 驅動的隨機對局：所有合法行動都被接受且結果合法、版本 +1；失敗無副作用；查詢不推進 RNG / 不消耗 id；REVEAL 無非法 owner、id 唯一、本陣不變、版本單調；observation 無對手秘密；對手隱藏區不影響己方合法行動；隨機刪欄位 / 設 null 不丟例外；Replay 精確重播與筆數限制；決定性；涵蓋全部階段 |
| F05 Replay 限制 | `tests/game/replay/replay-limits.test.ts` | 6 | 見 REPLAY_SPEC.md §7 |
| 情境 A–F | `tests/game/regression/phase-1c1-scenarios.test.ts` | 7 | A AI context 走完佈陣到開戰；B 非法 owner 亮陣；C 最佳化戰鬥 context = oracle 並出牌（AP / 手牌 / 棄牌 / 版本）；D 佈陣與戰鬥隱藏資訊隔離；E Replay 超限不執行；F 本陣在整場紀錄與重播中不變（含主帥移動、出牌、換回合） |
| Benchmark | `tests/bench/agent-context.perf.ts`（`npm run bench`） | — | 10 情境 before / after，見 AI_INTEGRATION_SPEC.md §6；斷言 after 0 次 `applyMatchAction`、1 次 MatchState 驗證 |

既有測試調整（含義不變）：`createAgentContext` 呼叫改用測試 helper `agentContext()`（回傳型別變更）；版本溢位 fixture 改為滿足 `r₀ + r₁ = stateVersion`；未知 kind 的訊息；Replay「final 版本竄改」改為在重播前以 `REPLAY_MALFORMED` 偵測、「插入非法 entry」同步更新 final 版本；公開 API / 不公開清單。

## 12. Phase 1D.1 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| A Strategy contract | `tests/game/ai/strategies.test.ts` | 5 | 六種策略初始化；未知 id / 11 種非法設定拒絕；回傳一定在合法清單、不是系統 Command、不投降；`NO_LEGAL_ACTION` / `INVALID_CONTEXT` / `INVALID_CONFIG`；`allowSurrender` 只給測試策略；`createStrategy().decide` = `chooseAgentAction` |
| §31 戰術情境 A–H | 同上 | 10 | 移動後攻擊、解除阻擋、立即攻陷、卡牌勝利（破軍 / 衝鋒 / 萬箭第一箭）、護盾、提前勝利、AP 0、無可用專屬卡、防禦危機、條件式威脅 |
| §37 差異化 | 同上 | 5 | 攻防取捨、本陣壓力 vs 物質、多步組合、RANDOM seed、六策略簽章 |
| B Randomness | `agent-random.test.ts` | 5 | 固定 seed 重現、席位 / seed 不同串流、≠ Engine 牌庫串流、不修改輸入、抽樣順序、分層 vs 均勻 |
| C Deployment | `ai-deployment.test.ts` | 7 | 六策略 × 雙方合法完成並鎖定（≤ 3 步）、風格預設、Host 指定陣容優先（6 種極端組成 × 6 策略）、CLEAR 只一次、非法指定 → `INVALID_CONFIG`、實驗 Ruleset fallback、不讀敵方陣型 |
| D Evaluation | `evaluation.test.ts` | 12 | 主帥價值、HP / 護盾、相剋、可達格 = 正式合法移動、ZoC 與直線、本陣固定、三種威脅分類、席位鏡射、終局支配、卡牌效用、信念、有限分數 |
| E/F/G Canonical & Privacy | `ai-privacy-canonical.test.ts` | 7 | 不同敵方手牌 / 牌庫 → 決策 / 分數 / 節點 / 亂數相同；己方牌庫順序不影響（不偷看抽牌）；sandbox 只依 view；決策不碰權威狀態；exact / search / semantic key；代表者被 Engine 接受；同群組結果相同 |
| §41 Property | `ai-properties.test.ts` | 4 | 3 場 smoke 對局取樣：六策略合法、凍結輸入不變、決定性（含診斷與亂數）、有限分數、預算不超過、Host 執行後狀態合法；極小預算耗盡；同 seed 重現整場 |
| H Full match (CI) | `smoke.test.ts` | 3 | 3 場全流程（佈陣 → 亮陣 → 戰鬥 → 結果）、極端陣容、無騎兵的 Cavalry Rush、KING_KILLED / BASE_CAPTURED / DRAW 終局 |
| P2-01 | `tests/game/match/experimental-presets.test.ts` | 8 | 實驗 Ruleset 預設陣型驗證、oracle 比對、空白自動補足、超時、FIXED_COMPOSITION 放置 |
| P2-02 | `tests/game/replay/replay-limits.test.ts` | +2 | recorder 筆數上限、最壞 entry 大小上界 |
| Full smoke | `tests/smoke/ai-smoke.smoke.ts`（`npm run smoke:ai`，CI 獨立 job） | 1（96 場） | 84 場矩陣 + 12 場極端陣容；0 失敗 / 0 非法 / 0 投降 / 0 超過上限；十種卡牌都被使用 |
| Benchmark | `tests/bench/ai-strategy.perf.ts`（`npm run bench`） | — | 10 情境 × 6 策略，見 AI_BENCHMARK_REPORT.md |

既有測試修改：`tests/game/regression/ruleset-and-api.test.ts`（公開 / 不公開清單）。其餘既有測試未修改。

## 13. Phase 1D.1a 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| F01 / §9–§10 | `tests/game/ai/evaluation-hardening.test.ts` | 15 | 放棄 AP 的機會成本（TURN_END vs LEGACY）；開局 4 seeds × 4 策略不 END_TURN；安全攻擊被採用；防守留守允許 END_TURN（`END_TURN_HIGHEST_SCORE` + 分差）；AP 0 → 轉換或 `AP_EXHAUSTED`；one-ply = TACTICAL 深度 1；急迫度隨計數上升且有界；count 18 不犧牲本陣；移動 / 完全吸收不是進展；和局邊界 18 / 19 / 19+進展 / 60 / 60+立即勝利；落後接受（`DRAW_PREFERRED`）/ 領先避免和局；預覽不讀隱藏資訊；RANDOM 不受評估模型影響；診斷 OFF / SUMMARY / DETAILED 行動與亂數相同 |
| F02 / §16 | `strict-deployment.test.ts` | 9 | FIXED_COMPOSITION / FIXED_PRESET 精確建立、不 AUTO_COMPLETE、只在完成時 LOCK；外來盤面只 CLEAR 一次；必要步驟不合法 → `DEPLOYMENT_TARGET_UNREACHABLE`；部分可達；超出容量 → `INVALID_CONFIG`；STRATEGY_DEFAULT 仍可 fallback；Host 驗證偵測組成 / 位置 / 成本不符、只比較己方棋子 |
| F04 | `immediate-win.test.ts` | 17 | 13 種勝利情境（基礎攻擊 / 移動、破軍、重擊、夾擊與第一擊即勝、萬箭、衝鋒擊殺 / 攻陷、調兵、疾行、行軍、轉陣）× 5 種策略 × 預設 / 1 候選預算；引擎確認勝利；`IMMEDIATE_WIN` 與 resolver 計數；非致命主帥攻擊不遮蔽；護盾 / 本陣被佔 / 路徑被擋不誤報；預篩健全；RANDOM 契約與重現 |
| F03 / F05 / F06 / F07 / §27 | `hardening-contracts.test.ts` | 29 | 工作量計數一致、根合法數 ≠ 搜尋候選、`provenSemanticMergeCount = 0`；三種預算的耗盡原因；dry-run 預算只產生合法前綴；工作量決定論；13 種非法設定（NaN、Infinity、巢狀拼錯、卡牌 id 拼錯、組成缺鍵 / 多鍵、null、未知模型、超上限、未知頂層鍵）；省略 ≠ null、非 plain / `__proto__` 拒絕、預設深度凍結；Ruleset 相依檢查；context guard 6 種畸形 → `INVALID_CONTEXT`；牌庫空時轉換期望 = 棄牌堆（不含來源）、不模擬抽牌 |
| §34 完整對局 A–F | `match-regressions.test.ts` | 6 | 攻擊型風格開局有傷害、AP 守恆（給予 = 花費 + 放棄 + 終局未用）、卡牌統計一致、和局訊號只在和局出現；防守鏡像；4 種極端陣容 REVEAL 驗證；極小預算整場合法且回報耗盡（每步重新驗證狀態）；和局只來自正式規則；診斷 OFF / SUMMARY 行動序列相同 |
| 隱私（更新） | `ai-privacy-canonical.test.ts`（未修改） | — | 以 DETAILED 診斷整體快照：1D.1a 新增的工作量計數、breakdown、END_TURN 原因、`turnEndDraw` 自動納入「不同隱藏資訊 → 位元組相同」的比較 |
| Paired experiment | `tests/smoke/ai-experiment.smoke.ts`（`npm run smoke:experiment`，手動；不在 CI） | 1（96 場） | `AI_EXPERIMENT=A|B|C`、`AI_MANIFEST=IN|OOS`、`AI_OUT=…json`；輸出逐場 JSON（seed、設定、陣容、結果、分析）；報表 `scripts/reports/ai_smoke_compare.py` |
| Benchmark | `tests/bench/ai-strategy.perf.ts` | — | 12 情境（新增低預算、無進展門檻附近）、工作量欄位、元件時間、診斷 OFF / DETAILED |

既有測試修改：`evaluation.test.ts`（`DEFAULT_WEIGHTS.BALANCED` → `DEFAULT_WEIGHTS.TURN_END_1D1A.BALANCED`，權重表多一層評估模型）；`ruleset-and-api.test.ts`（公開 / 不公開清單）。Vitest 1062 → 1138。

## 14. Phase 1D.1b 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| F08 硬預算 | `tests/game/ai/search-budget.test.ts` | 26 | 以 `vi.mock` 包裝 `resolvePlayCardInContext` 計算**真實 resolver 呼叫次數**。A：生成上限 1 / 2 / 3 / 7 時多移動、多攻擊、多棋子盤面只產生前綴；剛好用完 = `NONE`、少 1 = 耗盡。B：MARCH / REPOSITION / ARROW_VOLLEY / CAVALRY_CHARGE / PINCER / MOBILIZE / FORTIFY 在只剩 1 個生成額度時 resolver 恰好呼叫 1 次；完整列舉時 resolver 次數 = dry-run 數；非法候選消耗 generated + dry-run 但不增加 legal；generated 先耗盡 / dry-run 先耗盡 / 同時耗盡（generated 優先）；被拒的請求不消耗任何額度；卡牌被拒後不再列舉後續卡牌、轉換仍計入；Host 根合法清單不受影響。C/D：maxGenerated / maxDryRuns / maxEvaluated / maxExpanded / maxDepth = 1 與全部 = 1，三種盤面（高分支、可轉換、真實對局）× TACTICAL / BALANCED / DEFENSIVE：回傳根合法行動、所有計數 ≤ 上限、同輸入位元組相同（含下一個 AI 亂數狀態）、不修改輸入。E：極小預算下不同的對手隱藏資訊 → 位元組相同的決策。性質測試：預算 1 / 2 / 3 / 7 / 16 / 64 / 256 / 預設的所有生成 × dry-run 組合（3 盤面），resolver 次數 = dry-run、計數 ≤ 上限、legal ≤ generated |
| F09 | `tests/game/ai/conversion-draw.test.ts` | 9 | AP 0 + 無進展和局 / 第 60 回合 → 轉換值 = 和局值；AP > 0 + 確定和局 → 保留期望值；不會和局（count 18、count 19 但本回合已有進展）→ 不變；牌庫空時抽牌池 = 不含來源的棄牌堆；己方牌庫順序不影響；LEGACY 不變、RANDOM 不受影響；可重現 |
| Smoke 預算違規 | `tests/smoke/ai-smoke.smoke.ts`、`tests/game/ai/smoke-runner.ts` | — | Host 比對每個決策的 `work` 與該席位 `search` 設定；`budgetViolations` 必須為 0（與 `budgetExhaustions` 分開）；`smoke:experiment` 輸出 `budgetViolations`、`maxWork` |
| Benchmark | `tests/bench/search-budget.perf.ts` | — | 7 個情境（高分支移動卡、多棋子攻擊卡、預設、極小、生成耗盡、dry-run 耗盡、立即勝利），只用決策 API，可在 1D.1a commit 上執行做前後比較 |

既有測試未修改。Vitest 1138 → 1173。

## 15. Phase 1D.2 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| A Experiment Config | `tests/simulator/experiment-config.test.ts` | 55 | 合法設定與明確預設；八種參考陣容組成與成本（由 Ruleset 計算）；configHash 忽略執行欄位、隨影響對局的欄位改變；不修改輸入；未知欄位（頂層 / 巢狀 / patch）、null、schema、id；陣容（未知、超預算、保留 id、缺鍵、在實驗 ruleset 下不合法、重複）；ruleset（未知 patch、patch baseline、id 格式、無 patch、牌庫張數改變、卡牌 AP、未知卡、**兩個 id 內容相同**、id 重複、NaN）；AI 設定（未知策略、卡牌偏好拼錯、NaN 權重、超過預算上限、非物件 search、覆寫 deployment、未允許的投降）；全域搜尋預算；worker 數量 6 種、master seed 7 種、replication 4 種非法值；replay policy；一次列出所有問題 |
| B Manifest | `experiment-manifest.test.ts` | 13 | 相同設定 → 位元組相同、與執行設定無關；case / match id 唯一、Engine 推導先手 = 預期；seed 用途分離且不重複；**改名複製的 case 被判定為重複輸入**；偽造 inputKey / seed、未重算 hash 被拒；輸入 key 不含執行參數；32 位元 seed 碰撞（注入）被偵測並決定性解決；鏡像只產生一次、交替先手；每 4 場席位 × 先手完全平衡；ruleset 變體共用 seed（CRN）但輸入不同；策略矩陣 21 配對 / 84 場；**正式 7,200 場 dry run**（36 × 200、0 重複、先手 3,600/3,600、四組合各 1,400、hash 釘住） |
| C/F/H Runner | `match-runner.test.ts` | 16 | 完整生命週期（佈陣 → 亮陣驗證 → 戰鬥 → 結束、AP 守恆、決定性）；正常和局；立即勝利（主帥 HP 1）；INVALID_ACTION、AGENT_FAILURE（陣容不可達、未允許投降）、SAFETY_CAP_EXCEEDED ×3、BUDGET_VIOLATION、陣容 / 先手 MISMATCH、host 失敗結果；replay 不改變結果且可重播、筆數上限只產生 replayError；DETAILED 診斷不改變對局並受記錄上限；隱私：AI 輸入只有 `{context, rules, randomState, config}` |
| E Statistics | `statistics.test.ts` | 13 | Wilson 參考值、n = 0；ratio / mean / percentile 無 NaN；三種勝率定義與分母；全和局；無完成對局；失敗不進入勝負和；鏡像排除與不重複計數；訊號非互斥、AP 守恆；結果順序無關、重複結果拒絕；CSV 固定欄位與跳脫；Markdown 標示；SAMPLE_RATE 只依 case id；REPRESENTATIVE 依 manifest 順序 |
| D/G Node | `tests/simulator/node/parallel-and-resume.test.ts` | 8 | 1 / 2 / 4 workers 逐 case 與 digest 相同、報表依 case 排序；worker 當機 / 結束 → 只有該 case WORKER_FAILURE、pool 替換；中斷 → resume 不重跑且結果等於完整執行；config / manifest / AI policy / random 版本不同拒絕 resume、fresh run 遇到 checkpoint 拒絕、無 checkpoint 拒絕 resume；retry-failed 只重跑失敗、restart 重新開始；截斷的最後一行被忽略；失敗重現檔；CLI validate 0/1、> 1,000 case 需子集合、dry run |
| Patches / integrity | `tests/simulator/rulesets-and-validation.test.ts` | 28 | 每種 ruleset patch 只改變自己的欄位（在副本上，baseline 不變、凍結）；內容 hash 不含 id；重複 patch 拒絕；10 種非法 patch；依 ruleset 的陣容合法性；manifest 的 6 種標頭不符與 7 種 case 錯誤被拒；EXPLICIT 矩陣；batch 守衛 |
| SHA-256 | `tests/simulator/node/hash.test.ts` | 12 | 與 Node `crypto` 比對：空字串、兩個區塊、padding 邊界、2 / 3 / 4 位元組 UTF-8、孤立 surrogate、長字串；`hashJson` 與鍵順序無關 |
| I Search regression | `tests/game/ai/search-budget.test.ts`（修改） | — | 根合法集合測試改為重建 context 後比較完整 action key 集合，並逐卡與 `enumerateLegalCardPlays` 比對 |

Vitest 1173 → 1318（+145）。Python unittest 39（不變）。CI 新增 `simulator` job（所有設定驗證、負面範例必須被拒、7,200 dry run、1 / 2 workers digest 相同、0 違規 / 0 失敗）。

## 16. Phase 1D.2a 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| F02 結果驗證 / F05 樣本範圍 | `tests/simulator/result-validation.test.ts` | 7 | 真實 runner 結果（和局、勝利、失敗，JSON 往返）通過；身分不符 5 類（case id、match id、ruleset hash、random 版本、AI policy 版本）與換 case；改 winner / 統計但保留舊 digest；COMPLETED + null、失敗 + WIN、COMPLETED + 預算違規、非法 / 不符先手；**突變表 40 條規則逐一觸發**（每個突變重新計算 digest，證明是規則本身拒絕）；`assertValidResults`（報表邊界）；競賽 / 行為 / 失敗分母（鏡像一場兩席觀察）、預算分開、CSV 欄位名稱、Not attempted、子集合標示 |
| F01 / F03 / F04 / F06 / F07 / §12 | `tests/simulator/node/reliability.test.ts` | 37 | JSONL：完整、不完整尾端（位元組位移 ≠ 字串長度）、截斷的 UTF-8 字元、無換行的完整紀錄、中間壞行 / 有換行的壞行 / 空行 / 非 UTF-8 / 非紀錄、只有壞的第一行、掃描後檔案被改動、關閉後寫入；checkpoint schema（v1 / v2、14 類錯誤、磁碟上無效 checkpoint 檔案不變）；artifact 檔名（穩定、雜湊完整 id、前綴相同不碰撞、長度上限、路徑安全、模擬碰撞拒絕、retry 移除舊失敗檔）；**Experiment B**（resume → 中斷 → resume 越過兩次壞尾端，digest = 未中斷；再 resume 兩次不增加行）；保留舊 digest 的修改被拒且檔案不變；重複行（相同計一次、不同拒絕）；checkpoint 落後 / 超前 / 其他 manifest；resume / retry 沿用子集合選擇；報表拒絕損壞結果；**pool 注入**（假 worker：正常、建構子例外、多 worker 之一初始化失敗 + 失控 worker、`onResult` 例外、6 種協定違規不重複計入、exit 0 / ≠ 0 / error + exit 只替換一次、替換上限、execArgv、stop）；**Experiment C**（真實 worker：初始化失敗、錯誤 index、重複結果、JSONL 寫入失敗、artifact 寫入失敗、handler 例外、竄改結果 → 拒絕、INTERRUPTED checkpoint、lock 已釋放、resume 得到參考 digest）；**子行程**：三種 abort + 真實 SIGINT 後無殘留 Worker / MessagePort、行程自行結束、resume digest 相同；**F04**：11 種危險 id、restart 建立 / 重建、5 種非本實驗目錄 × 3 模式拒絕且快照不變、symbolic link 逃逸、root 本身是 link、fresh 拒絕無 checkpoint 的結果 / 接管空目錄、兩個執行同時寫入、stale lock 四種情況 |

Vitest 1318 → 1362（+44：result-validation 7、reliability 37）。Python unittest 39（不變）。覆蓋率門檻不變（90 / 85 / 90 / 90）；`result-validation.ts` 100 % statements / 99 % branches。

## 17. Phase 1D.2b 測試（已實作）

| 項目 | 檔案 | 案例數 | 內容 |
|---|---|---:|---|
| F09 巢狀驗證 | `tests/simulator/result-validation.test.ts`（+2） | 9 | 真實 runner 失敗結果（BUDGET_VIOLATION 含超額證據、INVALID_ACTION、AGENT_FAILURE 亮陣前、SAFETY_CAP、陣容 MISMATCH）全部可保存；BUDGET_VIOLATION 沒有 / 兩個違規被拒；**34 條突變表**（規格 20 類全部涵蓋：formation null / 缺欄位 / seat / 組成、未知卡牌、字串 / 負數 / 非安全整數 / 缺少卡牌計數、3 種不一致卡牌計數、未知 / 重複和局訊號、非法 drawCause、缺少 totals / seat / report 欄位、AP 比例、每席 AP 加總、5 種搜尋工作超額但 violations = 0、不允許的 SURRENDER、AFK、NONE 耗盡原因、checked > 決策、預算未知欄位、未知 end-turn 原因、未知卡牌、discard 放棄 > 放棄、repetition），每個突變重新計算 digest；允許投降時 SURRENDER 合法 |
| F08 / §6 / F10 | `tests/simulator/node/lock-and-writes.test.ts`（新） | 17 | lock 取得 / 釋放（只釋放自己的）、**過期 lock 不刪除**（4 種模式拒絕、診斷含 ESRCH / STALE / 人工恢復、lock 與資料位元組不變、手動刪除後 resume digest 正確）、診斷（RUNNING、EPERM 不稱為死亡、UNKNOWN、其他 host、其他實驗、空檔、15 種不合法 lock）、EPERM 經 acquire、lock 寫入 0 位元組 / fsync 失敗、不同實驗可並行 + 同實驗 restart 被拒；symlink 取代 `replays/` 或結果檔被拒；選擇只在 lock 後讀取；writeAll（完整 / short write 3 與 1 位元組 / 0 位元組 / 不可能數字）、LineAppender（short write、寫一半例外後拒絕再寫、可恢復尾端、fsync 失敗）、writeAtomic（保留原檔、無暫存檔）、**Experiment C** 部分 append → resume → 中斷 → resume digest；**Experiment D 真正子行程**：6 行程遇同一過期 lock 全部拒絕、6 行程搶空 lock 3 輪各恰好 1 個、3 個同實驗執行 + 1 個 restart 恰好 1 個寫入者 |
| 修改 | `reliability.test.ts` | 36 | 移除舊的「自動刪除過期 lock」測試（行為已改為 fail-closed，改由上列測試涵蓋）；訊息更新 |

Vitest 1362 → 1380（+18：result-validation +2、lock-and-writes +17、reliability −1）。Python unittest 39（不變）。覆蓋率門檻不變（90 / 85 / 90 / 90）。

## 18. Phase 1D.3a 測試（已實作）
- `tests/simulator/node/watchdog.test.ts`（10）：真正卡死的 worker（初始化 / case）、逾時與結果 / exit 競爭、替換上限、abort、stop、timer 全部清除、子行程 CLI。
- `tests/game/ai/calibration.test.ts`（18）：profile 定義與預設權重、`TURN_END_1D3A` 權重 0 ≡ 1D1A（真實盤面）、所有候選的 8 個安全情境、弓兵規則與 REPOSITION 一致、archerPressure 順序、無弓兵 = 0、ARCHER_PRESSURE 的 volley vs 轉換、決定性、隱藏資訊交換。
- `tests/simulator/result-validation.test.ts`（+2，共 11）：陣容成本 / 位置重建、BUDGET_VIOLATION 證據。
- `tests/simulator/engagement.test.ts`（15）：engagement 開 / 關只差該區塊（digest 相同）、31 鍵與一致性、驗證器拒絕錯誤區塊（重算 digest 後仍拒絕）、exact McNemar 參考值、bootstrap 決定性、指標分母、配對比較（自己 vs 自己、失敗排除）。
- `tests/simulator/node/calibration.test.ts`（8）：已提交的校準設定 = 產生器輸出、profile 逐字複製、只有 baseline 與凍結選擇有驗證設定、四階段 seed 不重疊、policy 變體逐 case 配對、席位 × 先手平衡、engagement 開啟時 1 / 2 workers 結果相同。
- `tests/simulator/experiment-manifest.test.ts`：S1 pinned hash 更新為 `52111dbe…`（1D.1b 值保留為 `FORMAL_MANIFEST_HASH_1D1B`）。
- 手動 benchmark：`tests/bench/calibration-eval.perf.ts`（不在 CI）。
- 合計：Vitest 1,380 → 1,433（+53），沒有刪除或放寬任何測試。

## 19. Phase 1D.3a.1 測試（已實作）
- `tests/simulator/pairing.test.ts`（25，新增）：配對身分（相同 seed 完整配對；不同 match seed、兩席 agent seed、席位、先手、陣型各自被 STRICT 拒絕、PARTIAL 排除並標記；部署政策不得不同；policy 契約拒絕不同 ruleset、ruleset 契約接受但拒絕同時改 policy；run 層級版本 / seed / experimentId 不同；結果與 manifest 不一致；未知結果）、完整性（重複 key 兩側、缺結果兩側、單側設計、失敗配對、PARTIAL 永不標記為正式、每項估計的 n 與兩種比率）、McNemar（14 組 Python 大整數精確參考值含 7,200 規模、邊界、下溢政策、非法輸入）、bootstrap 輸入契約、總和比率 bootstrap、`assertFiniteReport`。
- `tests/simulator/node/calibration.test.ts`（+3）：正式驗證設計 144 組、tuning 三個候選各 48 組完整配對，pairing identity 與重建報告相同；tuning 與 validation 設計不可互相配對。
- `tests/simulator/node/watchdog.test.ts`（+5）：正常 shutdown、shutdown 卡死被終止（結果不重跑、不失敗、不重複）、`stop` / `run` 的 postMessage 拋出、`terminate()` 被拒絕的回報（含 abort）、真實 worker thread 卡在 stop 時結果 digest 與參考相同。
- `tests/simulator/engagement.test.ts`：配對統計測試改用已驗證配對 API（檢查內容保留並增加 n / 失敗配對 / STRICT 拒絕）。
- 合計：Vitest 1,433 → 1,466（+33），沒有刪除或放寬任何測試。

## 20. Phase 1D.3b 測試（已實作）
- `tests/game/engine/lone-king.test.ts`（14，新增）：baseline 不受影響；ARMY_ELIMINATED（立即判負、斬首 / 攻陷優先、萬箭齊發中途結束、雙方孤王、初始孤王豁免）；COUNTDOWN（敵方回合 / 己方回合成為孤王的截止回合、倒數期間仍可攻陷、AFK > 倒數 > 和局、截止超過回合上限）；AI 評估在截止回合為必敗；狀態驗證（缺少 / 多餘狀態、豁免、奇偶、ARMY 模式不可倒數、必須倒數）；勝利原因條件。
- `tests/game/engine/experimental-rulesets.test.ts`（10，新增）：主帥 HP 3、ZoC（baseline / GALLOP_EXEMPT / OFF）、萬箭 2 AP、無進展 15、PlayerView 公開孤王狀態、觀察沙盒重建、立即勝利預篩、AI 在 ARMY_ELIMINATED 下選擇消滅最後一兵為立即勝利。
- `tests/simulator/lone-king-sim.test.ts`（7，新增）：真實對局（兩種模式）、endgame 一致性、結果驗證與竄改拒絕、replay 重現、endgame 開 / 關只差區塊、baseline 不由孤王決定勝負、K0 合法且豁免、決定性。
- `tests/simulator/ruleset-diff.test.ts`（5，新增）：差異列舉、白名單驗證（錯值 / 未宣告 / 未發生）、設定被拒絕、既有設定 hash 不變、實驗 ruleset 不修改 baseline。
- `tests/simulator/node/balance.test.ts`（6，新增）：設定 = 產生器、宣告差異缺漏即拒絕、seed 與 1D.3a / 正式實驗不重疊、screening 每個變體 96 組完整配對、對戰分層對應、零完成配對 p = N/A 且不選擇。
- `tests/simulator/pairing.test.ts`（+3）：零完成配對 N/A、分層 bootstrap、Holm。
- `tests/simulator/node/watchdog.test.ts`（+1，改寫 1）：終止未確認 → 停止派發 / 不替換 / 明確錯誤；真實 worker 的 INTERRUPTED checkpoint 與 resume。

## 21. Phase 1D.3b.1 測試（已實作）
- `tests/game/engine/lone-king-terminal.test.ts`（14，新增）：F01 終局 10 項（A2 / A3 倒數中被斬首、A1 / A3 初始孤王被斬首、孤王攻陷、孤王斬首、雙孤王、多效果卡牌中途斬首、FINISHED match 驗證、PlayerView）與 F04 上下限 4 項。
- `tests/simulator/lone-king-terminal-sim.test.ts`（2，新增）：8 場 A3 實戰（seed 4199，逐狀態驗證）中孤王倒數被斬首；結果驗證；replay round trip 與 FINISHED 狀態驗證。修正前這些測試失敗（ENGINE_FAILURE）。
- `tests/simulator/node/balance.test.ts`（+9）：F02 鏡像排除 6 項、F03 契約 3 項。
- `tests/simulator/ruleset-diff.test.ts`（+2）：`rulesetContractIssues`。
- 合計：Vitest 1,512 → 1,539（+27），沒有刪除或放寬任何測試（`lone-king.test.ts` 兩個斷言的訊息文字隨新檢查更新，檢查內容不變）。

## 22. Phase 1E 測試（已實作）
- `tests/game/regression/ruleset-v1.3.test.ts`（10，新增）：v1.3 id / 正式欄位；`effectiveGameRules(V1_3)` 與 `exp-lk-5` 完全相等；`rulesetDiff(v1.2, v1.3)` 只有 `loneKing.*`；Task 3 全部數值；v1.2 hash 固定；正式 registry 與預設；`resolveRuleset('v1.3')` 拒絕 patch；`rulesetIssues` 拒絕雙欄位；V1_3 與 exp-lk-5 倒數相同（截止 14、第 14 回合 `LONE_KING_TIMEOUT`）；v1.2 state 無 `loneKing`、跨版本驗證失敗；AI 評估在截止回合回傳必敗終局。
- `tests/simulator/ruleset-v1.3-sim.test.ts`（4，新增；20 場，seed 4301）：v1.3 與 exp-lk-5 各 8 場（CRN）去除 id / versions / digest 後完全相同；v1.3 8 場 + v1.2 4 場全部 COMPLETED、0 預算違規、逐狀態驗證、結果驗證通過、至少一場 `LONE_KING_TIMEOUT`、v1.2 從不產生；結果與 manifest 記錄 ruleset id / hash、不同版本 manifest hash 不同；replay 在自己的 ruleset 下重現且 PlayerView 只有 v1.3 公開 `loneKing`，換成另一版本即被拒絕（exp-lk-5 replay 也不可用 v1.3 重播）。
- `tests/simulator/node/balance.test.ts`（+1）：`competitiveBySide` 拒絕重複結果。
- `tests/game/regression/ruleset-and-api.test.ts`：`DEFAULT_RULESET` 改為 V1_3、公開 API 新增 `FORMAL_RULESETS` / `V1_3` / `getFormalRuleset`（斷言更新，未刪除）。
- `tests/simulator/lone-king-terminal-sim.test.ts`：`loneAtTurn` 同時排除 null / undefined。
- 合計：Vitest 1,539 → 1,554（+15），沒有刪除或放寬任何測試。

## 23. Phase 1E.1 測試（已實作）
- `tests/game/view/lone-king-countdown.test.ts`（6，新增）：v1.3 合法流程（全域第 5 回合擊殺最後一枚兵 → 截止 14）中孤王方己方回合顯示 5 → 4 → 3 → 2 → 1、對手回合不含本回合、最後一回合旗標、結束後 `TIMED_OUT`；PlayerView（雙方與觀戰者）與原始狀態結果相同；DISCARD / TURN_START / TURN_END 仍計入本回合；雙孤王各自一筆；回合上限先到（含上限當回合與截止 = 60）；FINISHED 歷史（`ENDED_OTHERWISE` / `TIMED_OUT`）；v1.2 與 exempt 不回傳。
- `tests/game/regression/ruleset-and-api.test.ts`：公開 API 新增 `getLoneKingCountdowns`。
- 合計：Vitest 1,554 → 1,560（+6）；沒有新增模擬；沒有刪除或放寬任何測試。


## 24. Phase 3A 測試（已實作）
- `tests/game/regression/ruleset-v1.4-playtest.test.ts`（20，新增）：與 v1.3 的 `rulesetDiff` 只有騎兵 basic profile 兩個欄位；騎兵 HP / 成本 / 傷害 / 攻擊、一般移動 3、疾行 4、AP、孤王倒數、卡牌與 v1.3 相同；v1.2-baseline / v1.3 content hash 釘住；正式 registry 與 `DEFAULT_RULESET` 不變、`PLAYTEST_RULESETS` / `getShippedRuleset`；Simulator 解析不可 patch。Engine：1 格、2 格（1 AP）、拒絕 3 格 / 斜向 / 轉彎（狀態不變）、每回合一次、第一格被擋 / 第二格被擋、第一格阻擊停下 / 第二格阻擊可停、2 格攻陷本陣（v1.3 同盤面不行）、移動 2 格後攻擊（剋制 +1）、v1.3 仍 1 格；王 / 步 / 弓移動與卡牌移動（調兵、疾行、鐵騎衝鋒）與 v1.3 相同。AgentContext 列出 2 格移動且每個合法操作都被 Engine 接受、跨 ruleset 拒絕、Immediate Win 與 BASELINE_1D1B 選擇 2 格攻陷、PlayerView 版本、兩場固定種子 AI 對局（seed 4401 / 4402）Replay 版本隔離（AI 確實使用 2 格移動）。
- `tests/simulator/ruleset-v1.4-playtest-sim.test.ts`（3，新增；**8 場**，seed 4402，非平衡證據）：Simulator 解析 shipped 物件並記錄 id / content hash；全部 COMPLETED、逐狀態驗證、結果驗證通過；Replay 在 v1.4-playtest 重現、v1.3 拒絕。
- `tests/features/match/match-settings.test.ts`（6）：預設（PvAI、v1.4-playtest、45 秒、佈陣 60、BASELINE_1D1B）；不限時 / 30 / 45 / 60 / 90，拒絕 0 / 40 / 負數 / 數字；規則只允許 v1.4-playtest / v1.3；模式與 AI 驗證；seeds 不在公開設定；BASELINE_1D1B = BALANCED config。
- `tests/features/match/timer-controller.test.ts`（6，假時鐘）：deadline 計算（非倒數）；剛好到期觸發一次；同 key 延續（ACTION → DISCARD）、新 key 重起、過期 callback 不觸發；早醒重排、晚醒立即觸發；背景分頁（callback 延遲）不延長期限；dispose 後全部失效。
- `tests/features/match/local-match-controller.test.ts`（30）：建立對局 / 秘密佈陣 60 秒 / 亮陣 3 秒 / 戰鬥；設定錯誤不改狀態；v1.3 與 v1.4 在 Runtime 中分別 1 格 / 2 格；一場完整 PvAI 對局到終局（無殘留計時器）；PlayerView 隔離（三種不同 AI 陣型 → 人類 view + 事件逐字相同；戰鬥無對手手牌 / 牌庫 / seed / RNG）；Snapshot 穩定；ACCEPTED / REJECTED（不消耗）/ STALE（viewVersion、重複 id）/ WRONG_SEAT；getNextCardChoices 只限本機座位；45 / 30 / 60 / 90；AP 0 不結束回合；timeout 只一次且下一回合重新起算；DISCARD 共用 deadline；不限時無 timeout / AFK、60 回合上限仍和局；背景分頁 → TIMEOUT；同時發生 → TIMEOUT；poll；重置；Strict Mode（mount → dispose → mount 只剩一個）；AI 請求內容（無 MatchState / seed）、過期 AI 結果忽略（重置後、期限後）、AI 連續行動；事件投影涵蓋動畫所需事件且 seq 連續；dispose 後不可修改；Dev 診斷預設關閉。
- `tests/features/match/runtime-edges.test.ts`（9）：AI 無法決策 / 非法輸出 → 決定性 fallback；AI 思考中人類操作不重複請求；AI 在 seat 0；listener 內提交（重入合併）；閒置查詢；本機雙人佈陣等待；InlineAiRunner 延遲 / 取消 / dispose；ManualTimeSource 順序。
- `tests/features/match/stores.test.ts`（4）：Match View Store 只含安全資料（無 seed / MatchState key）、跟隨 Runtime、解除綁定冪等；換手重新投影；Interaction Store 選取流程與 viewVersion 變更清空；Presentation Store 佇列依 seq 去重、略過、重置。
- `tests/game/regression/ruleset-and-api.test.ts`：公開 API 新增 `PLAYTEST_RULESETS` / `V1_4_PLAYTEST` / `getPlaytestRuleset` / `getShippedRuleset`（斷言更新，未刪除）。
- 覆蓋率：`src/features/**`（runtime + store）另設同樣門檻（90 / 90 / 90 / 85），不與 Engine 平均：Engine lines 96.88 / branches 91.09；Runtime lines 99.52 / branches 91.67。React / Next / 瀏覽器接線不計單元覆蓋，以 `next build` 與 `scripts/web/runtime-smoke.py`（17 項瀏覽器檢查，dev 與 production build 皆通過；需 Playwright + Chrome，未進 CI）驗證。
- 合計：Vitest 1,560 → 1,638（+78）；新增模擬 8 場 + 2 場固定種子 AI 對局；沒有刪除或放寬任何既有測試。

## 25. Phase 3A.1 測試（已實作）
- `tests/features/match/ai-deadline-and-seat.test.ts`（12，新增；假時鐘 + 手動回答的 AI Runner）：F01 — Deadline 前收到正常套用；剛好於 Deadline、Deadline 後（計時回呼被節流）收到 → 先套用正式 timeout、AI 結果丟棄、不改狀態；過期結果不推進 Agent RNG（下一次請求帶同一 RNG 狀態）且不能作用於下一個 AI 回合；佈陣 60 秒同樣有效；不限時 AI 任何時間回答都有效。F04 — 佈陣期 AI 回傳人類座位 PLACE_UNIT / CLEAR_DEPLOYMENT / LOCK_DEPLOYMENT / SURRENDER 皆不執行、人類軍隊不變、走 AI 自己的 fallback；戰鬥中 AI 回傳人類 SURRENDER 不結束對局；非法 / 格式錯誤操作走 fallback；正常 AI 操作不受影響。
- `tests/features/match/worker-ai-runner.test.ts`（13，新增；Fake Worker + 假 Scheduler）：正常回覆只送一次、350 ms 顯示延遲、無殘留計時器；回覆前與顯示延遲中取消都不呼叫 `onResult`；dispose 終止 Worker 並清除全部計時器；Worker 無法建立；**Worker 收到請求後（處理中）崩潰** → fallback 只回答一次、死掉 Worker 的遲到訊息被忽略；已回答（顯示延遲中）的請求在崩潰時不重算；postMessage 拋出、messageerror、格式錯誤回覆皆恢復；10 秒 Watchdog；已取消請求不會在崩潰後復活；AI 例外 → `AI_ERROR`；Controller + 每次收到就崩潰的 Worker（不限時）與 Inline Runner 走出**完全相同**的對局（無多餘 RNG 步、無重複操作）。
- `tests/features/match/runtime-boundary.test.ts`（10，新增）：F03 — AI 在 Seat 0 / Seat 1：`getSnapshot` / `getEvents`（AI 座位）只得公開投影、無 `CARDS_DRAWN`；非法 viewer（2、-1、字串、null、undefined、0.5、'0'）不預設 Seat 0；三種秘密佈陣情境下所有可查詢 Snapshot / 事件逐字相同，隱藏編輯不改 revision、不通知；完整對局中 AI 的戰術轉換私有抽牌不進入人類或 AI 座位串流；本機雙人各自私有視角。F07 — Snapshot（humanSeats、view.units、hand、settings）與事件深度凍結，外部修改丟 TypeError 且不影響 Controller；Reference stability。§11 — clientActionId 依座位隔離；重置後舊 viewVersion → STALE；重入變更後所有訂閱者都拿到最新 Snapshot。
- `tests/features/match/stores.test.ts`（7，改寫）：`bindMatchStores`；AI 座位綁定只得公開投影且不能提交；`submit` 自動帶 viewVersion；**F05：記錄 View Store 每一次可觀測更新** — 換視角只有一次更新、viewer 與 view 一致、`lastSubmit` 清除、不含前一玩家卡牌 ID，且該更新發生時 Interaction / Presentation 已清空；重置同樣先清空；Presentation 佇列依 stream 隔離游標。
- `tests/features/match/runtime-edges.test.ts`：重入測試改為「不遞迴、之後再通知一輪」（舊斷言對應已修正的缺陷）。
- CI 逾時：只對三個完整對局整合測試設 `{ timeout: 30_000 }`（`FULL_MATCH`），其餘維持預設；Coverage 門檻不變。
- 瀏覽器：`scripts/web/runtime-smoke.py` 17 → 20 項（AI 座位查詢為公開視角；真實 Worker 收到請求後崩潰 → AI 繼續行動、不限時不卡住；崩潰 Worker 已終止），dev 與 production build 皆通過。
- 合計：Vitest 1,638 → 1,676（+38）；沒有新增模擬；沒有刪除或放寬任何既有測試。

## 26. Phase 3B 測試（已實作）
- `tests/features/match/phase3b-fixes.test.ts`（28，新增）：**F08** `isAiDecisionResponse` 接受真實回覆、拒絕非物件 / 陣列 / 缺 `nextRandomState` / `null` / 錯誤 RNG kind / 錯誤 RNG state / 成功無 action / action 缺 type / seat 非 0、1 / 失敗無 reason / 非整數 requestId / ok 非布林；WorkerAiRunner 對五種格式錯誤回覆 → `MALFORMED` → Inline 重算（回覆等於真實決策）；**不限時 + 永遠回傳格式錯誤的 Worker** 與 Inline Runner 走出完全相同的對局（RNG 未被污染、不卡住）；Controller 防線：任何 Runner 的格式錯誤回覆不更新 RNG、走 AI 座位 fallback、下一個請求沿用同一 RNG。**F09** 提交途中（同步通知）換視角 → 結果不寫入新視角的 Store、新 Store 等於新視角 Snapshot、不含前一玩家抽到的卡；提交途中重置 → 丟棄；同 stream 照常記錄。**F10** 沒有目前 stream 時拒絕 enqueue；舊 stream 的 enqueue 不切換 stream、不動佇列 / 游標 / snapshot；seq 只在同一 stream 比較；本機雙人換手後舊視角回呼無法還原舊資料；兩個（甚至 entropy 相同的）Controller 的 eventStream 不相同。
- `tests/features/match/ui-model.test.ts`（32，新增；經真實 Runtime + Engine）：座標轉換（兩個座位全格往返、己方在下方、座位 1 為 180° 旋轉、軸標籤）；開發局面兩種 ruleset 皆有效、正式 Runtime 拒絕、無效局面拒絕；**十種卡**：破軍（單一效果無模式步驟）、重擊（預覽卡牌加成 +2、2 AP）、夾擊（兩枚不同棋子、不能提前完成）、調兵、行軍（兩模式同效果 → 不出選單、提前完成、兩枚、非步兵只剩通用）、疾行（4 格只專屬、共用格提交專屬）、轉陣、萬箭齊發（逐目標預覽、提前完成、兩枚）、鐵騎衝鋒（棋子 → 格 → 目標）、**衝鋒進敵方本陣不問目標且勝利**（v1.4 / v1.3）、堅守陣地（步兵兩效果不同 → 選單；主帥 → 直接通用）；選取 / 選擇 / 上一步 / 取消 / 非法選擇 / 預覽都不改對局；只能戰術轉換的卡不能開始出牌；`flowFrom` 重建；單行提示。預覽安全：不改狀態 / RNG / AP / 手牌，拒絕結束回合 / 戰術轉換 / 格式錯誤 / 錯誤座位 / AI 座位 / 非法目標，無隱藏欄位。基本操作：合法移動 / 攻擊、狀態標記；騎兵基本移動 v1.4 2 格、v1.3 1 格；阻擊停下（預覽 `stoppedByZoneOfControl`）；AP 0 時「AP 不足」、0 AP 戰術轉換（先抽再棄、每回合一次、觀戰投影看不到抽到的卡）；AP 0 不結束回合、DISCARD 選 1 張。佈陣：合法格 / 兵種 / 預設陣型、非法放下為 null、移動、恰好一個主帥。提交安全：同 id 不送第二次、超時前的選擇在下一回合被丟棄、拋例外後解除鎖定。
- `tests/features/match/ui-text.test.ts`（2，新增）：戰況文字只描述公開投影事件；設定解析容錯（壞 JSON / 未知值 → 預設）。
- `tests/features/match/stores.test.ts`：Presentation 契約測試改為「stream 只能由 `reset(stream)` 開始」（F10 的新契約；斷言沒有放寬）。`runtime-boundary.test.ts`：跨 Controller 比較時去掉 eventStream 的 instance 前綴（F10）。
- 覆蓋率：`ui/model` 納入 `src/features/**` 門檻。Features（runtime + store + ui/model）：Statements 96.71 / Branches 92.57 / Functions 99.55 / Lines 99.30。
- 瀏覽器（`scripts/web/product-acceptance.py`，正式建置 + `PAPER_TACTICS_DEV_PAGES=1`，需 Playwright + Chrome，未進 CI）：Flow A（1440×900、1280×720、390×844、360×780）、Flow B（1440、390）、十種卡（桌面 + 手機）、衝鋒攻陷、0 AP 轉換、桌面拖曳（含非法放下）、手機點擊、騎兵 2 格（v1.4）/ 1 格（v1.3）、棄牌、孤王、不限時、30 秒實際超時；另 `runtime-smoke.py` 20 項照常通過。
- 合計：Vitest 1,676 → 1,738（+62）；沒有新增模擬；沒有刪除或放寬任何既有測試。

## 27. Phase 3B.1 測試（已實作）
- `tests/features/match/phase3b1.test.ts`（22，新增）：**F01** 以 MatchApp 相同接線（三個 Store + `bindMatchStores` + `createOperationSubmitter`）驗證：選卡後回合超時、AI 走完回到己方、舊宣告**仍合法**仍被丟棄且 Runtime 未被呼叫、卡牌仍在手上；選棋子後回合來回；舊 callback 在另一個已接受操作後延遲執行；Runtime 收到原始 view version 與 clientActionId；提交前切換 viewer（本機雙人）；重新建立對局；同一操作只送一次；無 view version 不提交。**F02** DragTracker：門檻、只開始一次、只認原 pointer、第二個 pointer 不能開新 session、pointerup 兩次不重複 drop、未移動為 click、view version / stream / viewer 改變 → CANCELLED、cancel 不 drop、取消後可再拖曳。**F03** 正式引擎預覽 A–F（萬箭齊發一死一活、皆存活、不同護盾、同目標兩擊加總、第一擊終局後續取消、夾擊第一擊擊殺第二擊取消）。**F04** 行動起點（單位、終點、第二枚單位）、座位 0 / 1 方向一致、宣告不改正式位置。**F05** 兩個失敗預覽不視為等價（改為選單）。
- `ui-model.test.ts`：開發局面清單加入 `volley`（仍逐一驗證兩種 ruleset）。
- 瀏覽器 `product-acceptance.py`（新增 `reg`、`layout` 組）：拖曳中回合超時（ghost 立即消失、之後放開不出牌）、拖曳中 Esc、取消後再拖曳只出一張、過期投降確認被拒、舊選取 / 戰況 / Modal 不進新對局、萬箭齊發逐目標標籤與整張卡合計、衝鋒線段起點 = 終點格中心、Mobile 360 / 390 幾何（無橫向捲動、棋盤完整、棋盤→手牌 68px、操作列貼底、按鈕 ≥ 44px、手牌可橫向捲動、敵方摘要列、選卡棋盤不動、效果選單不遮棋盤、棄牌、孤王）；既有 A / B / 十種卡 / 影片 / 其他組全部通過。
- 合計：Vitest 1,738 → 1,760（+22）；沒有新增模擬。

## 28. Phase 3C 測試（已實作）
- `tests/features/match/animation.test.ts`（30，新增；ManualTimeSource 驅動，沒有真實等待）：
  - Timeline：十種卡牌各一（CAST 在最前、引擎事件順序、reducer 結果 = 新 PlayerView、行軍 / 疾行 / 轉陣有 MOVE、鐵騎衝鋒 MOVE 在 ATTACK 前）；基本移動（騎兵 2 格高速）與弓兵攻擊；同目標兩擊 + 護盾完全吸收（hpLoss 0）+ 破裂；夾擊第一擊擊殺只播一擊 + 陣亡；萬箭齊發第一箭終局後無後續；衝鋒攻陷本陣 = CAST → MOVE → FINISH；戰術轉換持有者看得到替換卡、觀戰投影看不到；時間表（正常出牌 0.5–0.8 秒、快速減半、簡化、關閉、reduce motion）。
  - Director：不重播歷史、提交後同步顯示播放前狀態、每個事件只播一次且依序、重新 ingest 不重播；Strict Mode 重掛不重播；略過、關閉（從未出現 board）、簡化（無攻擊 / 出牌效果）；動畫期間 Deadline 不變且照常 Timeout；AI 多批依序且己方回合追趕；積壓上限；本機雙人換手與對局重置期間舊計時器不碰新 stream；Store 拒絕舊 stream 寫入；計時器失敗 → 略過、恢復；終局：正式結果已確定但結算等 FINISH 播完。
  - F08 戰術轉換額度與可用狀態分開；F09 `clearIfOwner` 不清除較新的選取；F10 棋盤百分比座標、座位 1 旋轉、飛行向量隨當下矩形改變。
- `ui-text.test.ts`：設定解析加入 `animationSpeed`。`stores.test.ts` / `phase3b-fixes.test.ts`：投影事件測試資料加入 `batch`。
- 瀏覽器 `product-acceptance.py` 新增 `anim` 組（MutationObserver 記錄實際出現的效果）：Desktop 破軍、弓兵箭矢、鐵騎衝鋒（先移動後衝鋒）、萬箭齊發雙目標（兩支箭、陣亡、護盾吸收 擋 1 / −1、護盾破裂）、堅守陣地護盾、Mobile 破軍（不橫向捲動、棋盤不位移、動畫後可操作）、AI 完整回合、主帥擊殺終局（結算在最後一擊之後）、略過、快速 / 關閉。既有各組（A / B / 十種卡 / 影片 / 其他 / 3B.1 回歸 / 版面）全部通過；等待自己回合時會等動畫結束。
- 合計：Vitest 1,760 → 1,790（+30）；沒有新增模擬。


## 29. Phase 3C.1 測試（已實作）
- `tests/features/match/animation-reliability.test.ts`（20，新增；ManualTimeSource，沒有真實等待）：
  - F01：A–C 舊 Director 播放中切換 stream（本機雙人換手），新 Director 已有真實佇列與 board；舊計時器觸發、舊 skip / renderFailed / dispose 都不影響新 stream，新 Director 之後正常播放；D 同一 stream 重建（owner 較大）；E 對局重置與 Runtime 重建。
  - F02：CAST / ATTACK / DAMAGE / MOVE / FINISH 期間切到 OFF；AI 積壓後 OFF → 正常不重播；略過與 OFF 同時。
  - F03：錯誤 stream / owner 的 renderFailed 被忽略；正確者 → 立即回到正式畫面、之後即時套用。
  - F04：隱藏分頁不累積、`queuedThrough` 追上、回來不重播。
  - F05：多批佇列 + 己方回合 → 約 1 秒略過；無限時間；Deadline 不變；AI → 玩家等待 ≤ 上限；己方攻擊不計。
  - F06：`flightStillValid`；過期起點不使用。F07：歷史上限；各種情況清除 cast；dispose 後 noteCast 不保留。
- 瀏覽器 `product-acceptance.py --only rel`：HP 只在傷害步驟改變、騎兵殘影；播放中切 OFF / 略過；OFF 終局結算；WAAPI 丟例外與不存在的錯誤注入（繼續可玩、HP 正確、棋子數正確、無頁面錯誤、結算出現）；AI → 玩家等待 ≤ 約 1 秒；結束回合播放中鎖定；Mobile 飛行中捲動 / 旋轉 → 安全取消、版面正常。其他各組回歸全部通過。
- 合計：Vitest 1,790 → 1,810（+20）；沒有新增模擬。


## 30. Phase 3D 測試（已實作）
- `tests/features/match/stores.test.ts`：F08 每個播放操作都需要目前 owner 的 Guard（舊 owner、owner 0、錯誤 stream 全部無效）；`reset` 後失去所有權、owner 單調遞增。
- `tests/features/match/phase3d.test.ts`（6，新增，ManualTimeSource）：F09 `impactFraction` = blockMs / showMs（各攻擊類型、FAST 等比例、SIMPLE 無攻擊特效）；關鍵影格在命中點、刀光延遲；NORMAL / FAST 的萬箭齊發（箭矢）與破軍（近戰）在真實 Runtime 中 DAMAGE 開始時間 = 攻擊開始 + 命中點（±1 ms），HP 在此之前不變；SIMPLE 只在 DAMAGE 改變 HP；首頁版本 = package.json。
- 瀏覽器 `product-acceptance.py --only mvp --prod <無開發頁的正式建置>`（Chromium / Google Chrome）：
  - F09：NORMAL / FAST / SIMPLE 近戰到命中特效的實際間隔（160 / 約 80 ms / 無攻擊特效），HP 在命中前保持舊值。
  - F10：未受干擾的飛行不會被誤取消（Desktop / Mobile）；Desktop 敵方資訊展開、resize；Mobile 敵方資訊、戰況展開、旋轉、resize → 飛行取消、印記 / 攻擊 / 傷害保留、HP 正確、無橫向捲動。手牌捲動：出牌後手牌不再溢出，無法捲動，飛行不受影響。
  - 正式入口完整單人對局（自動化簡單策略：能攻擊就攻擊，否則前進，再結束回合）打到自然終局 → 結算 → 再來一局：Desktop 1440（v1.4-playtest、45 秒）、Mobile 390（不限時）、Desktop 1280（v1.3、`Worker` 建構失敗 → AI 改用同執行緒並繼續）；確認 AI 在 Web Worker 執行。
  - 本機雙人完整對局：雙方秘密佈陣開始時沒有對方棋子、每次換手遮罩沒有手牌 / 棋盤 / 戰況 / 情報、換手後沒有舊動畫、遮罩期間計時繼續（政策：不暫停）、自然終局、再來一局從遮罩開始。
  - OS 減少動態（360 px）：只有簡化回饋、結果正確。
  - 正式建置（無開發頁）：`/`、`/play?mode=ai`、`/play?mode=hotseat`、`/rules`、`/settings` 載入與重新整理；`/dev/runtime` 與未知網址回 404 玩家頁；`?scenario=` 被忽略；Worker 從正式 bundle 載入；沒有失敗的靜態資源；沒有頁面錯誤。
- 既有各組（A / B / 十種卡 / 影片 / 其他 / 3B.1 回歸 / 3C.1 可靠性 / 動畫 / 版面）重跑一次全部通過。
- 未驗證：真實 iPhone / Mobile Safari、WebKit（環境無法下載 Playwright WebKit）、Firefox、實際 Vercel 部署。
- 合計：Vitest 1,810 → 1,817（+7）；沒有新增模擬。
