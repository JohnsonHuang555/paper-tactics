# Balance Experiment Plan — Phase 1D.3b（事前寫定）

> 本文件在**任何** 1D.3b 實驗執行之前 commit。結果出來後不修改本文件的假設、變體定義、選擇標準與統計方法；如需偏離，另寫在報告的「偏離計畫」一節並說明理由。
> 正式規則 `v1.2-baseline` 不修改；所有變體只存在於 experimental ruleset（`exp-…`）。正式規則變更需等使用者確認。

## 1. 研究問題與假設
| # | 假設（可被否證） | 對應實驗 |
|---|---|---|
| H1 | 高和局率有很大一部分來自「只剩主帥」的殘局：孤王終局規則能把這些和局轉為分勝負 | A1–A3 |
| H2 | 孤王規則主要是**終局機制**改善，不會增加實際戰鬥接觸（傷害效率、首次傷害回合不變） | A1–A3 的接觸指標 |
| H3 | 主帥 HP 3 降低和局，但可能提高過早勝利與先手優勢 | B1 |
| H4 | 步兵阻擊使騎兵難以突破，造成過度防守 | C1、C2 |
| H5 | 萬箭齊發 / 鐵騎衝鋒 1 AP 的成本敏感度：2 AP 會降低專屬使用與傷害 | D1、D2 |
| H6 | 無進展門檻只改變和局「何時」宣告，不改變是否發生戰鬥 | E1、E2 |

## 2. 共同條件
- 引擎 `phase-1c`、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` 1D.3a。
- 主要 AI：BASELINE_1D1B（BALANCED，預設搜尋預算），雙方相同。
- 所有比較都是 CRN 配對：同一份 manifest 內，各 ruleset 共用相同的 match seed、agent seed、陣型、席位與先手（manifest 的 `pairId`）。完全相同的 baseline 只執行一次。
- 每個 experiment config 以 `rulesetComparisons` 宣告每個變體相對 baseline 的**全部**允許差異（path、before、after）；有任何未宣告差異，設定即被拒絕。

## 3. Experimental Rulesets
| 代號 | Ruleset id | 變更（唯一允許的差異 path） |
|---|---|---|
| A0 / B0 / C0 / D0 / E0 | `v1.2-baseline` | — |
| A1 | `exp-lk-army` | `experimental.loneKing.mode`（不存在 → `ARMY_ELIMINATED`） |
| A2 | `exp-lk-3` | `experimental.loneKing.mode`（不存在 → `COUNTDOWN`）、`experimental.loneKing.ownTurns`（不存在 → 3） |
| A3 | `exp-lk-5` | 同 A2，`ownTurns` → 5 |
| B1 | `exp-king-hp-3` | `units.KING.hp` 4 → 3 |
| C1 | `exp-zoc-gallop` | `units.CAVALRY.movement.gallop.zoneOfControlApplies` true → false |
| C2 | `exp-zoc-off` | 騎兵 basic / normal / gallop 三個 profile 的 `zoneOfControlApplies` true → false |
| D1 | `exp-volley-2ap` | `cards.ARROW_VOLLEY.actionPoints` 1 → 2 |
| D2 | `exp-charge-2ap` | `cards.CAVALRY_CHARGE.actionPoints` 1 → 2 |
| E1 | `exp-np-15` | `draw.noProgressTurnLimit` 20 → 15 |
| E2 | `exp-np-25` | `draw.noProgressTurnLimit` 20 → 25 |

總回合上限一律維持 60。

### 3.1 孤王終局規則（A1–A3）的精確定義
- **孤王**：某席有存活主帥、且沒有任何非主帥棋子。
- **觸發條件**：只在戰鬥中由「至少有 1 枚非主帥棋子」變成孤王時觸發。開戰時就只有主帥的一方（**初始孤王**，King-only 陣容）標記為豁免，永遠不觸發（見 §3.3 的漏洞檢查）。
- **A1 `ARMY_ELIMINATED`**：在每個原子行動之後判定（與斬首 / 攻陷同一個檢查點，排在它們之後）。若對手成為（非豁免）孤王，行動方立即以 `ARMY_ELIMINATED` 獲勝。斬首與攻陷優先於 `ARMY_ELIMINATED`。多效果卡牌在中途觸發時，與其他立即勝利相同：對局結束，剩餘效果丟棄。
- **A2 / A3 `COUNTDOWN`（N = 3 / 5）**：成為孤王的瞬間記錄截止回合 = 該席**之後**第 N 個己方完整回合（成為孤王的那個回合不計，不論是己方或敵方回合）。倒數期間規則完全不變（可斬首、攻陷、用卡、移動、攻擊）。截止回合的 TURN_END 時若對局仍未結束，該席以 `LONE_KING_TIMEOUT` 判負。
- **雙方皆孤王**：A1 下若同一次檢查中雙方同時成為孤王，`ARMY_ELIMINATED` 不適用（雙方都不因此判負），對局照常進行；A2 / A3 下雙方各自倒數，截止回合必然落在不同席位的回合，先到者判負。
- **最後普通兵種在敵方回合被擊殺**：A1 立即判負；A2 / A3 截止回合 = 孤王方下一個己方回合起算第 N 個。
- **與和局門檻同時發生**：TURN_END 的優先順序為 AFK 判負 > `LONE_KING_TIMEOUT` > 和局（無進展、回合上限）。截止回合超過 60 時，回合上限和局先發生。
- **投降**：任何時刻立即判負，不受倒數影響。勝利優先順序：同一原子行動中已成立的斬首 / 攻陷 > `ARMY_ELIMINATED` > AFK > `LONE_KING_TIMEOUT` > 和局。
- 倒數狀態是公開資訊（PlayerView 可見）；AI 透過引擎在搜尋沙盒中的勝負判定得知立即勝利，評估函數不另外加孤王項（不做 AI 調整）。

### 3.2 C1「有限阻擊」定義
疾行（GALLOP，騎兵專屬卡，直線 1–4）不受阻擊；騎兵 Basic Move、Normal Move（含鐵騎衝鋒與一般卡牌移動）仍受完整阻擊。不改騎兵 HP、傷害、成本或卡牌 AP。（騎兵 Basic Move 只走 1 格，在其上取消阻擊沒有作用，因此不作為 C1。）

### 3.3 初始孤王（King-only）邊界檢查
陣容 `K0`（步 / 弓 / 馬皆 0）在正式規則下合法。檢查豁免是否形成漏洞：K0 對 F01、F02、F03，每組 8 場，ruleset A0 / A1 / A2 / A3（共 96 場）。**漏洞判定**：在 A1–A3 任一變體下，K0 方的不敗率（勝 + 和）≥ 20 % → 該變體標記「初始孤王漏洞風險」，不建議正式採用（不另外修改軍備規則）。

## 4. 實驗矩陣、Seed 與場數
| 實驗 | Experiment id | Master seed | Ruleset | 矩陣 | 場數 |
|---|---|---:|---|---|---:|
| Screening | `bal-screen-1d3b` | 4101 | §3 全部 11 個 | 12 組對戰 × 8 | 1,056 |
| 初始孤王邊界 | `bal-kingonly-1d3b` | 4105 | A0–A3 | K0 vs F01/F02/F03 × 8 | 96 |
| 卡牌 AP 交叉（ARCHER_PRESSURE） | `bal-volley-ap-1d3b` | 4106 | A0、D1 | 4 組弓兵對戰 × 8 | 64 |
| 卡牌 AP 交叉（CAVALRY_RUSH） | `bal-charge-cav-1d3b` | 4107 | A0、D2 | 4 組騎兵對戰 × 8 | 64 |
| 獨立確認 | `bal-confirm-1d3b` | 4102 | A0 + ≤ 3 個選定變體 | 8 陣型 36 組 × 8 | ≤ 1,152 |
| 跨 profile（CANDIDATE_A） | `bal-xpolicy-1d3b` | 4103 | A0 + 選定變體 | Screening 的 12 組 × 8 | ≤ 384 |
| 組合規則（條件式） | `bal-combo-1d3b` | 4104 | A0 + 1 個組合 | 8 陣型 36 組 × 8 | ≤ 576 |
| 正式基準 | `formal-s1-formation-7200` | 20261205 | `v1.2-baseline` | 8 陣型 36 組 × 200 | 7,200 |

- Screening 的 12 組對戰：鏡像 F01、F02、F04；交叉 F01–F02、F01–F03、F01–F04、F02–F03、F02–F04、F03–F04、F05–F06、F07–F08、F03–F06（涵蓋全部 8 種陣型）。每組 8 場：非鏡像 = A 方席位 × 先手各 2 場；鏡像 = 先手 0 / 1 各 4 場。
- 弓兵交叉：雙方 ARCHER_PRESSURE，F04–F04、F04–F01、F06–F03、F04–F05。騎兵交叉：雙方 CAVALRY_RUSH，F03–F03、F03–F01、F08–F02、F03–F07。
- Seed 4101–4107 各只用於上表一個實驗；確認與跨 profile 不得使用 screening seed。1D.3a 的 3131–3134 不使用。
- 設定由 `scripts/simulator/balance-configs.ts` 產生並 commit；確認、跨 profile、組合設定在 screening 選擇後依 §6 規則產生。

## 5. 指標
**主要指標**：配對和局率差（候選 − baseline）與 exact McNemar（和局 ↔ 分勝負）。
**次要 / 護欄**：先手分勝負勝率（先手勝 / 分勝負場）、過早勝利率（前 4 個玩家回合內結束）、各陣容 match score（勝 1、和 0.5）與其極差、平均 / 中位數 / P95 回合、首次 HP 傷害回合、每 AP HP 傷害（總和比率）、有傷害回合比、重複盤面率、AP 使用率、卡牌使用（合法機會、專屬、轉換、HP 傷害、擊殺、立即勝利）、失敗 / 非法 / 預算違規、執行時間。
**孤王**：孤王發生比例、首次孤王回合、孤王後存活回合、孤王方逆轉（最終勝）比例、孤王後和局比例、自動判負（`ARMY_ELIMINATED` / `LONE_KING_TIMEOUT`）比例。
**終局 vs 接觸**：配對中由和局轉為分勝負的對局，依勝利原因分為「孤王規則決定」與「斬首 / 攻陷決定」；接觸指標（首次傷害回合、每 AP 傷害、有傷害回合比）另行比較。兩者不合併描述。

## 6. 選擇標準（事前固定）
### 6.1 Screening → 獨立確認
只有 A1、A2、A3、B1、C1 有資格被選為「改善候選」。C2（極端診斷）、D1 / D2（敏感度）、E1 / E2（門檻；提前宣告和局不算解決僵局）只做描述，不被選擇。

一個候選通過需同時滿足：
1. 配對和局率差 ≤ −10 pp，且 Holm 校正後（family = 全部 10 個變體 vs baseline 的 McNemar）p < 0.05，方向為和局 → 分勝負較多。
2. 護欄：失敗、非法行動、預算違規皆為 0；過早勝利率 ≤ baseline + 2 pp；先手分勝負勝率在 35 %–65 %。
3. 最多選 3 個，依和局率下降幅度排序；相同時依 C1、B1、A3、A2、A1 的順序（規則變動較小者優先）。
沒有候選通過時不進行變體確認（只記錄）。

### 6.2 獨立確認通過
family = 所有被確認的變體（Holm）。需同時滿足：配對和局率差 ≤ −10 pp；Holm 校正 McNemar p < 0.05；分層 bootstrap 95 % 區間上界 < 0；過早勝利率 ≤ max(1 %, baseline + 1 pp)；先手分勝負勝率 40 %–60 %；8 陣型 match score 極差不超過 baseline + 10 pp；0 失敗。

### 6.3 跨 profile 支持
CANDIDATE_A（雙方）下，同方向且分層 bootstrap 95 % 區間上界 < 0 → 「受支持」；否則「未受支持」。此為探索性驗證（不納入 Holm family）。

### 6.4 組合規則
只有在 6.2 中至少兩個**不同族**（A 族與 B1 / C1）的變體都通過時，才測試一個組合：B1 或 C1（取和局下降較多者）+ 通過的 A 族中和局下降較多者。新 ruleset id `exp-combo-1`、獨立 seed 4104、明確宣告全部變更。不把兩個單獨效果相加推估。

### 6.5 建議規則
只有同時通過 6.2、6.3 受支持、且沒有 §3.3 漏洞旗標的變體，才會在 RULESET_RECOMMENDATION 中列為「建議使用者批准」。孤王變體的效果若主要來自孤王判負本身，必須描述為終局機制改善，而非戰鬥接觸改善。其他變體只作為資訊。

## 7. 統計方法
- 配對：`pairRuns` STRICT + `RULESET_COMPARISON` 契約（同一 manifest 依 ruleset 切開；驗證 seed、席位、陣型等控制變數；拒絕重複 / 缺失）。
- 差異：分層（依 cell = 陣型對戰）配對 bootstrap，4,000 次，seed 20261210；McNemar exact（對數空間）；零完成配對時 p = N/A。
- 多重比較：Screening family（10 個變體）與確認 family（被確認的變體）各自使用 Holm。未納入 Holm family 的檢定（次要指標、跨 profile、卡牌交叉、邊界檢查）一律標記為探索性。
- 不合併不同 ruleset 或不同 profile 的樣本；不同實驗的 seed 不重疊（測試）。

## 8. 資源限制
- 2 vCPU；實測約 1 場 / 秒（2 workers）。Screening + 邊界 + 卡牌交叉約 1,280 場；確認 + 跨 profile + 組合最多約 2,100 場；正式 7,200 場約 2 小時。
- 正式 7,200 場只執行一次（只用 baseline）；不對任何候選 ruleset 執行 7,200 場。
- Watchdog：初始化 30 s、每場 120 s、shutdown 10 s。
- 若時間或資源不足：保存 checkpoint，回報實際完成場數，標記 PARTIAL，並在 PROJECT_HANDOVER 寫下 resume 指令；不把未執行的實驗描述為完成。
