# Simulator Implementation — Phase 1D.2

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
├── hash.ts                    純 SHA-256
└── statistics/                aggregate、Wilson CI、矩陣、卡牌與和局統計
scripts/simulator/             Node 專屬（worker_threads、fs、CLI；tsconfig 只在這裡有 Node types）
├── cli.ts                     sim:* 指令
├── batch-runner.ts            排程、checkpoint、輸出、代表性 replay
├── worker-pool.ts / worker-entry.ts / worker-protocol.ts
├── checkpoint.ts / io.ts / report-writer.ts / reproduce.ts / benchmark.ts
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
- 結果 `MatchSimulationResult` 包含 status、正式結果、首位、回合、決策數、陣容驗證、`MatchAnalytics` 報告、每席預算摘要、版本、`digest`（SHA-256，不含 timing / replay）。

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
- worker 在 case 中死亡 → 該 case 為 `WORKER_FAILURE`（附重現檔），換一個新 worker 繼續；替換次數超過 max(3, 2 × workers) 則停止。
- SIGINT：停止派工、等待執行中的 case、寫入 checkpoint（INTERRUPTED），exit code 130。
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
# 只重跑失敗的 case
npm run sim -- retry-failed --checkpoint reports/pilot-a-formation-144
# 從頭開始（刪除該實驗目錄）
npm run sim:run -- --config experiments/configs/pilot-a-formation-144.json --out reports --restart

# 重跑一個失敗 case（failures/ 中的檔案包含完整輸入）
npm run sim:reproduce -- --case reports/pilot-a-formation-144/failures/<case>.json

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
