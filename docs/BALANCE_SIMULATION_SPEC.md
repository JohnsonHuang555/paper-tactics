# 平衡模擬器規格（BALANCE_SIMULATION_SPEC）

> Phase 0 只定義規格。模擬器在 Phase 1 以正式 Game Engine 實作；**在 Engine 完成前不得宣稱任何勝率**。

## 1. 目標
1. 驗證規則穩定：數萬場隨機與策略對局中，不變式永不被打破、非法操作成功率 0%。
2. 量測 §6 的驗收指標，並附樣本數、seed、信賴區間與 AI 限制。
3. 找出影響最大的參數，避免高成本全排列。

## 2. 架構

```
packages/engine          純 TS Game Engine（唯一規則來源）
packages/ai              AI 策略，只能讀 PlayerView（projectPlayerState 的輸出）
packages/sim
  ├─ config/             RulesetConfig 變體（JSON，含 rulesetVersion）
  ├─ runner.ts           SimulationRunner：(matchup, seeds) → MatchResult[]
  ├─ worker.ts           Node worker_threads 平行執行
  ├─ report/             CSV / JSON / Markdown 報表
  ├─ replay/             serializeReplay / replayGame 驗證
  └─ cli.ts              pnpm sim --plan stage1 --out reports/…
```

### 2.1 決定性
- `MatchSeed` → 以 SplitMix64 衍生 `setupRng`（先後手）、`deckRng[0]`、`deckRng[1]`、`aiRng[0]`、`aiRng[1]`。
- AI 只拿到自己的 `aiRng`；**不得**拿到 Engine 的 RNG 或其他 seed。
- 相同 `(ruleset, seed, AI 設定)` 必須產生相同的 replay hash。Regression test 每次 CI 驗證 100 個固定 seed 的 hash。

### 2.2 Common Random Numbers
同一階段的所有參數變體使用**同一組 seed**，讓變體間差異不被洗牌雜訊淹沒（降低變異數）。

### 2.3 單場輸出 `MatchResult`

| 欄位 | 說明 |
|---|---|
| `matchId`, `seed`, `rulesetVersion`, `rulesetHash` | 重現所需 |
| `seat0Formation`, `seat1Formation`, `firstSeat` | 配置 |
| `ai0`, `ai1` | 策略名稱與參數 |
| `winnerSeat` / `null` | 勝方 |
| `result` | `KING_KILLED` / `BASE_CAPTURED` / `DRAW_NO_PROGRESS` / `DRAW_TURN_LIMIT` / `ERROR` |
| `turns` | 全域玩家回合數 |
| `cardsPlayed{cardId,mode}`、`cardsDiscarded` | 卡牌使用 |
| `deadHandTurns` | 回合開始時無任何可合法使用卡牌的回合數 |
| `illegalActionAttempts`, `illegalActionAccepted` | 後者必須為 0 |
| `replayHash` | 決定性驗證 |

## 3. AI 策略

| AI | 行為 | 用途 |
|---|---|---|
| Random | 從 `getLegalActions()` 均勻抽樣，含 End Turn | 規則穩定 / fuzz；**不得用於平衡結論** |
| Aggressive | 最大化本回合對敵傷害；優先斬首線 | 壓力測試 |
| Defensive | 最大化主帥與本陣安全、保持步兵阻擊線，只打無風險攻擊 | 龜縮 / 和局測試 |
| Cavalry Rush | 騎兵優先疾行 / 衝鋒，目標本陣與主帥 | 速攻上限 |
| Archer Pressure | 弓兵保持距離 2~3、躲避十字相鄰 | 弓兵流 |
| Balanced | 加權評估函式（`TECHNICAL_SPEC.md` §7），貪婪選本回合最佳序列 | **主要基準 AI** |
| Tactical | Beam Search：本回合行動序列（寬度 32）＋ 對手 1 層回應（以未見牌抽樣決定化 8 次） | 上限參考；運算預算 50 ms/回合（模擬時可放寬） |

所有 AI 只讀 `PlayerView`；Tactical 的決定化（determinization）只能從**對手未公開的牌池**抽樣，不能讀真實牌序。

報告必須寫明：AI 弱點（例如 Balanced 不會兩回合以上規劃），所以勝率是「在這些 AI 下」的結果，不是人類對局結果。

## 4. 測試矩陣

8 種陣容 F01~F08（`GDD.md` §6.1）。無序配對含鏡像 = 8×9/2 = **36 組**，每組 200 場（雙方各先手 100 場）= **7,200 場**。

| 階段 | 內容 | 場數 |
|---|---|---:|
| S0 穩定性 | Random vs Random，全部陣容，隨機佈陣位置 | 100,000 |
| S1 基準 | Balanced vs Balanced，36 組 × 200 | 7,200 |
| S1b 策略交叉 | 7 種 AI 兩兩（含自己）於 F01 鏡像，每組 200 | 5,600 |
| S2 單因子敏感度 | 每個參數變體 × 精簡矩陣（F01/F03/F04/F07，10 組 × 200） | 2,000 / 變體 |
| S3 交互實驗 | S2 影響最大的 3~4 個參數做 2^k 全因子，精簡矩陣 | 2,000 × 2^k |
| S4 確認 | 選定參數集跑完整 S1 矩陣 + S1b | 12,800 |

## 5. 參數實驗（S2 清單）

| # | 參數 | 對照（原始） | 變體 |
|---|---|---|---|
| X1 | King HP | 3 | 4（推薦）、5（敏感度） |
| X2 | Arrow Volley AP | 2 | 1 |
| X3 | Pincer AP | 2 | 1 |
| X4 | Cavalry Charge AP | 1 | 2 |
| X5 | 先手 T1 AP | 1 | 2 |
| X6 | 先手 T1 抽牌 | 2 | 0、1 |
| X7 | 移動模型 | v1.1 差異化 | v1.0 假設（全 Manhattan） |
| X8 | Archer Basic Move | 斜向 | 十字、八方向 |
| X9 | Reposition / Mobilize 張數 | 2 / 4 | 3 / 3 |
| X10 | Cavalry Basic Move | 1 | 2（直線） |
| X11 | 步兵阻擊 | 開 | 關 |
| X12 | 軍備成本 | 3/3/4 · 20 | 3/3/3 · 20；3/3/5 · 20；3/3/5 · 22 |
| X13 | 通用效果（萬箭/衝鋒） | 普通攻擊 | 0 AP 棄 1 抽 1 |
| X14 | 和局計數 | hpOnly | hit |

### 5.1 影響度排序
對每個變體計算各指標相對對照的差 Δ 及 95% CI，影響分數：
```
impact = Σ_metric |Δ_metric| / tolerance_metric
```
tolerance 取 §6 目標區間寬度的一半（例：先手勝率 3%）。取 impact 前 3~4 名進入 S3。

## 6. 驗收指標

| 指標 | 初始目標 | 計算方式 |
|---|---|---|
| 先手勝率 | 47%~53%（排除和局） | 先手勝 / (勝+負) |
| 各陣容整體勝率 | 40%~60% | 非鏡像對局，排除和局 |
| 特定配對勝率 | ≤ 75% | 每組 200 場 |
| 平均對局長度 | 16~30 個玩家回合 | 平均與中位數皆報 |
| 和局比例 | < 5% | — |
| 斬首比例 | 40%~70% | 佔有勝負的局 |
| 本陣比例 | 30%~60% | 同上 |
| 前 4 個玩家回合結束 | < 1% | — |
| 無有效手牌回合 | < 5% | 回合開始時沒有任何可合法使用的卡 |
| 非法操作成功率 | 0% | `illegalActionAccepted` |

所有門檻都是初始驗收目標，達成與否只能以實際模擬結果判定。

## 7. 統計方法
- 比例 CI：Wilson score interval（95%）。
- 參考精度（p=0.5）：200 場 ±6.9%；1,400 場（單一陣容的非鏡像總場數）±2.6%；7,200 場 ±1.2%。
  → 先手勝率 47~53% 只有在 ≥ 7,200 場的層級上才有判定力；單一配對 200 場只能判斷「是否明顯 > 75%」。
- 變體比較：同 seed 配對（CRN），以配對差的 bootstrap（10,000 次重抽）估計 Δ 的 CI。
- 多重比較：S2 有 14 個參數、約 20 個變體，以 Benjamini–Hochberg（FDR 10%）標記「顯著」。
- 報告每個指標同時列出：樣本數、seed 範圍、點估計、CI、AI 組合。

## 8. 報表格式
- `matches.csv`：每場一列（§2.3 欄位）。
- `summary.json`：各指標、CI、seed 範圍、ruleset hash、AI 版本、git commit。
- `REPORT.md`：自動生成，包含「AI 限制」段落與「本報告不代表人類對局」聲明。
- 所有報表檔名包含 ruleset hash 與日期。

## 9. Regression
- 規則變更 PR 必須重跑 S0（10,000 場縮小版）＋ 固定 seed replay hash；hash 改變必須在 PR 中說明。
- 平衡數值變更必須附 S2 精簡矩陣結果。
