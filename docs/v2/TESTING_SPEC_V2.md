# 測試規格 V2（TESTING_SPEC_V2）

> **狀態：V2-A 測試策略（2026-12-12；V2-A.1、V2-A.2 修正；V2-B 實作測試見 §8）。** 本次 PR 只有 `scripts/analysis/tests/test_v2_paper_math.py`（紙面計算的卡表與牌組檢查）。其餘為 V2-B 起各階段的要求。
> V1 測試規格保留在 [../TESTING_SPEC.md](../TESTING_SPEC.md)；V1 的 1,817 個 Vitest、Python unittest、Replay fixture、Ruleset fixture 必須在每個 V2 階段**原樣通過**。

## 1. 原則

1. **同一路徑**：合法行動列舉、Preview、正式結算使用同一個 resolver；測試比較三者結果。
2. **決定性**：所有測試使用固定 seed 與 `ManualTimeSource`；無真實等待。
3. **V1 不變**：V1 Ruleset 內容雜湊、V1 Replay fixture、V1 小型模擬基準的結果在 V2 每個 PR 都要重算比對。
4. **資訊隔離**：任何 V2 投影給對手的資料都不含手牌 ID / 卡種、牌庫順序、偵察選項。
5. **不跑大型模擬**：V2-D 之前沒有任何 AI 對局批次；V2-D 只跑小規模、固定 seed、使用者批准的場數。

## 2. 單元測試（V2-B / V2-C）

### 2.1 AP（V2-B）
- `maxAP = min(ownTurnNumber, 10)`：雙方各自從 1 開始；第 10 個己方回合起固定 10。
- 回合開始恢復、回合結束清零、不累積。
- 背水一戰：+2、可超過 maxAP、每回合一次（第二張被拒且不消耗）、下回合 maxAP 不變、AP 0 時可用。
- 每張卡只扣一次 AP；被拒絕的宣告不扣。

### 2.2 抽牌與牌庫（V2-B）
- 起始 5 張在 REVEAL_COMPLETE 後；每個己方回合（含第一回合）抽 1。
- 手牌上限：第 9 張被燒（公開）、計入抽牌數。
- 無效重抽：依兵種表；無效牌不計數、批次結束才進棄牌堆、洗牌不含本批次暫置牌。
- 已在手上的牌變無效 → 不替換。
- 不因 AP 不足 / 射程 / 無目標而重抽。
- 牌庫空 → 洗回；牌庫與棄牌堆都只剩無效牌 → 停止、少抽、不會無窮迴圈（property test：任意陣容與牌庫狀態下批次步數 ≤ deck + discard）。
- 棄牌順序（V2-A.2 F08）：整軍主動棄置（宣告順序）→ 自動重抽 / 燒牌（檢查順序）→ 來源卡；軍令含無效重抽、補給含燒牌、整軍三者並存、同批次不能抽回來源卡及隔離牌。
- 批次隔離（AP_AND_DECK_SPEC_V2 §3.2 表格的情境）：手牌 7 抽 3 而牌庫只有 2 張有效牌；手牌已滿且牌庫耗盡；無效牌與燒牌混合；棄牌堆全部無效；整軍不能立即抽回剛棄置的牌；資源牌不能在自身結算中被抽回；守恆。
- 每張實例在一個批次內最多被檢查一次（property test）；一個批次最多洗牌一次；進入棄牌堆的順序 = 整軍棄置 → 隔離（檢查順序）→ 來源卡。
- 抽牌有效性只看兵種類別（CARD_CATALOG_V2 §1.1 的 36 列逐一測試），不看 AP、位置、射程、滿血、目標；固若金湯在只剩主帥時無效。
- 守恆：`deck + hand + discard + choiceZone (+ resolving + aside)` = 30、ID 唯一（每個動作後的 property test）。

### 2.3 卡牌（V2-B 核心 12 種，V2-C 全部 36 種）
每張卡至少：
1. 合法宣告的完整結算（事件序列、狀態）。
2. 每一種被拒絕的原因（錯誤碼）與「拒絕後狀態不變」。
3. 參數嚴格解析：多鍵、少鍵、型別錯誤、重複棋子、越界。
4. 中途勝利（若可能）：斬首 / 攻陷後停止，AP 與卡牌已消耗。
5. 同一目標提前死亡 → 後續步驟取消（多段攻擊卡）。
6. 寒霜 / 迷霧 / 護盾 / 奮勇的交互（若相關）。
7. 主帥免疫天災、天災不計相剋、護盾吸收天災。

CARD_CATALOG_V2 §3 的每個「邊界」與每個 OD 決議都要有對應測試名稱。

### 2.6 終端前綴與多段卡（V2-B 起，V2-A.1 F04）
- 每張多段卡的 A / B / C 三類各至少一個測試。
- `null` / 縮短宣告在未勝利時 → `INCOMPLETE_DECLARATION`，狀態不變。
- 勝利步驟之後仍有宣告 → `TRAILING_AFTER_VICTORY`，狀態不變。
- 缺少可為 `null` 的鍵（而不是 `null`）→ `INVALID_CARD_PARAMS`。
- B 類幽靈目標驗證：後段攻擊者射程外 / 兵種不符 → 整張被拒。
- 列舉只產生正規宣告（同一結果不會有兩份輸入）；Preview 回報步驟類別；Replay 重播結果相同。
- UI 查詢合約（CARD_CATALOG_V2 §2.14，V2-A.2 F10）：
  - 每個 `canFinish` 的 `declaration` 送出必定成功；每個 `nextOptions` 選項都能延伸成至少一份成功宣告（窮舉小盤面）。
  - `partialValid = false` → `nextOptions = []`。
  - 終端勝利選項：`terminalVictory = true`，選取後 `canFinish`、`nextOptions = []`、`declaration` 為終端前綴形式。
  - 「一至 N」卡：選 1 步後 `canFinish = true` 且仍有後續選項。
  - 查詢結果 = 完整列舉，與 AI 預算設定無關（同一狀態、不同預算得到相同結果）。

### 2.4 狀態效果（V2-C）
- 護盾：取較高值、持有者下一回合開始清除、精準射擊（依 OD-12）。
- 奮勇：下一次攻擊 +1、消耗、回合結束解除、不疊加（依 OD-15）、多段攻擊只加第一擊。
- 迷霧：受影響回合範圍 2~2、回合結束解除、不疊加。
- 寒霜：所有移動效果與換防被拒；攻擊照常；回合結束解除。
- 時序：施放回合 → 受影響回合 → 解除，跨越 TURN_START / TURN_END。

### 2.5 選牌 CARD_CHOICE（V2-C）
- 偵察（依 AP_AND_DECK_SPEC_V2 §6.2 偽程式碼）：牌庫不足三張；牌庫為空時洗回（偵察不參與）；全部選項無效（不進入 CARD_CHOICE、`picked = 0`）；至少一張有效；choiceZone 清理；公開事件 `picked = 0 / 1`；底部放回順序；超時預設選擇；投降時選項回到牌庫底部且卡牌守恆。
- 偵察 Preview：`mayEnterChoice` / `looked` 只依公開張數；兩個只在牌庫內容不同的狀態得到相同預覽。
- CARD_CHOICE 期間其他行動被拒（`CHOICE_PENDING`），投降可用。
- `STALE_CHOICE`、`CARD_NOT_SELECTABLE`。
- 超時預設選擇（最上面的可選牌）→ TURN_END；不限時沒有期限。
- 對手投影只有「看了 k 張 / 選了 1 張 / 放回 k−1 張」。

## 3. 整合測試

- **合法列舉 = 可執行**：對隨機產生的合法盤面，`enumerate` 產生的每個行動 `apply` 都成功；隨機變異的非法行動全部被拒且狀態不變（property test）。
- **Preview = 執行**：每個**確定性**列舉行動的 preview 公開事件與實際執行相同；隱藏資訊行動的摘要被實際結果滿足（CARD_CATALOG_V2 §2.12）；preview 不改變原狀態、不推進 RNG。
- **Hidden-state noninterference（V2-A.1 F06）**：建立兩個權威狀態 S、S′，只在隱藏資訊上不同（某席的牌庫順序與內容、對手手牌、對手的 pendingChoice 選項、RNG 狀態），公開資訊與 seat s 自己的私有資訊相同。對 seat s 的所有查詢必須得到**完全相同**的輸出：
  1. PlayerView 與事件投影；
  2. 合法行動列舉（完整與預算版）；
  3. 每個行動的 Preview（含隱藏資訊摘要）；
  4. 每個非法行動的錯誤碼與訊息；
  5. AI 在固定 seed 與固定預算下的決策。
  以隨機產生的 (S, S′) 配對做 property test；任一輸出不同即失敗。
- **AI 決定性預算**：同 seed、同狀態、同預算（候選數、展開節點數、深度）在不同的 `TimeSource` 速度與不同機器負載下得到相同決策；真實時間只觸發 Host watchdog（AI_MIGRATION_PLAN_V2 §5）。
- **UI 查詢不截斷**：UI 合法目標 / 終點查詢的結果 = 完整列舉，與 AI 預算無關。
- **PlayerView 隔離**：對每個事件與狀態，對手投影不含私有欄位（沿用 V1 `player-view` 測試方法）。
- **孤王**：天災造成己方孤王、雙方同時孤王（依 OD-20）、初始僅主帥豁免。
- **和局**：20 回合無進展與 60 回合上限在 V2 回合結構下的計數（含 CARD_CHOICE 超時）。

## 4. Replay

- 同 seed + 同輸入序列 → 同 stateDigest（V2 引擎）。
- 偵察的 `CHOOSE_CARD` 紀錄、超時預設選擇都可重播。
- V1 Replay fixture 經 adapter 後結果與 V2-A 前完全相同。
- 跨家族誤用：V1 紀錄不能用 V2 引擎重播（明確錯誤），反之亦然。

## 5. Runtime / UI / 動畫（V2-E、V2-F）
- Runtime：adapter 選擇、Deadline（ACTION 與 CARD_CHOICE 共用）、本機雙人換手時 pendingChoice 不洩漏。
- 動畫：新事件（固定傷害、治療、狀態、AP、燒牌、自動重抽、偵察）的步驟轉換；Phase 3C/3D 的可靠性測試（所有權、OFF、略過、隱藏分頁、失敗恢復）在 V2 畫面下重跑。
- 瀏覽器驗收：沿用 `product-acceptance.py` 架構新增 V2 組；完整對局（單人、本機雙人）打到自然終局。

## 6. V1 回歸（每個 V2 PR 必跑）
| 檢查 | 預期 |
|---|---|
| V1 Vitest 全部 | 全部通過、數量不減 |
| V1 Ruleset fixture（`fixtures/ruleset/*.json`、`rulesets.py` 對照） | 位元組相同 |
| V1 Ruleset 內容雜湊（模擬器） | 不變 |
| V1 Replay fixture / stateDigest | 不變 |
| AI smoke（`npm run smoke:ai`） | 不變 |
| Python unittest | 全部通過 |
| 覆蓋率門檻 90 / 85 / 90 / 90 | 維持（V2 新程式同樣適用） |

## 8. V2-B 實際測試（2026-12-12）

| 檔案 | 測試 | 涵蓋 |
|---|---:|---|
| `tests/game/v2/ap-deck.test.ts` | 16 | 開局 5 + 1、固定 seed 決定性、`V2_BALANCED` 不能開局、雙方獨立 AP 成長到 10、未使用 AP 不累積、背水一戰（0 AP、超過上限、每回合一次、下回合消失）、出牌只扣一次、AP 0 不結束回合、無效重抽、只看兵種不看 AP / 目標、手上變無效不替換、洗回最多一次且每張只檢查一次、全部無效正常停止、軍令 / 補給的棄牌順序（來源卡最後）、來源卡不會被自己抽回、守恆 |
| `tests/game/v2/cards.test.ts` | 20 | 12 種卡的效果與拒絕原因、同一棋子連續行動、夾擊 A / B（幽靈目標）/ C（終端前綴）、先發制人攻陷本陣 `targetId: null`、`INCOMPLETE_DECLARATION` / `TRAILING_AFTER_VICTORY`、護盾到期與吸收、移除 BASIC_MOVE / BASIC_ATTACK、非法宣告完整回滾、未實作卡牌、F12 拒絕契約、AFK、20 回合無進展、孤王倒數 |
| `tests/game/v2/legal-preview.test.ts` | 9 | 列舉 = 可執行、正規終端前綴、`NextChoicesQueryV2` 完整走訪（每個選項可延伸、每個 `canFinish` 可執行）、旗標、Preview = 正式事件、Preview 不改狀態、錯誤碼一致、隱藏資訊摘要、hidden-state noninterference、對手看不到卡牌 ID 與抽到的卡種、固定 seed 對局決定性 |
| `tests/game/v2/params-deck.test.ts` | 4 | 嚴格參數解析、36 種卡表、抽牌有效性（固若金湯）、牌組驗證、狀態不變式檢查 |
| `tests/game/v2/isolation.test.ts` | 3 | V1 Ruleset 內容雜湊與 main 相同、V1 Ruleset 沒有 `family`、`bindMatch` 家族配對、同一份 JSON 在兩個家族的意義不同、import 邊界（V2 不 import V1 引擎 / 卡牌 / 回合 / AI；V1 不 import V2） |
| `tests/game/v2/helpers.ts` | — | 測試輔助 |

## 9. V2-B.1 實際測試（2026-12-12）

| 檔案 | 測試 | 涵蓋 |
|---|---:|---|
| `tests/game/v2/setup-validation.test.ts` | 16 | F01：合法配置與初始僅主帥；13 項逐項負面測試（軍備、棋子數、主帥數、各兵種上限、王列、佈陣區、非整數座標、越界、ID 重複、重疊、受傷、護盾）；未知兵種 / 錯誤 owner / 格式錯誤不拋例外；本陣必須等於主帥位置 |
| `tests/game/v2/safe-query.test.ts` | 7 | F02：以 `vi.mock` 計算 `drawBatchV2` 呼叫次數（查詢期間 0、正式結算 1），並把隱藏牌庫、對手手牌、RNG 換成「一讀取就拋錯」的物件，證明列舉、逐步查詢、預覽都**沒有執行**隱藏資訊效果；牌庫為空、全部無效時仍合法（OD-08）；牌庫順序 / RNG 不同時輸出相同。F03：恰好 n 張無效牌時 `mayReshuffle = true` 且正式結算真的洗牌；只有確定有 n 張有效牌時才為 false。F04：合法宣告帶版本、狀態變更後回 `STALE_STATE_VERSION` 且不改任何東西 |
| `tests/game/v2/invariants-perf.test.ts` | 8 | F05：NaN / Infinity / 小數 / 負數 AP、未知與未實作卡種、主帥缺失、phase / result、孤王一致性、護盾上限、越界棋子、卡牌實例守恆（ID + 種類）、commit 用固定牌組容量。F06：受控開發 adapter。F07：修剪後列舉與暴力參考完全相同（7 對 7 盤面與開局），Resolver / 前置檢查呼叫少於 1/5；AP 不足不產生候選 |
| `tests/game/v2/legal-benchmark.ts` | — | F07 benchmark（`npx tsx tests/game/v2/legal-benchmark.ts`），不是測試 |

Fixture 修正（F05 揭露）：`withUnits` 測試輔助函式原本可能產生「只剩主帥卻沒有孤王狀態」的盤面；改為把 fixture 視為開局盤面（只有主帥的一方屬初始僅主帥、豁免倒數），正式驗證標準不變。

## 11. V2-C.2 實際測試（2026-12-12）

| 檔案 | 測試 | 涵蓋 |
|---|---:|---|
| `tests/game/v2/defense-tactics-cards.test.ts` | 11 | 6 種卡的效果與 AP（`expectPaidOnce`）；救援 +2、上限 maxHP、實際恢復量事件與 Preview、可治療主帥、滿血 / 敵方 / 不存在拒絕、不算進展、列舉只給受傷己方棋子；鐵壁全體 `max(shield, 1)` 不疊加、跨對手回合保留、己方下一回合開始清除；固若金湯 3 護盾、不可指定主帥、護盾 4 驗證失敗、只剩主帥時抽到自動重抽、已在手牌的不替換且無合法宣告；邊打邊退 結算順序（攻擊 → 移動）、方向不限、強制第二段、非法第二段完整回滾、移入擊殺後空格、移動攻陷本陣、斬首時 `destination: null`；奮勇 授予 / 不疊加 / 列舉排除持有者；連環計 同目標 / 不同目標、第一擊影響第二擊（護盾）、幽靈取消、斬首單段前綴、主帥可用、嚴格參數 |
| `tests/game/v2/valor-status.test.ts` | 9 | **奮勇套用全部 12 種既有攻擊卡**（表格驅動：只在持有者第一次實際攻擊 +1、只消耗一次、之後狀態清空、狀態合法）；精準射擊 + 奮勇（護盾不吸收且保留）；完全被護盾吸收仍消耗；幽靈取消不消耗、下一次實際攻擊才消耗；**同一棋子先連環計再進擊不重複加成**、橫掃只加第一擊；移動保留奮勇、Preview 顯示消耗、TURN_END 第一步解除；勝利後不執行剩餘效果且其他奮勇保留；陣亡清理；狀態事件公開、生命週期表、狀態驗證（缺失持有者 / 非行動方 / 過期 / 未知種類 / 重複 / 非陣列） |
| `tests/game/v2/defense-legal.test.ts` | 12 | 邊打邊退 / 連環計完整列舉 = 完整 Resolver 暴力參考（有無奮勇兩種盤面，集合與順序相同，Resolver 呼叫 0）；4 種單步卡 = 暴力參考；每個前綴的逐步查詢 = 完整列舉過濾結果；同一棋子後續步驟的選項格式；每個列舉宣告可執行且 **Preview 事件、AP、勝負與正式結果逐一相同**（含奮勇）；奮勇不讓逐步查詢退化；隱藏資訊不影響結果；**F01** 同 ID 不同卡種（序列卡 ↔ 一般卡、兩種 UNIT 卡）、不在手上、對手的卡；**F02** 三個已註冊牌組 × 兩個 seed，key 順序反轉後狀態與事件完全相同、Registry 順序不變；卡牌實例守恆；**F03** 原始碼掃描：V2 內只有 `engine/atomic.ts` 呼叫原始的移動 / 距離 / 傷害規則 |
| `tests/game/v2/helpers.ts` | — | 新增 `defBattle`、`defScene`、`withHp`；`bruteSequence` 支援 `ATTACK_THEN_MOVE` / `DOUBLE_ATTACK`；`checkQueryTree` 移入共用 helper |
| `tests/game/v2/defense-benchmark.ts` | — | 列舉 benchmark（有 / 無奮勇），不是測試 |

既有測試的調整（不降低標準）：原本用救援 / 奮勇當「未實作卡牌」範例的 4 個測試改用偵察 / 落雷；另 3 個更新為新的事實（登錄數量 23 → 29、已知牌組多一個 `V2_DEFENSE_TEST`、`V2_BALANCED` 未實作清單剩 3 種）。

## 10. V2-C.1 實際測試（2026-12-12）

| 檔案 | 測試 | 涵蓋 |
|---|---:|---|
| `tests/game/v2/advanced-cards.test.ts` | 20 | 11 種卡的效果、AP 與卡牌只扣一次（`expectPaidOnce`）、兵種限制、不同棋子、嚴格參數（空 / 過長 / 稀疏陣列、多鍵）、中段失敗完整回滾；**一枚棋子離開某格後另一枚進入**（行軍、轉陣、全軍出擊鏈）與反向順序被拒；急行軍第 2 步使用第 1 步後的盤面（含 ZoC 兩段各自檢查）；換防原子（單一 `UNITS_SWAPPED`、順序無關、可含主帥、弓兵十字、騎兵在 ZoC 內只換一格、本陣不動、統一勝負判定）；重擊 +2 / 相剋 / 護盾；萬箭齊發同目標 / 不同目標、幽靈目標取消與射程驗證；鐵騎衝鋒 1~3 格、阻擋、ZoC、`targetId: null` 只在攻陷時；精準射擊護盾不吸收且數值保留、相剋照用、無視護盾斬首；橫掃千軍 seat 0 / seat 1 的 前→右→後→左、斜角不打、斬首即停；決戰 1~3 枚、提前死亡取消、斬首停止；跨卡連續行動（行軍 → 橫掃 → 背水一戰 → 決戰） |
| `tests/game/v2/advanced-legal.test.ts` | 14 | 6 種序列卡的完整列舉 = 走完整 Resolver 的暴力參考（集合與順序完全相同）、Resolver 呼叫 0；全軍出擊 1 / 2 / 3 枚皆出現且勝利步驟必為最後一步；其餘 5 種單步卡 = 暴力參考；12 種核心卡結果不變；每個列舉宣告都能執行且旗標與實際結果一致；決定性順序；AP 不足零候選；未實作卡牌拒絕；**逐步查詢樹檢查**（每個前綴的 next 選項、canFinish、terminalVictory、declaration、completesDeclaration 都等於從完整列舉過濾的結果）；1..N 卡可提前完成、強制後段不可；終端勝利選項；幽靈目標選項旗標；無效前綴 / 過期版本 / 不在手上 / 非回合 / AP 不足；過期宣告 `STALE_STATE_VERSION`；隱藏資訊不影響列舉與查詢 |
| `tests/game/v2/advanced-invariants.test.ts` | 7 | F08 牌組身分（已註冊 ID 內容不同 → `INVALID_DECK`、內容相同的另一物件可用、未註冊 ID 允許且 Preview 保守）；`V2_CORE_TEST` 不變、`V2_ADVANCED_TEST` 合法、`V2_BALANCED` 與預設牌組仍不能開局；F09 每席恰好一王、KING_KILLED / BASE_CAPTURED 終局一致、每步完整性檢查、多段卡卡牌實例守恆；Replay 決定性（同 setup + 同輸入 → 同狀態與事件） |
| `tests/game/v2/helpers.ts` | — | 新增 `advBattle`、`advScene`（可指定 seat）、`kingsAt`、`withShield`、`bruteSequence`（完整 Resolver 暴力參考） |
| `tests/game/v2/advanced-benchmark.ts` | — | 列舉 benchmark（`npx tsx tests/game/v2/advanced-benchmark.ts [--melee]`），不是測試 |

既有測試的調整（不降低標準）：原本用「行軍」當未實作卡牌範例的 3 個測試改用仍未實作的「救援」；主帥缺失的錯誤訊息改為「恰好一王」的新訊息；`V2_BALANCED` 的未實作清單改為逐一比對 5 種。

## 7. 本次（V2-A）實際測試
- `scripts/analysis/tests/test_v2_paper_math.py`（20 個）：36 種卡與類型數、已批准費用抽查、均衡牌組 30 張 / 21 種 / 平均 1.80、15 種非均衡卡被測試牌組覆蓋、測試牌組各 30 張、需要兵種表（含固若金湯）、抽牌批次的隔離情境、棄牌順序（軍令 / 補給 / 整軍，來源卡最後）、同批次不能抽回來源卡及隔離牌、含資源牌出牌的守恆、`V2_CORE_TEST`、主帥爆發模型、報表可執行。
- Python unittest 39 → 59（V2-A 45，V2-A.1 +9，V2-A.2 +5）。Vitest 不變（本 PR 不改 TypeScript）。
