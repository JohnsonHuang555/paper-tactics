# ARCHER_PRESSURE Profile — Phase 1D.3a

> 實驗性 AI profile，**不是**正式預設，也不在任何正式實驗中使用。定義：`src/game/ai/calibration-profiles.ts`。報告總覽：[AI_CALIBRATION_REPORT.md](AI_CALIBRATION_REPORT.md)。

## 1. 定義
- 策略：BALANCED；評估模型 `TURN_END_1D3A`。
- 權重：`archerPressure 1`、`offenseEmphasis 0.5`；其他與 BALANCED 相同。
- 卡牌偏好：`ARROW_VOLLEY 1.6`、`REPOSITION 1.4`。
- 不改任何遊戲規則：弓兵移動（斜向一步）、攻擊範圍（曼哈頓 2–3）、REPOSITION、ARROW_VOLLEY（1 AP，≤ 2 名弓兵）全部沿用引擎實作（有測試確認 profile 只改評估）。

## 2. `archerPressure` 項（每名己方弓兵）
| 情況 | 分數 |
|---|---:|
| 有敵人在射程內 | +1；目標是步兵 +0.5、主帥 +1 |
| 否則一次基本移動可進入射程 | +0.4 |
| 否則一次卡牌移動可進入射程 | +0.2 |
| 該弓兵受致命威脅 / 會受傷的威脅 | −1 / −0.4 |
| 每個被 ≥ 2 名弓兵覆蓋的敵人 | +0.5 |
沒有弓兵時此項為 0（有測試），profile 退化為 BALANCED + 0.5 進攻加權。

## 3. 驗證（56 場，seed 3134，每 cell 8 場，席位 × 先手平衡）
資料：`docs/reports/calibration-1d3a/archer-pressure.md`。AP = ARCHER_PRESSURE 方。

| cell | AP 勝/敗/和 | 斬首/破營 | AP 傷害 / 對手傷害 | 弓兵 開始→結束 | 弓兵攻擊 / 弓兵傷害 | AP 有合法攻擊的回合 | AP volley 獨占 | AP REPOSITION 獨占（一般） |
|---|---|---|---|---|---|---:|---:|---|
| F04 vs BAL F01 | 4/2/2 | 4/0 | 122 / 79 | 32→9 | 56 / 115 | 45 % | 1 | 24 (0) |
| F04 vs DEF F02 | 4/0/4 | 4/0 | 145 / 44 | 32→12 | 67 / 141 | 54 % | 3 | 18 (0) |
| F04 vs CAV F03 | 6/1/1 | 6/0 | 116 / 61 | 32→12 | 65 / 110 | 55 % | 4 | 25 (0) |
| F01 vs AGG F01 | 2/3/3 | 2/0 | 97 / 112 | 16→2 | 28 / 55 | 32 % | 0 | 8 (4) |
| F07 vs BAL F07（無弓兵） | 0/0/8 | 0/0 | 88 / 88 | 0→0 | 0 / 0 | 14 % | 0 | 0 (1) |
| F04 vs BAL F05 | 5/1/2 | 5/0 | 146 / 71 | 32→8 | 69 / 144 | 56 % | 6 | 19 (0) |
| F06 vs CAV F03 | 5/1/2 | 4/1 | 119 / 84 | 32→13 | 57 / 91 | 48 % | 0 | 19 (0) |

雙方合計 ARROW_VOLLEY：獨占 17 / 機會 698 / 轉換 288。0 失敗、0 預算違規、0 陣容不符。

## 4. 判讀
事實：
- 能創造射擊機會：4 弓陣型下 AP 有合法攻擊的回合 45–56 %（baseline 全體平均 26 %，**不同樣本，僅供參考**）。
- 弓兵是主要火力：F04 cell 中 94–99 % 的 AP 傷害來自弓兵。
- REPOSITION 會被使用（4 弓陣型每 cell 18–25 次獨占打出）。
- ARROW_VOLLEY 仍很少獨占打出（每 cell 0–6 次），轉換仍多。依 1D.3a case study，原因是當下通常有分數更高的單體攻擊，而不是錯誤丟棄。
- 弓兵存活率約 35 %（160 → 56）；對 CAVALRY（騎兵剋弓兵）仍 6-1-1。
- 無弓兵（F07）時 8 場全和，與 baseline F07 鏡像的高和局一致；沒有異常行為。

限制：沒有「同陣型改用 BALANCED」的對照組，**不能**據此說 AP 比 BALANCED 強，也不是平衡證據。

## 5. 建議
保留為實驗 profile。若 1D.3b 要研究弓兵或 ARROW_VOLLEY 的平衡，應加配對對照（同 seed、AP vs BALANCED）。
