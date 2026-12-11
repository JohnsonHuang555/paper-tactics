# 紙上談兵 Paper Tactics

1v1 回合制策略網頁遊戲：棋盤走位 × 兵種相剋 × 秘密佈陣 × 卡牌戰術。

目前版本：**Paper Tactics — Local Playtest MVP v0.1.0**（Phase 3D）。單人對戰（AI）與本機雙人可以從正式入口完整遊玩；對局只在瀏覽器內進行，沒有帳號、伺服器或資料庫。本機預設規則 `v1.4-playtest`（騎兵基本移動 1~2 格，**尚未完成平衡驗證**），可改選正式版 `v1.3` 對照。

## 開始遊玩

需求：Node.js 22（`.nvmrc`）與 npm 10。

```bash
npm ci
npm run dev                          # 開發模式 → http://localhost:3000/
npm run build && npx next start      # 正式建置
```

- 玩家入口：`/`（單人對戰、本機雙人、遊戲規則、設定）。線上對戰與積分賽尚未開放。
- 開發頁 `/dev/runtime` 與測試局面 `?scenario=` 只在 `next dev` 或 `PAPER_TACTICS_DEV_PAGES=1` 時開放；正式部署不要設定此變數。
- 部署到 Vercel：GitHub → Vercel Import，全部用預設、不需要環境變數。步驟見 [docs/PROJECT_HANDOVER.md](docs/PROJECT_HANDOVER.md)「Vercel 部署」。
- 真人試玩與回饋：[docs/PLAYTEST_GUIDE.md](docs/PLAYTEST_GUIDE.md)。
- 瀏覽器驗收（需要 Playwright + Chrome，不在 CI）：`python3 scripts/web/product-acceptance.py`。
- 已知限制：尚未在真實 iPhone / Mobile Safari、WebKit、Firefox 驗證；本機雙人遮罩期間計時不暫停；離開或重新整理頁面會結束進行中的對局。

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
| [docs/CHANGELOG.md](docs/CHANGELOG.md) | 變更紀錄（至 Phase 3D） |
| [docs/PROJECT_HANDOVER.md](docs/PROJECT_HANDOVER.md) | 目前狀態與導覽（從這裡開始） |
| [docs/v2/README.md](docs/v2/README.md) | V2（Ruleset v2.0 卡牌驅動戰棋）規格與架構，尚未實作 |
| [docs/PLAYTEST_GUIDE.md](docs/PLAYTEST_GUIDE.md) | 真人試玩方式與回饋格式 |
| [docs/ENGINE_IMPLEMENTATION.md](docs/ENGINE_IMPLEMENTATION.md) | Phase 1A Engine 架構、API、驗證順序、事件、測試 |

## Game Engine（TypeScript）

需求：Node.js 22 LTS（見 `.nvmrc`）與 npm 10。

```bash
npm ci
npm run format:check
npm run lint
npm run typecheck
npm run test
npm run test:coverage
```

### Docker（不需要本機 Node）

```bash
docker compose build
docker compose run --rm app npm run test
docker compose run --rm app npm run lint
docker compose run --rm app npm run typecheck
docker compose run --rm app npm run test:coverage
```
服務名稱為 `app`；不開放任何 port，也不需要資料庫。

CI：`.github/workflows/engine-ci.yml`（format、lint、typecheck、test、coverage、Next build、AI smoke，以及 Docker build + test）。

## 分析腳本

```bash
python3 -m unittest discover -s scripts/analysis/tests -t scripts/analysis   # 35 項正確性測試
python3 scripts/analysis/run_all.py          # quick（約 2 分鐘）
python3 scripts/analysis/run_all.py --full   # + 雙攻擊者搜尋（約 8 分鐘）
```
Python 3.10+（CI 使用 3.13），無外部套件。CI：`.github/workflows/analysis-ci.yml`。
詳見 [scripts/analysis/README.md](scripts/analysis/README.md)。
