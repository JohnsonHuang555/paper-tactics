# 決策紀錄（DECISION_LOG）

狀態：✅ 已確認 · 🟡 MVP Baseline（暫定，待模擬驗證）· 🧪 對照 / 實驗參數 · ❓ 待決策
正式開發規格 = Ruleset `v1.2-baseline`。

## 1. Phase 0.1 產品決策（2026-12-04，已確認）

| ID | 決策 | 原推薦（PR #1） | 落實位置 |
|---|---|---|---|
| Q1 | ✅ 先手第一回合正常抽 2 張 | 同 | GAME_RULES §5.1 |
| Q2 | ✅ 夾擊第一擊擊殺目標 → 取消第二擊，不消耗第二枚棋子的攻擊次數 | 同 | GAME_RULES E01、CARD_CATALOG |
| Q3 | ✅ 鐵騎衝鋒一次宣告完整行動；必須有合法目標，攻陷本陣除外 | 同 | GAME_RULES E03/E04、CARD_CATALOG |
| Q4 | ✅ 和局進展只計實際 HP 損失或擊殺（`hpOnly`） | 原推薦 hit（**未採用**） | GAME_RULES §7.4 |
| Q5 | ✅ 主帥 HP 4（HP 3 保留為對照，HP 5 只作敏感度） | 同 | GAME_RULES §2 |
| Q6 | ✅ 夾擊、萬箭齊發 1 AP | 同 | CARD_CATALOG |
| Q7 | ✅ 萬箭齊發 / 鐵騎衝鋒通用效果 → 戰術轉換，每回合共用 1 次 | 原推薦無次數上限（已加上限） | GAME_RULES §6.4 |
| Q8 | ✅ 轉陣 3 張 | 同 | CARD_CATALOG |
| Q9 | ✅ 接受騎兵快速攻陷本陣的理論可能，以模擬驗證 | 同 | BALANCE_SIMULATION_SPEC Experiment C/G |
| Q10 | ✅ 弓兵可攻擊斜角相鄰格 | 同 | GAME_RULES §4 |
| Q11 | ✅ 舊 `paper-warfare` repo 保留參考，不修改、不封存 | 原推薦封存（**未採用**） | — |
| Q12 | ✅ 補充 v1.0 原始移動規則 | — | GAME_RULES §10、rulesets.py |
| Q13 | ✅ 調兵 3 張 | 同 | CARD_CATALOG |
| Q14 | ✅ 連續 3 次己方回合 AFK Timeout 判負 | 同 | GAME_RULES §7.3 |
| Q15 | ✅ TypeScript Engine + Next.js + Supabase | 同 | TECHNICAL_SPEC |

## 1.1 Phase 1B.1 產品決策（2026-12-04，已確認）

PR #3 提出的四項規則釐清，經 Phase 1B.1 審查確認採用。未改變任何數值或核心玩法。

| ID | 決策 | 落實位置 |
|---|---|---|
| Q16 | ✅ 堅守陣地通用效果只能指定**己方存活**棋子（含主帥）；不得對敵方棋子授予護盾 | CARD_CATALOG 堅守陣地、CARD_ENGINE_IMPLEMENTATION §5.1 |
| Q17 | ✅ 鐵騎衝鋒移動終點直接攻陷敵方本陣：`targetId` 必須為 `null`、不執行攻擊、立即獲勝、正常消耗卡牌與 1 AP | CARD_CATALOG 鐵騎衝鋒、CARD_ENGINE_IMPLEMENTATION §5.1 |
| Q18 | ✅ ACTION 與 DISCARD 共用原本的 30 秒回合期限：進入 DISCARD 不延長、不另開棄牌倒數；超時自動棄最早取得的牌。End Turn 時剩餘 AP 立即放棄，DISCARD 中 AP 恆為 0 | GAME_RULES §5.2、§5.3、TURN_ENGINE_IMPLEMENTATION §2–3 |
| Q19 | ✅ BATTLE 階段任一方合法參與者可隨時投降（己方 / 對手回合、ACTION / DISCARD）；FINISHED 後不可再投降 | GAME_RULES §7.3、TURN_ENGINE_IMPLEMENTATION §6 |

資訊公開政策（依既有 GAME_RULES §6.3 / §6.4，非新決策，Phase 1B.1 只是落實到事件投影）：
- 棄牌堆內容公開 → 手牌上限棄牌（主動或超時）對手可得知**卡種**與張數，但不取得 CardInstance ID。
- 戰術轉換來源卡進入公開棄牌堆 → 對手可得知來源**卡種**；替換抽到的牌只對持有者公開。

## 2. 已確認的核心規則 ✅
| ID | 規則 |
|---|---|
| D-001 | 7×7 棋盤、雙方各兩排佈陣、無地形 |
| D-002 | 四兵種：王、步、弓、馬；不新增 |
| D-003 | 差異化移動：王八方向 1、步十字 1、弓斜向 1、馬十字直線（卡牌 ≤3、疾行 ≤4） |
| D-004 | 攻擊：王 Chebyshev 1、步/馬十字相鄰、弓 Manhattan 2~3 無視阻擋（含斜角相鄰） |
| D-005 | 相剋 弓>步>馬>弓 +1；王不參與；無隨機傷害 |
| D-006 | 20 點、各兵種 ≤4、全軍 ≤7（含王） |
| D-007 | 60 秒秘密佈陣；超時自動補足（決定性，5 層 tie-break） |
| D-008 | 斬首 / 攻陷本陣即勝；本陣固定 |
| D-009 | 30 張、10 種、雙方相同牌組；無稀有度、升級、自訂 |
| D-010 | 純 TS 決定性 Engine；Server-authoritative |
| D-011 | 遊戲 AI 不使用 LLM，不得取得隱藏資訊 |
| D-012 | 無 Pay to Win、無永久成長 |
| D-013 | 戰術轉換（§6.4）為通用效果，不是新卡牌種類 |
| D-014 | Turn Timeout 與 AFK Timeout 區分（GAME_RULES §7.3） |
| D-015 | 伺服器 / 資料庫時間為唯一權威；`serverTime ≥ deadline` 即超時 |

## 3. MVP Baseline 數值 🟡（v1.2-baseline）
| 參數 | 值 | 對應實驗 |
|---|---|---|
| 王 / 步 / 弓 / 馬 HP | 4 / 4 / 2 / 3 | A |
| 成本 | 0 / 3 / 3 / 4，預算 20 | 成本方案（階段 2） |
| 初始手牌 / 抽牌 / AP / 上限 | 4 / 2 / 2 / 6 | — |
| 先手 T1 | AP 1、抽 2 | 先手補償（階段 2） |
| 牌組 | 破軍 6、重擊 2、夾擊 2、調兵 3、行軍 3、疾行 3、轉陣 3、萬箭 3、衝鋒 2、堅守 3 | B、E |
| 卡牌 AP | 重擊 2，其餘 1；戰術轉換 0 | B、C、D |
| 戰術轉換 | 每回合 1 次 | D |
| 和局 | hpOnly、20 無進展、60 回合 | G |
| 回合時間 / 佈陣時間 | 30 秒 / 60 秒 | G |
| AFK | 連續 3 次 AFK Timeout | 真人測試 |

## 4. 對照組 🧪
| Ruleset | 用途 |
|---|---|
| `v1.0-original` | 移動規則對照（Experiment F）：全兵種十字 1；馬卡牌 ≤3 可轉彎 |
| `v1.1-original` | 原始卡牌數值對照：王 HP 3、夾擊/萬箭 2 AP、通用 = 普通攻擊、調兵 4、轉陣 2、無戰術轉換 |

## 5. PR #1 推薦方案的最終處置
| 推薦 | 處置 |
|---|---|
| R-01 主帥 HP 4 | 採用（Q5） |
| R-02 夾擊 1 AP | 採用（Q6） |
| R-03 萬箭齊發 1 AP | 採用（Q6） |
| R-04 通用效果 → 棄 1 抽 1 | 採用並加上「每回合共用 1 次」（Q7） |
| R-05 轉陣 3 / 調兵 3 | 採用（Q8、Q13） |
| R-06 自動補足 tie-break | 採用 |
| R-07 和局計入護盾吸收的命中 | **不採用**，改為 hpOnly（Q4） |

## 5.1 Phase 1C 技術決策（2026-12-05）

| ID | 決策 | 原因 | 替代方案（未採用） |
|---|---|---|---|
| T-1C-1 | 外層 `MatchState` discriminated union 包住 Phase 1B 的 `GameState`；BATTLE 後版本只由 `battle.stateVersion` 擁有並延續 | DEPLOYMENT 不需偽造牌庫 / 本陣 / 先手；不破壞 1A / 1B API；只有一份權威棋盤 | 把佈陣欄位加進 `GameState`（需要假值）；兩份版本（可能不一致） |
| T-1C-2 | Unit id = `u{seat}-` + 鍵控雙射 `fmix32(fmix32(counter⊕k1)⊕k2)`；各席獨立計數器；移除後重放產生新 id | 不重用、不需儲存歷史、不洩漏對手編輯次數、不是連續序號 | 全域序號（洩漏編輯次數）；儲存所有已發 id 的隨機 id（狀態無上限成長） |
| T-1C-3 | 先手用獨立 salt 串流 `deriveFirstSeat(seed)`；`ENGINE_RANDOM_VERSION` 維持 2 | 不消耗牌庫 / 卡牌 ID 串流；既有輸出完全不變；尚無正式 Replay | 從牌庫串流取值（改變牌序）；升版為 3 |
| T-1C-4 | `DeploymentView` 不含版本；亮陣後公開 `publicVersion = 版本 − revealVersion` | 權威版本會反映雙方秘密編輯次數 | 直接公開 `stateVersion` |
| T-1C-5 | 鐵壁陣 / 突擊陣 / 箭雨陣的固定配置表（DEPLOYMENT_ENGINE_IMPLEMENTATION §5） | 正式文件只有兵種數量；同名陣型必須每次相同 | 用自動補足演算法即時產生（與均衡陣正式配置風格不一致） |
| T-1C-6 | `projectPlayerState(state, rules, viewer)` 多一個 `rules` 參數 | 自己的已用 / 剩餘軍備需要 ruleset 成本 | 在 View 中硬編碼成本 |
| T-1C-7 | AFK / DRAW 終局必須 AP = 0；AFK 不得有玩家行動；AFK 計數 ≤ 已完成己方回合數（1B.1 P2-A） | 只有 TURN_END 會產生這些結果 | — |
| T-1C-8 | canonical card action 去重延到 Phase 1D；Replay 保留原始被接受的宣告（1B.1 P2-B） | 不改變提前勝利規則、不重構查詢 | — |

## 5.2 Phase 1C.1 技術決策與 MVP 建議政策（2026-12-05）
> 以下「政策」是**目前建議的 MVP 政策**，不是永久確認的規則；標註的時間點前可以重新決定。

| ID | 決策 / 政策 | 原因 | 何時可能重新決定 |
|---|---|---|---|
| T-1C1-1 | `createAgentContext` 回傳 `{ok, context} \| {ok:false, error}`；無效 seat → `INVALID_SEAT`；無效狀態 → `INVALID_STATE` | 明確的失敗結果，不丟例外、不夾帶 spectator 資料 | — |
| T-1C1-2 | AI 查詢只驗證一次狀態，之後用不公開的 `*InContext` 查詢與共用 `check*` 資格檢查；不新增任何公開 skip-validation API | F01 效能，同時保證只有一套規則 | — |
| T-1C1-3 | 預設陣型維持 Phase 1C 的 3 個新固定配置（鐵壁陣 / 突擊陣 / 箭雨陣），由 Phase 1D AI 模擬驗證 | 正式文件只有數量；需要資料才能調整 | Phase 1D 模擬後 |
| T-1C1-4 | DEPLOYMENT / REVEAL 不提供 SURRENDER（`INVALID_PHASE`）；未來的取消 / 離開機制（是否判負、是否懲罰、是否影響積分）未定 | Q19 只定義 BATTLE | Phase 5 / Ranked |
| T-1C1-5 | 超時可見性：只公開「已鎖定」；FINISHED 不公開未使用手牌、牌庫順序、seed、RNG、佈陣編輯歷史 | 最小揭露 | 公開 Replay 功能前 |
| T-1C1-6 | Replay 預設限制 10,000 筆 / 5 MiB（可設定，暫定技術值） | 未信任輸入的資源上限；實測完整對局 ≈ 220 筆 / 30 KB | Phase 5 |
| T-1C1-7 | DEPLOYMENT 不變式 `r₀ + r₁ = stateVersion`、每席 `revision ≤ stateVersion` | 每個成功佈陣 Action 恰好一席一次編輯 | — |
| T-1C1-8 | Canonical card action 延到 Phase 1D；本階段不做 Beam Search / AI Engine | 範圍控制 | Phase 1D |
| T-1C1-9 | `ENGINE_RANDOM_VERSION = 2`、`ENGINE_VERSION = 'phase-1c'` 不變 | 沒有任何被接受 Action 或結算結果改變 | — |

O-1C-2 / O-1C-3 / O-1C-4 的目前處置見 T-1C1-4 / T-1C1-5（仍為待決策，非 Blocking）。

## 5.3 Phase 1D.1 技術決策（2026-12-05）
> 「暫定」= AI 技術參數或建議政策，不是遊戲規則；不得以 smoke 結果修改正式數值。

| ID | 決策 | 原因 | 何時可能重新決定 |
|---|---|---|---|
| T-1D1-1 | `checkPreset` 驗證整張預設陣型（目前 Ruleset），resolver 與 AI 查詢共用 | P2-01：實驗 Ruleset 會讓固定表失效 | — |
| T-1D1-2 | 實驗用陣型適配政策：固定均衡陣在目前 Ruleset 不合法時，空白自動補足改走一般演算法（`usedPreset=false`）；baseline 不變 | 讓實驗 Ruleset 的超時 / 自動補足仍能進入戰鬥，又不改正式行為 | 1D.3 若需要不同的實驗陣型模板 |
| T-1D1-3 | `recordStep` 加筆數上限；位元組上限以「matchId ≤ 256 + 嚴格輸入」的最壞估計保證，不每步序列化；O(n²) 複製留給 1D.2 統一處理 | P2-02，低風險 | 1D.2 |
| T-1D1-4 | AI 決策 API = `chooseAgentAction({context, rules, randomState, config})`；舊 `AgentStrategy.chooseAction` 介面（無實作）取代 | 亂數、設定、診斷、失敗結果都要明確 | — |
| T-1D1-5 | AI 亂數由 Host 提供的 agent seed + 席位 salt 衍生，與 Engine RNG 完全分離 | 資訊邊界、可重現 | Phase 5（若需要 CSPRNG） |
| T-1D1-6 | 觀察式 sandbox（Approach A）；只模擬確定性己方行動；轉換 / 回合結束是葉節點 | 不破壞資訊邊界即可做己方回合多步搜尋 | 需要對手回合搜尋時（決定化取樣須補齊測試） |
| T-1D1-7 | 搜尋預算 beam 8 / depth 3 / nodes 256 / candidates 2,048（暫定）；以計數停止，不以時間 | 決定性 | 1D.2 效能量測後 |
| T-1D1-8 | 初始評估權重與卡牌偏好（AI_EVALUATION_SPEC §8，暫定）；BALANCED 為 1D.3 主要控制實驗候選 | 風格差異，非強度宣稱 | 1D.3（調參 / 驗證樣本分離） |
| T-1D1-9 | BALANCE_SIMULATION_SPEC 的 Archer Pressure AI 不在 1D.1 範圍（指令只要求六種） | 範圍控制；**非 Blocking** | 1D.2 / 1D.3 若需要 |
| T-1D1-10 | `BattleView.turn` 新增公開 `hadProgressThisTurn` / `hadPlayerActionThisTurn` | sandbox 需要重建合法盤面；兩者都是公開事實 | — |
| T-1D1-11 | Smoke 安全上限 2,000 次操作；超過 = `ENGINE_OR_AGENT_FAILURE`，不算和局 | 指令 §35 | — |

## 5.4 Phase 1D.1a 技術決策（2026-12-05）
> 「暫定」= AI 技術參數，不是遊戲規則。沒有任何規則 / 數值變更。

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D1a-1 | 新評估模型 `TURN_END_1D1A`：每個計畫葉節點 = 「回合在此結束」；`apEfficiency` 改為懲罰**被放棄的 AP**。PR #5 語意保留為 `LEGACY_1D1`（只供 Experiment B） | PR #5 懲罰花費 AP = 獎勵不行動（F01）；同一語意用於 one-ply / Beam / END_TURN | 1D.3 |
| T-1D1a-2 | 進展急迫度：計數分 4 段（0–4 / 5–9 / 10–14 / 15–19），落後時 ×0.25，有界且被夾值 | 接近無進展和局時提高「實際造成傷害」的價值，但不強迫送子 | 1D.3 |
| T-1D1a-3 | 和局感知：回合結束預覽使用 Engine 同一個 `drawAtTurnEnd`；確定和局的值 = `−drawAversion × advantage`（領先避免、落後接受） | 不另寫規則副本；勝 > 和；不新增重複局面規則 | 1D.3 |
| T-1D1a-4 | engagement（位置性進展）= BFS 到正式攻擊射程的近似步數；DEFENSIVE 權重 0.1（0.3 時在差異化測試中以 0.1 分差改選攻擊） | 唯一一次依測試調整，在固定驗證組之前 | 1D.3 |
| T-1D1a-5 | FIXED_* 佈陣嚴格、無 fallback（`DEPLOYMENT_TARGET_UNREACHABLE`）；Host 在 REVEAL 驗證；不符 = `EXPERIMENT_CONFIGURATION_MISMATCH`，不是勝負和 | 控制實驗的有效性（F02） | — |
| T-1D1a-6 | 生成預算 `maxGeneratedCandidates` / `maxCardDryRuns`（預設 8,192，上限 262,144）；展開前檢查；根節點永遠用完整合法清單 | 1D.2 大量模擬時工作量有上界（F03） | 1D.2 效能量測 |
| T-1D1a-7 | 立即勝利偵測獨立於啟發式預算：健全預篩（目標 = 敵方主帥 / 終點 = 敵方本陣）+ 正式 resolver 確認；RANDOM 不偵測 | 保證不因預算截斷錯過勝利（F04） | — |
| T-1D1a-8 | `provenSemanticMergeCount` 恆為 0（決策流程不做已證明的語意合併）；`approximateSearchMergeCount` 另報 | 不誇大去重的正確性（F05） | 需要語意合併時 |
| T-1D1a-9 | AgentContext 採 Option A（trusted typed context + 輕量防護）；Worker 邊界在 Phase 3/4 重新建立或完整驗證 | F07 | Phase 3/4 |
| T-1D1a-10 | 實驗 manifest：IN（調參組，PR #5 原 96 場 seed）與 OOS（固定驗證組，seed 在看到 C 結果前固定）；只在 IN 上看結果，OOS 不調參 | 避免在驗證組上過度擬合 | 1D.3 沿用 |
| T-1D1a-11 | END_TURN 原因只記錄實際決策路徑；其餘一律 `END_TURN_HIGHEST_SCORE` + 分差，不事後推測 | 不虛構原因 | — |
| T-1D1a-12 | Archer Pressure 只分析、不實作（`AI_DRAW_DIAGNOSTICS.md` §6） | 範圍控制 | 1D.3 |

## 5.5 Phase 1D.1b 技術決策（2026-12-05）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D1b-1 | 所有搜尋預算改為「先取得額度才做工作」（`tryConsume*`）；計數器不可能超過上限，不做事後截斷 | Review F08：1D.1a 只在整批生成前檢查 | — |
| T-1D1b-2 | 卡牌候選原子消耗 generated + dry-run，檢查順序 generated → dry-run；任一不足 → 不消耗、不呼叫 resolver、產生器結束 | 一次卡牌列舉不得超額；耗盡原因可重現 | — |
| T-1D1b-3 | 耗盡原因 = 第一次真的有工作被拒；剛好用完不算耗盡。任何耗盡後 Beam 不再展開；dry-run 不足不阻擋只需生成額度的工作（基礎行動、轉換） | 區分「用完」與「截斷」 | — |
| T-1D1b-4 | 幾何查詢（executable moves / attacks、卡牌參數候選）不計入預算；預算計的是輸出的搜尋候選與 resolver dry-run | 小幅修正；限制幾何查詢列為後續效能最佳化 | 1D.2 效能量測 |
| T-1D1b-5 | F09：確定和局且 AP < 最便宜行動 → 轉換不加卡牌效用；仍有 AP 時保留期望值近似 | 已證明的死路才改；不建 chance tree | 1D.3 |
| T-1D1b-6 | `AI_POLICY_VERSION = '1D.1b'`；Ruleset、ENGINE_RANDOM_VERSION、ENGINE_VERSION 不變；歷史實驗保留各自的 policy 與 commit | F08 / F09 可能改變決策 | — |
| T-1D1b-7 | F10 manifest 去重延至 1D.2（要求寫入 BALANCE_SIMULATION_SPEC）；歷史 manifest 與結果不重產 | 保持 baseline 可比較 | 1D.2 |

## 5.6 Phase 1D.2 技術決策（2026-12-05）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D2-1 | 正式 Host 迴圈 `runHeadlessMatch`（`src/game/simulator/`，純 TS）；單執行緒與 worker 都呼叫同一個 `runManifestCase` | 不可能因模式不同而走不同的戰鬥流程 | — |
| T-1D2-2 | Node 專屬功能只在 `scripts/simulator/`；以 `tsx` 執行 TS（固定版本 dev dependency），`@types/node` 只供 scripts 的 tsconfig | Engine 保持可在瀏覽器 / Web Worker 重用；repo 原本沒有 TS 執行器，Node 內建 type stripping 不支援本專案的無副檔名 import 與參數屬性 | Phase 3/4 |
| T-1D2-3 | 純 TS SHA-256（`hash.ts`）作為 config / manifest / ruleset / input key / digest 與實驗 seed 的雜湊 | 跨平台、無 Node crypto；與 Node `crypto` 對照測試 | — |
| T-1D2-4 | 先手以**合法 seed 選擇**達成：拒絕取樣直到 `deriveFirstSeat(seed)` 等於目標，不覆寫 Engine 規則 | 先手分布與正式規則完全一致；沒有實驗專用 API | — |
| T-1D2-5 | 非鏡像 cell 每 4 個 replicate 依序涵蓋 A seat 0/1 × 先/後手；鏡像只交替先手、不產生交換副本；`matchesPerCell` 必須是 4 的倍數 | 席位與先手完全平衡；鏡像不重複 | 1D.3 |
| T-1D2-6 | 每個 case 獨立 seed（同一 ruleset 內為獨立樣本）；ruleset 不屬於 seed slot → 變體共用 seed（CRN，`pairId`），報表逐 ruleset 分開、不合併 | BALANCE_SIMULATION_SPEC §2.2；避免把配對樣本當獨立 | 1D.3 配對分析 |
| T-1D2-7 | canonical input key 不含 case id / match id / worker / diagnostics / replay / 順序；manifest 驗證時重新計算，重複即拒絕 | F10：改名不能讓同一場遊戲變成新樣本 | — |
| T-1D2-8 | ruleset hash = 不含 id 的內容 hash；兩個 id 內容相同即拒絕 | 測試中發現：含 id 的 hash 讓改名的 ruleset 逃過重複偵測 | — |
| T-1D2-9 | 32 位元 seed 碰撞以決定性拒絕取樣處理並計數；不宣稱密碼學安全 | Engine 的 mulberry32 契約是 uint32 | Phase 5（線上 seed） |
| T-1D2-10 | Simulator 讓 AI 一律計算 SUMMARY 診斷，每個決策檢查工作量 ≤ 設定預算；違規 = `BUDGET_VIOLATION` 失敗 | 1D.1b 硬預算在大量模擬中持續驗證 | — |
| T-1D2-11 | 失敗（8 種 status）不進入勝負和；報表同時列 Attempted / Completed / Failed / Completion Rate | 不以排除失敗美化結果 | — |
| T-1D2-12 | 陣容 / 策略勝率排除鏡像（另列）；matrix 每個無序配對一列 | 鏡像必然 50 %，會稀釋結果；不重複計算樣本 | — |
| T-1D2-13 | Replay：simulator 用 O(n) 累積器；REPRESENTATIVE 以決定性重跑產生並比對 digest；SAMPLE_RATE 只依 case id | 不依完成順序；replay 失敗與對局結果分開 | — |
| T-1D2-14 | Checkpoint：append-only `results.partial.jsonl`（每行 fsync）為真實來源 + 原子寫入 `checkpoint.json`；身分欄位任一不同即拒絕 resume | 中斷安全、不混合不同實驗 | — |
| T-1D2-15 | CLI 預設拒絕 > 1,000 case 的完整執行（需子集合或 `--allow-large`） | 避免意外啟動 7,200 場 | — |
| T-1D2-16 | `candidates()` 不改為 lazy generator | 沒有 profiling 證據顯示為主要瓶頸（SIMULATOR_BENCHMARK_REPORT） | 1D.3 若 TACTICAL 為主 |

## 5.7 Phase 1D.2a 技術決策（2026-12-05）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D2a-1 | JSONL 以位元組掃描；有換行的壞行一律是損壞（拒絕），只有沒有換行的尾端可能是中斷殘留；完整但不合法的最後一筆是錯誤 | writer 最後才寫換行，因此只有尾端可能被截斷；不可把損壞誤當殘留而靜默丟棄 | — |
| T-1D2a-2 | 修復（ftruncate / 補換行）只在**全部**紀錄驗證通過後進行；檔案在掃描後變動則拒絕 | 驗證失敗時檔案不變；可以人工檢查 | — |
| T-1D2a-3 | 單一 digest 定義 `computeResultDigest`，所有邊界重新計算，從不信任存檔中的 digest | 「兩個 digest 相同」不能證明內容一致 | — |
| T-1D2a-4 | 驗證邊界：checkpoint 載入、worker 結果接受、報表載入、`writeReport`（聚合輸入）；不逐行動驗證 | 成本只在資料跨越信任邊界時發生 | — |
| T-1D2a-5 | 主機處理順序：驗證 → artifact → JSONL（提交點） | 提交前任何失敗都會讓該 case 在 resume 時重跑並重寫 artifact；replay 寫入問題不改變對局結果 | — |
| T-1D2a-6 | Pool 的所有非 case 層級失敗走同一個 idempotent abort：停止派工、忽略之後的訊息、終止並等待所有 worker、只 reject 一次；初始化失敗視為整體失敗（設定問題，替換無意義） | 不留下背景 worker、不寫入已關閉的資源 | — |
| T-1D2a-7 | 協定違規（index / case id 不符、重複結果、未知訊息）abort 而不是忽略 | 違規代表程式錯誤；忽略會掩蓋資料問題 | — |
| T-1D2a-8 | 目錄名稱 = experiment id（不正規化）；所有權 = 標記中的 id 完全相同；restart 只刪除已證明擁有的真實子目錄；沒有標記的 1D.2 舊目錄不被刪除 | 不以檔名推斷所有權；寧可拒絕也不誤刪 | — |
| T-1D2a-9 | 單一寫入者 lock 放在實驗目錄外（`O_EXCL`）；~~只有同 host 且 pid 已不存在才自動視為 stale~~（1D.2b T-1D2b-1 取代：一律不自動刪除） | restart 刪除目錄時 lock 仍有效 | Phase 5（多機） |
| T-1D2a-10 | Checkpoint 是 JSONL 的索引而非真實來源：落後是正常；超前（聲稱完成但沒有結果）→ 重跑並回報 | 不把不存在的結果當成完成 | — |
| T-1D2a-11 | Checkpoint schema v2（SUBSET_COMPLETE）；v1 以相同嚴格規則讀取；其他版本拒絕 | 子集合完成不應被標成整份 manifest 完成 | — |
| T-1D2a-12 | Artifact 檔名 = 可讀前綴 + SHA-256(完整 case id) 前 16 hex；執行前檢查整份 manifest 不碰撞（不分大小寫） | 正規化 / 截斷不再造成覆蓋；碰撞時拒絕而非覆寫 | — |
| T-1D2a-13 | 陣容 / 策略統計分成 competitive（排除鏡像、一場一筆）、behavioural（含鏡像、每席一筆）、failed 三個範圍，欄位與 CSV 名稱標明分母；aggregate schema 2 | 保留原政策但不再混用分母；鏡像不被當成兩場獨立對局 | 1D.3 |
| T-1D2a-14 | 歷史 pilot 報表（schema 1）不重寫；以重建比對證明數字相同 | 不把歷史數據宣稱為新量測，也不覆蓋證據 | — |

## 5.8 Phase 1D.2b 技術決策（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D2b-1 | Lock fail-closed：simulator 從不刪除既有 lock（包括可證明過期的）；拒絕並提供診斷與人工恢復步驟；不實作 force unlock | 「讀取 → 判斷 → unlink」非原子，兩個行程可能互刪對方新建的 lock；重讀 token 也無法消除時間差 | 若需要自動恢復，須有可證明正確的協定 |
| T-1D2b-2 | 只有 ESRCH 才描述「process 不存在」；EPERM 描述為「無權檢查，可能正在執行」；其他錯誤為「無法判斷」 | 不把無權限誤判為死亡 | — |
| T-1D2b-3 | lock 寫入 / fsync 失敗時刪除自己剛以 O_EXCL 建立的不完整 lock（協定下不會誤刪別人的 lock）；刪除失敗則保留並要求人工處理 | 不執行實驗、不阻塞於自己的失敗、fail-closed | — |
| T-1D2b-4 | 單一寫入者保證只針對同 host、本機檔案系統、遵守協定的 simulator 行程 | 不宣稱抵抗惡意刪除、網路檔案系統、pid 重用、跨 host | Phase 5 |
| T-1D2b-5 | resume 的子集合選擇在取得 lock 並驗證所有權後才讀取；已知結果檔 / 目錄若是 symlink 或型別不符即拒絕 | 不讀取其他行程可能正在改寫的檔案；不建立通用 sandbox | — |
| T-1D2b-6 | 結果驗證涵蓋 aggregate 讀取的所有巢狀欄位；只檢查由 MatchAnalytics / runner 實作直接推得的關係（不捏造統計不變量），並在 300 筆歷史結果上確認 | 非法卡牌統計 / analytics 不進入聚合 | — |
| T-1D2b-7 | AP 守恆：COMPLETED 相等；失敗只要求 granted ≥ spent + forfeited + unused | MatchAnalytics 契約：異常停止時開啟中回合的 AP 尚未結算；1D.2a 的相等要求會拒絕真實失敗結果 | — |
| T-1D2b-8 | 搜尋預算以 manifest StrategyConfig 交叉驗證；BUDGET_VIOLATION 恰好一席一次違規並保留超額證據；其他 status 不得有違規且 maxWork ≤ 預算；root immediate-win 不套用一般預算 | runner 在第一次違規即停止；不讓所有超額失敗因驗證過嚴而無法保存 | — |
| T-1D2b-9 | `writeAll` 完整寫入契約（0 進展即失敗，不無限重試）；LineAppender 寫入失敗後拒絕再寫；writeAtomic 失敗刪除暫存檔 | 部分尾端可由 resume 移除，不會黏到下一筆 | — |
| T-1D2b-10 | Watchdog 延後到 1D.3a，列為正式 7,200 場前置條件；屬 host 基礎設施，逾時 = WORKER_FAILURE，不宣稱可決定性重現 | 本階段以小幅修正為原則 | 1D.3a |

## 5.9 Phase 1D.3a 技術決策（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D3a-1 | Watchdog 預設初始化 30 s、每場 120 s；屬執行設定，不進 configHash | 實測最長單場約 8 s，保留 15 倍以上餘裕；不影響實驗身分 | 硬體改變時 |
| T-1D3a-2 | 初始化逾時 = 替換 worker（計入替換上限），不是直接 abort pool（偏離 1D.2b 設計） | 單一 worker 卡住不應讓長時間執行失敗；連續失敗仍會 abort | — |
| T-1D3a-3 | 逾時的 worker 先 terminate 完成才建立替代者；退役後的訊息一律忽略 | 晚到的結果不得計入；避免兩個 worker 同時處理同一 case | — |
| T-1D3a-4 | Engagement 診斷是選用、唯讀的結果區塊；關閉時結果逐位元組不變 | 不改變歷史結果與正式 manifest；可在新實驗中開啟 | — |
| T-1D3a-5 | 新評估項放在新模型 `TURN_END_1D3A`，權重 0 時與 1D1A 相同；正式預設不使用 | 正式 AI 行為不變；候選可在同一程式碼下 CRN 配對比較 | — |
| T-1D3a-6 | `AI_POLICY_VERSION` 1D.1b → 1D.3a，即使預設行為逐場相同 | StrategyConfig 形狀改變；版本必須反映程式碼與設定空間，S1 manifest hash 因此改變（`52111dbe…`） | — |
| T-1D3a-7 | 選擇規則在 tuning 前寫定（PLAN §5）；驗證對象在驗證設定產生前凍結（PLAN §10）；驗證結果不回頭改變選擇 | 任務規格的 seed 隔離要求；避免以驗證資料調參 | — |
| T-1D3a-8 | 正式預設 AI 保留 BASELINE_1D1B | tuning 中沒有候選通過「和局率 ≤ −5 pp」 | 新獨立驗證後 |
| T-1D3a-9 | 不修改 `apEfficiency`（雖然 case study 顯示它獎勵無意義移動） | 修改會改變正式預設 AI；列為 1D.3b 問題 | 1D.3b |
| T-1D3a-10 | 不修改搜尋 | 證據顯示和局不是一層搜尋可解（AI_SEARCH_SPEC Phase 1D.3a 補充） | 1D.3b 之後 |
| T-1D3a-11 | 配對比較用 exact McNemar + 決定性 paired bootstrap（seed 20261210） | 樣本是配對的；結果可重現 | — |
| T-1D3a-12 | 校準 seeds 3131–3134 不得再用於驗證或正式實驗 | 已看過結果 | — |

## 5.10 Phase 1D.3a.1 技術決策（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D3a1-1 | 配對以明確契約驗證控制變數，不要求完整 manifest hash 相同 | 不同 policy / ruleset 的 manifest hash 必然不同；只看 case id 無法保證 CRN | — |
| T-1D3a1-2 | STRICT 為預設；PARTIAL 需明確指定且一律標記非正式證據 | 不完整配對不得與完整報告有相同結論標示 | — |
| T-1D3a1-3 | 失敗對局保留為失敗配對，不視為配對錯誤 | 失敗是實驗結果的一部分，需單獨統計 | — |
| T-1D3a1-4 | McNemar 以對數空間計算；p 下溢為 0 時以 log10 p 報告 | 無大型統計依賴；7,200 規模有限且與精確值一致 | — |
| T-1D3a1-5 | 配對依 baseline case index 排序 | 決定性，並讓 1D.3a 的 bootstrap 區間逐位重現 | — |
| T-1D3a1-6 | 每 AP 傷害同時報告「每場比率平均差」與「總和比率差」 | 兩者是不同估計量；1D.3a 報告的配對差是前者 | — |
| T-1D3a1-7 | Shutdown watchdog 預設 10 s；強制終止不改變任何已交付結果 | 避免卡住的 worker 讓 pool 永不結束 | — |
| T-1D3a1-8 | 不新增卡牌攻擊機會欄位 | 需合法卡牌列舉成本與 schema 變更；本階段只釐清既有語意 | 需要時以新欄位加入 |
| T-1D3a1-9 | 分層 bootstrap 與多重比較校正延到 1D.3b | 本階段只修正正確性；不誇大現有 bootstrap 的適用範圍 | 1D.3b |

## 5.11 Phase 1D.3b 技術決策（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1D3b-1 | `terminate()` 未確認時 pool 停止派發、不替換、最後拒絕（INTERRUPTED checkpoint） | 可能存活的 worker 不能被當作已釋放；完成結果保留、可 resume | — |
| T-1D3b-2 | 實驗設定以 `rulesetComparisons` 宣告完整差異白名單；不符即拒絕 | 防止未宣告的規則差異混入比較 | — |
| T-1D3b-3 | 實驗性規則放在選用的 `Ruleset.experimental` 與選用的 `GameState.loneKing` | baseline 的內容 hash、manifest、結果 digest 全部不變 | 正式採用時改為正式欄位 |
| T-1D3b-4 | 孤王只在戰鬥中由有軍隊變成孤王時觸發；初始僅主帥豁免 | 依任務建議；邊界實驗未發現漏洞（K0 不敗率 8.3 %） | 真人遊玩 |
| T-1D3b-5 | 勝負優先順序：斬首 / 攻陷 > ARMY_ELIMINATED > AFK > LONE_KING_TIMEOUT > 和局；雙方同時孤王時 A1 不適用 | 與既有原子勝利一致；判負優先於和局 | — |
| T-1D3b-6 | C1 定義為「疾行免阻擊」 | 騎兵基本移動只走 1 格，在其上取消阻擊無作用 | — |
| T-1D3b-7 | endgame 診斷使用獨立開關（不與 engagement 共用） | 不改變 1D.3a 歷史結果的重現 digest | — |
| T-1D3b-8 | 結果驗證由 manifest 的 FIXED_COMPOSITION 取得預期陣容 | 自訂陣型（K0）之前會被誤拒 | — |
| T-1D3b-9 | 依事前規則只確認 A1–A3（上限 3），B1 未確認；不測組合 | 不根據結果事後改選擇標準 | 下一輪 |
| T-1D3b-10 | 正式 7,200 場與其他實驗交錯執行，以 SIGINT checkpoint 暫停 / resume | 2 vCPU 資源；結果決定性，不影響數值 | — |
| T-1D3b-11 | 建議（非決定）採用孤王倒數 5 回合；正式規則不改 | 正式規則變更需使用者確認 | 使用者決定 |

## 5.12 Phase 1E：Ruleset v1.3（2026-12-10）

**產品決策（使用者批准）**：採用 A3——孤王後再保留 5 個己方完整回合；建立正式 `v1.3`；保留 `v1.2-baseline` 與所有歷史實驗；其他正式數值不變；以可遊玩版本優先，暫停大型模擬；F06 / F07 交給真人遊玩。沒有批准任何其他規則變更。

- **為什麼批准 A3**：獨立確認中和局 52.8 → 29.2 %（Holm p ≈ 7e-21），CANDIDATE_A 交叉支持；先手、過早勝利、陣容極差都在事前護欄內（1D.3b.1 非鏡像口徑 +7.1 pp）；與 A1 / A2 效果相近，但保留最多逆轉與斬首，且「最後 5 回合」最容易說明。
- **證據限制**：全部來自 v1.2-baseline 下的 AI 對 AI 模擬；只處理孤王殘局，剩約 29 % 雙方仍有軍隊的僵局；首次交戰時間不變。**v1.3 沒有正式 7,200 場平衡驗證**。

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1E-1 | 正式欄位 `Ruleset.loneKing`；`exp-lk-5` 保留 `experimental.loneKing` | 歷史 ruleset hash、manifest、digest 不變；引擎以 `loneKingRule()` 共用同一實作（不重寫） | — |
| T-1E-2 | `v1.3` = `{...v1.2-baseline, version: 'v1.3', loneKing: COUNTDOWN 5}`；與 v1.2 的差異只有 `loneKing.*` | 「正式化契約」：`effectiveGameRules()` 去掉 version 並正規化 lone-king 位置後，v1.3 與 exp-lk-5 完全相等（測試） | — |
| T-1E-3 | 同時設定兩個欄位的 ruleset 視為格式錯誤（`rulesetIssues`） | 避免兩份規則互相覆蓋 | — |
| T-1E-4 | `DEFAULT_RULESET = v1.3`；`resolveRuleset` 接受正式 id（`v1.2-baseline`、`v1.3`），正式 id 不可加 patch；`exp-*` 仍由 v1.2-baseline 衍生 | 新對局預設 v1.3；歷史實驗設定不受影響（明確寫出 ruleset id） | — |
| T-1E-5 | Replay 遇到 ruleset 版本不符即拒絕；不同版本 manifest hash 不同 → checkpoint 不可混用 | 歷史 replay 不會被無聲套用 v1.3 | — |
| T-1E-6 | 模擬結果記錄 `versions.rulesetId` 與 `rulesetHash` | 結果可追溯到確切規則 | — |
| T-1E-7 | `ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`、`AI_POLICY_VERSION`、預設 AI `BASELINE_1D1B` 不變 | 倒數語意與 AI 已在 1D.3b 實作與測試 | — |
| T-1E-8 | 初始 King-only 豁免保留 | 使用者決策；AI 邊界實驗不敗率 8.3 % | **真人遊玩（風險）** |
| T-1E-9 | 主帥 HP 3 不採用 | 未經獨立確認 | 下一輪實驗 |
| T-1E-10 | F06 / F07 陣容失衡（93.4 % / 1.8 %）暫不處理 | 使用者決策：先做可遊玩版本 | 真人遊玩後 |
| T-1E-11 | v1.3 正式基準（7,200 場）延後 | 使用者決策；v1.3 與 A3 行為等價已由測試證明 | 需要平衡數據時 |

## 5.13 Phase 1E.1：UI 設計交接修正（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-1E1-1 | 新增共用純函式 `getLoneKingCountdowns(view, rules)`（view 層，只讀公開欄位）作為倒數顯示唯一來源 | 避免 Desktop / Mobile 各自實作公式；不改 Engine 判負語意 | — |
| T-1E1-2 | 「在己方回合成為孤王」記為正式合法操作不可達，不修改 Engine | 攻擊只能由行動方打敵方棋子（`FRIENDLY_TARGET`），沒有其他移除來源 | 若新增自傷 / 反擊類規則 |
| T-1E1-3 | `rulesetIssues()` 不加入 Engine 驗證；未來沙盒自訂 ruleset 時必須呼叫 | registry 與 resolver 已保證不產生衝突（正式 id 不接受 patch；實驗 ruleset 由 v1.2 衍生） | 沙盒開放自訂 ruleset 時 |
| T-1E1-4 | UI_DESIGN_BRIEF 移除「Go 後端」，改為與後端技術無關的 Server-authoritative Online Multiplayer，並引用既有 Q15 | 沒有任何 Go 後端的使用者決策（「Go 後端」來自舊 repo paper-warfare 的設計，GDD_REVIEW）；既有決策為 Q15（TypeScript Engine + Next.js + Supabase） | — |
| T-1E1-5 | 佈陣 Undo 標記為待開發；結算畫面不在 PlayerView 的歷史資料標記為未來由安全投影事件取得 | 不捏造資料、不擅自擴充 Engine | Phase 3 |

## 5.14 Phase 2：UI/UX 設計與互動原型（2026-12-10）

規則、數值、引擎、AI 皆未修改。以下為技術決策；畫面設計上的選擇（D1–D8）列在 UI_PROTOTYPE_SPEC §5，等待 Design Review。

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-2-1 | 原型直接打包正式引擎（esbuild 單一 HTML），不自寫規則 | 所有示範操作必然符合 v1.3 | — |
| T-2-2 | UI 的合法操作一律取自 `createAgentContext(...).legalActions`；預覽用權威端對副本 `applyMatchAction` 試算 | 不重寫規則；渲染層不持有 MatchState | Phase 3：移到 Web Worker |
| T-2-3 | 多步驟卡牌由合法動作列表推導步驟（`design/prototype/src/cards.ts`） | 與引擎完全一致，且適用全部 10 張卡 | — |
| T-2-4 | 原型為 vanilla TS + 字串模板，不建立 React 專案 | 本階段禁止開始正式 React 實作 | Phase 3 |
| T-2-5 | `design/**` 不進 ESLint（非產品程式碼），但納入 `npm run typecheck` | 保持 CI 嚴格度，不讓原型降低產品 lint 規則 | Phase 3 |
| T-2-6 | PNG 不進 git，以 capture 腳本重現並以 ZIP 分享 | 避免 15 MB 二進位檔進入歷史 | — |
| T-2-7 | 動畫由投影事件驅動（快照 → 事件 → 佇列 → Presentation State → PlayerView），動畫不計算規則 | Phase 2 Addendum §6；略過 / 重連可直接同步 | Phase 3 |
| T-2-8 | 孤王觸發 / 最後回合動畫由 `getLoneKingCountdowns` 前後比較推導，不新增引擎事件 | 不修改引擎；與畫面同一公式 | 若 Phase 3 需要可加投影事件 |
| T-2-9 | 動畫影片 / GIF 不進 git，以 `record.py` 重現並以 ZIP 分享 | 約 19 MB | — |

## 5.15 Gameplay UX Refinement V2（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-2-10 | 騎兵 1~2 格做成原型限定 Ruleset `v1.4-playtest`（衍生自 v1.3），不改 `src/game` | 仍在設計原型階段；不可靜默修改歷史 Ruleset；引擎無版本註冊依賴，衍生物件可直接用於 createMatch / AI / Replay | 第二次真人試玩後：決定是否在 `src/game/config` 正式新增並補測試 |
| T-2-11 | 回合時間是主機設定（session），不改 `rules.turn.turnSeconds` | 引擎沒有時鐘，超時由主機送 `TIMEOUT` | 線上模式另定 |
| T-2-12 | 兩種模式的卡以兩組合法動作的聯集作為選擇樹；同一組選擇有多個完整動作時，以 AP 與引擎預覽比對，相同才合併送專屬，不同則讓玩家選 | 去掉模式步驟，又不替玩家決定效果 | — |
| T-2-13 | 基本攻擊預設不確認（設定保留） | 試玩回饋；目標格已顯示預覽傷害 | 第二次試玩 |

## 5.16 Gameplay UX V2.1（2026-12-10）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-2-14 | 出牌卡片飛向「效果落點」（由後續投影事件推得：攻擊目標 / 加護盾棋子 / 移動棋子），印記與效果重疊播放 | F03：讓出牌與結果在空間上連起來，又控制在約 0.5~0.8 秒 | Phase 3 實測 |
| T-2-15 | Mobile 選卡時不新增版面元素；提示放狀態列、按鈕放固定操作列、選單用浮動層 | F04：棋盤位置固定、手牌不被壓縮 | — |
| T-2-16 | 目標預估標籤放在目標格上方 | F04：不遮擋正在操作的目標 | — |
| T-2-17 | V2.1 交付物另存 `design/screenshots/v2.1/`，只含受影響畫面 | 避免 ZIP 混入舊版設計稿 | — |

## 5.17 Phase 3A — Local Game Runtime & v1.4 Playtest Ruleset（2026-12-11）

| # | 決策 | 理由 | 重新檢視 |
|---|---|---|---|
| T-3A-1 | 新增 `v1.4-playtest`（使用者批准）：v1.3 + 騎兵 Basic Move 直線 1~2 格（`CAVALRY_LINE_2`）；其他全部不變 | 真人遊玩測試回饋（騎兵與步兵差異不足）；只改資料，移動 / 阻擊 / AI / 回放全部沿用正式幾何查詢 | 真人試玩後決定是否做正式平衡驗證 |
| T-3A-2 | `v1.4-playtest` 放在新的 `PLAYTEST_RULESETS`，不進 `FORMAL_RULESETS`，`DEFAULT_RULESET` 仍是 v1.3；`getShippedRuleset` = 正式 ∪ 試玩（Simulator 用它解析、不可 patch） | 不宣稱已平衡；歷史 registry 與 v1.3 / v1.2 hash 不變（有測試釘住） | 正式驗證後才可升為正式 |
| T-3A-3 | 本機遊玩預設 `v1.4-playtest`，可選 v1.3 | 使用者指定 | — |
| T-3A-4 | 回合時間是 Host / Session Policy（Match Settings），不在 Ruleset；不限時以 `{kind:'UNLIMITED'}` 表示，不用 0 | Ruleset hash 與 Replay 不受影響；型別明確 | 線上模式另定 |
| T-3A-5 | 計時以注入的單調時鐘 + 絕對 deadline；操作前與 visibilitychange 時檢查；到期與操作同時 → timeout 先（含等於） | 背景分頁節流不可延長期限；沿用引擎 `serverTime ≥ deadline` 語意 | — |
| T-3A-6 | `viewVersion`（逐座位）做過期偵測；佈陣期只用自己的 revision | 用 match stateVersion 會讓秘密佈陣洩漏對手活動 | — |
| T-3A-7 | `getLegalActions` / `getNextCardChoices` 只回本機玩家座位 | AI 座位的合法操作含其手牌（隱藏資訊） | — |
| T-3A-8 | AI 預設在 Web Worker 執行（失敗時退回同執行緒）；請求只含 AgentContext / ruleset id / Agent RNG / config；過期答案以 generation + requestId + viewVersion 丟棄 | 不阻塞主執行緒；資訊邊界；Strict Mode / 重置安全 | — |
| T-3A-9 | Runtime 與 Store 為純 TS（ESLint 禁 DOM / timer / Date / React），瀏覽器接線另放 `browser/` | 可在測試、Worker、未來伺服器端重用 | — |
| T-3A-10 | Phase 3A 分支疊在 PR #10（設計）上，PR base = `design/phase-2-ui-prototype` | V2.1 設計文件與原型尚在 PR #10；diff 只顯示 Phase 3A | PR #10 合併後改 base 為 main |
| T-3A-11 | `/dev/*` 只在 `next dev` 或 `PAPER_TACTICS_DEV_PAGES=1` 時可用 | Debug Page 不是玩家入口 | — |

## 6. 待決策 ❓（非 Blocking）
目前沒有阻擋 Phase 1 的待決策事項。以下為 Phase 1 模擬後才需要決定的平衡問題：

| # | 問題 | 依據 | 何時決定 |
|---|---|---|---|
| O-1 | 萬箭齊發 1 AP 對步兵是否過強（4 弓一回合 8 傷） | BALANCE_ANALYSIS §5.3 | Experiment B 後 |
| O-2 | 主帥 HP 4 在後手 T4 仍有理論斬首線 | BALANCE_ANALYSIS §5 | Experiment A 後 |
| O-3 | 缺兵種陣容每局多約 2.5~3.9 張轉換抽牌是否形成優勢 | BALANCE_ANALYSIS §7.3 | Experiment D 後 |
| O-4 | 和局 / 回合時間參數 | GAME_RULES §7.4 | Experiment G 與真人測試後 |
| O-1C-1 | 鐵壁陣 / 突擊陣 / 箭雨陣的具體格子（T-1C-5）是否符合產品期待 | DEPLOYMENT_ENGINE_IMPLEMENTATION §5 | Phase 1C review / Phase 2 UI 原型 |
| O-1C-2 | 佈陣 / 亮陣期間是否允許投降（目前 `INVALID_PHASE`；Q19 只定義 BATTLE） | GAME_RULES §7.3 | Phase 2 / Phase 5 前 |
| O-1C-3 | 是否告知對手「某方是超時自動補足」（目前只公開鎖定） | PLAYER_STATE_PROJECTION §6 | Phase 2 UI |
| O-1C-4 | 賽後是否公開雙方手牌 / 牌庫 / 佈陣過程（目前不公開） | PLAYER_STATE_PROJECTION §2 | 公開 Replay 功能前 |
