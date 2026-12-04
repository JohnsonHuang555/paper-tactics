# scripts/analysis — Phase 0 / 0.1 數學分析腳本

Python 標準函式庫，無外部套件；固定 seed `20261204`；同 seed 重跑輸出逐位元相同（CI 驗證）。

## Ruleset 版本
`rulesets.py` 定義三個版本，所有腳本都標明使用的版本：

| 版本 | 用途 |
|---|---|
| `v1.2-baseline` | 正式 MVP 開發基準（主報告） |
| `v1.1-original` | 原始卡牌數值對照 |
| `v1.0-original` | 原始移動規則對照（只用於移動比較） |

輸出目錄互不覆蓋：`output/v1.2-baseline/`、`output/v1.1-original/`、`output/comparison/`（跨版本）。

## 腳本

| 檔案 | 內容 | 輸出 |
|---|---|---|
| `army_composition.py` | 軍備窮舉、成本方案、自動補足組成唯一性 + 位置驗證 | `<version>/army_composition.*` |
| `movement_reachability.py` | v1.0 vs v1.1/v1.2 可達性、阻擋、阻擊 | `comparison/movement_reachability.*` |
| `archer_parity.py` | 奇偶格、轉陣 2 vs 3 張 | `comparison/archer_parity.*` |
| `cavalry_rush.py` | Sequential Atomic Action Search：斬首、攻陷、單回合最大傷害，附已驗證 witness | `<version>/cavalry_rush.*`；`--full`：`v1.2-baseline/cavalry_rush_full.*` |
| `card_efficiency.py` | 每張卡每種模式 vs 基礎指令 | `<version>/card_efficiency.*` |
| `deck_probability.py` | 超幾何、手牌循環 MC（A/B 效用、棄牌策略、戰術轉換） | `<version>/deck_probability.*` |
| `action_search.py` | 簡化規則模型（**不是** Game Engine） | — |
| `auto_deploy.py` | 自動補足參考模型 | — |
| `rulesets.py`、`common.py` | 版本參數、棋盤工具 | — |

## 執行

```bash
python3 -m unittest discover -s scripts/analysis/tests -t scripts/analysis -v
python3 scripts/analysis/run_all.py          # quick：PR CI 使用（約 2 分鐘）
python3 scripts/analysis/run_all.py --full   # 另含雙攻擊者搜尋（約 8 分鐘，workflow_dispatch）
```

## 限制（必讀）
- **沒有任何腳本模擬完整對戰**，不產生勝率。
- `cavalry_rush` 的結果是 **relaxed-model estimate（最早回合下限）**：防守方不行動、卡牌只受整副牌張數限制、不建模戰術轉換與堅守陣地（詳見 `action_search.py` 開頭 R1~R4）。不是精確最早合法擊殺回合，也不是數學證明。
- `deck_probability` 的「有效手牌」只有 A（兵種組成）與 B（加上 AP）兩種定義；C（棋盤上實際可合法使用）需 Phase 1 Engine。
- Oldest Discard 只代表超時或簡化策略；正式遊戲中正常棄牌由玩家選擇。
