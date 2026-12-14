# V2 開發計畫（DEVELOPMENT_PLAN_V2）

> **狀態：V2-A 計畫（2026-12-12；V2-A.1 統一 V2-B 範圍、V2-A.2 補 UI 查詢合約）。** 每個階段一個 PR、獨立驗收；完成後停止等待 Review，不自行 Merge、不自行進入下一階段。
> 每個階段都必須通過 TESTING_SPEC_V2 §6 的 V1 回歸。

## V2-C.3c 引擎進度（2026-12-14）

36 種卡牌均已註冊。預設牌組 `V2_BALANCED` 可在引擎開局，維持 30 張、21 種、平均 1.80 AP 與原有順序。下文各階段提及的未實作限制為當時狀態。玩家入口、完整 PlayerView 與 Replay 尚未開放。

## 總覽

| 階段 | 內容 | 前置 | PR 範圍 |
|---|---|---|---|
| V2-A | 規格與架構（本 PR） | — | `docs/v2/*`、紙面計算腳本與其測試、PROJECT_HANDOVER |
| V2-B | AP、抽牌、牌庫、卡牌核心引擎 | V2-A 批准 + OPEN_DECISIONS 決議 | `src/game/v2/`（config、domain、deck、turn、engine、核心卡牌）、`config/core-rules.ts` 型別、測試 |
| V2-C | 全部 36 種卡牌、狀態效果、選牌（分 C.1 / C.2 / C.3） | V2-B | `src/game/v2/cards`、`status`、CARD_CHOICE、PlayerView V2、Replay V2 |
| V2-C.1 | 進階移動與攻擊卡 11 種（23/36） | V2-B + OD-11 / 12 / 18 | `src/game/v2/cards`、`legal`（前綴驅動列舉）、F08 / F09 / F10 |
| V2-C.2 | 防禦、戰術卡 6 種（29/36）＋狀態系統（SHIELD 整合、VALOR） | V2-C.1 + OD-10 / 14 / 15 | `engine/status.ts`、`GameStateV2.statuses`、F01～F04 |
| V2-D | AI 與小規模平衡驗證 | V2-C | `src/game/v2/ai`、小規模報告 |
| V2-E | 正式 UI、AP 水晶、動畫整合 | V2-C（可與 V2-D 並行） | `src/features/match/ui/v2`、runtime adapter、動畫事件 |
| V2-F | Playable MVP 與真人試玩 | V2-D、V2-E | 部署、試玩指南 V2、驗收 |
| V2.1 | 牌組編輯器 | V2-F 試玩回饋 | 牌組規則、編輯 UI、牌組驗證 |

## V2-B：AP、抽牌、牌庫與卡牌核心引擎（已實作，分支 `feat/v2-b-core-card-engine`，等待 Code Review）

**實作結果（2026-12-12）**
- 程式：`src/game/v2/`（config、domain、deck、engine、cards、legal）與 `src/game/engine-adapter.ts`；共用純函式只做型別放寬（`config/core-rules.ts`）。
- 12 種核心卡全部實作；其餘 24 種沒有定義（`getCardDefinitionV2` 回 null、牌組驗證拒絕、列舉不產生、執行回 `CARD_NOT_IMPLEMENTED`）。
- 合法行動列舉（完整）、`NextChoicesQueryV2`、確定性 / 隱藏資訊 Preview、`expectedStateVersion`（F12）。
- 測試：`tests/game/v2/`（5 個測試檔、52 個測試）；V1 1,817 個測試不變。
- 尚未做：V2 Replay 紀錄、PlayerView V2、Runtime / UI 串接、AI（依計畫屬於 V2-C 以後）。

**V2-B.1 可靠性修正（2026-12-12，同一 PR #16）**
- F01 `validateBattleSetupV2`：重用 V1 部署驗證純函式（`validateCompleteDeployment`、`validateArmyLimits`，只放寬為 `CoreRules` 型別），涵蓋軍備 20、7 枚、恰好一王、各兵種 ≤ 4、主帥在王列、佈陣區、整數座標、ID 唯一、不重疊、兵種 / owner、滿血無盾、本陣 = 主帥位置；格式錯誤回 `INVALID_SETUP`，不拋例外。
- F02 隱藏資訊卡牌（軍令、補給）的合法查詢只走共用前置檢查 `checkPlayCardV2`，不執行抽牌 Resolver。
- F03 `mayReshuffle` 改為保守判斷：只用公開張數與公開牌組定義（可能的無效張數），允許誤報、不會誤判為「不會洗牌」。
- F04 合法列舉產生的 `PlayCardV2` 帶 `expectedStateVersion`；狀態一變就回 `STALE_STATE_VERSION`。
- F05 `validateStateV2` 擴充（整數 AP / 回合 / 版本、卡種合法且已實作、棋子位置 / HP / 護盾、雙方主帥、phase 與 result、孤王）；commit 使用固定牌組容量 `DECK_SIZE_V2` 並比對交易前後卡牌實例（ID + 種類）。驗證分三層：A 對局建立、B 每次交易、C 外部 Snapshot / Replay（V2-B 不實作）。
- F06 `createV2Adapter({ deck })` 受控開發選項；`V2_ADAPTER` 仍使用 `V2_BALANCED`（V2-C 前無法開局，已記錄限制）。
- F07 列舉修剪（AP 不足不產生、`actorTypes`、可達格、標準射程、隱藏資訊卡只做前置檢查），合法集合與順序與暴力參考完全相同（測試比對）。

**V2-C 多段卡牌逐步展開合法宣告（V2-B 時的提案；已在 V2-C.1 實作，見下節）**
1. 每張卡定義一串「選擇步驟」（與 `CardChoiceV2` 線性化相同），每一步提供 `options(prefixState)` 產生器（例如可達格、射程內目標）。
2. 列舉時對前綴只結算一次：在副本上執行已選步驟的原子效果，得到前綴後的盤面，再展開下一步的選項（深度優先，共用前綴結果）。
3. 前綴步驟觸發勝利 → 該分支以終端前綴宣告結束，不再展開（§2.6 C）；後段目標被移除 → 以幽靈目標驗證後標記取消（B）。
4. `NextChoicesQueryV2` 直接使用同一個逐步展開器，只展開查詢前綴之後的一層，避免為了一個 UI 查詢列舉整張卡的全部宣告。
5. 驗收：與暴力參考比對（小盤面）、決定性順序、不截斷。


**範圍**
- `RulesetV2`（`v2.0` 資料）、`GameStateV2`、`PlayerStateV2`、`ActionV2`、事件 V2。
- `CoreRules` 結構型別；共用純函式參數型別改為 `CoreRules`（不改行為）。
- 回合管理：TURN_START / ACTION / TURN_END、AP 成長、背水一戰、自然抽牌。
- 抽牌批次（無效重抽、暫置、燒牌、洗回、結算區）、守恆驗證。
- V2 原子效果：MOVE（無次數記錄）、ATTACK（含 CardBonus）、SHIELD、HEAL、FIXED_DAMAGE、SWAP、DRAW、GAIN_TEMP_AP。
- 交易式 resolver 與嚴格參數解析。
- **核心卡牌：恰好 12 種（唯一清單）**
  | # | 代碼 | 卡牌 | AP |
  |---:|---|---|---:|
  | 1 | M01 | 調兵 MOBILIZE | 1 |
  | 2 | M03 | 疾行 GALLOP | 1 |
  | 3 | M05 | 撤軍 RETREAT | 1 |
  | 4 | A01 | 進擊 ATTACK | 1 |
  | 5 | A02 | 破軍 ASSAULT | 2 |
  | 6 | A04 | 夾擊 PINCER | 3 |
  | 7 | T01 | 先發制人 FIRST_STRIKE | 2 |
  | 8 | D01 | 堅守陣地 FORTIFY | 1 |
  | 9 | D02 | 護駕 PROTECT_KING | 2 |
  | 10 | R01 | 軍令 MILITARY_ORDER | 2 |
  | 11 | R04 | 補給 SUPPLY | 4 |
  | 12 | R05 | 背水一戰 LAST_STAND | 0 |
- 測試牌組 `V2_CORE_TEST`（30 張，只含上表 12 種，DEFAULT_DECKS_V2 §2.0）。
- 合法行動列舉（完整列舉供 UI；預算列舉供 AI，兩者分開）與 Preview（確定性 / 隱藏資訊兩類，CARD_CATALOG_V2 §2.12）。
- UI 逐步宣告查詢 `NextChoicesQueryV2`（CARD_CATALOG_V2 §2.14）：部分宣告合法性、可否直接完成、終端勝利宣告、是否需要後續選擇、完整的下一步選項。只做引擎查詢，不做 UI。
- 版本隔離：`AnyRuleset`、家族型別對應的 `MatchEngineAdapter`、家族 registry 與 parser（僅引擎層，Runtime 尚不接）。

**未實作卡牌（V2-B 的明確規則）**
- V2-B 的 V2 registry **只包含**上表 12 種 `CardDefinitionV2`。其餘 24 種的 ID 可以出現在型別與文件中，但沒有定義。
- 牌組驗證：含任何未實作卡牌的牌組 → 建立對局被拒絕（`DECK_HAS_UNIMPLEMENTED_CARD`）。因此 `V2_BALANCED`（21 種）在 V2-B **不能**建立對局；V2-B 只能用 `V2_CORE_TEST`。
- 合法行動列舉**永遠不會**產生未實作卡牌；`PLAY_CARD` 指向未實作卡牌 → `CARD_NOT_IMPLEMENTED`（不消耗資源）。
- 正式玩家設定不出現 v2.0；V2-B **不**開放完整 v2.0 遊玩（只有引擎測試與開發用建構函式）。

**不做**：其餘 24 種卡、奮勇 / 迷霧 / 寒霜、偵察選牌、AI、UI。

**驗收**
- TESTING_SPEC_V2 §2.1、§2.2、§2.6，以及上述 12 張卡的 §2.3。
- 未實作卡牌：列舉不產生、執行回 `CARD_NOT_IMPLEMENTED`、含未實作卡牌的牌組無法建立對局。
- 列舉 = 可執行、Preview = 執行（核心卡）。
- V1 回歸 §6 全部不變；ESLint 的 import 邊界規則生效（V1 ↔ V2 不互相 import 引擎模組）。
- 覆蓋率門檻維持。

## V2-C.2：防禦、戰術卡與狀態效果（已實作，分支 `feat/v2-c2-defense-tactics-status`，等待 Code Review）

**前置（2026-12-12 確認）**：PR #17 已合併（ef33aa6）、CI 通過；OD-10、OD-14、OD-15 依 V2-C.2 需求文件定稿。

**實作結果**
- 新增 6 種卡（累計 **29 / 36**）：救援、鐵壁、固若金湯、邊打邊退、奮勇、連環計。前 23 種的名稱、AP、效果不變。
- 新參數 schema：`AttackThenMove`（邊打邊退）、`DoubleAttack`（連環計），兩者都是序列卡（`kinds` 逐步宣告種類：`[ATTACK, MOVE]` / `[ATTACK, ATTACK]`，同一棋子）。同一棋子的後續攻擊選項只有 `TARGET`；列舉、逐步查詢與暴力參考同步調整並有測試。
- 狀態系統（STATUS_EFFECTS_V2 §9）：`GameStateV2.statuses`、`engine/status.ts` 生命週期表；奮勇加成只在 `attackV2`；移動 / 距離各只有一個狀態感知閘門（`planMoveV2`、`inStandardRange`），有原始碼掃描測試。
- 新事件 `UNIT_HEALED`、`VALOR_GAINED`、`VALOR_CONSUMED`、`VALOR_EXPIRED`；新錯誤碼 `TARGET_AT_FULL_HP`、`STATUS_ALREADY_ACTIVE`；Ruleset 資料 `rescueHeal 2`、`ironWallShield 1`、`strongholdShield 3`、`valorBonus 1`；最大護盾不變式改為 3。
- F01：`legalPlaysOfCardV2` 以手牌中的實例為準，同 ID 不同卡種回傳空。
- F02：已註冊牌組一律以 Registry 定義建立牌庫（輸入物件的 key 順序不影響牌庫、手牌、實例、RNG；Registry 本身順序不變）。
- F03：狀態只經原子效果作用，合法查詢與 Preview 因此一致（逐宣告比對測試）。
- F04（只記錄）：**V2-D 的 AI 需要 lazy candidate enumeration**。全軍出擊在 7 對 7 盤面的完整列舉達 13,124 份，AI 不應呼叫完整列舉；應以 `nextChoicesV2` 同樣的前綴驅動方式逐步產生候選（可截斷、可排序），並維持「AI 預算不影響 UI 完整查詢」。本階段不實作、不重構 API。
- 測試牌組 `V2_DEFENSE_TEST`（30 張，開發 / 測試用）；`V2_CORE_TEST`、`V2_ADVANCED_TEST` 不變；`V2_BALANCED` 仍被拒絕。

**刻意延後**：偵察、整軍（含 F10 隱藏資訊前置條件的實作）、五種天災、FOG / FROST 狀態（V2-C.3）；V2 AI、UI、玩家入口。

## V2-C.1：進階移動與攻擊卡（已合併，PR #17）

**前置（2026-12-12 確認）**：PR #16 已合併（204ed59）、CI 通過；使用者批准 OD-11（順序）、OD-12、OD-18（寒霜以外），見 OPEN_DECISIONS_V2。

**實作結果**
- 新增 11 種卡（累計 **23 / 36**）：行軍、轉陣、急行軍、換防、全軍出擊、重擊、萬箭齊發、鐵騎衝鋒、精準射擊、橫掃千軍、決戰。V2-B 的 12 種沒有改動（列舉結果與 V2-B 暴力參考相同，有測試）。
- 新參數 schema：`MultiMove`、`DoubleMove`、`Swap`、`MultiAttack`；鐵騎衝鋒沿用 `MoveThenAttack` 形狀、橫掃千軍沿用 `UnitTarget` 形狀。新事件 `UNITS_SWAPPED`（換防的單一原子效果）。
- Ruleset 新增資料：`cardMoves.reposition`（八方向 1 格）、`cardMoves.charge`（十字直線 1~3、受 ZoC）、`cardValues.heavyStrikeBonus = 2`。卡牌名稱、AP、已批准效果都不變。
- **序列卡共用規則**（`cards/sequence.ts`）：行軍 / 轉陣 / 全軍出擊 / 急行軍（MOVE 序列）與萬箭齊發 / 決戰（ATTACK 序列）共用唯一的步驟規則 `applySequenceStep`；Resolver、完整列舉、逐步查詢都呼叫它，三者不會分歧。
- **前綴驅動列舉**（`legal/sequence-legal.ts`）：驗證前綴 → 在前綴後的暫時盤面產生下一步候選（兵種、不同 / 同一棋子、可達格、標準 / 幽靈射程）→ 勝利或達上限即停止。沒有笛卡兒積；完整列舉（UI / 測試）不截斷、前序（preorder）決定性順序；`nextChoicesV2` 對序列卡只看下一步（加上強制後段的存在性檢查），成本與完整宣告數量無關。
- `NextChoicesQueryV2.expectedStateVersion`（可選）與結果的 `stale` 旗標。
- F08 牌組身分：已註冊的 `deckId` 必須是註冊時的內容，否則 `INVALID_DECK`（未註冊 ID 仍允許，Preview 保守）。
- F09 狀態不變式：每席恰好一王（BATTLE）、KING_KILLED / BASE_CAPTURED 終局盤面一致、卡牌實例守恆、每個原子步驟後的多段完整性（ID 唯一、一格一子、每席至多一王）。
- F10 隱藏資訊卡前置條件合約：只寫文件（CARD_CATALOG_V2 §2.12 C），整軍 / 偵察留到 V2-C.3。
- 測試牌組 `V2_ADVANCED_TEST`（30 張：新 11 種 × 2 + 調兵、進擊、軍令、背水一戰 × 2），只供開發 / 測試；`V2_CORE_TEST` 不變；`V2_BALANCED` 仍含未實作卡牌而被拒絕，玩家入口維持關閉。

**刻意延後**
- 橫掃千軍的「奮勇只加第一擊」已在 V2-C.2 完成。換防的「寒霜不可」與萬箭齊發的「迷霧時距離上限 2」→ 隨寒霜 / 迷霧在 V2-C.3。
- V2 Replay 紀錄、PlayerView V2、Runtime / UI、AI 仍未開始。

## V2-C：完整 36 種卡牌、狀態效果與選牌

**範圍**
- 其餘卡牌：V2-C.1 已完成 11 種（見上節）；剩 13 種：救援、鐵壁、固若金湯、奮勇、邊打邊退、連環計、偵察、整軍、天災 5 種（落雷、天火、地裂、迷霧、寒霜）。V2-C.2 完成救援、鐵壁、固若金湯、邊打邊退、奮勇、連環計；剩 7 種（偵察、整軍、五種天災）屬 V2-C.3。全部完成後 `V2_BALANCED` 才可以建立對局（仍只在開發 / 測試入口）。
- VALOR、FOG、FROST 與時序；SHIELD 完整規則（精準射擊）。
- CARD_CHOICE 契約（偵察）：pendingChoice、CHOOSE_CARD、超時預設、投影、Replay。
- PlayerView V2 與事件投影；V2 Replay 紀錄與重播。
- 孤王與天災（依 OD-20 / OD-21）。

**驗收**
- 36 張卡全部有 TESTING_SPEC_V2 §2.3 的測試；§2.4、§2.5、§3、§4 全部通過。
- 每個 OD 決議都有對應測試。
- V1 回歸不變。

## V2-D：AI 與小規模平衡驗證

**範圍**
- V2 AI（AI_MIGRATION_PLAN_V2）：Greedy → 回合內 beam；Worker 執行；決定性。
- 小規模對局工具（重用 simulator 的 seed / 報表格式，V2 專用設定）。
- 依 BALANCE_HYPOTHESES_V2 的 H1~H12 收集指標；場數上限由使用者事先批准（建議每組 100~200 場、總數 ≤ 2,000）。

**不做**：7,200 場、大型實驗矩陣、根據結果自動改卡牌數值。

**驗收**
- AI 拒絕率 0、無超時、無資訊洩漏；36 種卡在均衡 + 測試牌組下都被合法使用過。
- 假說報告：每個 H 的指標、信賴區間、「支持 / 不支持 / 不確定」，以及給使用者的**建議**（不自行採用）。

## V2-E：正式 UI、AP 水晶與動畫整合

**範圍**
- Runtime 接上 `MatchEngineAdapter`；本機設定可選 v2.0（V1 選項保留）。
- V2 戰鬥畫面：出牌優先的互動（選卡 → 依卡牌逐步選棋子 / 格子 / 目標 / 範圍）、AP 水晶（current / max / 暫時 AP）、狀態圖示、偵察選牌對話框、燒牌 / 自動重抽提示、天災範圍預覽。
- 動畫：新事件的步驟（固定傷害、治療、狀態、AP、燒牌、重抽、偵察）；沿用 AnimationDirector 的可靠性機制。
- 保留現有美術風格，不重做全部美術。

**驗收**
- Desktop 1440 / 1280、Mobile 390 / 360 的出牌流程、選牌、AP 顯示。
- Phase 3C/3D 的動畫可靠性測試在 V2 畫面下通過。
- 本機雙人換手不洩漏手牌與偵察選項。

## V2-F：Playable MVP 與真人試玩

**範圍**
- 完整單人（V2 AI）與本機雙人對局打到結算；正式建置；Vercel Preview。
- `docs/v2/PLAYTEST_GUIDE_V2.md`（沿用 Phase 3D 的回饋格式，加入 AP、卡牌、牌組相關問題）。

**驗收**
- 瀏覽器完整對局驗收（單人 / 本機雙人 / Desktop / Mobile）。
- 試玩指南與回饋表；不自行捏造試玩結果。

## V2.1：牌組編輯器

**範圍**（V2-F 試玩後再細化）
- 牌組規則（OD-24）：大小、同名上限、類型限制。
- 編輯 UI、本機儲存、牌組驗證；對局設定選擇牌組。

**不做**：線上牌組、帳號、Supabase。

## 全程禁止（直到使用者另行批准）
- 修改已批准的卡牌費用、效果、張數；移除任何一種卡牌。
- 修改或刪除 V1 Ruleset、V1 Engine、V1 Replay 語意。
- 重跑 7,200 場、大型 AI 模擬。
- 線上對戰、Supabase、積分排位。
- 直接 Merge。
