# Lone King Experiment — Phase 1D.3b

> 實驗性規則；**正式 `v1.2-baseline` 沒有孤王判負**。是否採用由使用者決定（RULESET_RECOMMENDATION.md）。
> 事前計畫：[BALANCE_EXPERIMENT_PLAN.md §3.1、§3.3](BALANCE_EXPERIMENT_PLAN.md)。

## 1. 規則
| 變體 | Ruleset | 規則 |
|---|---|---|
| A0 | `v1.2-baseline` | 沒有孤王規則（只剩主帥時照常進行，直到斬首、攻陷或和局） |
| A1 | `exp-lk-army` | `ARMY_ELIMINATED`：成為孤王的瞬間判負 |
| A2 | `exp-lk-3` | `LONE_KING_TIMEOUT`：成為孤王後最多再進行 3 個己方完整回合 |
| A3 | `exp-lk-5` | 同上，5 個己方完整回合 |

孤王 = 主帥存活、沒有任何非主帥棋子。只在戰鬥中「從有軍隊變成孤王」時觸發。

## 2. 邊界情況（實作與測試）
| 情況 | 處理 | 測試 |
|---|---|---|
| 初始僅主帥（K0） | 開戰時記為 `exempt`，永遠不觸發 | `lone-king.test.ts`、`lone-king-sim.test.ts`；§4 邊界實驗 |
| 雙方皆孤王 | A1：同一次檢查雙方都孤王 → 規則不適用；A2 / A3：各自倒數，截止回合必在不同席位的回合 | `lone-king.test.ts` |
| 最後普通兵種在敵方回合被擊殺 | A1 立即判負；A2 / A3 截止回合 = 下一個己方回合起第 N 個 | `lone-king.test.ts`（turn 5 → 截止 10） |
| 在己方回合成為孤王 | 該回合不計 | `lone-king.test.ts`（turn 5 → 截止 11） |
| 多效果卡牌中途觸發 | A1：與其他立即勝利相同，在該原子步驟結束，剩餘效果丟棄；倒數：記錄截止回合，卡牌繼續 | `lone-king.test.ts`（萬箭齊發第二擊未發生） |
| 與斬首 / 攻陷同時 | 斬首 / 攻陷優先 | `lone-king.test.ts` |
| 倒數與和局門檻同時 | TURN_END：AFK > `LONE_KING_TIMEOUT` > 無進展 / 回合上限；截止回合 > 60 時回合上限和局先發生 | `lone-king.test.ts` |
| 投降 | 任何時刻立即判負 | 既有投降測試 |
| 倒數期間 | 規則完全不變；孤王仍可斬首 / 攻陷獲勝 | `lone-king.test.ts` |

## 3. 整合
Engine（原子勝負檢查 `settleVictory` → `settleLoneKing`；回合結束 `completeTurn` / `previewPlayerTurnEnd`）、狀態驗證（狀態存在性、豁免、截止回合的席位奇偶、勝利原因條件）、PlayerView（公開 `loneKing`）、AI 觀察沙盒（重建 `loneKing`）、立即勝利偵測（A1 下所有敵方單位都是可能的勝利目標）、評估（在己方截止回合結束回合 = 必敗終局）、Replay（新勝利原因）、Simulator（`endgame` 診斷區塊）、結果驗證。正式規則下這些全部是 no-op（baseline digest 不變：pilot A 前 8 場 `0b4023be…` 相同）。

## 4. 結果
（見 BALANCE_EXPERIMENT_REPORT.md；本節於實驗完成後填寫。）
