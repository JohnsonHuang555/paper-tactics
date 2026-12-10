# AI Integration Specification — Phase 1C.1

> 範圍：AI / 模擬器如何**安全且有效率**地取得決策資訊。本階段只建立邊界與查詢層，**沒有**實作任何 AI 策略（無 minimax / Beam Search / MCTS）、**沒有**跑平衡模擬、**沒有**驗證平衡、**沒有**線上防作弊。實作：`src/game/ai/agent-context.ts`。

## 1. 角色：Trusted Host vs Strategy

| 角色 | 可以持有 | 不可以持有 |
|---|---|---|
| Trusted Host（伺服器、模擬器、測試） | 完整 `MatchState`、seed、RNG、Replay Record、內部查詢 context | — |
| AI Strategy（Phase 1D.1 的 `chooseAgentAction` / `AgentStrategy`，見 `AI_STRATEGY_SPEC.md`） | 只有 `AgentContext`：`{seat, observation, legalActions}` | `MatchState`、`GameState`、seed、RNG、對手手牌 / 牌庫順序、對手秘密陣型、unit id 計數器、Replay Record、任何 closure / 函式 |

Host 的循環：`createAgentContext(state, rules, seat)` → `strategy.chooseAction(context)` → Host 以 `applyMatchAction` 正式套用（正式驗證**永遠**再跑一次，查詢層不取代它）。

## 2. 公開 API

```ts
type AgentContextResult =
  | { ok: true; context: AgentContext }
  | { ok: false; error: GameError };            // INVALID_SEAT | INVALID_STATE

interface AgentContext {
  seat: Seat;
  observation: PlayerView;                       // = projectPlayerState(state, rules, seat)
  legalActions: readonly MatchAction[];          // 純資料
}
function createAgentContext(state: MatchState, rules: Ruleset, seat: Seat): AgentContextResult;
```

**相容性（回傳型別變更）**：Phase 1C 回傳 `AgentContext`，無效狀態時給「空清單 + observation」。Phase 1C.1 改為 result union：
- 無效 seat（不是 0 / 1）→ `INVALID_SEAT`，不回傳任何私人資料（不再產生 spectator observation 夾帶在 AI context 中）。
- 無效 / 惡意 `MatchState` → `INVALID_STATE`（不丟例外）。
- 有效狀態但版本已到 `MAX_SAFE_INTEGER`（無法再 +1）→ `ok: true`、`legalActions = []`。
- 所有呼叫端（測試 helper `agentContext()`、Replay 測試、情境測試）已更新；Phase 1C 尚無正式外部使用者。新型別 `AgentContextResult` 已匯出，`INVALID_SEAT` 加入 `GameErrorCode`。

## 3. 三層架構（F01）

### 3.1 Layer 1 — Match Query Context（內部、trusted）
- 驗證 seat；**每個 context 恰好一次**完整 `validateMatchState`（結構 + 領域不變量，BATTLE 內含一次 `validateGameState`）；檢查版本可遞增；判斷 phase。
- 之後的查詢只做「便宜」檢查（`checkTurnContext`：結束 / 階段 / 回合階段 / 行動席；以及單位資格）。這些 `*InContext` 函式**不從 `src/game/index.ts` 匯出**，`ruleset-and-api.test.ts` 鎖定它們不公開。
- 不存在公開的 `skipValidation` / `trusted` / `ignoreStateValidation` / `forceAction`（同一測試鎖定）。

### 3.2 Layer 2 — Legal Action Enumeration（依階段）
與正式 resolver **共用同一組資格檢查**（不是第二套規則）：

| 階段 / 行動 | 檢查（共用函式） | 備註 |
|---|---|---|
| DEPLOYMENT `LOCK_DEPLOYMENT` | `checkLock` = `validateCompleteDeployment` | 查詢不會觸發 REVEAL |
| `AUTO_COMPLETE_DEPLOYMENT` | `checkAutoComplete`：預先計算補足計畫 + id 容量 + 完整驗證 | 不發 id、不讀對手資訊、不鎖定 |
| `CLEAR_DEPLOYMENT` | 未鎖定即可 | |
| `APPLY_FORMATION_PRESET` ×4 | `checkPreset`：id 容量（預設陣型本身合法） | |
| `PLACE_UNIT` 兵種 × 佈陣格 | `checkPlacement`：區域、主帥列、未佔用、id 容量、部分佈陣（預算、數量、主帥位置保留）| 假想棋子用不屬於 id 格式的 placeholder id，不消耗計數器 |
| `REMOVE_DEPLOYED_UNIT` | 己方棋子 | 對手 / 不存在 id 回答相同（不洩漏存在性） |
| `MOVE_DEPLOYED_UNIT` 己方 × 格 | `checkMove` | |
| REVEAL / FINISHED | 無行動 | |
| BATTLE `SURRENDER` | 任一席、任何時候（含對手回合與 DISCARD） | Q19 |
| `SELECT_DISCARDS` | `checkTurnContext(DISCARD)` 後列出所有 `C(hand, hand − limit)` 組合 | |
| `END_TURN` | `checkTurnContext(ACTION)`（AP 0 仍可） | |
| `BASIC_MOVE` / `BASIC_ATTACK` | `executableMovesInContext` / `executableAttackTargetsInContext`（與公開 `getExecutable*` 同一實作，只少了重複的整體驗證） | |
| `PLAY_CARD` | `legalCardPlaysInContext` = 公開 `enumerateLegalCardPlays` 的同一個 candidate 產生器與同一個交易檢查 | |
| `TACTICAL_CONVERSION` | `checkTacticalConversionInContext`（不需 RNG：只檢查，不抽牌） | |

正式 resolver 也改為呼叫同一組 `check*`（`deployment-actions.ts`），所以兩邊無法分歧。

### 3.3 Layer 3 — Agent-facing Context
只有 `{seat, observation, legalActions}`，皆為純 JSON 資料。測試檢查 key 集合，並確認序列化後不含 `seed`、`rngState`、`unitIdCounter`、`deck`、對手卡牌 id。

## 4. 正確性契約

| 性質 | 驗證方式 |
|---|---|
| Soundness：每個行動都會被 `applyMatchAction` 接受 | 與 legacy oracle 完全相等；property test 逐一套用 |
| Semantic completeness：列出的行動族沒有遺漏 | 與 legacy oracle（候選 × 真實交易過濾）完全相等 |
| 穩定順序 / 決定性 | 相等比較含順序；同一狀態呼叫兩次相同 |
| 無重複 | JSON key 集合大小 = 清單長度 |
| 不修改狀態、不推進 RNG、不消耗 unit id | 查詢前後 `MatchState` JSON 位元組相同 |
| 無效輸入 | 明確 result（`INVALID_SEAT` / `INVALID_STATE`），不丟例外 |

**Legacy Oracle**（`tests/game/ai/legacy-oracle.ts`，只存在測試中）= Phase 1C 演算法。比對涵蓋：4 兵種、雙方、4 種預設、空 / 部分佈陣、預算滿、數量滿、缺主帥、已鎖定、REVEAL、BATTLE、FINISHED、AP 0 / 1 / 2、已移動 / 已攻擊、步兵 ZoC、護盾、全部 10 張卡、戰術轉換（可用 / 已用）、DISCARD、非己方回合、版本溢位、unit id 耗盡 / 只剩 1 個，以及固定 seed 的佈陣與戰鬥隨機漫步（每一步雙方都比對）。

**語意完整性的範圍**：完整性是相對於 Phase 1C 的候選集合定義（同一行動族、同一參數空間）。`PLAY_CARD` 的不同宣告可能產生相同結果（例如提前勝利後未執行的尾端步驟）；canonical 去重屬於 Phase 1D（§9）。

## 5. Match State 驗證（F02 / F03 摘要）
- `validateMatchState(input: unknown, rules)` 對任何 JSON 相容輸入**不丟例外**。兩層：`validateMatchStateStructure`（形狀、原始型別、稠密陣列與結構上限）→ 領域不變量。沒有外層 try/catch 掩蓋錯誤。
- 支援範圍：JSON 相容資料或 Engine 產生的凍結物件；不支援 Proxy、會執行程式的 getter、class instance、循環參照。
- 細節見 `DEPLOYMENT_ENGINE_IMPLEMENTATION.md` §10。

## 6. Benchmark（F01）

方法：`npm run bench`（`tests/bench/agent-context.perf.ts`，不屬於 `npm test`）。**Before** = legacy oracle（Phase 1C 演算法），**After** = 目前 `createAgentContext`。工作量計數器以 `vi.mock` 包裝真實函式取得（production 無全域狀態）。每個情境先斷言兩邊清單完全相同。5 次 warm-up、40 次取樣。環境：Node v22.23.5，linux/x64，雲端開發容器（共享 CPU，時間有雜訊；**沒有**設定任何 CI 絕對門檻）。

| 情境 | side | 行動數 | MatchState 驗證 | GameState 驗證 | applyMatchAction | mean ms | median ms | P95 ms | max ms |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|
| 1 空佈陣 | before | 55 | 63 | 0 | 63 | 1.064 | 0.790 | 2.321 | 3.069 |
| | after | 55 | 1 | 0 | 0 | 0.167 | 0.092 | 0.721 | 0.991 |
| 2 部分佈陣 | before | 63 | 93 | 0 | 93 | 1.545 | 1.119 | 3.086 | 5.549 |
| | after | 63 | 1 | 0 | 0 | 0.248 | 0.177 | 0.656 | 0.983 |
| 3 滿編未鎖定 | before | 60 | 168 | 0 | 168 | 1.898 | 1.857 | 2.151 | 2.213 |
| | after | 60 | 1 | 0 | 0 | 0.244 | 0.233 | 0.276 | 0.548 |
| 4 戰鬥開始（滿編） | before | 127 | 133 | 292 | 133 | 13.505 | 13.234 | 14.851 | 16.063 |
| | after | 127 | 1 | 1 | 0 | 6.345 | 5.706 | 8.901 | 10.843 |
| 5 中盤多段移動卡 | before | 235 | 240 | 504 | 240 | 20.708 | 19.942 | 21.970 | 42.824 |
| | after | 235 | 1 | 1 | 0 | 8.113 | 7.864 | 10.013 | 10.815 |
| 6 中盤萬箭 + 衝鋒 | before | 227 | 233 | 496 | 233 | 21.860 | 21.092 | 25.586 | 27.039 |
| | after | 227 | 1 | 1 | 0 | 9.400 | 9.167 | 10.756 | 12.279 |
| 7 DISCARD（8 張） | before | 29 | 29 | 58 | 29 | 1.518 | 1.470 | 1.779 | 2.171 |
| | after | 29 | 1 | 1 | 0 | 0.035 | 0.023 | 0.053 | 0.344 |
| 8 AP 0 + 轉換 | before | 4 | 7 | 38 | 7 | 0.562 | 0.546 | 0.632 | 0.892 |
| | after | 4 | 1 | 1 | 0 | 0.029 | 0.026 | 0.058 | 0.062 |
| 9 非己方回合 | before | 1 | 1 | 2 | 1 | 0.040 | 0.039 | 0.043 | 0.072 |
| | after | 1 | 1 | 1 | 0 | 0.017 | 0.016 | 0.017 | 0.051 |
| 10 FINISHED | before | 0 | 0 | 0 | 0 | 0.000 | 0.000 | 0.000 | 0.001 |
| | after | 0 | 1 | 1 | 0 | 0.021 | 0.019 | 0.025 | 0.050 |

解讀：
- **每個候選的完整交易已移除**：after 的 `applyMatchAction` 次數在所有情境都是 0；完整 MatchState 驗證固定 1 次（bench 斷言兩者）。
- 戰鬥情境仍需 6–9 ms：剩下的成本是每個卡牌宣告候選的交易乾跑（Phase 1B.1 的卡牌合法性檢查，沒有整體驗證），這是 Phase 1D canonical action / 搜尋分支縮減的工作，不在本階段。
- 情境 10：legacy 在 FINISHED 直接回傳空清單（不驗證）；新版會驗證一次狀態，因為無效的 FINISHED 狀態現在要回報 `INVALID_STATE`。這是刻意的。
- 數字只代表此環境的一次執行；比例比絕對值更有意義。

## 7. 隱藏資訊 Non-interference
測試（`tests/game/ai/non-interference.test.ts`、property test、情境 D）：
- **DEPLOYMENT**：己方設定 / 鎖定相同，對手的棋子數、兵種、主帥位置、編輯歷史（放置、清空、預設、自動補足）不同 → 己方 `AgentContext`（observation + 合法行動）與己方可見事件**位元組相同**；唯一公開的是對手的鎖定狀態。
- **BATTLE**：公開棋盤、己方手牌、公開棄牌、對手手牌數相同，對手隱藏手牌種類與牌庫順序不同（維持卡牌守恆）→ 己方 `AgentContext` 位元組相同。
- spectator / 無效 viewer 沒有私人佈陣資料；無效 agent seat → `INVALID_SEAT`；未知事件類型 fail-closed（`null`）。
- AI 永遠拿不到 `MatchState`、Replay Record 或內部查詢 context。

## 8. Unit ID / PRNG 的安全限制（F04）
三個不同的概念，不得混用：

| 概念 | 本專案的實作 | 能防什麼 | 不能防什麼 |
|---|---|---|---|
| Information projection（資訊投影） | `projectPlayerState` / 事件投影 allowlist | 誠實客戶端看不到不該看的欄位 | 已經拿到內部資料的人 |
| Obfuscation（混淆） | 不透明卡牌 id、`fmix32` unit id、獨立 salt 串流 | 從 id 直接讀出順序 / 編輯次數 | 知道演算法並暴力搜尋 32-bit seed 的人 |
| Cryptographic security（密碼學安全） | **尚未實作**（Phase 5） | — | — |

- unit id = `fmix32(fmix32(counter ⊕ k1) ⊕ k2)`，k1 / k2 由 **32-bit** seed 與 seat 推導；`fmix32` 可逆，seed 空間只有 2³²。持有足夠觀測的人可以離線暴力搜尋 seed，進而推出先手、牌庫順序、未來抽牌與 id。**這不是安全機制。**
- 玩家本來就知道：自己的 unit id、自己的抽牌、先手、自己的卡牌 id。這些都是 seed 的函數，所以不得假設 seed 對玩家是秘密到足以防暴力搜尋。
- `ENGINE_RANDOM_VERSION` 維持 2；本階段**不**實作 CSPRNG、Node.js crypto、Browser Crypto API、Commit-Reveal、Supabase Secret Storage。

**Phase 5 必要工作**（同步於 `TECHNICAL_SPEC.md` §9.3）：
1. 伺服器端 CSPRNG 產生 entropy（seed ≥ 128 bit）。
2. 安全的 unit / card id（與 RNG 狀態無可逆關係，例如 CSPRNG 產生的 opaque id 或 keyed MAC）。
3. Domain separation：各用途（牌庫、卡牌 id、unit id、先手）以金鑰化 KDF 分離。
4. 先手與洗牌隔離：知道先手不得縮小牌庫順序的搜尋空間。
5. 不得從公開 id 推測抽牌（id 不可與牌庫位置 / 種類相關）。
6. 任何回應、事件、Replay 對外版本都不得暴露 seed / RNG 狀態。
7. Trusted Replay 的隨機性記錄（伺服器保存，不交給客戶端）。
8. 伺服器權威洗牌與私密狀態儲存（RLS / secret storage）。
9. 正式威脅模型與安全測試（含暴力搜尋 seed 的攻擊模擬）。

## 9. Phase 1D 方向（F07）→ Phase 1D.1 已實作
- Canonical card action（Exact / Semantic / Search-equivalence key）、觀察式 sandbox、Beam Search、六種策略：見 `AI_STRATEGY_SPEC.md`、`AI_EVALUATION_SPEC.md`、`AI_SEARCH_SPEC.md`、`AI_BENCHMARK_REPORT.md`。
- 對手隱藏手牌只以公開資訊建立**近似**信念（不抽樣、不讀真實資料）。
- 仍**沒有** 7,200 場模擬或勝率數據（Phase 1D.2 / 1D.3）。

### 9.1 Phase 1D.1 的資訊邊界補充
- 決策輸入只有 `AgentContext`、公開 Ruleset、Host 給的 AI 亂數狀態與設定；沒有 callback、沒有捕獲權威狀態的 closure。Ruleset 只用來讀公開規則。
- 非干擾測試（`tests/game/ai/ai-privacy-canonical.test.ts`、`ai-deployment.test.ts`）：不同的敵方秘密佈陣、敵方手牌、敵方牌庫排列，甚至**己方**牌庫排列 → 決策、分數、搜尋節點數、診斷與下一個 AI 亂數狀態全部位元組相同；sandbox 是 view 的函式。
- 診斷資料只含 AI 自己看到 / 算出的東西（計數、分數、己方合法行動 key、威脅分類），不含隱藏手牌、牌庫、seed、Engine RNG 或權威狀態。

### 9.2 AgentContext 執行期契約（Phase 1D.1a F07）✅
- **選擇 Option A：受信任的型別化 context + 輕量防護**。`chooseAgentAction` 的規格對象是 Trusted Host 由 `createAgentContext` 產生的 context；它**不是**任意 JSON 的解析器，也不宣稱能證明任意物件是忠實的投影。
- `isWellFormedAgentContext`（`src/game/ai/context-guard.ts`，內部）是一般使用時的安全網：seat ∈ {0,1}、`observation.viewer === seat`、階段字串合法、每個合法行動是 plain object 且 `seat` 相符、各階段的必要欄位（DEPLOYMENT：own.seat / units / locked；BATTLE / FINISHED：own.hand / discardPile、units、bases[2]、turn 的數值與陣列欄位、seats）。不符 → `INVALID_CONTEXT`，不丟例外（測試：錯誤 seat、viewer 不符、他方合法行動、缺合法清單、缺 turn、非物件）。
- **Web Worker / 序列化邊界（Phase 3/4）**：context 跨越序列化邊界後就不再是 trusted 物件。屆時 Worker 端必須 (a) 由 Worker 內的 trusted host 重新建立 context，或 (b) 在邊界對完整 schema 做驗證（含合法行動與觀察的一致性）；本階段的輕量防護不足以取代 (b)。
- **主機分析 vs Agent 可見診斷**：`DecisionDiagnostics`（agent 可見）只含 AI 自己看到 / 算出的資料（分數、breakdown、工作量計數、END_TURN 原因、`turnEndDraw`）；`MatchAnalytics`（`src/game/experiment/`，trusted host）讀權威狀態與事件計算 AP 守恆、首傷回合、盤面重複、和局訊號、逐卡統計，**從不回傳給 agent**。隱私測試：相同 AgentContext + 不同隱藏資訊 → 行動、分數、breakdown、工作量計數、診斷與下一個 AI 亂數狀態位元組相同（`ai-privacy-canonical.test.ts`，以 DETAILED 診斷整體快照）。

## 10. Replay 與 AI
Replay Record 是內部權威資料（含 seed 與所有秘密編輯），不得交給 AI Strategy。資源限制見 `REPLAY_SPEC.md` §8。

## 11. 尚未完成 / 不宣稱
- 沒有 AI 搜尋、沒有平衡驗證、沒有線上防作弊、沒有密碼學安全的隨機性。
- 戰鬥卡牌查詢仍是 per-candidate 乾跑（§6）；AI 搜尋以 search-equivalence key 減少重複分支（Phase 1D.1），查詢本身的成本未變。

## Phase 1D.2 — 正式 Host 迴圈
- `src/game/simulator/match-runner.ts` 的 `runHeadlessMatch` 取代 test-only smoke runner 成為正式 Host 迴圈（smoke runner 保留給 `smoke:ai` 回歸）：`createAgentContext → chooseAgentAction → applyMatchAction`，REVEAL 由 Host 驗證陣容後送 `REVEAL_COMPLETE`。
- AI 只收到 `{context, rules, randomState, config}`（spy 測試）；每席 agent seed 由實驗 seed 管理器獨立導出（`AGENT_SEAT_0` / `AGENT_SEAT_1`），不是 match seed。
- 搜尋預算監控需要工作量資料，所以 simulator 讓 AI 一律計算 SUMMARY 診斷（診斷不影響決策，已測試）。
- 主機端 `MatchAnalytics` 與失敗分類都在 Host 端，從不回饋給 AI。Worker 數量不影響任何決策（1 / 2 / 4 workers 結果 digest 相同）。
