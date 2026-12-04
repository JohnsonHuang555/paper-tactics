# 紙上談兵 Paper Tactics

1v1 回合制策略網頁遊戲：棋盤走位 × 兵種相剋 × 秘密佈陣 × 卡牌戰術。

目前階段：**Phase 0.1 — Ruleset Finalization**（尚無遊戲程式碼）。正式規格：Ruleset **`v1.2-baseline`**（MVP Baseline，尚未經實戰驗證）。

## 文件

| 文件 | 內容 |
|---|---|
| [docs/GDD.md](docs/GDD.md) | GDD v1.2 |
| [docs/GAME_RULES.md](docs/GAME_RULES.md) | 可直接實作的規則與邊界情況 |
| [docs/CARD_CATALOG.md](docs/CARD_CATALOG.md) | 10 種卡牌完整定義 |
| [docs/GDD_REVIEW.md](docs/GDD_REVIEW.md) | P0 / P1 / P2 問題 |
| [docs/BALANCE_ANALYSIS.md](docs/BALANCE_ANALYSIS.md) | 數學分析結果 |
| [docs/BALANCE_SIMULATION_SPEC.md](docs/BALANCE_SIMULATION_SPEC.md) | 模擬器規格 |
| [docs/TECHNICAL_SPEC.md](docs/TECHNICAL_SPEC.md) | Engine / AI / 線上架構 |
| [docs/TESTING_SPEC.md](docs/TESTING_SPEC.md) | 測試案例 |
| [docs/DEVELOPMENT_PLAN.md](docs/DEVELOPMENT_PLAN.md) | 分階段計畫 |
| [docs/DECISION_LOG.md](docs/DECISION_LOG.md) | 產品決策 Q1~Q15、MVP Baseline、對照組 |
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | v1.0 → v1.1 → v1.2 變更紀錄 |

## 分析腳本

```bash
python3 -m unittest discover -s scripts/analysis/tests -t scripts/analysis   # 35 項正確性測試
python3 scripts/analysis/run_all.py          # quick（約 2 分鐘）
python3 scripts/analysis/run_all.py --full   # + 雙攻擊者搜尋（約 8 分鐘）
```
Python 3.10+（CI 使用 3.13），無外部套件。CI：`.github/workflows/analysis-ci.yml`。
詳見 [scripts/analysis/README.md](scripts/analysis/README.md)。
