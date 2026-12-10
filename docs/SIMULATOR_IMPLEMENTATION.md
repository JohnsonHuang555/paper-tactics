# Simulator Implementation — Phase 1D.2（1D.2a / 1D.2b 可靠性、並行與資料完整性補強）

> 決定性對戰模擬器與實驗基礎設施。只建立工具，不做平衡調整；本階段**不**執行正式 7,200 場實驗。設定格式見 `EXPERIMENT_CONFIG_SPEC.md`，報表格式見 `EXPERIMENT_REPORT_SPEC.md`。

## 1. 架構

```
src/game/simulator/            純 TypeScript（無 Node API；tsconfig.engine.json 與 ESLint 強制）
├── match-runner.ts            runHeadlessMatch：唯一的對局主迴圈、狀態分類、預算監控
├── batch.ts                   manifest case → match config；runManifestCase / runExperiment（單執行緒與 worker 共用）
├── experiment-config.ts       嚴格 config parser、safety limits、StrategyConfig 解析
├── experiment-manifest.ts     manifest 生成 / 驗證、席位與先手平衡、鏡像、重複偵測
├── case-identity.ts           case id、canonical experiment input key
├── seed-manager.ts            決定性 seed、碰撞偵測、CRN slot
├── rulesets.ts                experimental ruleset registry（patch → 新 ruleset + 內容 hash）
├── formations.ts              F01–F08 參考陣容
├── replay-policy.ts           replay 取樣（決定性）
├── report.ts                  CSV / Markdown / JSONL 文字產生
├── result-validation.ts       MatchSimulationResult 執行期驗證（身分、結構、統計、重算 digest；1D.2a F02）
├── hash.ts                    純 SHA-256
└── statistics/                aggregate、Wilson CI、矩陣、卡牌與和局統計
scripts/simulator/             Node 專屬（worker_threads、fs、CLI；tsconfig 只在這裡有 Node types）
├── cli.ts                     sim:* 指令
├── batch-runner.ts            排程、checkpoint、輸出、代表性 replay
├── worker-pool.ts / worker-entry.ts / worker-protocol.ts   pool 生命週期、協定驗證、集中 abort（1D.2a F03）
├── output-dir.ts              輸出目錄所有權標記、安全 restart、單一寫入者 lock（1D.2a F04）
├── checkpoint.ts              checkpoint schema 解析（F06）、驗證後載入與 JSONL 尾端修復（F01）
├── io.ts                      原子寫入、byte 層級 JSONL 掃描 / 修復、artifact 檔名（F07）
├── report-writer.ts / reproduce.ts / benchmark.ts
experiments/configs/           固定的實驗設定（pilot A/B/C、benchmark、正式 7,200 dry run、負面範例）
docs/reports/simulator/        提交的代表性驗收結果（pilot 摘要、manifest 摘要、benchmark）
```

- 執行 TypeScript：`tsx`（dev dependency，固定版本）。worker 由 pool 自動加上 `--import tsx`。
- 型別檢查分三個專案：`tsconfig.json`（engine + 測試）、`tsconfig.engine.json`（只有 `src/game`，無 Node / DOM types）、`scripts/simulator/tsconfig.json`（Node types）。

## 2. Headless Match Runner（`runHeadlessMatch`）
```
createMatch → DEPLOYMENT: 每個未鎖定的席位 createAgentContext → chooseAgentAction → applyMatchAction
            → REVEAL: Host 驗證陣容（組成 / 位置 / 成本，verifyFormation）→ REVEAL_COMPLETE（applyMatchSystemCommand）
            → BATTLE: 行動方 createAgentContext → chooseAgentAction → applyMatchAction → … → FINISHED
```
- 只透過正式 API 改變狀態；從不寫 HP、位置、勝負；不跳過任何驗證；不碰 Engine RNG。AI 只拿到自己的 `AgentContext`（測試以 spy 驗證輸入只有 `{context, rules, randomState, config}`）。
- 每個決策：檢查 AI 回報的工作量 ≤ 該席位的搜尋預算（否則 `BUDGET_VIOLATION`）、行動在合法清單內（否則 `INVALID_ACTION`）、投降是否被允許。
- 首位玩家：Engine 推導的先手必須等於 manifest 預期，否則 `EXPERIMENT_CONFIGURATION_MISMATCH`。
- 結果 `MatchSimulationResult` 包含 status、正式結果、首位、回合、決策數、陣容驗證、`MatchAnalytics` 報告、每席預算摘要、版本、`digest`（SHA-256，不含 timing / replay）。digest 的唯一定義是 `computeResultDigest`（除 `digest` 外所有欄位的 canonical JSON），runner 與所有載入端共用（§8.2）。

| Status | 何時 | 計入勝負和？ |
|---|---|---|
| `COMPLETED` | 正式終局（KING_KILLED / BASE_CAPTURED / DRAW_NO_PROGRESS / DRAW_TURN_LIMIT；實驗允許時的投降） | ✓ |
| `ENGINE_FAILURE` | createMatch / createAgentContext / REVEAL_COMPLETE 失敗、例外、`validateEveryState` 發現不合法狀態 | ✗ |
| `AGENT_FAILURE` | AI 拒絕決策（例如 FIXED_* 陣容無法達成）、不允許時投降 | ✗ |
| `INVALID_ACTION` | AI 的行動不在合法清單、或被 Engine 拒絕 | ✗ |
| `EXPERIMENT_CONFIGURATION_MISMATCH` | 亮陣不符、先手不符 | ✗ |
| `SAFETY_CAP_EXCEEDED` | 超過 safety limits | ✗（從不是和局） |
| `BUDGET_VIOLATION` | 搜尋工作量超過設定上限 | ✗ |
| `WORKER_FAILURE` | worker 執行緒在該 case 中死亡 | ✗ |

## 3. 時間與 Replay
- Timing 由 Node host 注入 clock（引擎不可使用時間），分為 context、decision（含 search sandbox，無法逐場拆出；sandbox 成本見 `AI_BENCHMARK_REPORT.md`）、execution、analytics、replay。Timing 不進入 digest。
- Replay：`createReplayAccumulator`（replay.ts，REPLAY_SPEC §10）只追加被接受的輸入，O(n)；完成後建立一般的 `ReplayRecord` 並以 `replayGame` 自我檢查。Replay 問題（筆數上限、自我檢查失敗）記為 `replayError`，與對局結果分開。
- 政策：NONE / FAILURES_ONLY / REPRESENTATIVE（對局結束後挑選每個 ruleset × 終局原因、每個和局分類的前 N 個 case，**以決定性重跑產生 replay，重跑 digest 必須相同**）/ SAMPLE_RATE（SCHEDULING seed 流，只依 case id）/ ALL。

## 4. Manifest
- `generateManifest(parsedConfig)`：cell × replicate × ruleset。非鏡像 cell 每 4 個 replicate 依序是 A 在 seat 0 先手 / seat 0 後手 / seat 1 先手 / seat 1 後手；鏡像 cell 不產生交換副本，只交替先手。
- 每個 case：`caseId`（`<experiment>:<ruleset>:<cell>:r<replicate>:<condition>`）、`pairingGroup`、`pairId`（CRN）、`aSeat`、`expectedFirstSeat`、`matchId`（短，≤ 256）、`matchSeed`、兩席的 profile / formation / agentSeed、`inputKey`。
- `inputKey` = SHA-256(engine 版本、random 版本、AI policy 版本、ruleset 內容 hash、match seed、兩席完整 StrategyConfig（含陣容與配置政策）與 agent seed、allowSurrender)。不含 case id、match id、worker、diagnostics、replay policy、順序 → 改名不能把同一場遊戲變成新樣本。
- `validateManifest` 重新計算每個 inputKey（不信任檔案）、偵測重複、驗證 hash、唯一 id、uint32 seed、Engine 推導的先手、版本、平衡。
- `manifestHash` = 除 hash 本身以外整份 manifest 的 SHA-256。

## 5. 平行與決定性
- `WorkerPool`：固定大小、pull-based；一個 worker 依序跑多場；worker 之間不共享可變狀態；結果依 case index 寫出，與完成順序無關。
- worker 在 case 中死亡 → 該 case 為 `WORKER_FAILURE`（附重現檔），換一個新 worker 繼續；替換次數超過 max(3, 2 × workers) 則整個 pool abort（§8.4）。
- SIGINT：停止派工、等待執行中的 case、寫入 checkpoint（INTERRUPTED），exit code 130。
- 其他 pool 失敗（初始化、協定、寫檔、結果驗證）一律走集中的 abort（§8.4）。
- 不同 worker 數量得到相同 `resultsDigest`（測試：1 / 2 / 4；CI：1 / 2）。

## 6. 操作（完整指令）
所有指令在 repo 根目錄執行；輸出預設在 `reports/`（不提交）。

```bash
# 建立實驗：複製並編輯一份設定
cp experiments/configs/pilot-a-formation-144.json experiments/configs/my-exp.json

# 驗證設定與 manifest（不跑任何對局；錯誤一次列出，exit 1）
npm run sim:validate -- --config experiments/configs/my-exp.json

# 產生 manifest（dry run）：reports/<id>/manifest.json + manifest-summary.json
npm run sim:manifest -- --config experiments/configs/formal-s1-formation-7200.json --out reports
npm run sim:run -- --config experiments/configs/formal-s1-formation-7200.json --dry-run

# 跑單場（任何 case；寫出重現檔與 replay）
npm run sim:reproduce -- --config experiments/configs/pilot-a-formation-144.json --case-index 17 --out reports

# 跑批次：worker 數量、子集合、replay 政策、診斷
npm run sim:run -- --config experiments/configs/pilot-a-formation-144.json --out reports --workers 2
npm run sim:run -- --config experiments/configs/pilot-a-formation-144.json --out reports --workers 4 --max-matches 20
npm run sim:run -- --config experiments/configs/pilot-a-formation-144.json --out reports --cases 0-35 --replay-policy SAMPLE_RATE:0.1 --diagnostics DETAILED
#   超過 1,000 case 的 manifest 必須指定 --max-matches / --cases，或明確加 --allow-large（避免意外啟動 7,200 場）

# 中斷（Ctrl-C）後繼續：已完成的 case 不重跑；worker 數量可以不同
npm run sim:resume -- --checkpoint reports/pilot-a-formation-144 --workers 1
# 只重跑失敗的 case（舊的失敗檔會先移除）
npm run sim -- retry-failed --checkpoint reports/pilot-a-formation-144
# 從頭開始（只會刪除「有本實驗所有權標記」的目錄，否則拒絕；§8.5）
npm run sim:run -- --config experiments/configs/pilot-a-formation-144.json --out reports --restart

# 重跑一個失敗 case（failures/ 中的檔案包含完整輸入；檔名 = 可讀前綴-<case id 的 SHA-256 前 16 hex>.json）
ls reports/pilot-a-formation-144/failures/
npm run sim:reproduce -- --case reports/pilot-a-formation-144/failures/<prefix>-<hash16>.json

# 由已存的結果重建報表
npm run sim:report -- --results reports/pilot-a-formation-144

# Benchmark（同一 manifest，1 / 2 / 4 workers，各自獨立的子行程）
npm run sim:benchmark -- --workers 1,2,4 --out reports
```

**確認重複樣本**：`sim:validate` / `sim:manifest` 的 summary 列出 `totalCases`、`uniqueInputKeys`、`duplicateCases`（必須 0）、`mirrorCases`、`seedCollisionsResolved`；任何重複會讓驗證失敗並指出兩個 case id。

**建立 Experimental Ruleset**：在 `rulesets` 加 `{ "id": "exp-king-hp-3", "patches": [{ "kind": "KING_HP", "value": 3 }] }`（patch 種類見 EXPERIMENT_CONFIG_SPEC §6）。正式 `v1.2-baseline` 不可被 patch；不合法的陣容會讓設定被拒絕。

**解讀勝率、和局率與 CI**：見 EXPERIMENT_REPORT_SPEC §2、§4。Decisive Win Rate 不含和局；Match Score Rate 把和局算半勝；pilot 的 CI 很寬，只是工程驗證。

## 7. 已知限制
- seed 為 32 位元（Engine 契約），碰撞以拒絕取樣處理；不是密碼學安全。
- Search sandbox 的時間包含在 AI decision 內，無法逐場拆分。
- 每席只有卡牌打出次數；完整卡牌統計是兩席合計。
- `candidates()` 的卡牌參數仍是預先建立的陣列（AI_SEARCH_SPEC §4.2 的幾何查詢）；pilot profiling 沒有顯示它是瓶頸（見 SIMULATOR_BENCHMARK_REPORT），延後。
- 統計只有 Wilson CI；CRN 配對差、bootstrap、多重比較校正留給 Phase 1D.3。
- ~~沒有逐場的牆鐘 watchdog~~ → Phase 1D.3a 已實作（§8.11）。

## 8. Phase 1D.2a — 可靠性與資料完整性

### 8.1 JSONL 中斷復原（F01）
- 寫入：`LineAppender` 每行一次 `writeSync`，換行是最後一個位元組，之後 `fsync`；關閉後再寫入會丟例外（晚到的 callback 不可能寫入已關閉或被重用的 fd）。
- 讀取：`scanJsonLines` 以**位元組**掃描（Buffer，`TextDecoder` fatal UTF-8），從不修改檔案：
  - 有換行的行必須是合法 UTF-8 與 JSON；因為換行最後寫入，有換行的壞行（或空行）**不是**中斷殘留 → 明確拒絕（指出行號），不靜默略過。
  - 最後沒有換行的尾端：UTF-8 不完整（例如被截斷的多位元組字元）或 JSON 不完整 → 中斷殘留；完整的 JSON 物件 → 視為一筆紀錄，與其他紀錄一樣驗證（完整但結構不合法的最後一行 = 錯誤，不是殘留）；完整但不是物件 → 錯誤。
- 修復：**所有**紀錄驗證通過後，`repairJsonLinesTail` 以 `ftruncate` 截到掃描得到的位元組位置，或為完整的最後一筆補上換行，`fsync`。檔案在掃描後被改動則拒絕。之後才以 append 重新開啟。驗證失敗時檔案完全不變。
- 位移一律是檔案位元組，不使用 JavaScript 字串長度（測試含中文內容與截斷的 3 位元組字元）。

### 8.2 結果完整性驗證（F02；1D.2b F09 補齊巢狀欄位與預算）
- `validateSimulationResult(value, {case, manifest})`（`src/game/simulator/result-validation.ts`，純 TS），不使用型別斷言：
  - 身分：case id、match id、ruleset id 與內容 hash、engine / random / AI policy 版本必須等於 manifest；結果只能屬於它所標示的 case。
  - 結構：已知欄位（不多不少）；已知 status；COMPLETED ⇔ 合法 WIN（winner 0/1、合法原因）/ DRAW（合法原因）、沒有 failure 紀錄、先手 = manifest 預期、陣容已驗證；失敗 status 不得有 WIN / DRAW，必須有 failure 紀錄。
  - 統計：計數為非負安全整數、比率在 [0, 1]、預算摘要完整（原因只能是已知的耗盡原因）、COMPLETED 不得有預算違規；AP 守恆（整場與每席 granted = spent + forfeited + unusedAtFinish）；兩席加總 = 總數；report 與結果的 result / firstSeat / playerTurns / decisions 一致。
  - Digest：由內容**重新計算**（`computeResultDigest`），從不比較兩個檔案中自稱相同的 digest。
- **1D.2b F09 補齊**（以 `MatchSimulationResult`、`MatchAnalytics` 型別與 aggregate 實際讀取的欄位為準，不另建統計模型）：
  - 陣容驗證：COMPLETED 必須恰好兩筆、seat i 在 index i、verified、沒有 issue、實際組成等於 manifest 指定的參考陣容（1 個主帥）；失敗在亮陣前可為 null，之後保留（未驗證的紀錄是 mismatch 的證據）。
  - `report` 欄位不多不少；totals、seats（SeatMetrics 全部欄位）、repetition、cards 的每個必要欄位都必須存在且為非負安全整數 / 合法比例；`endTurnReasons` 只能是已知原因、`cardsByDefinition` 只能是已知卡牌。
  - 卡牌：恰好所有註冊的卡牌 id、每張卡全部計數欄位與 `exclusiveNotPlayed` 四種原因；只檢查由實作直接推得的關係：exclusive + generic = played、immediateWins ≤ played、exclusiveOpportunity ≤ opportunity、exclusive ≤ exclusiveOpportunity（打出的那一次決策本身就是機會）、played + converted + discarded + unusedAtFinish ≤ drawn（每次抽入最多一個去向）、兩席 `cardsByDefinition` 合計 = played、Σ played = totals.cardsPlayed、Σ converted ≤ totals.conversions。
  - 和局診斷：已知訊號、不重複；非和局沒有訊號且 drawCause = null；和局 drawCause 依實作推導（無訊號 UNKNOWN、一個訊號即該訊號、多個 MULTIPLE_FACTORS）。
  - 交叉一致：兩席 apGranted / apSpent / apForfeited / apUnusedAtFinish / decisions / fullApEndTurns / moves / attacks / conversions / cardsUsed 加總 = totals；apUtilization = apSpent / apGranted（容許 1e-9 浮點誤差，分母 0 時必須為 null）；COMPLETED 每席 decisions = 結果的 decisions；apForfeitedBeforeDiscard ≤ apForfeited。
  - **AP 守恆依實作契約**：COMPLETED 必須相等；中途失敗的對局可能還持有開啟中回合的 AP，只要求 granted ≥ spent + forfeited + unused（1D.2a 對失敗也要求相等，會讓真實的中途失敗結果被拒、使 pool abort 而不是保存失敗——由新的真實失敗測試發現並修正）。
  - 搜尋預算：每席以 manifest 的 StrategyConfig 交叉檢查 maxWork（generated、dry-runs、evaluated、expanded、depth）≤ 預算；root immediate-win 有自己的額度，不套用一般預算；checked / exhausted ≤ 該席決策數；Σ 耗盡原因 ≤ checked；不得記錄 NONE；violations：BUDGET_VIOLATION 恰好一席為 1（runner 在第一次違規即停止，超額證據保留），其他 status 皆為 0。COMPLETED + 超額工作 + violations = 0 → 拒絕。
  - 實驗政策：實驗不允許投降時 SURRENDER 勝利不是正常結果；simulator 不發出逾時，AFK 勝利一律拒絕（重用 runner 政策，沒有新規則）。
  - 結構檢查全部通過後才重算 digest；突變表（重新計算 digest）共 74 條規則各自觸發。
- 使用邊界：(1) checkpoint 載入（`loadPartialResults`，含重複行：相同 digest 計一次、不同即拒絕）；(2) worker 結果接受（`batch-runner` 在寫任何檔案前驗證）；(3) CLI `report` 載入；(4) `writeReport`（aggregate 的輸入邊界，`assertValidResults`）。不在每個遊戲行動驗證。
- 300 筆歷史 pilot 結果（A 144 / B 84 / C 72）全部通過新驗證（含重算 digest）。
- 限制：重算 digest 能偵測內容不一致，**不是**密碼學簽章，無法證明結果來源。

### 8.3 Checkpoint schema（F06）
- `parseCheckpoint`：嚴格欄位（未知 / 缺少即拒絕）、型別、64 hex hash、合法 experiment / ruleset id、狀態、case id 格式、重複 case id、`failedCaseIds ⊆ completedCaseIds`、`resultsFile` 必須等於 `results.partial.jsonl`（不可是路徑）。另外每個 case id 必須屬於目前的 manifest。
- 版本相容政策：寫入 v2（新增 `SUBSET_COMPLETE` 狀態）；v1（Phase 1D.2）以相同規則讀取（狀態只能是 RUNNING / INTERRUPTED / COMPLETE）；其他版本拒絕。
- **JSONL 是真實來源**：checkpoint 落後 JSONL 是正常的中斷情境（fsync 之後、下一次 checkpoint 之前中斷），不拒絕。checkpoint 聲稱完成但 JSONL 沒有的 case **不**視為完成：重新執行（決定性，結果相同），並在 `recovery.checkpointClaimedButMissing` 與記錄中回報。
- 狀態：COMPLETE = 整份 manifest 完成；SUBSET_COMPLETE = 本次指定的子集合完成；INTERRUPTED = 尚有目標 case 未完成或執行被 abort。中斷的執行不會被標成完成。

### 8.4 Worker 失敗處理（F03）
- 集中、idempotent 的 abort：worker 初始化失敗、建構子丟例外、協定違規、`onResult` 丟例外（含 JSONL / replay / 失敗檔寫入失敗、結果驗證失敗）、替換次數超過上限 → (1) 標記 aborting、停止派工；(2) 之後所有訊息 / exit 都被忽略，不再呼叫 `onResult`；(3) 終止所有 worker 並**等待**終止完成；(4) Promise 只 reject 一次。
- 協定驗證：`ready` 只能在初始化狀態；結果的 worker id、index 必須等於該 worker 目前被指派的 case，case id 必須等於 manifest；沒有被指派 case 時收到結果（重複結果）= 違規；host 另外拒絕已存在或不在待執行清單中的 index → 不會重複計入。`error` 之後的 `exit` 只處理一次（一次替換）。
- 正常 worker 當機維持 1D.2 政策：該 case 為 `WORKER_FAILURE`、替換、繼續；受替換上限控制。
- 主機端處理順序：驗證結果 → 寫入 replay / replay-error / 失敗檔 → **最後**追加 JSONL 行（提交點）。在提交前失敗 → 該 case 沒有被保存，resume 時重跑並重寫 artifact；replay 寫入失敗與對局結算失敗分開（對局結果不會因 replay 寫入問題變成失敗）。
- abort 後：關閉 appender、以已保存的結果寫入 INTERRUPTED checkpoint、移除 SIGINT listener、釋放 lock，錯誤回傳給 CLI（exit 1）。子行程測試確認 abort 與真實 SIGINT 之後沒有殘留 Worker / MessagePort，行程自行結束。
- 修正一個發現的問題：worker 會繼承主行程的 `--input-type`（以 `node -e` 啟動時）而在啟動時死亡；`workerExecArgv` 現在移除只適用主入口的旗標。

### 8.5 輸出目錄所有權與安全 restart（F04）
- 目錄名稱 = experiment id 本身（不再正規化 / 截斷）；`.`、`..`、分隔符號、Windows 保留名稱（CON、NUL、COM1…）、結尾的點、超過 64 字元一律拒絕。
- 輸出根目錄先 `realpath`；實驗目錄必須是真正的目錄（不是 symbolic link / junction），其 real path 必須是 real root 的**直接子目錄**且名稱相同（不等於 root、不是上層、不逃逸；大小寫不敏感的檔案系統上大小寫不同也拒絕）。
- 所有權標記 `<dir>/.paper-tactics-experiment.json`（`{kind, schemaVersion: 1, experimentId}`）在建立目錄時寫入。RESTART 只刪除**已證明**屬於本實驗的目錄；其他實驗、一般使用者資料夾、沒有標記的舊（1D.2 之前）目錄、標記壞掉、大小寫不同的 id → 拒絕，所有檔案不變（測試以快照比對）。不以檔名作為所有權證明。
- FRESH：目錄不存在 → 建立；空目錄 → 接管；有 checkpoint → 拒絕（請用 resume / retry-failed / restart）；有結果但沒有有效 checkpoint → 拒絕（請檢查後用 restart）；從不靜默追加。
- `sim:manifest`（dry run）不會寫入執行中或已有 checkpoint 的實驗目錄。

### 8.6 並行寫入政策（1D.2b F08：fail-closed）
- 每個實驗目錄同時只有一個寫入者：`<root>/.<experimentId>.sim-lock` 以 `O_EXCL` 建立（在目錄**外**，restart 刪除目錄時 lock 仍在），內容 `{kind, schemaVersion: 1, experimentId, pid, hostname, token, startedAt}`；`run`、`resume`、`retry-failed`、`restart`、`report`、`manifest` 都持有它；結束時只刪除仍是自己 token 的 lock。
- **Simulator 從不刪除既有的 lock**，包括可證明已過期的 lock。原因：「讀取 → 判斷過期 → unlink」不是原子操作；兩個行程同時判斷同一個舊 lock 過期時，後執行 unlink 的行程會刪掉前一個行程剛建立的新 lock，破壞單一寫入者保證。「刪除前再讀一次 token」也無法消除讀取與 unlink 之間的時間差，所以不採用。
- 遇到既有 lock 一律拒絕，訊息包含 experiment id、lock 路徑、host、pid 與診斷：process 正在執行 / **不存在（只有 ESRCH 才這樣描述，「可能是過期 lock」）** / 無權檢查（EPERM，「可能正在執行」，不描述為已死亡）/ 狀態無法判斷 / 其他 host / 其他實驗 / 空檔案 / 格式不合法。**人工恢復**：確認沒有任何 simulator 正在執行該實驗後，手動刪除 lock 檔。
- Lock schema 嚴格驗證（`parseLock`）：七個欄位不多不少、`kind`、`schemaVersion` 1、合法 experiment id、`pid` 為正安全整數、非空 hostname、UUID token、可解析的 `startedAt`。
- 取得失敗：`O_EXCL` 建立成功但寫入或 fsync 失敗 → 關閉 fd、刪除**自己剛建立**的不完整 lock（協定中沒有任何 simulator 會刪除別人的 lock，因此不會誤刪）、回傳錯誤、不執行實驗；若連刪除都失敗，錯誤訊息說明不完整 lock 需人工移除（fail-closed）。
- **適用範圍**：同一台主機、同一個本機檔案系統上遵守本協定的 simulator 行程。不抵抗第三方任意刪除或修改檔案；網路檔案系統的 `O_EXCL` 語意、pid 重用、跨主機協調都**不在保證範圍**。
- 已驗證（真正的子行程）：6 個行程同時遇到同一個過期 lock → 全部拒絕、lock 位元組不變；6 個行程同時搶空的 lock（3 輪）→ 每輪恰好一個取得；3 個行程同時執行同一實驗 + 1 個 restart → 恰好一個寫入者完成，其餘被 lock（或之後的 checkpoint）拒絕，結果 digest 正確。
- Resume / retry 沿用的子集合選擇（`resolved-config.json`）只在**取得 lock 並驗證所有權之後**讀取。
- Simulator 自己的已知檔案（checkpoint、結果、manifest、報表、標記）必須是一般檔案，`failures/`、`replays/` 必須是真實目錄；出現 symbolic link / junction 或其他型別 → 拒絕（不是通用的檔案系統 sandbox）。

### 8.6a 完整寫入契約（1D.2b F10）
- `writeAll(fd, data)`：先轉成 UTF-8 Buffer，依每次 `writeSync` 回報的位元組數推進；short write 繼續寫剩下的；寫入 0 位元組或回報不可能的數字 → 立即失敗（不無限重試；每次成功至少 1 位元組，迴圈有上界）。完整寫入後才 fsync。
- 套用於：`LineAppender`（fsync 成功才算該 case 已保存；失敗後 appender 拒絕再寫，部分尾端由 resume 移除）、`writeAtomic`（失敗時刪除暫存檔，不以不完整資料取代原檔）、lock 檔、JSONL 補換行。
- 寫入操作可注入（`WriteOps`），測試以故障注入驗證：一次完整寫入、多次 short write（含多位元組 UTF-8、每次 1 位元組）、0 位元組、不可能的位元組數、寫一半後例外、fsync 失敗、atomic write 保留原檔且無暫存檔、部分 append 後 resume → 中斷 → resume 的 digest = 未中斷。
- fsync 失敗但資料已完整寫入的行：本次執行不算保存（pool abort）；resume 時它是完整且通過驗證的紀錄，會被採用（決定性結果，與重跑相同）。
- 不宣稱真實斷電時所有檔案系統的保證（例如目錄項目的 fsync）。

### 8.7 Artifact 檔名（F07）
- `artifactFileName(caseId, suffix)` = `<可讀前綴（最多 80 字元，[A-Za-z0-9._-]，不以點開頭）>-<SHA-256(完整 case id) 前 16 hex><suffix>`。同一 case id → 同一檔名；前綴相同的不同 case id 不會互相覆蓋；不含路徑分隔符號。
- 失敗檔 `failures/<name>.json`、replay `replays/<name>.replay.json`、`replays/<name>.replay-error.json`、重現的 replay 使用同一規則。每次執行前檢查整份 manifest 的檔名沒有碰撞（不分大小寫）；若 16 hex 截斷真的碰撞 → 拒絕執行，不覆寫。

### 8.8 統計樣本範圍（F05）
見 EXPERIMENT_REPORT_SPEC §2.1：競賽指標（排除鏡像，一場一筆）與行為指標（含鏡像，每席一筆）分開，並列出各自的分母；失敗對局另列。

### 8.9 Resume / Retry / Restart 差異

| 模式 | 前提 | 已保存的結果 | JSONL 尾端 | Artifact |
|---|---|---|---|---|
| FRESH（`run`） | 目錄不存在 / 空 / 只有標記 | — | — | 新建 |
| RESUME（`resume`） | 有本實驗所有權、有效 checkpoint、身分相同 | 驗證後保留，不重跑 | 驗證後修復 | 保留 |
| RETRY_FAILED（`retry-failed`） | 同 RESUME | 完成的保留；失敗的移除並重跑 | 原子重寫 | 重跑 case 的舊失敗檔 / replay-error 先刪除 |
| RESTART（`run --restart`） | 目錄不存在，或已證明屬於本實驗 | 全部刪除 | — | 全部刪除 |

所有模式都持有 lock；worker 數量可以改變，不影響結果。RESUME / RETRY_FAILED 沿用原執行的 case 選擇（`--max-matches` / `--cases`，存於 `resolved-config.json` 的 `selection`），子集合不會在 resume 時默默擴大成整份 manifest；明確給新的選擇時以新的為準（1D.2a 驗證時發現並修正）。

### 8.10 已驗證與尚未驗證的故障情境
- 已驗證（自動測試）：JSONL 截斷尾端（含截斷的多位元組字元）、無換行的完整最後一筆、中間壞行、只有壞的第一行、重複 resume、resume → 中斷 → resume（digest = 未中斷執行）、修改內容保留舊 digest、重複行（相同 / 不同 digest）、無效 checkpoint（8 類欄位錯誤、非 JSON）、checkpoint 落後 / 超前 JSONL、worker 初始化失敗（單一 / 多 worker 之一）、建構子例外、worker 執行中例外、正常 / 異常 exit、`onResult` 例外、模擬磁碟寫入失敗（JSONL 與 artifact）、結果 index 不符、重複結果、錯誤 case id、替換超過上限、SIGINT（in-process 與真實 signal）、abort 後無殘留 worker 且行程自行結束、restart 所有權不符（其他實驗 / 使用者資料夾 / 舊目錄 / 大小寫 / 壞標記）、symbolic link 逃逸、兩個執行同時寫同一目錄、stale lock（死 pid / 活 pid / 其他 host / 無法讀取）、artifact 檔名碰撞（模擬）。
- 1D.2b 新增已驗證：fail-closed lock（過期 / 活著 / EPERM / 其他 host / 其他實驗 / 7 類不合法 lock）、lock 寫入與 fsync 失敗、多行程競爭（見 §8.6）、已知結果檔被換成 symlink、選擇於 lock 後讀取、short write / 0 位元組 / 寫一半例外 / fsync 失敗 / atomic write。
- 尚未驗證：真正的斷電 / 檔案系統崩潰（只模擬截斷；檔案系統回填 0 的區塊會被判為損壞並拒絕，需要人工處理）、真正的 ENOSPC 與唯讀檔案系統（以注入模擬）、Windows junction 與大小寫不敏感檔案系統（CI 只有 Linux；邏輯以標記比對涵蓋）、網路檔案系統上的 lock、pid 重用、整個行程被 OOM kill（stale lock + resume 路徑有測試，但沒有真實 OOM）、worker 無限迴圈（沒有逐場 watchdog）。

### 8.11 Worker watchdog（Phase 1D.3a 已實作）
- 設定：`execution.watchdog = { initTimeoutMs, caseTimeoutMs }`，預設 `{30000, 120000}`（`DEFAULT_WATCHDOG`）。屬執行設定，不進入 configHash / 輸入 key / digest。1D.3a 實測最長單場 8.04 s，P95 ≤ 6.2 s（2 workers）。
- 計時：`spawn` 時開始初始化計時、`ready` 時清除；`dispatch` 時開始 case 計時、收到結果時清除；worker 結束、abort 時清除所有 timer；pool 結束時沒有未清除的 timer（測試）。
- 逾時：該 slot 立即退役（之後的 message / exit 一律忽略，晚到的結果不會被計入）→ case 記為 `WORKER_FAILURE`，原因以 `WORKER_CASE_TIMEOUT:` / `WORKER_INIT_TIMEOUT:` 開頭 → `terminate()` 完成後才建立替代 worker（計入 `maxReplacements`，超過則 abort）。abort 會等待所有進行中的 terminate。逾時從不記為和局或任何正常結果。
- 與原設計（1D.2b）的差異：初始化逾時改為「替換 worker」而不是直接 abort pool——單一 worker 卡在初始化不應讓整個長時間執行失敗；連續失敗仍由替換上限 abort（DECISION_LOG T-1D3a-2）。
- 界線：watchdog 是 host 基礎設施，不是 AI 的決定性搜尋預算；逾時取決於硬體與負載，**不宣稱**可決定性重現（重現檔重跑該 case 可能正常完成）。
- Shutdown watchdog（1D.3a.1 F04）：沒有工作的 worker 收到 `stop` 後須在 `shutdownTimeoutMs`（預設 10 s）內結束，否則終止；`stop` 無法送出時立即終止。它的 case 都已交付，因此**不**重跑、**不**改變或重複記錄任何結果，只記入 `PoolStats.forcedShutdowns`（`performance.json` 的 `workerForcedShutdowns`）。`postMessage('run')` 拋出時該 case 記為 `WORKER_FAILURE`（`WORKER_POST_FAILED`）並替換 worker。`terminate()` 被拒絕時不視為已釋放：記入 `unconfirmedTerminations`（`workerUnconfirmedTerminations`），abort 錯誤訊息會列出這些 worker。
- 測試（`tests/simulator/node/watchdog.test.ts`，10 個；1D.3a.1 +5）：真正卡死的 worker thread（busy loop，只有 terminate 能停止）的初始化與 case 逾時、與結果 / exit 的競爭、替換上限、abort、stop、timer 清除、子行程 CLI。

### 8.12 Engagement 診斷與校準工具（Phase 1D.3a）
- `execution.engagementDiagnostics`：runner 在 `onDecision` / `onTransition` 呼叫 `EngagementAnalytics`（唯讀），結果多一個選用的 `engagement` 區塊；關閉時結果與以前逐位元組相同。新增 `RunnerHooks.observeDecision`（唯讀，在 analytics 之前呼叫），供 case study 使用。
- 結果驗證：`engagement` 是唯一的選用鍵（`OPTIONAL_RESULT_KEYS`），驗證 schema、31 個鍵、計數型別與實作推得的關係。
- 驗證器補強（1D.2b 後續）：傳入 `rules` 時以 `expectedFormation` 重建預期陣容並檢查成本、`rules.army.budget`、位置；`BUDGET_VIOLATION` 必須有超額證據（maxWork 超過預算，或原因含 `LEGAL_EXCEEDS_GENERATED`）。`rulesById` 傳遞到所有驗證入口（checkpoint 載入、worker 結果、報表）。原因字串改為列出違反的條件（`budgetViolations`）。
- 工具（`scripts/simulator/`）：`calibration-configs.ts`（由 `CALIBRATION_PROFILES` 產生所有校準設定；測試確認已提交的 JSON = 產生結果）、`calibration-report.ts`（配對比較：McNemar、bootstrap、gates）、`case-study.ts`（DETAILED 重跑單場）。統計：`src/game/simulator/statistics/engagement-summary.ts`。

### 8.13 配對比較（Phase 1D.3a.1）
- `scripts/simulator/calibration-report.ts`：`loadRun(dir)` 回傳 `LoadedRun`（manifest、manifest hash、config hash、原始 config、`{index, result}` 與結果）；每個 variant 以 `pairRuns(base, variant, contract, mode)` 驗證後才計算。參數 `--contract policy|ruleset`（預設 policy）、`--partial`（探索用，結果標記為非正式）。輸出前 `assertFiniteReport`。
- 配對依 baseline 的 case index 排序（決定性；也是 bootstrap 重抽的順序，讓 1D.3a 的歷史區間可逐位重現）。
- 契約與欄位：EXPERIMENT_REPORT_SPEC §10。

### 8.14 Phase 1D.3b
- **終止未確認**：`terminate()` 被拒絕時 pool 停止派發、不建立替代 worker，等其他進行中的 case 完成後以 `WorkerTerminationUnconfirmedError`（列出 worker）拒絕；batch runner 因此寫入 INTERRUPTED checkpoint，所有已完成結果保留，確認沒有殘留 worker 後可 resume（測試：fake worker 與真實 worker thread 端到端）。
- **Ruleset 差異白名單**：`rulesets.ts` 的 `rulesetDiff` / `validateRulesetComparison`；設定解析時驗證 `rulesetComparisons`。
- **孤王規則**：`src/game/engine/lone-king.ts`（LONE_KING_EXPERIMENT.md）；`settleVictory(state, actingSeat, rules)` 在斬首 / 攻陷之後呼叫 `settleLoneKing`；`completeTurn` / `previewPlayerTurnEnd` 在 AFK 之後、和局之前判定 `LONE_KING_TIMEOUT`。
- **Endgame 診斷**：`src/game/experiment/endgame-analytics.ts`，在 `onTransition` 觀察（唯讀），`execution.endgameDiagnostics` 開啟時加入結果。
- **平衡工具**：`scripts/simulator/balance-configs.ts`（設定產生器）、`scripts/simulator/balance-report.ts`（依 ruleset 切開同一 manifest、STRICT `RULESET_COMPARISON` 配對、分層 bootstrap、Holm、§6 選擇規則）。
