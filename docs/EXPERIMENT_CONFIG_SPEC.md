# Experiment Config Specification — Phase 1D.2

> 實作：`src/game/simulator/experiment-config.ts`（嚴格 runtime parser）、`rulesets.ts`、`formations.ts`。所有驗證在**任何對局執行之前**完成；錯誤一次全部列出。範例：`experiments/configs/*.json`。

## 1. 通用規則
- 每一層物件都拒絕**未知欄位**（拼錯就是錯誤，不會被忽略）。
- `null` 永遠不是值：省略 = 使用預設；寫 `null` = 錯誤。
- 數字必須有限（拒絕 NaN / ±Infinity），整數欄位必須是 safe integer 且在範圍內。
- 只接受 plain JSON object（自訂原型的物件拒絕）。
- AI 設定一律交給 AI 自己的 `createStrategyConfig` 驗證（策略 id、卡牌 id、權重、搜尋預算上限），不重寫第二套。
- 每個 ruleset × 每個陣容都檢查合法性（預算、單位上限、兩個席位都有確定的配置位置）。

## 2. 欄位

| 欄位 | 必填 | 型別 / 範圍 | 說明 |
|---|---|---|---|
| `schemaVersion` | ✓ | `1` | |
| `experimentId` | ✓ | `^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$` | 也是 case id 的前綴與輸出目錄的名稱（不正規化、不截斷）。作為目錄名稱時另外拒絕結尾的點、`..`、Windows 保留名稱（CON、PRN、AUX、NUL、COM0–9、LPT0–9），見 SIMULATOR_IMPLEMENTATION §8.5 |
| `description` | | string ≤ 4000 | 不影響 configHash |
| `masterSeed` | ✓ | uint32 | 所有 seed 由它決定性導出（§4） |
| `rulesets` | ✓ | 1..16 個 `{id, patches?}` | `v1.2-baseline`（不可帶 patch）或 `exp-…`（≥ 1 個 patch）；id 不可重複、內容（不含 id）不可相同 |
| `formations` | ✓ | 1..32 個 | `"F01"`..`"F08"`（參考陣容）或 `{id, name?, composition: {INFANTRY, ARCHER, CAVALRY}}`（F01..F08 保留） |
| `strategyProfiles` | ✓ | 1..16 個 `{id, strategyId, overrides?}` | `strategyId` ∈ RANDOM / AGGRESSIVE / DEFENSIVE / CAVALRY_RUSH / BALANCED / TACTICAL；`overrides` = StrategyConfig 欄位，但 `deployment`、`diagnostics`、`strategyId` 由 simulator 控制，不可覆寫 |
| `matrix` | ✓ | 見 §3 | |
| `replication.matchesPerCell` | ✓ | 1..1,000,000 | FORMATION / STRATEGY 矩陣必須是 4 的倍數（席位 × 先後手平衡） |
| `searchBudget` | | SearchBudget 部分欄位 | 套用到所有 profile，profile 自己的 `overrides.search` 優先 |
| `execution.workers` | | `"auto"` 或 1..64 | 預設 `auto`（CPU − 1、≤ 8、每 400 MiB 可用記憶體一個） |
| `execution.maxMatches` | | ≥ 1 | 只跑 manifest 前 N 個 case（報表標示 SUBSET） |
| `execution.diagnostics` | | `SUMMARY` / `DETAILED` | AI 永遠計算 SUMMARY（預算監控需要）；DETAILED 另存逐決策紀錄（受 `maxDiagnosticRecords` 限制） |
| `execution.replayPolicy` | | `{mode, sampleRate?}` | NONE / FAILURES_ONLY（預設）/ REPRESENTATIVE / SAMPLE_RATE（`sampleRate` ∈ (0,1]）/ ALL |
| `execution.validateEveryState` | | boolean，預設 false | 每一步重新驗證權威狀態（慢；除錯用） |
| `execution.allowSurrender` | | boolean，預設 false | false 時 AI 投降 = `AGENT_FAILURE`；profile 不可在此為 false 時開啟投降 |
| `execution.safetyLimits` | | 見 §5 | |
| `reporting.title` | | string | Markdown 標題 |
| `reporting.representativePerReason` | | 1..20，預設 1 | REPRESENTATIVE 每個終局原因保留幾場 |

## 3. Matrix
| kind | 欄位 | 產生的 cell |
|---|---|---|
| `FORMATION` | `strategyProfile`, `formations?`（預設全部）, `includeMirrors?`（預設 true） | 陣容兩兩無序配對：8 種 → 36（含 8 個鏡像） |
| `STRATEGY` | `formation`, `strategyProfiles?`, `includeMirrors?` | 策略兩兩無序配對：6 種 → 21（含 6 個鏡像） |
| `EXPLICIT` | `cases: [{id, seat0:{formation, strategyProfile}, seat1, firstSeat, replicates}]` | 指定席位與先手 |
| Ruleset Sensitivity | 任何 matrix × 多個 `rulesets` | 每個 ruleset 都跑同樣的 cell，同一 slot 共用 seed（CRN 配對） |

## 4. Seeds（`seed-manager.ts`）
- `seed = 前 32 位元(SHA-256(canonical{v, masterSeed, experimentId, purpose, identity, attempt}))`。purpose 分開：`MATCH`、`AGENT_SEAT_0`、`AGENT_SEAT_1`、`SCHEDULING`（replay 取樣）。不使用 Math.random、Date.now、process id、worker 完成順序。
- **先手**：Engine 只由 match seed 決定先手（`deriveFirstSeat`）。生成器依序嘗試 `attempt = 0, 1, …`，直到 seed 的先手等於目標（合法 seed 選擇，不覆寫 Engine 規則）；被拒絕的次數記為 `firstSeatRejections`（約為 case 數）。
- **碰撞**：seed 是 32 位元（Engine 的 mulberry32 契約），7,200 個 seed 之間有約 0.6 % 機率出現一次碰撞；生成器偵測已用過的 seed 並以下一個 attempt 決定性地解決（`seedCollisionsResolved`）。同一實驗內 match seed 與 agent seed 都唯一。
- **CRN**：ruleset 不屬於 slot identity，所以同一 cell + replicate 在不同 ruleset 下使用同一組 seed（`pairId` 相同）。
- 這些 seed **不是**密碼學安全的，只用於可重現的模擬；不得作為線上對局的秘密 seed。

## 5. Safety limits（只偵測異常，不是遊戲規則）
| 欄位 | 預設 | 超過時 |
|---|---:|---|
| `maxDeploymentDecisions` | 200 | `SAFETY_CAP_EXCEEDED` |
| `maxTotalDecisions` | 2,000 | 同上 |
| `maxSystemCommands` | 10 | 同上 |
| `maxReplayEntries` | 10,000 | 只影響 replay（`replayError`），不影響對局結果 |
| `maxDiagnosticRecords` | 5,000 | DETAILED 模式下 `SAFETY_CAP_EXCEEDED` |

正式的 20 回合無進展、60 回合上限、3 次 AFK 規則不變；safety cap 從不被當成和局。

## 6. Experimental rulesets（`rulesets.ts`）
由正式 `v1.2-baseline` 的**深拷貝**套用封閉的 patch 集合；baseline 物件本身與其 id 從不改變。

| patch | 欄位 | 範圍 |
|---|---|---|
| `KING_HP` | `value` | 1..10 |
| `UNIT_HP` | `unit` (INFANTRY/ARCHER/CAVALRY), `value` | 1..10 |
| `UNIT_COST` | `unit`, `value` | 1..20 |
| `ARMY_BUDGET` | `value` | 1..100 |
| `CARD_AP` | `card`, `value` | 1..2（不可超過回合 AP） |
| `CARD_COUNTS` | `counts: {CARD: n}` | 0..30，**總張數必須不變** |
| `NO_PROGRESS_LIMIT` | `value` | 2..200 |
| `TOTAL_TURN_LIMIT` | `value` | 2..1000 |
| `TACTICAL_CONVERSION` | `enabled`, `perTurn` | boolean, 1..10 |

- id 必須是 `exp-…`；同一 patch 不可重複；`hash` = 不含 id 的內容 SHA-256（`rulesetContentHash`）：兩個 id 內容相同會被拒絕，改名不能變成新的實驗條件。
- 指定陣容在某 ruleset 下不合法 → **整份設定被拒絕**（`experiments/configs/pilot-c-rejected-cavalry-cost-6.json` 是負面範例），從不改用其他陣容或自動補足。

## 7. 雜湊
- `configHash` = 影響對局或分類的所有內容（不含 description、reporting、workers、maxMatches、diagnostics、replayPolicy、validateEveryState），加上所有 ruleset 的內容 hash。
- `manifestHash` 見 `SIMULATOR_IMPLEMENTATION.md` §4。

## 8. 輸出與相容性（Phase 1D.2a）
- 設定格式（`schemaVersion` 1）與 manifest 內容在 1D.2a **沒有**改變：正式 7,200 場 manifest hash 仍為 `d4c508c0f734e9488e241052bcb78be05c7801d614d79aeb56c10613320e0713`。
- 1D.2a 改變的是輸出目錄的規則（所有權標記、lock、artifact 檔名、checkpoint schema v2）與報表 schema（aggregate v2），見 SIMULATOR_IMPLEMENTATION §8 與 EXPERIMENT_REPORT_SPEC §2.1。1D.2 之前產生、沒有所有權標記的輸出目錄不能被 `--restart` 刪除，也不能被 resume；請手動確認後刪除，或使用新的 `--out`。
- 1D.2b：設定格式與 manifest 仍不變（S1 hash 仍為 `d4c508c0…`）。並行規則改為 fail-closed：同一個 `experimentId` 同時只能有一個執行；不同 `experimentId` 可以共用同一個 `--out` 並行。執行中斷（行程被殺）後留下的 lock 必須在確認沒有 simulator 執行後手動刪除，錯誤訊息會列出路徑與診斷。watchdog 設定（`execution.watchdog`）預定於 Phase 1D.3a 加入。

### 8.1 Phase 1D.3a
- 新增執行設定（皆不進入 configHash / manifest / digest）：
  - `execution.watchdog`：`{ initTimeoutMs: 50..3,600,000, caseTimeoutMs: 50..86,400,000, shutdownTimeoutMs: 50..600,000 }`，預設 `{30000, 120000, 10000}`（`shutdownTimeoutMs` 於 1D.3a.1 加入）；未知鍵或範圍外拒絕。
  - `execution.engagementDiagnostics`：boolean，預設 false；開啟時結果帶 `engagement` 區塊。
- StrategyConfig 新增評估模型 `TURN_END_1D3A` 與權重鍵 `offenseEmphasis`、`focusFire`、`stagnationEngagement`、`archerPressure`（AI_EVALUATION_SPEC §14）。
- `AI_POLICY_VERSION` 1D.3a 進入 manifest identity：S1 hash `d4c508c0…` → `52111dbe4c9358f5bcf6b67ea7a9fbade38ed0533e2ef64d6b3469630c8b2cfd`；設定檔與 configHash（`cdbe0d87…`）不變。
- 校準設定：`experiments/configs/calibration/`（由 `scripts/simulator/calibration-configs.ts` 產生，勿手改）。policy 變體之間以相同 experimentId、masterSeed、matrix 與 profile id "P" 配對（CRN）；各階段 seed：tuning 3131、validation 3132、cross 3133、archer 3134（測試確認無重疊）。

### 8.2 Phase 1D.3b
- 新增 patch（只用於 `exp-` ruleset；`v1.2-baseline` 不變，其內容 hash 與所有既有 manifest hash 不變）：
  - `LONE_KING`：`{mode: 'ARMY_ELIMINATED'}` 或 `{mode: 'COUNTDOWN', ownTurns: 1..30}` → `experimental.loneKing`（規則：BALANCE_EXPERIMENT_PLAN §3.1）。
  - `ZONE_OF_CONTROL`：`{mode: 'GALLOP_EXEMPT'}`（只有騎兵 gallop profile 不受阻擊）或 `{mode: 'OFF'}`（騎兵 basic / normal / gallop 皆不受阻擊）。
- `rulesetComparisons`（選用，頂層）：`[{baseline, candidate, changes: [{path, before?, after}]}]`。實際差異（`rulesetDiff`，葉節點 path，不含 `version`；只存在一邊的物件以葉節點列出）必須與宣告**完全相同**：未宣告的差異、before / after 不符、宣告了但沒有發生的變更，都會讓設定被拒絕（sim:validate / run 都不執行）。未提供此欄位的設定，config hash 與以前相同。
- `execution.endgameDiagnostics`（boolean，預設 false）：結果加上唯讀的 `endgame` 區塊（不進入 identity）。
- 自訂陣型（如 `K0` 步 / 弓 / 馬皆 0）合法；結果驗證改由 manifest 的 FIXED_COMPOSITION 部署取得預期組成（之前只認得 F01–F08）。
- 1D.3b 設定：`experiments/configs/balance/`（`scripts/simulator/balance-configs.ts` 產生，勿手改；seed 4101–4107）。
