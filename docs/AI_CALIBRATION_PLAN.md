# AI Calibration Plan — Phase 1D.3a

> 本文件在**執行任何候選策略之前**寫定（tuning manifest、seed、hard gates、選擇規則）。結果見 `AI_CALIBRATION_REPORT.md`。所有權重是 AI 技術參數，不是遊戲數值；正式 Ruleset `v1.2-baseline` 不變。

## 1. 目標與界線
- 目標不是單純降低和局率，而是改善**有效接觸**（首次傷害、可攻擊回合、每 AP 傷害、盤面重複），同時保留防守能力與策略強度。
- 不允許：無條件用完 AP、無條件前進、犧牲主帥 / 本陣、禁止合理 END_TURN 或接受和局、修改正式和局門檻、偷看隱藏資訊。

## 2. 校準前的證據（baseline = AI policy 1D.1b BALANCED，Pilot A 144 場以 engagement 診斷重跑；228 / 228 場與歷史結果相同）
- 有合法普通攻擊的自己回合只佔 26 %（F07 12 %）；有合法攻擊時沒攻擊的回合只有 2.8 %。→ 問題是**接觸太少**，不是拒絕攻擊。
- 31 % 的 BASIC_MOVE 把棋子移回上一步離開的格子；12 個代表性 case 中，這種移動被選中時，比 END_TURN 高的分數中位數正好是 **0.150 = apEfficiency 0.15 × 1 AP**：被選中的原因是「不浪費 AP」的懲罰，而不是位置價值。
- `attackPressure = 0.5 × 我方一回合攻擊潛力 − 1 × 敵方攻擊潛力`：進入互相射程時，評估視為淨損失（假設，待候選驗證）。
- ARROW_VOLLEY：12 個 case 中專屬效果合法的 65 個決策，53 次選了其他攻擊（ASSAULT / 普通攻擊 / HEAVY_STRIKE，分數中位數高 1.82）；在專屬合法時轉換 0 次。→ 不支持「過早轉換」；低使用率主要是被其他攻擊取代。

## 3. 候選（`src/game/ai/calibration-profiles.ts`，評估模型 `TURN_END_1D3A`）
| Profile | 內容 |
|---|---|
| BASELINE_1D1B | 預設 BALANCED（TURN_END_1D1A），不變 |
| CANDIDATE_A（接觸） | engagement 0.6→1.5、offenseEmphasis 1、enemyBasePressure 0.8→1 |
| CANDIDATE_B（協同壓力） | engagement 1、offenseEmphasis 1、focusFire 0.5、enemyKingPressure 0.8→1.1 |
| CANDIDATE_C（停滯感知） | A + stagnationEngagement 2、progressUrgency 1→1.5、apEfficiency 0.15→0.05 |
| ARCHER_PRESSURE | archerPressure 1、offenseEmphasis 0.5、卡牌偏好 ARROW_VOLLEY 1.6 / REPOSITION 1.4 |

最多三個主要候選；必要時只允許**一輪**修正（修正後必須重新跑 tuning，並在報告中標示）。

## 4. Tuning manifest（固定）
- `experimentId tune-1d3a`、masterSeed **3131**、Ruleset v1.2-baseline、所有政策共用 profile id `P` → 相同 case seed（CRN 配對）。
- 12 組配對 × 4 場（A 在 seat 0 / 1 × 先 / 後手；鏡像為先手 0、1 各 2 場）= 每政策 48 場，4 個政策共 192 場：
  均衡鏡像 F01/F01、鐵壁鏡像 F02/F02、騎兵鏡像 F03/F03、弓兵鏡像 F04/F04、騎兵 vs 步兵 F03/F02、弓兵 vs 步兵 F04/F02、騎兵 vs 弓兵 F03/F04、均衡 vs 防守 F01/F02、均衡 vs 速攻 F01/F03、均衡 vs 弓兵 F01/F04、歷史高和局 F07/F07（Pilot A 4/4 和局）與 F08/F08（4/4 和局）。
- 設定由 `scripts/simulator/calibration-configs.ts` 產生（`experiments/configs/calibration/`）。

## 5. 選擇規則（在看到 tuning 結果前固定）
**Hard gates（任一不過即淘汰）**：0 invalid actions、0 budget violations、0 unexpected surrenders、0 formation mismatch、0 engine / agent / worker failures；`tests/game/ai/calibration.test.ts` 的 8 項 defensive-safety 情境與立即勝利情境全部通過；不讀取隱藏資訊（測試）。

**比較（對 baseline，以配對 case 計算）**：
1. 和局率下降至少 **5 個百分點**（配對差）。
2. 每 AP 傷害（HP damage / AP）不低於 baseline。
3. 公開盤面重複率不高於 baseline + 2 個百分點。
4. 防守安全觀察：`movesExposingKing / moves` 不高於 baseline 的 1.5 倍；主帥被斬首的比例不作為單一標準（雙方都是同一政策）。
- 通過 1–4 的候選中選**和局率最低**者；差距 ≤ 2 個百分點時選較簡單者（A < B < C）。
- 沒有候選通過 → 保留 BASELINE_1D1B，報告為「校準未顯示合理綜合改善」，並提出規則敏感度實驗建議。
- 小樣本（48 對）：McNemar 精確檢定與配對 bootstrap 只作為描述，不以 p 值作為唯一選擇依據。

## 6. 獨立驗證（選定後才產生設定、才執行）
- `experimentId val-1d3a`、masterSeed **3132**（從未用於 tuning；測試確認 seed 不重疊），8 陣容 FORMATION matrix、36 配對 × 4 = 每政策 144 場，baseline 與 selected 共 288 場，CRN 配對。
- 選定的 profile 在產生驗證設定前凍結（commit）；看到驗證結果後**不得**再調整並宣稱獨立驗證。若需要調整，原驗證資料改標為 tuning data。

## 7. 策略強度交叉驗證
- `experimentId xval-1d3a`、masterSeed **3133**，F01 vs F01，selected vs BASELINE / AGGRESSIVE / DEFENSIVE / CAVALRY_RUSH / TACTICAL / RANDOM，各 8 場（座位 × 先手 × 2），共 48 場；TACTICAL 使用預設搜尋預算。

## 8. ARCHER_PRESSURE
- `experimentId archer-1d3a`、masterSeed **3134**；7 個 cell × 8 = 56 場：F04 vs BALANCED(F01) / DEFENSIVE(F02) / CAVALRY_RUSH(F03)，F01 vs AGGRESSIVE(F01)，F07（無弓兵 fallback）vs BALANCED(F07)，F04 vs BALANCED(F05，弓兵剋步兵)，F06 vs CAVALRY_RUSH(F03，弓兵怕騎兵)。
- 成功不以 ARROW_VOLLEY 使用量衡量；看合法射擊機會、專屬使用 / 合法機會、REPOSITION、弓兵傷害與存活、無非法行為。

## 9. 停止條件
- 一輪候選 + 至多一輪修正。沒有改善即停止並記錄證據；不做無限制 grid search。正式 7,200 場不在本階段執行。

## 10. Tuning 後的決定（2026-12-10，在產生 / 執行任何驗證設定之前寫定）
- Tuning 結果（`docs/reports/calibration-1d3a/tuning-comparison.json`）：和局率 baseline 56.3 %、A 54.2 %（配對差 −2.1 pp）、B 58.3 %（+2.1）、C 56.3 %（0）；McNemar p = 1.0。**沒有候選通過 §5 條件 1（≥ 5 pp）。**
- 依 §5：**正式選定 = BASELINE_1D1B（保留）**；不以任何候選取代正式 Balanced。
- 不做修正輪（§3 允許但非必要）：三個方向不同的候選和局率相同；停滯期間合法攻擊 = 0；34–46 % 的和局結束時一方只剩主帥（`LACK_OF_OFFENSIVE_MOBILITY`）；TACTICAL 也大量和局；Pilot C 的主帥 HP 3 配對中和局 14 → 6。這些指向搜尋視野或遊戲機制，再調權重不太可能提供新資訊。
- **獨立驗證對象 = CANDIDATE_A**：在 §5 條件 2–4 中排名最好（每 AP 傷害 +0.094、重複率 +1.0 pp ≤ 2 pp；B / C 重複率 +2.4 / +2.3 pp 超限）。目的：在獨立 seed 上檢查 (a) 進攻指標改善是否重現、(b) 和局率無變化是否重現。**驗證結果不會用來重新選擇**；交叉驗證也以 CANDIDATE_A 為 SEL。

## 11. 驗證後（2026-12-10，結果見 AI_CALIBRATION_REPORT §4–§7）
- 驗證：CANDIDATE_A 和局率 56.3 % → 40.3 %（配對 −16.0 pp，McNemar p = 0.0067）；進攻指標改善與 tuning 一致。
- **不改變 §10 的選擇**：正式預設仍為 BASELINE_1D1B。驗證結果只作為「A 值得再驗證」的依據；若要採用 A，需新的獨立 seed 與事先寫定的條件（REPORT §7）。
- 交叉驗證 A 對 BASE 1-3-4（8 場），沒有證據顯示 A 較強。
- 本階段到此停止：沒有第二輪調整，沒有使用驗證 seed 做任何調整。
