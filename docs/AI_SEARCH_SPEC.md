# AI Search Specification — Phase 1D.1 / 1D.1a / 1D.1b

> 實作：`src/game/ai/search/`、`src/game/ai/canonical-action.ts`、`src/game/ai/strategies/`。
> 只搜尋**己方目前回合**；不搜尋對手回合、沒有 Minimax / Alpha-Beta / MCTS / 神經網路 / LLM。

## 1. 為什麼不能直接用權威狀態
禁止做法：對每個合法行動 `applyMatchAction(authoritativeState, …)` 再把結果（或只是分數）交給 AI。即使只用分數，結果狀態也包含真實抽牌、真實牌庫與對手手牌，分數可能洩漏隱藏資訊。本實作的搜尋**從不接觸權威狀態**：AI 模組根本拿不到它（只有 `AgentContext`）。

## 2. 觀察式 Sandbox（Approach A）✅
`buildSyntheticBattle(view, rules, seat)` 只用 `BattleView` + 公開 Ruleset 建立 **SYNTHETIC** 狀態（型別 `{kind: 'SYNTHETIC_BATTLE', seat, state}`，不公開、不離開 AI 模組）：

| 部分 | 來源 |
|---|---|
| 棋子、本陣、回合（含 1D.1 新增的公開 `hadProgressThisTurn` / `hadPlayerActionThisTurn`）、計數器、己方手牌、雙方棄牌 | view |
| 己方牌庫 | 精確未見多重集合（組成 − 手牌 − 棄牌），**正規順序**、合成 id（`s{seat}-synd…`，不可能等於 Engine id） |
| 對手手牌 / 牌庫 | 未見多重集合（組成 − 公開棄牌）依公開手牌數切開，正規順序、合成 id。**這是讓狀態結構合法的佔位資料，不是信念**；沒有任何評估項讀取它，也沒有任何模擬行動會抽牌 |
| RNG 狀態 | 固定合成常數，從不是 Engine RNG |

每次決策只完整驗證一次（`validateGameState`）；之後的節點都是正式 resolver 從已驗證狀態推導出來的。

**模擬範圍**：只模擬**確定性**的己方行動（BASIC_MOVE / BASIC_ATTACK / PLAY_CARD），使用正式的 `resolveBasicActionInContext` / `resolvePlayCardInContext`（與 Engine 同一份移動、戰鬥、卡牌程式碼），前面只做便宜的回合 context 檢查；不跑 `applyMatchAction`、不產生正式事件、不推進任何 RNG、不消耗真實卡牌 / AP、不增加正式版本。這兩個 `*InContext` resolver 是內部函式，不從 `index.ts` 匯出（API 測試鎖定）。

**非干擾**：sandbox 是 view 的函式 → 不同的對手手牌 / 牌庫順序產生位元組相同的 sandbox（測試），且不含任何真實隱藏 id。

## 3. Canonical Action ✅

| Key | 定義 | 用途 |
|---|---|---|
| Exact | 完整宣告的 canonical JSON | 提交、記錄、Replay（**永不改寫**） |
| Semantic | 由**正式結算結果**（下一狀態 + 事件清單）計算；兩個宣告的結果與事件完全相同才相等 | 已證明等價的操作，例如多步卡牌第一步已勝利（Engine 停止，後續步驟不執行）。測試：萬箭齊發「第一箭擊殺主帥 + 第二箭」= 「只有第一箭」；不同結果的宣告 key 不同 |
| Search-equivalence | PLAY_CARD / TACTICAL_CONVERSION 的卡牌 **instance** 換成 definition | **只**用於縮減搜尋分支 |

- 不同 instance **不是**完全等價（手牌取得順序、超時棄牌從最早取得的開始、剩餘 instance 身分、Replay 文字），所以 search key 只在搜尋中合併；代表者 = 群組中的第一個合法行動 = **最早取得**的 instance（合法行動依手牌順序）。測試：同群組的所有成員在 sandbox 中得到相同的棋盤 / AP / 結果（只差 instance 身分）；代表者都被正式 Engine 接受；立即勝利不會因去重而消失（可能獲勝的候選先評分）。
- 一般卡牌操作無法證明未來等價時保留分支；不以「HP 與位置相同」判定等價。
- 不修改正式 resolver、卡牌交易規則、Replay 原始宣告或公開驗證。

### 3.1 合併的兩種意義（1D.1a F05）✅
- **Proven semantic merge**：兩個宣告的正式結算（下一狀態 + 事件）完全相同。目前決策流程**不執行**這類合併（只在測試中驗證 key 的性質），因此 `SearchWorkMetrics.provenSemanticMergeCount` 恆為 0，文件與診斷都不宣稱有。
- **Approximate search merge**：§3 的 search-equivalence（instance → definition）。在診斷中以 `approximateSearchMergeCount` 回報。它不是已證明的完全等價（instance 身分、取得順序、超時棄牌順序不同），只用於縮減搜尋；被合併掉的 instance 不會被評分。

### 3.2 立即勝利偵測（1D.1a F04）✅
- 在 one-ply / TACTICAL 的啟發式搜尋**之前**、且**不受啟發式預算限制**地檢查**所有**根合法行動（`findImmediateWinningAction`）；RANDOM 維持原契約，不做偵測。
- 預篩是**健全的上近似**：正式勝利只可能來自「敵方主帥 HP 歸 0」（需要以敵方主帥為 `targetId` 的攻擊）或「己方棋子進入敵方固定本陣」（需要 `destination` = 敵方本陣的移動）。所有行動形狀（BASIC_*、十種卡牌參數、多步 `moves` / `attacks`）都以這兩個欄位命名目標與終點，所以不會漏掉任何勝利行動（測試：引擎確認的勝利都通過預篩）。
- 每個預篩通過的候選都在 sandbox 以**正式 resolver** 執行確認（不以 HP 算術、距離或卡名推斷）；多步卡牌在第一個勝利原子步驟停止（early victory）。取合法順序中的第一個勝利行動，`reason = IMMEDIATE_WIN`、`score = TERMINAL_WIN`。
- 覆蓋（`immediate-win.test.ts`）：基礎攻擊 / 移動、破軍、重擊、夾擊（含第一擊即勝）、萬箭齊發、鐵騎衝鋒（擊殺與攻陷本陣、`targetId: null`）、調兵、疾行、行軍、轉陣；`maxEvaluatedCandidates = 1` 仍偵測；合法順序較早的非致命主帥攻擊不會遮蔽致命卡牌；護盾吸收、本陣被佔、路徑被擋都不是勝利。工作量計入 `immediateWinCheckCount` / `immediateWinResolverCount`（獨立於啟發式預算，但受根合法行動數量限制）。
- 未單獨寫成測試的情境：ZoC 阻擋騎兵進入本陣（ZoC 由正式 resolver 判定，預篩不涉及 ZoC，因此只要 resolver 正確就不會誤判；但沒有專屬案例）。

## 4. Beam Search（TACTICAL）✅ 🧪

| 參數 | 預設 | 上限 |
|---|---:|---:|
| Beam Width | 8 | 64 |
| Max Decision Depth | 3 | 6 |
| Max Expanded Nodes | 256 | 4,096 |
| Max Evaluated Candidates | 2,048 | 65,536 |
| Opponent Turn Search | 停用 | — |
| 假想樣本數 | 0（不抽樣） | — |

- **Depth = 玩家決策數**（一張卡 = 一次決策，不論幾個原子步驟）。
- 深度 1：所有根候選（search-key 去重後）都評分。深度 d+1：展開深度 d 分數最高的 `beamWidth` 個非終局節點；節點的值 = 「在這裡結束回合」的評估，所以較淺的計畫永遠是選項，深度 ≥ 2 不產生 END_TURN 子節點；TACTICAL_CONVERSION 是 chance 葉節點（§5）。
- **勝利**：WIN 分支立即停止、不再展開；因為非終局 ≤ 100,000 < 1,000,000 − 深度，找到勝利即結束整個搜尋（`WIN_FOUND`）。
- **停止條件**只依計數（展開節點、評分候選、深度、寬度），**從不依時間**。
- **預算耗盡**：回傳目前最佳計畫的根行動（`BUDGET_EXHAUSTED_BEST_SO_FAR`）；不丟例外、不產生非法行動、不投降；Beam 完全沒有結果 → 單步啟發式（`BEAM_EMPTY_FALLBACK_ONE_PLY`）。測試以極小預算（3 個候選、1 個節點）驗證。
- 回傳的永遠是**根**候選（`context.legalActions` 的元素）；後續步驟不保存，下一次決策從 Host 產生的新 context 重新搜尋（沒有計畫記憶 → 實際抽牌 / 結算後一定以新資訊決策）。
- 同分：分數高者優先，其次是較早的根候選（合法順序）；TACTICAL 不消耗 AI 亂數。
- 不累積未使用節點：每層只保留 beam；沒有跨決策快取。

### 4.1 搜尋工作量與預算（1D.1a F03）✅
新增兩個**生成**預算（PR #5 只限制評分 / 展開，生成本身沒有上限）：

| 參數 | 預設 | 上限 |
|---|---:|---:|
| maxGeneratedCandidates（根以下生成的子行動數） | 8,192 | 262,144 |
| maxCardDryRuns（根以下卡牌交易 dry-run 數） | 8,192 | 262,144 |

- 根節點一律使用 Host 的**完整** `context.legalActions`（`rootLegalActionCount`），永不截斷；根以下用 `budgetedChildren`（與列舉同順序的**惰性**生成：逐棋子移動 → 攻擊 → 卡牌 → 轉換），達到生成或 dry-run 上限即停止並記錄原因；被截斷的子集合是合法集合的**前綴**，從不被當成完整集合。
- ~~展開前檢查 `canExpand()`~~：1D.1a 的寫法只在**整批**生成前檢查，一次生成仍可能超出上限（Review F08）。1D.1b 改為下面的硬上限。
- `SearchWorkMetrics`：rootLegalActionCount、rootCandidateCount、generatedCandidateCount、legalCandidateCount、cardDryRunCount、evaluatedCandidateCount、expandedNodeCount、immediateWinCheckCount、immediateWinResolverCount、approximateSearchMergeCount、provenSemanticMergeCount、maxDepthReached、budgetExhaustionReason（`NONE` / `MAX_EVALUATED_CANDIDATES` / `MAX_EXPANDED_NODES` / `MAX_GENERATED_CANDIDATES` / `MAX_CARD_DRY_RUNS`，記錄**第一個**觸發者）。全部是計數，從不讀時間 → 決定論（測試）。

### 4.2 硬上限（1D.1b F08）✅
**原則：先取得額度，才做工作。** 每一單位的工作都經過 `SearchWork.tryConsume*()`：先檢查剩餘額度，足夠才消耗並回傳 `true`，呼叫端只在 `true` 之後執行；不足則**不執行、不消耗**並回傳 `false`。計數器因此**不可能**超過上限，也從不事後截斷。

| 工作 | API | 消耗 | 何時 |
|---|---|---|---|
| 一次啟發式評估（根或深層） | `tryConsumeEvaluation()` | evaluated +1 | `scoreStep` 之前 |
| 展開一個節點 | `tryConsumeExpansion()` | expanded +1 | 產生任何子行動之前；依序檢查 expanded → evaluated → generated（後兩者不足時展開沒有意義）。dry-run 不足**不**阻擋展開（基礎行動與轉換不需要 dry-run） |
| 一個基礎移動 / 攻擊、一個轉換檢查 | `tryConsumeGeneratedCandidate()` | generated +1 | 每個候選**逐一**輸出之前 |
| 一個卡牌候選 | `tryConsumeCardCandidate()` | generated +1 **且** dry-run +1（原子） | 每次呼叫正式 card resolver 之前（在 `legalCardPlays` 產生器內）；依序檢查 generated → dry-run，任一不足則兩者都不消耗、不呼叫 resolver、產生器立即結束 |
| 深度 | 迴圈 `depth ≤ maxDepth` | — | 結構上限 |

- **非法候選也算工作**：卡牌候選經過正式 dry-run 但不合法 → generated +1、dry-run +1、legal 不變（`legalCandidateCount ≤ generatedCandidateCount`）。基礎移動 / 攻擊來自 executable 查詢，必定合法。
- **惰性停止**：卡牌產生器在第一次被拒時 `return`：不再產生後續的多棋子組合、不再呼叫 resolver、不再處理下一張卡（`cardRefused` 旗標）；之後仍可生成不需 dry-run 的轉換候選（各自消耗 generated）。
- **Geometry Query 與 Candidate Generation 的區別**：`executableMovesInContext` / `executableAttackTargetsInContext` 對每個棋子做一次有限棋盤的幾何查詢（7×7，BFS / 射程），這部分 CPU 成本**不**計入任何預算；預算計的是**輸出的搜尋候選**。卡牌的參數候選列舉（`candidates(q)`）同樣是幾何層級，計入的是每次 resolver dry-run。`generatedCandidateCount` 因此不代表全部底層運算；若需要限制幾何查詢，列為後續效能最佳化。
- **耗盡原因**：記錄**第一次被拒**的預算（真的有工作被截斷）。剛好用完不是耗盡（例：生成上限 = 子行動總數 → `NONE`；少 1 → `MAX_GENERATED_CANDIDATES`）。同一請求需要多種預算時依上表的檢查順序回報第一個不足者（卡牌候選：generated 先於 dry-run）。任何耗盡之後 Beam 不再展開新節點；已生成的候選在仍有評估額度時照常評分；回傳目前最佳的**根**行動（`BUDGET_EXHAUSTED_BEST_SO_FAR`），從不回傳 synthetic state 的深層行動、不投降、不丟例外。
- **不受影響**：Host 的根合法清單、玩家 UI 查詢、正式驗證、Replay、十種卡牌的正式結算都不帶預算（`legalCardPlaysInContext` / `enumerateLegalCardPlays` 沒有 work 參數）。
- **立即勝利**使用獨立計數（`immediateWinCheckCount` / `immediateWinResolverCount`），不消耗上述任何預算；`maxGeneratedCandidates = maxCardDryRuns = maxEvaluatedCandidates = 1` 時仍檢查完整根合法清單（測試）。
- **測試**：`tests/game/ai/search-budget.test.ts`（以 spy 計算真實 resolver 呼叫次數 = dry-run 數；預算 1 / 2 / 3 / 7 / 16 / 64 / 256 / 預設的性質測試）；Smoke 由 Host 比對每個決策的工作量與該席位設定，`budgetViolations` 必須為 0（`npm run smoke:ai` 斷言）。

## 5. Chance Events ✅
| 事件 | 處理 |
|---|---|
| TACTICAL_CONVERSION | 不模擬：葉節點，值 = 目前評估 + 期望抽牌效用 − 來源卡效用（己方未見多重集合，§AI_EVALUATION_SPEC §6）；1D.1b：轉換後必然以和局結束時不加卡牌效用（AI_EVALUATION_SPEC §10.1）。牌庫空時抽牌池 = **棄牌堆（不含轉換來源）**：引擎先抽牌、後把來源放入棄牌，重洗永遠拿不到來源；AI 的期望與此一致（1D.1a §27 測試）。不使用 sandbox 佔位卡的順序（佔位順序不是資訊，不得被「預知」） |
| 新回合抽牌、重新洗牌、END_TURN | 回合邊界：葉節點，不模擬 |
| SELECT_DISCARDS | 只在 DISCARD 階段由棄牌政策決定，不進入搜尋 |
任何情況都不使用 Engine 的未來真實抽牌；AI 選擇轉換後，Host 正式執行、真實抽牌，再產生新的 AgentContext。測試：只改變**己方**牌庫順序（己方也不知道），所有策略的決策（含診斷與亂數狀態）位元組相同。

## 6. Belief State
見 `AI_EVALUATION_SPEC.md` §7。本階段**沒有** determinized synthetic state（Approach B）、沒有對手手牌抽樣；如 1D.2 之後需要，必須補齊抽樣假設、卡牌守恆、synthetic 驗證、非干擾測試、預算與效能量測。

## 7. 正確性測試（`tests/game/ai/strategies.test.ts`、`ai-privacy-canonical.test.ts`、`ai-properties.test.ts`）
| 情境 | 結果 |
|---|---|
| A 移動後攻擊 | TACTICAL 第一步移動、`WIN_FOUND`、深度 2；Host 執行後下一個決策擊殺主帥 |
| B 解除阻擋 | 先射殺本陣上的步兵，下一步騎兵攻陷本陣 |
| C 立即攻陷本陣 | 五種策略性 AI 全部選擇勝利（不換取物質） |
| C2 卡牌勝利 | 破軍擊殺、鐵騎衝鋒攻陷、萬箭齊發第一箭勝利 |
| D 護盾 | 完全吸收時 HP 不變、damage 特徵不變、shield 特徵下降 |
| E 提前勝利 | 搜尋深度 1 停止 |
| F AP 0 | 只會選戰術轉換或 END_TURN（六種策略 × 3 seeds） |
| G 沒有可用專屬卡 | 仍回傳合法行動 |
| H 防禦危機 | DEFENSIVE / BALANCED 讓步兵進駐空置本陣；條件式威脅標示為 CONDITIONAL |
| 多步組合 | TACTICAL 先移開步兵再調兵攻陷；單步策略選擇不同 |
| 預算耗盡 | 合法、不投降、評分數不超過預算 |

## 8. 已知限制 / 效能瓶頸
- 每個候選都需要一次完整評估（約 0.3~0.6 ms），高分支盤面（數百個多棋子移動宣告）的單步策略約 70~100 ms、TACTICAL 約 0.3~0.8 s（`AI_BENCHMARK_REPORT.md`）。Phase 1D.2 大量模擬前的優化方向：增量評估、可達格快取（同一決策內）、移動卡宣告的語意去重。
- 不搜尋對手回合；TACTICAL 只是「己方回合組合」的上限參考，不保證比其他策略強。

## Phase 1D.2 補充
- Simulator 在**每個決策**比對 AI 回報的工作量與該席位的設定（generated、dry-run、evaluated、expanded、depth，以及 legal ≤ generated）；超過 → `BUDGET_VIOLATION`（失敗，不計入樣本）。正常耗盡（exhaustion）與違規（violation）分開統計（每席、每策略、原因分布、最大觀測工作量）。
- 立即勝利偵測仍獨立於啟發式預算（不為模擬效能取消）。
- `candidates()` 預先建立卡牌參數陣列（§4.2 的幾何查詢）：Phase 1D.2 的 pilot profiling 結果見 `SIMULATOR_BENCHMARK_REPORT.md`；未改為 lazy generator（沒有顯示為主要瓶頸的證據前不改動，合法順序與提前勝利語意都不變）。
- `search-budget.test.ts` 的根合法集合測試改為：重建 AgentContext 後比較完整的 action key 集合，並逐卡與未設預算的公開查詢 `enumerateLegalCardPlays` 比對。

## Phase 1D.3a 補充
- **搜尋沒有任何修改**（深度、預算、排序、剪枝都不變）。理由（證據）：tuning 中三個方向不同的評估候選和局率相同；停滯期間合法攻擊 = 0；TACTICAL（有搜尋）也大量和局。這指向「需要多回合規劃」或殘局機制，在現有預算內加深一層搜尋不太可能解決，且會改變 7,200 場的時間估計。
- 新評估項的成本：同一批 240 個實戰盤面，單次決策平均 baseline 18.44 ms、CANDIDATE_A 18.36 ms、ARCHER_PRESSURE 16.97 ms（`tests/bench/calibration-eval.perf.ts`）；預算用盡次數不因新模型增加（tuning / validation 0 違規）。
