# AI Evaluation Specification — Phase 1D.1

> 實作：`src/game/ai/evaluation/`。所有分數是 **AI 分數**，不是遊戲數值，不影響 Engine 的傷害、HP、AP。
> 標記：✅ 已實作且測試；🧪 暫定參數；⚠️ 未驗證的平衡假設。

## 1. 視角、範圍與終局 ✅
- 分數一律以**目前 AI 席位**的視角計算：正 = 己方有利。特徵都以「己方 vs 對方」的相對方式寫成，不依世界座標方向 → 交換席位並上下鏡射合法盤面，總分相同（測試，誤差 1e-9）。
- 終局：WIN = +1,000,000；LOSS = −1,000,000；DRAW = 0。**所有非終局總分被夾在 ±100,000**，因此任何非終局局面都不可能超過勝利或低於失敗（字典序效果，測試含極端權重 + 極端 AP 懲罰）。搜尋中 WIN 再減去深度（越早越好）。
- 所有輸出有限（非有限值 → 0；property test 檢查每個 breakdown 欄位）。
- 只讀：棋子、本陣、回合、己方手牌、對手手牌**數量**與公開棄牌。不讀對手手牌內容、牌庫順序、RNG（sandbox 的佔位資料從不被讀取）。

## 2. 特徵與 breakdown ✅

`EvaluationBreakdown = {material, damage, shield, kingSafety, enemyKingPressure, ownBaseSafety, enemyBasePressure, mobility, attackPressure, cardUtility, apEfficiency, terminal, total}`（每項已乘權重）。

| 特徵 | 定義（未乘權重） |
|---|---|
| material | 存活非主帥棋子的軍備成本：己方 − 對方 |
| damage | 存活非主帥棋子的 HP，以「成本 / maxHp」為每點 HP 的價值：己方 − 對方 |
| shield | 護盾點數（含主帥）：己方 − 對方 |
| kingSafety | 見 §4 |
| enemyKingPressure | 對敵方主帥的同類特徵（我方下回合） |
| ownBaseSafety / enemyBasePressure | 見 §5 |
| mobility | **幾何機動性**：所有棋子 BASIC 移動可達格數，己方 − 對方（與目前 AP 無關） |
| attackPressure | 0.5 × 我方下回合對敵方非主帥棋子可造成的實際 HP 損失價值 − 1 × 敵方對我方的同值（敵方先動） |
| cardUtility | 己方手牌效用（§6） |
| apEfficiency | −（此計畫已花費的 AP）：行動的收益必須超過權重 × AP 才會勝過 END_TURN |

**避免重複計算**：擊殺 = 失去成本（material）+ 剩餘 HP 價值（damage）+ 該棋子的威脅消失，沒有另外的擊殺獎勵；attackPressure 只看「潛在」損失（下回合），與已實現的 HP 損失分開。

### 2.1 Material（instruction §15）
單位價值 = 成本 × material 權重 + 剩餘 HP × 成本 / maxHp × damage 權重 + 護盾 × shield 權重；位置價值由 mobility / 壓力 / 安全特徵提供。**主帥成本 0 不代表沒有價值**：主帥由 kingSafety 獨立評估（HP、可被攻擊程度、撤退格、守衛），而且失去主帥是終局 LOSS（−1,000,000）。測試：主帥 HP 降低 → kingSafety 與總分降低。

## 3. 移動與戰鬥原語（重用正式規則）✅
- **可達格**：對每個棋子與 movement profile，只用 profile 幾何預先篩出候選格（十字 / 斜向 / 八方向，STEP 或直線 1..max），再逐格呼叫**正式** `planMovement`（阻擋、不可轉彎、不可穿越敵方、步兵阻擊 ZoC、弓兵斜向 → 顏色 / 奇偶限制）。測試證明：對所有棋子，BASIC 可達格 = 正式 `getLegalMoves(BASIC)`；卡牌可達格 = 正式 `getLegalMoves(NORMAL ∪ GALLOP ∪ REPOSITION)` 去掉 BASIC。
- **單步 vs 卡牌移動**：`basic` 集合（1 AP 基礎移動）與 `card` 集合（調兵 / 通用移動 / 疾行 / 轉陣才能用）分開。
- **傷害**：`rules.units[t].baseDamage + getCounterBonus(...)`（正式相剋，不另存矩陣）；護盾先吸收、損失上限為 HP（與正式結算相同；多次攻擊的總和以一次吸收近似）。
- **近似距離**（`approxMoves`）：以棋子 NORMAL profile 在**固定**盤面上 BFS（其他棋子阻擋、忽略 ZoC、假設盤面不變），只當作梯度；**不是**已證明的合法最短路徑，也從不被提交為行動。

## 4. 主帥安全與威脅分類 ✅
對目標棋子 T 與攻擊方 S（S 有 `ap` 點 AP）：

| 類別 | 定義 | 來源 |
|---|---|---|
| CERTAIN（已確定） | 不移動即可基礎攻擊：前 `ap` 大的原始傷害總和 → 實際 HP 損失 | 公開盤面 |
| POTENTIAL（潛在） | 允許一次 BASIC 移動再攻擊（2 AP） | 公開盤面 |
| CONDITIONAL（條件式） | 需要卡牌：卡牌移動可達、額外一擊、+1 傷害（近似） | 公開盤面 + **假設**持有卡牌 |

- 我方主帥：`3·HP + 護盾 − 2·potential − p·(conditional − potential) − 致命懲罰 + 守衛(≤3) + 0.5·撤退格(≤4)`；致命懲罰：CERTAIN 120、POTENTIAL 60、CONDITIONAL 30·p。
- 敵方主帥（我方下回合，對方先動 → 常數減半）：`−3·HP − 護盾 + 2·potential + q·(conditional − potential) + 60 / 30 / 15·q − 守衛 − 0.5·撤退格`。
- p = 對手持有攻擊或移動卡的**近似機率**（`belief.ts`）；q = 我方手牌確實持有這類卡（1 / 0）。**不讀對手真實手牌**；CONDITIONAL 在診斷中明確標示為條件式風險（測試 H2）。
- 撤退格、守衛、騎兵接近、弓兵遠程、護盾、集火（前 `ap` 大的攻擊總和）都包含在上式中。
- DEFENSIVE 不把主帥永遠留在本陣視為最佳：留守 / 撤離 / 步兵接替 / 護盾 / 消除威脅都是候選行動，由同一評估比較。

## 5. 本陣（永久固定格，`bases[seat]`，不是主帥位置）✅
- 我方本陣：有我方棋子駐守 +4；空置且敵方可 BASIC 移動進入（POTENTIAL）−150；只能靠卡牌移動進入（CONDITIONAL）−75·p_move；相鄰守衛 +1（≤3）；每個敵方棋子的接近梯度 −w·(8 − 近似步數)/2（騎兵 w = 1.5，其他 0.75）。
- 敵方本陣：敵方駐守 −2；我方可 BASIC 進入 +40；卡牌進入 +20·(0.5 + 0.5·我方持有移動卡)；我方棋子接近梯度（同上）。
- 步兵阻擊、騎兵不可轉彎、阻擋路徑都經由 §3 的正式可達格反映；接近梯度是標示清楚的近似值。

## 6. 卡牌效用 ✅ 🧪
`card-value.ts`：每張卡的基礎值依「**我方存活兵種**」決定（例：鐵騎衝鋒在有騎兵時 3.2，沒有時只剩戰術轉換底值 1.2；行軍專屬需要步兵，否則只剩通用移動 1.5），除以 AP（重擊 2 AP 另加 1），乘以策略卡牌偏好。手牌效用 = 由高到低前 `handLimit` 張全額，其餘 ×0.3。戰術轉換的期望值 = 己方未見牌多重集合（牌組組成 − 手牌 − 棄牌，精確）的平均效用；牌庫空時用棄牌堆（重洗來源）。

## 7. 對手手牌信念（近似）✅ ⚠️
未見牌 = 牌組組成 − 對手**目前**公開棄牌（重洗後棄牌回到牌庫，所以不永久扣除歷史出牌）；手牌數為公開數量。假設手牌是未見牌的均勻隨機子集，`P(至少一張) = 1 − C(N−k, h) / C(N, h)`。真實手牌不是均勻的（玩家會選擇保留 / 打出），所以這只是**有界的啟發式權重，不是精確機率**；文件與程式都不宣稱精確。

## 8. 初始權重與理由 🧪 ⚠️
權重集中於 `ai-config.ts`（`DEFAULT_WEIGHTS`、`DEFAULT_CARD_PREFERENCE`），可被實驗設定覆寫，不寫入 Ruleset。

| 權重 | BALANCED / TACTICAL | AGGRESSIVE | DEFENSIVE | CAVALRY_RUSH |
|---|---:|---:|---:|---:|
| material | 1 | 1.2 | 1 | 0.9 |
| damage | 1 | 1.5 | 1 | 1 |
| shield | 0.5 | 0.3 | 1.2 | 0.3 |
| kingSafety | 1 | 0.6 | 1.8 | 0.8 |
| enemyKingPressure | 0.8 | 1.5 | 0.4 | 0.8 |
| ownBaseSafety | 1 | 0.6 | 1.8 | 0.7 |
| enemyBasePressure | 0.8 | 0.8 | 0.3 | 2 |
| mobility | 0.05 | 0.05 | 0.03 | 0.1 |
| attackPressure | 0.4 | 0.9 | 0.2 | 0.5 |
| cardUtility | 0.3 | 0.25 | 0.35 | 0.3 |
| apEfficiency | 0.2 | 0.05 | 0.4 | 0.05 |

理由：以 BALANCED 為 1 附近的中性基準；其他風格把各自重視的特徵放大約 1.5~2.5 倍、把不重視的縮小；mobility 很小，因為可達格數量級（數十）比其他特徵大。**沒有任何權重經過調參或平衡驗證**；Phase 1D.3 必須區分調參樣本與驗證樣本。

## 9. 測試（`tests/game/ai/evaluation.test.ts` 等）
主帥價值 ≠ 0；HP / 護盾方向；相剋來自正式 Ruleset；可達格 = 正式合法移動（ZoC、直線、弓兵奇偶）；ZoC 停止與不可轉彎；本陣固定且空置風險；三種威脅分類；席位交換鏡射一致；終局支配與夾值；卡牌效用依存活兵種；信念機率範圍；真實對局的有限分數。
