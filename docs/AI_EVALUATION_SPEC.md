# AI Evaluation Specification — Phase 1D.1 / 1D.1a / 1D.1b

> 實作：`src/game/ai/evaluation/`。所有分數是 **AI 分數**，不是遊戲數值，不影響 Engine 的傷害、HP、AP。
> 標記：✅ 已實作且測試；🧪 暫定參數；⚠️ 未驗證的平衡假設。

## 1. 視角、範圍與終局 ✅
- 分數一律以**目前 AI 席位**的視角計算：正 = 己方有利。特徵都以「己方 vs 對方」的相對方式寫成，不依世界座標方向 → 交換席位並上下鏡射合法盤面，總分相同（測試，誤差 1e-9）。
- 終局：WIN = +1,000,000；LOSS = −1,000,000；DRAW（引擎已判定的終局）= 0。1D.1a 的「回合結束即和局」預覽另見 §10。**所有非終局總分被夾在 ±100,000**，因此任何非終局局面都不可能超過勝利或低於失敗（字典序效果，測試含極端權重 + 極端 AP 懲罰）。搜尋中 WIN 再減去深度（越早越好）。
- 所有輸出有限（非有限值 → 0；property test 檢查每個 breakdown 欄位）。
- 只讀：棋子、本陣、回合、己方手牌、對手手牌**數量**與公開棄牌。不讀對手手牌內容、牌庫順序、RNG（sandbox 的佔位資料從不被讀取）。

## 2. 特徵與 breakdown ✅

`EvaluationBreakdown = {material, damage, shield, kingSafety, enemyKingPressure, ownBaseSafety, enemyBasePressure, mobility, attackPressure, cardUtility, apEfficiency, engagement, progress, drawAdjustment, terminal, total}`（每項已乘權重；`engagement` / `progress` / `drawAdjustment` 為 1D.1a 新增，LEGACY 模型下恆為 0）。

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
| apEfficiency | 依評估模型（§1.1）：**TURN_END_1D1A** = −（回合在此結束時被放棄的 AP）；**LEGACY_1D1**（PR #5，只用於 Experiment B）= −（此計畫已花費的 AP） |
| engagement | 1D.1a：每個非主帥棋子 `(8 − 近似步數到攻擊射程)/8` 的總和，己方 − 對方（§9.2） |
| progress | 1D.1a：無進展急迫度 × 進展價值（§9） |
| drawAdjustment | 1D.1a：回合結束即確定和局時，把總分替換為和局值的差額（§10） |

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

## 1D.1a 補充

### 1.1 評估模型 `evaluationModel` ✅
- `TURN_END_1D1A`（預設）：每個計畫葉節點都被評估為「**回合在此結束**」。END_TURN、行動後隱含的回合結束、Beam 的每一層葉節點都使用**同一套**語意（one-ply 與 TACTICAL 深度 1 的分數完全相同，測試）。
- `LEGACY_1D1`：PR #5 的語意與權重，只為 paired experiment 的 Experiment B 保留；新權重項為 0。
- RANDOM 不使用評估，兩種模型下的行動與 AI 亂數流完全相同（測試）。

### 1.2 AP 機會成本（F01）✅
- PR #5 的問題：`apEfficiency = −已花費 AP`，等於**懲罰使用 AP**、**獎勵 END_TURN 不使用 AP**，造成開局與中局大量 Full-AP END_TURN。
- 1D.1a：`apEfficiency = −回合結束時剩餘的 AP`（被放棄的 AP）。花 AP 不再被懲罰；結束回合時剩下的 AP 才是成本。權重很小（0.05~0.3，🧪），所以**不是強迫使用 AP**：只要任何行動會讓局面變差超過這個小成本，END_TURN 仍然會被選（防守留守測試 B）。
- 若回合結束會觸發確定和局（§10），剩餘 AP 不再計價（遊戲已結束）。

## 9. 進展急迫度（Progress Urgency）✅ 🧪
### 9.1 急迫度
`stage = min(3, floor(noProgressTurnCount / 5))` → 0–4 / 5–9 / 10–14 / 15–19 分別為 0、1/3、2/3、1；計數取**決策當下（根節點）**的公開值。落後（根節點優勢 < −2）時乘 0.25：落後方接受和局是合理的，不被逼著送子。
`progress = urgency × (2 × 已實現的敵方 HP 損失 + 0.5 × 我方下回合對敵方非主帥的潛在損失價值 + 敵方主帥 POTENTIAL 威脅)`，再乘 `progressUrgency` 權重。所有項有界（HP 與單位數有限），且總分仍夾在 ±100,000，**永遠不會超過勝利或抵消立即敗北風險**（kingSafety 的致命懲罰 120 / 60 遠大於 progress 的量級；測試：count 18 時守本陣的步兵不離開）。
- 「進展」只採用正式定義（`hadProgressThisTurn`：實際 HP 損失）。移動、被護盾完全吸收的攻擊都不是進展（測試）。
### 9.2 位置性進展（engagement，啟發式）
每個非主帥棋子 `(8 − approxMovesToAttack)/8`：在**固定盤面**上以 BASIC profile BFS，到達「可用正式 `isTargetInAttackRange` 攻擊最近敵方棋子」的格子需要幾步（上限 8）。兵種差異來自正式攻擊射程（步兵 / 騎兵十字近戰、弓兵曼哈頓 2–3、BFS 使用各自的正式移動 profile）；主帥不計入（主帥接近敵軍不是進展，kingSafety 另計）。**這是啟發式梯度，不是已證明的路徑**，也從不提交為行動。DEFENSIVE 權重 0.1（其他 0.6~1），保持防守特性。

## 10. 和局感知的回合結束（Draw-aware terminal）✅
- 使用與引擎**同一個**函式 `drawAtTurnEnd`（`turn-manager.ts`，`completeTurn` 也改用它，行為不變）：`previewPlayerTurnEnd(state)` 依正式規則計算「此回合在此結束」後的無進展計數（有進展 → 0，否則 +1）；計數達 20 → `DRAW_NO_PROGRESS`；否則第 60 回合結束 → `DRAW_TURN_LIMIT`。只讀公開資料（無牌庫、無 RNG；測試）。
- 預覽為確定和局時：總分替換為**和局值** `−drawAversion × advantage`（`advantage` = 非主帥成本 + HP 價值 + 護盾、主帥 3×HP，己方 − 對方）；breakdown 的 `drawAdjustment` 記錄替換差額，`turnEndDraw` 記錄原因。效果：領先時和局低於繼續打（避免和局）、落後時和局高於繼續打（接受和局）、均勢時 0；永遠不與勝 / 負比較（立即勝利優先，§F04）。
- 邊界（測試）：count 18 結束不和；count 19 且本回合無進展 → END_TURN 即和局；count 19 本回合已有進展 → 不和；第 60 回合 END_TURN → `DRAW_TURN_LIMIT`，但若有立即勝利則先取勝；落後方接受和局（`DRAW_PREFERRED`），領先方以造成傷害避免和局。
- 不新增三次重複和局規則；盤面重複只在主機端診斷中統計。

### 10.1 戰術轉換與確定和局（1D.1b F09）✅
- 問題（Review F09）：轉換的葉節點值 = 回合結束評估 + 卡牌權重 × 期望效用增益。若此回合結束必然和局，總分已被替換為和局值，卻仍加上一張**永遠用不到**的新牌的效用。
- 戰術轉換不花 AP、不是進展，所以轉換**前**的回合結束預覽就是轉換**後**的預覽。修正：當 (a) 預覽為確定和局（`DRAW_NO_PROGRESS` 或 `DRAW_TURN_LIMIT`），且 (b) 剩餘 AP 小於本 Ruleset 最便宜行動的 AP（`cheapestActionCost` = min(基礎移動、基礎攻擊、所有卡牌 AP)；v1.2-baseline = 1），且轉換每回合只能一次 → 轉換後只能 END_TURN 或棄牌，對局**必然**以同一個和局結束 → 增益 = 0，轉換值 = 和局值（與 END_TURN 相同）。
- 仍有 AP 時：抽到的牌可能讓本回合產生進展、避免和局，所以保留資訊安全的期望值近似（**限制**：沒有證明是否真的存在這樣的行動；不建立完整 chance tree）。
- 本回合已有進展、或計數未到門檻時沒有確定和局，行為不變。`LEGACY_1D1` 沒有回合結束預覽，不受影響；RANDOM 不使用評估。
- 不偷看真實替換牌、不使用正式 RNG、不禁止合法轉換、不修改和局規則。測試：`tests/game/ai/conversion-draw.test.ts`（9）。

## 11. 1D.1a 權重 🧪 ⚠️
原有權重**完全不變**；只新增 TURN_END 項並改變 apEfficiency 的意義：

| 權重 | BALANCED / TACTICAL / RANDOM | AGGRESSIVE | DEFENSIVE | CAVALRY_RUSH |
|---|---:|---:|---:|---:|
| apEfficiency（每點被放棄的 AP） | 0.15 | 0.3 | 0.05 | 0.25 |
| engagement | 0.6 | 1 | 0.1 | 0.6 |
| progressUrgency | 1 | 1.5 | 0.5 | 1.2 |
| drawAversion | 1 | 1.3 | 0.6 | 1.2 |

DEFENSIVE engagement 由 0.3 降為 0.1：差異化測試中 DEFENSIVE 在 0.3 時以 20.41 vs 20.31 的極小差距改選攻擊而非堅守（風格漂移），故降低（**唯一一次**依測試調整，在固定驗證組之前）。所有權重仍是暫定值，未經平衡驗證。

## 12. 測試（`tests/game/ai/evaluation.test.ts`、`evaluation-hardening.test.ts` 等）
1D.1a：放棄 AP 的懲罰 / LEGACY 對照；開局不 Full-AP END_TURN；安全攻擊會被採用；防守留守允許 END_TURN；AP 0 只剩轉換或 END_TURN；one-ply 與 TACTICAL 深度 1 分數一致；急迫度隨計數上升且有界；count 18 不犧牲本陣；移動與完全吸收不是進展；和局邊界（18 / 19 / 19+進展 / 60 / 60+立即勝利）；落後接受、領先避免和局；預覽不讀隱藏資訊；RANDOM 不受模型影響；診斷模式不影響決策。

## 13. 測試（Phase 1D.1）
主帥價值 ≠ 0；HP / 護盾方向；相剋來自正式 Ruleset；可達格 = 正式合法移動（ZoC、直線、弓兵奇偶）；ZoC 停止與不可轉彎；本陣固定且空置風險；三種威脅分類；席位交換鏡射一致；終局支配與夾值；卡牌效用依存活兵種；信念機率範圍；真實對局的有限分數。

## 14. `TURN_END_1D3A`（Phase 1D.3a，實驗性）🧪
以 `TURN_END_1D1A` 為基礎，加上四個項；**權重為 0 時分數與 1D1A 完全相同**（真實盤面測試）。正式預設模型仍為 `TURN_END_1D1A`。

| 權重鍵 | 計算 | 用途 |
|---|---|---|
| `offenseEmphasis` | w × 0.5 × 己方進攻分（attackPressure 的己方部分） | 提高主動攻擊的相對價值 |
| `focusFire` | 每個敵方單位：n = 己方非主帥單位中「現在或一次基本移動後可攻擊它」的數量；加 min(2, max(0, n − 1))，目標是主帥時 ×2 | 協同施壓而非分散 |
| `stagnationEngagement` | engagement 項 × (1 + w × stage / 3)，stage = min(3, ⌊無進展計數 / 5⌋)；`rootAdvantage < −2` 時不放大 | 停滯時提高接近敵人的價值；落後時不逼迫送死 |
| `archerPressure` | 見 [ARCHER_PRESSURE_PROFILE.md §2](ARCHER_PRESSURE_PROFILE.md) | 弓兵射程帶、威脅與集火 |

Breakdown 新增 `offenseEmphasis`、`focusFire`、`archerPressure` 欄位（診斷用）。這些項都只讀公開盤面與己方資訊（隱私測試涵蓋）。權重值是工程校準候選，**未**經平衡驗證；結果見 [AI_CALIBRATION_REPORT.md](AI_CALIBRATION_REPORT.md)。

### 14.1 已知觀察（1D.3a case study，事實）
- baseline 的反覆移動分數只比 END_TURN 高 0.150（= apEfficiency 0.15 × 1 AP）：`apEfficiency` 會獎勵沒有位置價值的移動。1D.3a **沒有**修改它（避免改變預設 AI）；列為 1D.3b 候選問題。
