# AI Strategy Specification — Phase 1D.1 / 1D.1a

> 狀態標記：✅ 已實作且已測試；🧪 暫定參數（AI 技術參數，不是遊戲數值）；⏳ 尚未實作；⚠️ 尚未驗證的平衡假設。
> 本文件描述 AI 如何**決策**；評估函式見 `AI_EVALUATION_SPEC.md`，搜尋見 `AI_SEARCH_SPEC.md`，資訊邊界見 `AI_INTEGRATION_SPEC.md`。
> 六種策略代表**戰術風格**，不是難度，也沒有任何強弱排名的宣稱。

## 1. 模組（`src/game/ai/`）

| 檔案 | 內容 |
|---|---|
| `agent-context.ts` | Phase 1C.1 的資訊邊界（未改動 API；新增內部 `enumerateBattleActions` 給 sandbox 用） |
| `strategy.ts` | 公開決策 API：`chooseAgentAction`、`createStrategy`、`getStrategyConfig` |
| `ai-config.ts` | `StrategyId`、`StrategyConfig`、預設權重 / 卡牌偏好 / 搜尋預算（全部集中於此）、`createStrategyConfig` 驗證 |
| `agent-random.ts` | 獨立 AI 亂數串流 |
| `action-policy.ts` | 投降過濾、RANDOM 的分層抽樣 |
| `canonical-action.ts` | Exact / Semantic / Search-equivalence key |
| `deployment/deployment-strategy.ts` | 佈陣決策（三種模式） |
| `evaluation/` | `features.ts`（移動可達、威脅分類、近似距離）、`card-value.ts`、`board-evaluation.ts` |
| `search/` | `search-sandbox.ts`（觀察式 sandbox）、`belief.ts`（對手手牌近似信念）、`beam-search.ts` |
| `strategies/` | `battle-context.ts`（每次決策的環境與單步評分）、`heuristic.ts`（單步啟發式） |
| `diagnostics/decision-trace.ts` | 可選診斷資料型別 |

## 2. Strategy API ✅

```ts
interface AgentDecisionInput {
  context: AgentContext;            // 只有 {seat, observation, legalActions}
  rules: Ruleset;                   // 公開規則
  randomState: AgentRandomState;    // Host 持有的 AI 亂數狀態
  config: StrategyConfig;
}
type AgentDecisionResult =
  | { ok: true;  action: MatchAction; nextRandomState: AgentRandomState; diagnostics?: DecisionDiagnostics }
  | { ok: false; reason: 'NO_LEGAL_ACTION' | 'INVALID_CONTEXT' | 'INVALID_CONFIG'; nextRandomState: AgentRandomState };

chooseAgentAction(input): AgentDecisionResult
createStrategy(id | partialConfig): AgentStrategy   // {id, config, decide(context, rules, rs)}，凍結物件、無可變狀態
getStrategyConfig(id): StrategyConfig               // 預設設定
createStrategyConfig(input: unknown): {ok, config} | {ok:false, issues}
createAgentRandomState(agentSeed: uint32, seat): AgentRandomState
```

- 決策是 `(context, rules, randomState, config)` 的**純函式**：沒有 Strategy instance 狀態、沒有全域 RNG、不讀時鐘。
- 回傳的 action **一定是 `context.legalActions` 的元素**（測試以 exact key 檢查）；不可能回傳系統 Command（它們不在合法清單中）；沒有合法操作時回 `NO_LEGAL_ACTION`，不會自行構造行動。
- 輸入不會被修改（`deepFreeze` fixture 測試），亂數狀態以回傳值前進。
- **相容性變更**：Phase 1C 的 `AgentStrategy { chooseAction(context): MatchAction }` 介面（沒有任何實作與呼叫端）被新的 `AgentStrategy {id, config, decide}` 取代，並改由 `strategy.ts` 匯出；`AgentContext` / `createAgentContext` 不變。

### 2.1 Host 迴圈（Trusted Host）
```
權威 MatchState → createAgentContext() → AgentContext
  → chooseAgentAction() → MatchAction
  → Host: applyMatchAction()（正式驗證與結算再跑一次）
```
REVEAL 由 Host 送 `REVEAL_COMPLETE`；系統 Command（超時等）永遠由 Host 決定，AI 不碰。

## 3. 設定 `StrategyConfig` ✅ / 🧪

| 欄位 | 預設 | 說明 |
|---|---|---|
| `strategyId` | — | 六種之一；未知 id 拒絕 |
| `evaluationModel` | `TURN_END_1D1A` | 1D.1a；`LEGACY_1D1` 只供 Experiment B（`AI_EVALUATION_SPEC.md` §1.1） |
| `deployment` | `STRATEGY_DEFAULT` | 見 §6 |
| `weights` | 依策略（§7） | 可部分覆寫；每項 0~100 |
| `cardPreference` | 依策略 | 每張卡的效用倍率 0~10 |
| `search` | beam 8 / depth 3 / nodes 256 / candidates 2,048 / generated 8,192 / dry-runs 8,192 | 上限：64 / 6 / 4,096 / 65,536 / 262,144 / 262,144（防止無限制搜尋；1D.1a 新增兩個生成預算） |
| `randomSampling` | `HIERARCHICAL` | RANDOM 專用；`UNIFORM_ACTIONS` 只作研究對照 |
| `tieBreak` | `RANDOM` | 完全同分時：AI 串流抽一個；`FIRST` = 合法順序 |
| `allowSurrender` | `false` | 只給專門測試投降的策略；**不得用於平衡樣本** |
| `diagnostics` | `OFF` | `SUMMARY` / `DETAILED` |

未知欄位、超出範圍的數值、未知預設陣型、非法組成格式 → `ok: false` 並列出問題。

**1D.1a 嚴格驗證（F06）**：每一層巢狀物件都拒絕未知的**自有**鍵（`weights.materail`、`search.beamWidht`、`deployment.extra`、組成多出 `KING`…）；只接受 plain object（非 plain / 自訂原型的輸入整體拒絕，繼承鍵從不讀取；JSON 的 `"__proto__"` 自有鍵 → 未知鍵拒絕）；`null` 永遠不是值（省略 = 預設，`null` = 錯誤）；NaN / ±Infinity 拒絕；卡牌偏好的鍵必須是正式卡牌 id（拼錯即拒絕）；組成鍵必須恰好是 INFANTRY / ARCHER / CAVALRY。輸出與所有預設表（`DEFAULT_WEIGHTS`、`DEFAULT_CARD_PREFERENCE`、預算）都 deep-freeze。依 Ruleset 的檢查（預設陣型 / 組成是否合法、是否超出單位上限與預算）在 `validateStrategyConfigForRules(config, rules)`。

## 4. AI 亂數 ✅
- `createAgentRandomState(agentSeed, seat)`：`fmix32(fmix32(agentSeed ⊕ AGENT_SALT) ⊕ SEAT_SALT[seat])` 作為 mulberry32 狀態。**agentSeed 由 Host 提供**，不得是 match seed 或牌庫 RNG 狀態；兩席 salt 不同 → 獨立串流；Host 為每場給不同 agentSeed → 每場獨立且可重現（例如 1D.2 由實驗 seed + 場次衍生）。
- 決策只回傳新的狀態；原狀態不變；從不推進 Engine RNG（決策根本拿不到 Engine 狀態）。
- **消耗順序（固定，測試鎖定）**：
  1. 佈陣 `STRATEGY_DEFAULT` 需要在多個候選預設陣型中選擇時：1 次。
  2. RANDOM 戰鬥（HIERARCHICAL）：行動族 → 卡牌 instance（只在 PLAY_CARD）→ 模式 → 具體宣告，依序各 1 次；其他族只有 2 次（族、具體）。UNIFORM_ACTIONS：1 次。RANDOM 棄牌：1 次（均勻）。
  3. 啟發式策略：只有在最高分**完全相同**且 `tieBreak = RANDOM` 時 1 次。
  4. TACTICAL：0 次（同分以合法順序決定）。搜尋與 sandbox 本身從不抽亂數。
- 同分判定只依數值與合法行動順序（陣列索引），不依物件鍵順序或 Set 迭代。

## 5. Action Policy ✅
- `SURRENDER` 仍是 Engine 的合法玩家行動；AI policy 預設把它從候選中移除（`allowSurrender=false`）。等待中的一方只有 SURRENDER 合法 → `NO_LEGAL_ACTION`（Host 不需替它做任何事）。
- 不利用超時：AI 永遠回傳合法行動，Host 不需要送 TIMEOUT。
- 不在 FINISHED 後操作：FINISHED / REVEAL 沒有合法行動 → `NO_LEGAL_ACTION`。
- 不會無限操作：每個戰鬥行動都消耗 AP，0 AP 的戰術轉換每回合 1 次，所以每回合決策數有上限；佈陣計畫有限（§6）。
- **RANDOM 抽樣層級**：族 → 卡牌 instance → 模式 → 具體宣告。具有數百種宣告的多棋子移動卡不會比 END_TURN 多數百倍的機率（測試：同一盤面 200 個 seed 中 HIERARCHICAL 選 END_TURN 的次數高於 UNIFORM_ACTIONS）。END_TURN 是一個族：有 F 個族時每次決策選中機率 1/F。

## 6. 佈陣策略 ✅

| 模式 | 用途 | 步驟（有限） |
|---|---|---|
| `FIXED_PRESET` | 回歸測試、固定陣容對照、1D.3 控制實驗 | APPLY → LOCK（2 步） |
| `FIXED_COMPOSITION` | 八種實驗陣容、兵種組成比較、自訂 Ruleset | [盤面有目標以外的棋子時 CLEAR 一次] → 依建立順序 PLACE 每個缺少的棋子 → LOCK（≤ 9 步）。位置由 `placementsForComposition` 產生：**與正式自動補足完全相同的放置規則**（主帥後排中央、步兵靠主帥、弓兵依顏色、騎兵兩翼） |
| `STRATEGY_DEFAULT` | 單人遊戲、AI 對戰、風格展示 | APPLY 風格預設陣型 → LOCK（2 步）；風格陣型在此 Ruleset 都不合法時 → AUTO_COMPLETE → LOCK |

風格預設（AI 設定，**不是**遊戲限制）：RANDOM = 隨機合法預設陣型；AGGRESSIVE = 均衡陣或突擊陣（AI 串流選一）；DEFENSIVE = 鐵壁陣；CAVALRY_RUSH = 突擊陣；BALANCED = 均衡陣；TACTICAL = 依公開 Ruleset 對每個合法預設陣型計算靜態分數（使用點數 + 1.5 × 兵種多樣性 + 主帥相鄰守衛數 ≤ 3）取最高。

- Host 指定（`FIXED_*`）永遠優先，任何策略都不得覆寫（測試：六種策略 × 六種極端組成）。指定陣容在目前 Ruleset 不合法 → `INVALID_CONFIG`，**不默默改成別的陣容**。
- **1D.1a 嚴格契約（F02）**：`FIXED_PRESET` / `FIXED_COMPOSITION` **沒有任何 fallback**。下一個必要步驟（APPLY / CLEAR / PLACE / LOCK）不在合法集合中 → `DEPLOYMENT_TARGET_UNREACHABLE`（決策失敗，Host 必須處理），絕不改用 AUTO_COMPLETE、其他預設陣型或提早 LOCK；LOCK 只在盤面與目標**完全相同**（兵種 + 格子）時發出。只有 `STRATEGY_DEFAULT` 允許 fallback。測試：`strict-deployment.test.ts`（缺 PLACE / APPLY、部分可達、超出單位容量、AUTO_COMPLETE 可用時也不使用、外來盤面只 CLEAR 一次）。
- **Host 陣型驗證**：實驗 Host 在 REVEAL（雙方鎖定、戰鬥開始前）以 `verifyFormation` 比對亮出的陣容與 FIXED_* 期望（組成、主帥數、成本、逐格位置）。不符 → 對局狀態 `EXPERIMENT_CONFIGURATION_MISMATCH`，**不計入勝 / 負 / 和**，保留 seed、設定與實際陣容供重現。這是 trusted-host 的實驗工具（`src/game/experiment/`），不是公開 API。
- 不讀對手：佈陣 view 沒有對手棋子；對手鎖定狀態不被使用（測試：三種不同敵方秘密陣型 → 完全相同的佈陣行動序列）。不會在亮陣後重新配置（REVEAL 沒有行動）。
- 終止性：目標陣型每次由（設定、Ruleset、己方棋子）重新計算；CLEAR 只在盤面不是目標子集時發出，之後盤面為空（子集），所以不可能「套用 → 清空 → 套用」循環。不需要策略記憶。

## 7. 六種策略 ✅ / ⚠️

共同點：除 RANDOM 外都先找**立即勝利**。1D.1a（F04）起改為獨立於啟發式預算的保證偵測：在搜尋之前檢查**全部**根合法行動，以正式 resolver 確認，取合法順序第一個（`AI_SEARCH_SPEC.md` §3.2）；即使 `maxEvaluatedCandidates = 1` 也不會漏掉。

**END_TURN 原因（1D.1a，只記錄實際的決策路徑，不事後虛構）**：`AP_EXHAUSTED`（AP 0 且選 END_TURN）、`ONLY_END_TURN`（唯一候選）、`RANDOM_POLICY`、`DRAW_PREFERRED`（END_TURN 的預覽為確定和局且它是最高分）、`SEARCH_BUDGET_EXHAUSTED`、`SANDBOX_UNAVAILABLE`、`POLICY_FALLBACK`，其餘一律 `END_TURN_HIGHEST_SCORE`（END_TURN 就是評估最高的選項），並記錄與次佳候選的分差 `endTurnMargin`。

| 策略 | 決策方式 | 主要目標 | 權重重點（🧪） | 搜尋深度 | Fallback |
|---|---|---|---|---|---|
| RANDOM | 分層均勻抽樣；棄牌均勻 | 合法、可靠的基準對手 | 不使用 | 0 | — |
| AGGRESSIVE | 單步啟發式 | 擊殺、傷害、斬首壓力 | material 1.2、damage 1.5、enemyKingPressure 1.5、attackPressure 0.9；kingSafety 0.6；攻擊卡偏好 1.3~1.5 | 1 | 主帥 / 本陣的立即危險仍有大負分 → 會防守 |
| DEFENSIVE | 單步啟發式 | 主帥、本陣、護盾、阻擊 | kingSafety 1.8、ownBaseSafety 1.8、shield 1.2；1D.1a：放棄 AP 成本 0.05、engagement 0.1、urgency 0.5（最低）；FORTIFY 偏好 1.6 | 1 | — |
| CAVALRY_RUSH | 單步啟發式 | 敵方本陣壓力、騎兵通道 | enemyBasePressure 2.0、mobility 0.1；GALLOP / CAVALRY_CHARGE 偏好 1.6 | 1 | **沒有騎兵時**：改用 BALANCED 權重與卡牌偏好，診斷 reason 標記 `NO_CAVALRY_FALLBACK_BALANCED`；不拒絕對局、不重組軍、不會反覆嘗試騎兵卡（測試） |
| BALANCED | 單步啟發式（全部特徵） | 1D.3 主要控制實驗候選 | §AI_EVALUATION_SPEC §8 | 1 | — |
| TACTICAL | 己方回合 Beam Search | 多步組合 | 同 BALANCED | ≤ 3 決策 | Beam 沒有結果 → 單步啟發式；預算耗盡 → 目前最佳 |

- **棄牌（DISCARD）**：RANDOM 均勻；其他策略選「保留牌的手牌效用最大」的組合（效用依存活兵種 + 策略卡牌偏好，不是只看 definition id）；TACTICAL 另外加分保留至少一張攻擊類與一張移動類（下回合組合）。
- **戰術轉換**：分數 = 目前盤面評估 + cardUtility 權重 ×（己方未見牌多重集合的**期望**效用 − 來源卡效用）。不模擬抽牌、不讀牌庫順序、不預演 RNG；Host 執行後真實抽到的牌會出現在下一個 context。

## 8. 差異化的證據（測試 `tests/game/ai/strategies.test.ts` §37）
- 攻防取捨盤面：AGGRESSIVE 使用破軍攻擊，DEFENSIVE 用堅守陣地通用效果替主帥加護盾。
- 本陣壓力 vs 物質：同一組候選中，CAVALRY_RUSH 對「疾行逼近本陣」相對於「擊殺」的偏好差值大於 BALANCED。
- 多步組合：TACTICAL 先把擋路的步兵移開、再以調兵讓騎兵攻陷本陣；單步策略選擇不同的行動。
- 主帥 / 本陣有必然危險時，所有策略都允許優先防守（H 情境：DEFENSIVE 與 BALANCED 都讓步兵進駐空置本陣）。
- RANDOM：20 個 seed 產生 > 5 種不同的合法選擇；同 seed 完全重現。
- 三個固定開局盤面上，六種策略至少有 3 種不同的決策簽章。

## 9. 難度（只保留接口）⏳
策略風格與難度是兩個獨立概念。未來可用既有設定組成難度（Easy = RANDOM 或高隨機性；Normal = BALANCED；Hard = 較高預算的 TACTICAL），但**本階段沒有**難度系統、配對、動態難度、AI Rating / Elo、排位或個人化 AI；也**不宣稱** TACTICAL 一定比其他策略強。

## 10. 已知限制
- 權重是初始暫定值，沒有調參；不得用正式平衡實驗反覆調權重後在同一樣本上宣稱驗證（未來需區分調參樣本與驗證樣本）。
- 不搜尋對手回合；對手威脅以分類與近似信念評估（`AI_EVALUATION_SPEC.md` §4）。
- BALANCE_SIMULATION_SPEC 列出的 Archer Pressure AI 不在本階段範圍（DECISION_LOG T-1D1-9）。
- Smoke 對局中萬箭齊發多半被拿去戰術轉換（全部 96 場只有 8 次專屬效果）：這是目前權重的行為觀察，不是平衡結論。1D.1a 的逐卡診斷見 `AI_DRAW_DIAGNOSTICS.md` §5。
- **Archer Pressure**（1D.1a 只分析、不實作）：見 `AI_DRAW_DIAGNOSTICS.md` §6。

## 11. Phase 1D.3a — 校準 profile 與 policy 版本
- `AI_POLICY_VERSION` = `1D.3a`。六種正式策略的權重、行為與 1D.1b **逐場相同**（新權重鍵在 `DEFAULT_WEIGHTS` 中全部為 0；Pilot C 72 / 72 場重跑一致）。版本號改變只因為 StrategyConfig 的形狀（新評估模型 `TURN_END_1D3A`、四個新權重鍵）進入 manifest identity。
- `src/game/ai/calibration-profiles.ts`：`BASELINE_1D1B`（= BALANCED）、`CANDIDATE_A` / `B` / `C`、`ARCHER_PRESSURE`。全部是 BALANCED + `TURN_END_1D3A` + 權重 / 卡牌偏好覆寫，**沒有新的 strategyId**，也不在 UI 或正式預設中使用。
- 正式預設仍為 BASELINE_1D1B；選擇過程與結果：[AI_CALIBRATION_REPORT.md](AI_CALIBRATION_REPORT.md)。弓兵 profile：[ARCHER_PRESSURE_PROFILE.md](ARCHER_PRESSURE_PROFILE.md)（取代 §10 的「Archer Pressure 不在範圍」）。
- 安全性（`tests/game/ai/calibration.test.ts`）：所有候選在 8 個安全情境（立即勝利、不送主帥、不放空本陣、落後不求和等）與 BALANCED 同樣正確；決定性；隱藏資訊交換不改變行動。
