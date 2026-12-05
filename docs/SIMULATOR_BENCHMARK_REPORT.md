# Simulator Benchmark Report — Phase 1D.2

> 實測（不是理論推估）。`npm run sim:benchmark -- --workers 1,2,4`：同一份固定 manifest（`experiments/configs/benchmark-40.json`：F01 / F03 / F04 / F07，10 個配對含鏡像 × 4 = 40 場，BALANCED vs BALANCED，`v1.2-baseline`，replay NONE），每個 worker 數量在**獨立的子行程**中執行（峰值記憶體互不影響）。原始資料：`docs/reports/simulator/benchmark/benchmark.json`。

## 1. 環境
Node v22.23.5、linux/x64、**2 vCPU**（Intel Xeon @ 2.30 GHz）、8 GiB RAM。4 workers 超過 CPU 數（oversubscribed），只用於決定性驗證，其 speedup 不代表 4 核心機器。

## 2. 結果

| Workers | Total runtime | Matches / s | Match runtime mean / median / P95 / max (ms) | Peak RSS | Worker utilization | Speedup | Efficiency | Results digest |
|---:|---:|---:|---|---:|---:|---:|---:|---|
| 1 | 86.4 s | 0.463 | 2,152 / 1,427 / 6,102 / 6,809 | 181 MiB | 1.00 | 1.00 | 1.00 | `419c23fff289…` |
| 2 | 48.2 s | 0.829 | 2,388 / 1,642 / 6,313 / 6,765 | 281 MiB | 0.99 | 1.79 | 0.90 | `419c23fff289…` |
| 4 | 50.3 s | 0.796 | 4,918 / 3,495 / 12,287 / 12,760 | 433 MiB | 0.98 | 1.72 | 0.43 | `419c23fff289…` |

- **決定性**：三個 worker 數量的 results digest 完全相同（逐 case 的 digest 也相同；`parallel-and-resume.test.ts` 對 1 / 2 / 4 workers 驗證，CI 對 1 / 2 驗證）。
- 單場時間在 2 vCPU 上用 4 workers 時約加倍，是時間切片（oversubscription）而不是額外工作。
- 峰值 RSS 約為 100 MiB + 每個 worker 約 70–90 MiB。

## 3. 時間分布（單 worker，40 場合計）
| 階段 | 時間 | 比例 |
|---|---:|---:|
| AI decision（`chooseAgentAction`，含 search sandbox） | 68.5 s | 79.2 % |
| Agent context generation（`createAgentContext`，含合法行動列舉） | 16.2 s | 18.7 % |
| Formal execution（`applyMatchAction` / system command） | 0.83 s | 1.0 % |
| Analytics（`MatchAnalytics`） | 0.18 s | 0.2 % |
| Replay recording | 0.006 s | ~0 % |
| Report writing（summary / CSV / Markdown） | 0.032 s | — |

- Search sandbox 的時間包含在 AI decision 內（逐場無法拆出）。CPU profile（`node --cpu-prof`，4 場 BALANCED + 3 場 TACTICAL，14.5 s）：`evaluateState` 佔 71.7 %（inclusive），其中 engagement 的 BFS（`approxMoves` / `approxMovesToAttack`）約 22 % self time、Zone of Control 約 10 %；卡牌 dry-run（`resolvePlayCardInContext`）12.5 %；**`candidates()` 只有 0.4 %**；立即勝利偵測 0.1 %；TACTICAL 的深層生成（`budgetedChildren`）2.3 %。
- 結論：把 `candidates()` 改為 lazy generator 沒有效能依據，**延後**（DECISION_LOG T-1D2-16）。若 1D.3 需要更快，第一個目標是評估函式（engagement BFS 的快取 / 增量計算），且必須維持相同決策（以 digest 比對）。
- Pilot 的 report 時間（A 9.1 s、B 4.4 s、C 15.8 s）主要是 REPRESENTATIVE replay 的決定性重跑，不是寫檔。

## 4. 7,200 場正式實驗時間估算
| 假設 | 估算 |
|---|---:|
| Pilot A 實測（8 陣容、BALANCED、2 workers、本機）：0.995 場/s | **≈ 2.0 小時** |
| 單 worker，benchmark 平均 2.15 s/場 | ≈ 4.3 小時 |
| 4 個實體核心，假設效率 0.90（= 本機 2 workers 實測值） | ≈ 1.2 小時 |
| 8 個實體核心，同上假設 | ≈ 0.6 小時 |

- 估算假設：正式矩陣的平均單場成本與 Pilot A / benchmark 相同（BALANCED vs BALANCED、`v1.2-baseline`）；> 2 workers 的效率沒有在真正的多核心機器上量測（只是假設）。TACTICAL 參與的實驗單場成本較高（Pilot B 平均 2.04 s，但 P95 / max 更長）。
- 正式執行需要 `--allow-large`（CLI 預設拒絕 > 1,000 case），可隨時中斷並 `sim:resume`。
