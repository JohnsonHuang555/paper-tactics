# scripts/analysis — Phase 0 數學分析腳本

全部為 **Python 3.10+ 標準函式庫**，不需安裝任何套件；所有隨機性使用固定 seed `20261204`，重跑結果完全相同。

| 腳本 | 對應 GDD 章節 | 輸出 |
|---|---|---|
| `army_composition.py` | §14.1 軍備組合 | `output/army_composition.{md,json}` |
| `movement_reachability.py` | §14.2 移動可達性 | `output/movement_reachability.{md,json}` |
| `archer_parity.py` | §14.3 弓兵奇偶格 | `output/archer_parity.{md,json}` |
| `cavalry_rush.py` | §14.4 騎兵速攻 + §14.5 主帥存活 | `output/cavalry_rush.{md,json}` |
| `card_efficiency.py` | §14.6 卡牌效率 | `output/card_efficiency.{md,json}` |
| `deck_probability.py` | §14.7 抽牌機率 | `output/deck_probability.{md,json}` |
| `common.py` | 共用棋盤 / 移動策略 | — |

## 執行

```bash
cd scripts/analysis
python3 run_all.py          # 依序執行全部腳本（約 40 秒）
# 或單獨執行
python3 cavalry_rush.py
```

## 重要限制

- 這些腳本是**靜態數學分析**：組合枚舉、BFS 可達性、超幾何機率、靜態防守者下的動態規劃下限，以及只模擬「抽牌/手牌循環」的 Monte Carlo。
- **沒有任何一個腳本模擬完整對戰**，因此不產生任何勝率。勝率必須等 Phase 1 的 Game Engine 與 AI 完成後，依 `docs/BALANCE_SIMULATION_SPEC.md` 執行。
- `v10_*` 移動模式是對 GDD v1.0「單一 Manhattan Distance」規則的**假設性重建**（見 `docs/BALANCE_ANALYSIS.md` §2.1），需產品確認。
