# Simulator Pilot Report — Phase 1D.2

> **Engineering Pilot — Not Formal Balance Evidence.** 目的是驗證 simulator 的正確性、統計與效能。每個 cell 只有 4 場，信賴區間很寬；**不得**依此修改任何 HP、AP、成本或規則，也不得宣稱陣容 / 策略強弱。固定陣容的 AI 對戰只產生條件式結果。

- 環境：Node v22.23.5、linux/x64、2 vCPU（Intel Xeon @ 2.30 GHz）、8 GiB；2 workers。
- 版本：Engine `phase-1c`、random v2、AI policy `1D.1b`、`v1.2-baseline`（內容 hash `99f62725…`）。
- 重現：`npm run sim:run -- --config experiments/configs/<pilot>.json --out reports --workers 2 --pilot`。提交的結果（summary、CSV、manifest、performance）在 `docs/reports/simulator/<pilot>/`。

## 1. 總覽

| | Pilot A — 陣容矩陣 | Pilot B — 策略矩陣 | Pilot C — Ruleset 相容性 |
|---|---:|---:|---:|
| 設定 | 8 陣容 × 36 配對 × 4，BALANCED | 6 AI × 21 配對 × 4，F01（2/2/2） | 3 rulesets × F01/F03/F04 × 6 配對 × 4，BALANCED |
| Attempted | 144 | 84 | 72 |
| Completed | 144 | 84 | 72 |
| Failed | 0 | 0 | 0 |
| Invalid actions | 0 | 0 | 0 |
| Budget violations | 0（20,642 個決策檢查） | 0（11,068） | 0（10,000） |
| Budget exhaustion（正常） | 0 | 221（全部 TACTICAL，`MAX_GENERATED_CANDIDATES`） | 0 |
| Draw rate（95 % CI） | 49.3 % [41.3, 57.4] | 39.3 % [29.5, 50.0] | 見 §4 |
| Average turns | 37.75（median 36、P95 60） | 33.86（median 32、P95 60） | 見 §4 |
| AP utilization（AP 守恆） | 71.0 %（是） | 72.9 %（是） | 見 §4 |
| First-player decisive win rate | 45.2 %（33 勝 / 40 負）[34.3, 56.6] | 49.0 %（25 / 26）[35.9, 62.3] | 50.0 % 三個 ruleset 皆同（5/5、9/9、6/6，已以逐場資料確認） |
| Seat 0 decisive win rate | 47.9 % | 56.9 % | — |
| 結束原因 | KING_KILLED 68、BASE_CAPTURED 5、DRAW_NO_PROGRESS 53、DRAW_TURN_LIMIT 18 | KK 43、BC 8、DNP 25、DTL 8 | — |
| Wall time / 吞吐量 | 144.7 s / 0.995 場/s | 91.2 s / 0.921 場/s | 50.1 s / 1.438 場/s |
| Results digest | `4b50b375a1496d4d…` | `740460b4d66a5705…` | `47458e960a6d568f…` |

Manifest 完整性（三者皆是）：case id 唯一、唯一輸入數 = case 數、0 重複、鏡像只產生一次、非鏡像 cell 每 4 場涵蓋 A 在 seat 0/1 × 先/後手各一次、每場實際先手 = manifest 預期（否則會被分類為 `EXPERIMENT_CONFIGURATION_MISMATCH`，本次 0 件）、亮陣全部通過驗證。

## 2. Pilot A — Formation Matrix（BALANCED vs BALANCED）
| 陣容 | W-L-D（不含鏡像） | Decisive win rate（95 % CI） | Match score | Draw rate | Avg turns |
|---|---:|---:|---:|---:|---:|
| F01 均衡 | 10-6-12 | 62.5 % [38.6, 81.5] | 57.1 % | 42.9 % | 39.1 |
| F02 鐵壁 | 2-10-16 | 16.7 % [4.7, 44.8] | 35.7 % | 57.1 % | 41.6 |
| F03 騎兵 | 8-4-16 | 66.7 % [39.1, 86.2] | 57.1 % | 57.1 % | 39.6 |
| F04 箭雨 | 9-7-12 | 56.3 % [33.2, 76.9] | 53.6 % | 42.9 % | 36.4 |
| F05 重步兵 | 3-15-10 | 16.7 % [5.8, 39.2] | 28.6 % | 35.7 % | 31.4 |
| F06 弓騎 | 21-1-6 | 95.5 % [78.2, 99.2] | 85.7 % | 21.4 % | 30.4 |
| F07 步騎 | 0-13-15 | 0.0 % [0.0, 22.8] | 26.8 % | 53.6 % | 37.8 |
| F08 混合突擊 | 9-6-13 | 60.0 % [35.7, 80.2] | 55.4 % | 46.4 % | 37.0 |

- 每個陣容 28 場非鏡像 + 4 場鏡像（另列）。和局：鏡像 21 / 32、非鏡像 50 / 112。
- 和局診斷（非互斥）：DEFENSIVE_DEADLOCK 71（全部和局）、REPETITIVE_BOARD 65、POLICY_PASSIVITY 34、AP_UNDERUTILIZATION 24、LACK_OF_OFFENSIVE_MOBILITY 24；和局的 AP 使用率 64.9 %，分出勝負的 82.4 %。
- **觀察（不是平衡結論）**：F06 的差距與 F07 的 0 勝在 28 場內已超出 CI 重疊範圍，是 1D.3 需要優先確認的候選訊號；但它是「BALANCED AI 使用這些陣容」的條件式結果，且 BALANCED 的和局傾向（約一半）會強烈影響結果。

## 3. Pilot B — Strategy Matrix（F01 vs F01）
| 策略 | W-L-D（不含鏡像） | Decisive win rate（CI） | Match score | Draw rate | AP util |
|---|---:|---:|---:|---:|---:|
| TACTICAL | 10-0-10 | 100.0 % [72.2, 100.0] | 75.0 % | 50.0 % | 82.9 % |
| AGGRESSIVE | 14-2-4 | 87.5 % [64.0, 96.5] | 80.0 % | 20.0 % | 86.8 % |
| CAVALRY_RUSH | 8-5-7 | 61.5 % [35.5, 82.3] | 57.5 % | 35.0 % | 73.8 % |
| BALANCED | 5-4-11 | 55.6 % [26.7, 81.1] | 52.5 % | 55.0 % | 68.0 % |
| DEFENSIVE | 4-10-6 | 28.6 % [11.7, 54.6] | 35.0 % | 30.0 % | 67.4 % |
| RANDOM | 0-20-0 | 0.0 % [0.0, 16.1] | 0.0 % | 0.0 % | 59.3 % |

- 鏡像和局：DEFENSIVE 4/4、BALANCED 3/4、TACTICAL 3/4、CAVALRY_RUSH 2/4、RANDOM 2/4、AGGRESSIVE 0/4。
- 搜尋預算：只有 TACTICAL 會到達上限（221 次 `MAX_GENERATED_CANDIDATES`，最大觀測 8,192 / 8,192 generated、8,138 dry-runs）；**0 違規**。
- **觀察**：Match Score Rate 與 Decisive Win Rate 的排序不同（TACTICAL 100 % 決定性勝率但一半和局，Match Score 75 % 低於 AGGRESSIVE 80 %）— 這正是兩種定義必須分開報告的原因。

## 4. Pilot C — Experimental Ruleset Compatibility（CRN 配對，不可合併）
| Ruleset | Completed | Draw rate（CI） | Avg turns | AP util | 結束原因 |
|---|---:|---:|---:|---:|---|
| `v1.2-baseline` | 24 | 58.3 % [38.8, 75.5] | 42.4 | 65.9 % | KK 10、DNP 6、DTL 8 |
| `exp-a-king-hp-3`（Experiment A：主帥 HP 3） | 24 | 25.0 % [12.0, 44.9] | 31.7 | 77.7 % | KK 16、BC 2、DNP 4、DTL 2 |
| `exp-c-charge-ap-2`（Experiment C：鐵騎衝鋒 AP 2） | 24 | 50.0 % [31.4, 68.6] | 37.4 | 69.2 % | KK 11、BC 1、DNP 9、DTL 3 |

- 驗證項目：三個 ruleset 的 config、內容 hash（互不相同）、陣容合法性、AI 在不同數值下完成全部對局（0 失敗）、報表依 ruleset 分組、CRN（24 個 slot 在三個 ruleset 都使用同一 seed，逐場確認）。
- **負面範例**：`experiments/configs/pilot-c-rejected-cavalry-cost-6.json`（騎兵成本 6）在 `sim:validate` 被拒絕：F01（24 點）與 F03（27 點）超過 20 點預算 — 沒有任何對局執行，也沒有改用其他陣容。
- 每個 ruleset 只有 24 場：主帥 HP 3 的差異只是相容性測試的副產品，不是 Experiment A 的結論。

## 5. Replay、重現與決定性
- Replay 政策 REPRESENTATIVE：A 5 份、B 5 份、C 11 份（每個 ruleset × 終局原因、每個和局分類的第一個 case）。每份都以決定性重跑產生，重跑的結果 digest 與原結果相同（不同即視為錯誤），並通過 `replayGame` 自我檢查。
- 0 失敗，因此沒有失敗重現檔；失敗路徑由測試覆蓋（worker 當機、非法行動、預算違規、safety cap、陣容 / 先手不符）。

## 6. 對 Phase 1D.3 的意義
- Simulator 在三種矩陣下全部正常完成、0 非法行動、0 預算違規，可以支撐正式實驗。
- **BALANCED AI 校準是正式實驗的前置條件**：Pilot A 約一半和局、鏡像約三分之二和局，條件式勝率會被「不交戰」主導（DEVELOPMENT_PLAN 1D.3）。
- F06 / F07 的極端結果、DEFENSIVE / BALANCED 鏡像的高和局率、RANDOM 全敗都只是工程觀察，需要在 1D.3 以足夠樣本、隔離的驗證 seed 與多策略交叉驗證確認。

## 7. Phase 1D.2a 補充（2026-12-05；上面 §1–§6 是 1D.2 的歷史結果，未改動）
1D.2a 只修正資料持久化、結果驗證、worker 生命週期、輸出目錄安全與統計分母，不改變 AI 策略或戰鬥結算。以下是 1D.2a 程式碼上**實際重新量測**的部分；其他數字仍是 1D.2 的歷史量測，沒有重跑：

| 檢查 | 結果 |
|---|---|
| 新的結果驗證器（身分、結構、統計、重算 digest）套用到 1D.2 存下的 300 筆 pilot 原始結果（A 144 / B 84 / C 72） | 300 / 300 通過 |
| 以 1D.2a 的 `sim:report`（驗證載入器 + aggregate schema 2）由 300 筆原始結果重建三份 pilot 報表 | results digest A `4b50b375…`、B `740460b4…`、C `47458e96…`，與歷史值相同；matchup / card / draw CSV 位元組相同；formation / strategy CSV 每個既有欄位（依新名稱對照）0 差異 |
| Pilot C 完整重跑（72 場，2 workers，1D.2a 程式碼） | results digest `47458e960a6d568f5b219a4eef3dea841ea7892d643cdd528aaf84379bdee3a1`，與 1D.2 歷史值**完全相同**；0 失敗、0 預算違規 |
| Pilot A 前 16 個 case，1 / 2 / 4 workers | 三者 results digest 相同（`101c7ee548759d50…`） |
| 正式 S1 manifest dry run | hash 不變 `d4c508c0…`；7,200 唯一、0 重複、先手 3,600 / 3,600、四種組合各 1,400 |

- `docs/reports/simulator/<pilot>/` 的 summary / CSV 是 aggregate schema 1 的歷史產物，保留不改。上表的重建證明 1D.2a 下所有既有數字相同（pilot 沒有失敗對局），差別只在新增的樣本範圍欄位（EXPERIMENT_REPORT_SPEC §2.1）與 CSV 欄位名稱。
- 結論不變：仍是 Engineering Pilot，不是平衡證據。

