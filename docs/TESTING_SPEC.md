# 測試規格（TESTING_SPEC）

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
| VC-10 | 連續 20 回合無進展 | DRAW_NO_PROGRESS（hpOnly 與 hit 兩種模式各一案例） |
| VC-11 | 第 60 回合結束 | DRAW_TURN_LIMIT |
| VC-12 | 第 60 回合中斬首 | KING_KILLED 優先 |
| VC-13 | 投降（含對手回合中） | SURRENDER |
| VC-14 | FINISHED 後任何 Action | `GAME_FINISHED` |
| VC-15 | 連續 3 次超時 | AFK |

### 4.5 Cards & Turn
| ID | 情境 | 預期 |
|---|---|---|
| CT-01 | AP 1 使用重擊 | `INSUFFICIENT_AP` |
| CT-02 | 使用不在手上的 instanceId | `CARD_NOT_IN_HAND` |
| CT-03 | 夾擊第一擊擊殺目標 | 第二擊取消；a2.attacked = false；AP −2；卡牌進棄牌堆 |
| CT-04 | 夾擊兩枚為同一棋子 | 非法 |
| CT-05 | 萬箭齊發只指定 1 弓兵 | 合法，AP −2 |
| CT-06 | 通用效果 vs 專屬效果 | 兩種 mode 各自驗證；不可同時使用 |
| CT-07 | 鐵騎衝鋒終點無目標、非本陣 | 非法 |
| CT-08 | 鐵騎衝鋒已移動過的騎兵 | `ALREADY_MOVED` |
| CT-09 | 堅守陣地專屬於弓兵 | 非法；通用於主帥 → shield 1 |
| CT-10 | 牌庫空、棄牌堆 5 張 | 抽牌觸發重洗事件，抽 2 |
| CT-11 | 牌庫與棄牌堆皆空 | 抽牌 no-op，不報錯 |
| CT-12 | 結束回合手牌 8 | 要求選 2 張棄牌；未提供 → `DISCARD_REQUIRED` |
| CT-13 | 超時手牌 8 | 自動棄 acquiredSeq 最小的 2 張 |
| CT-14 | 護盾於對手回合後、持有者回合開始時清除 | SHIELD_EXPIRED |
| CT-15 | 先手第 1 回合 | AP 1、手牌 6（依 P0-01 決議，參數化） |
| CT-16 | 後手第 1 回合 | AP 2 |
| CT-17 | 相同 seed + 相同 Action 序列 | 相同 state hash 與事件 |
| CT-18 | 剩餘 AP 結束回合 | 下回合 AP 不累積 |

### 4.6 Security（Phase 5）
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
