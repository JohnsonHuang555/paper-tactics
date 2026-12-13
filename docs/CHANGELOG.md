# CHANGELOG

## V2-C.3a — REGROUP and turn-end cleanup（2026-12-14）

- 整軍（1 AP）：指定一至兩張其他手牌實例，依宣告順序隔離並抽取等量有效牌；來源卡最後棄置。沿用已決議 OD-07、OD-08。
- 共用手牌前置條件、HAND_CARD 逐步查詢及安全抽牌摘要；公開棄牌卡種，不向其他席公開實例 ID。
- AFK 終局沿用狀態到期處理。
- 30 / 36 種卡牌已加入引擎；偵察、五種天災及九項未批准 OD 不變。V2_BALANCED 仍不可建立正式對局。
- 新增整軍及 AFK 回歸測試；CI 尚待驗證，沒有 AI 平衡模擬。

## V2-C.2 — Defense, Tactics & Status Effects（2026-12-12，`feat/v2-c2-defense-tactics-status`）
純 TypeScript 引擎，沒有玩家入口、沒有 UI / Runtime / AI 變更、沒有模擬（0 場）。V1 規則、Ruleset 內容雜湊、Replay 語意不變；前 23 種卡的名稱、AP、效果不變。
- OD-10、OD-14、OD-15 依 V2-C.2 需求文件定稿（2026-12-12），已同步 OPEN_DECISIONS_V2、CARD_CATALOG_V2、STATUS_EFFECTS_V2。
- 新增 6 種卡（累計 29 / 36）：救援、鐵壁、固若金湯、邊打邊退、奮勇、連環計。新 schema `AttackThenMove` / `DoubleAttack`（序列卡，`kinds` 逐步種類、同一棋子的後續選項只有 `CELL` / `TARGET`）。
- 狀態系統：`GameStateV2.statuses`、`engine/status.ts` 生命週期表；奮勇加成與消耗只在 `attackV2`；移動 / 距離各一個狀態感知閘門（原始碼掃描測試）。新事件 `UNIT_HEALED`、`VALOR_GAINED`、`VALOR_CONSUMED`、`VALOR_EXPIRED`；新錯誤碼 `TARGET_AT_FULL_HP`、`STATUS_ALREADY_ACTIVE`；最大護盾 3。
- F01 合法查詢以手牌實例為準；F02 已註冊牌組一律用 Registry 定義建立；F03 狀態統一作用於原子效果、查詢、Preview；F04 只記錄 V2-D 需要 lazy candidate enumeration。
- 測試牌組 `V2_DEFENSE_TEST`（30 張，開發 / 測試用）；`V2_BALANCED` 仍不能開局。
- 測試 1,941 → 1,973（+32：`defense-tactics-cards` 11、`valor-status` 9、`defense-legal` 12）。

## V2-C.1 — Advanced Movement & Attack Cards（2026-12-12，`feat/v2-c1-advanced-movement-attack`）
純 TypeScript 引擎，沒有玩家入口、沒有 UI / Runtime / AI 變更、沒有模擬（0 場）。V1 規則、Ruleset 內容雜湊、Replay 語意不變；V2-B 的 12 種卡未改動。
- 使用者批准 OD-11（順序）、OD-12、OD-18（寒霜以外）（2026-12-12），已同步 OPEN_DECISIONS_V2 與 CARD_CATALOG_V2。
- 新增 11 種卡（累計 23 / 36）：行軍、轉陣、急行軍、換防、全軍出擊、重擊、萬箭齊發、鐵騎衝鋒、精準射擊、橫掃千軍、決戰。新 schema `MultiMove` / `DoubleMove` / `Swap` / `MultiAttack`、事件 `UNITS_SWAPPED`、Ruleset 資料 `cardMoves.reposition` / `cardMoves.charge` / `cardValues.heavyStrikeBonus`。
- 序列卡唯一步驟規則（`cards/sequence.ts`），Resolver、完整列舉、逐步查詢共用；前綴驅動列舉（`legal/sequence-legal.ts`）取代笛卡兒積；`nextChoicesV2` 對序列卡只看下一步，並支援 `expectedStateVersion` / `stale`。
- F08 已註冊牌組 ID 必須是註冊內容；F09 每席恰好一王、終局盤面一致、每個原子步驟後的完整性檢查；F10 隱藏資訊卡前置條件合約（只寫文件）。
- 測試牌組 `V2_ADVANCED_TEST`（30 張，開發 / 測試用）；`V2_CORE_TEST` 不變；`V2_BALANCED` 仍不能開局。
- 測試 1,900 → 1,941（+41：`advanced-cards` 20、`advanced-legal` 14、`advanced-invariants` 7）。

## V2-B — Core Card-driven Game Engine（2026-12-12，`feat/v2-b-core-card-engine`）
純 TypeScript 引擎，沒有玩家入口、沒有 UI / Runtime 變更、沒有 AI、沒有模擬（0 場）。V1 規則、Ruleset 內容雜湊、Replay 語意不變。
- `src/game/v2/`：`RulesetV2`（`v2.0`）、`GameStateV2` / `PlayerStateV2`（每席 AP）、`GameActionV2`（只有 PLAY_CARD / END_TURN / SURRENDER）、`GameEventV2`、36 種卡表資料、12 種核心卡的 registry / parser / resolver、抽牌批次（無效重抽、燒牌、批次隔離、來源卡最後）、交易式結算、終端前綴、完整合法列舉、`NextChoicesQueryV2`、確定性 / 隱藏資訊 Preview、狀態不變式。
- `src/game/config/core-rules.ts` 與 `src/game/engine-adapter.ts`（`FamilyTypes`、`MatchEngineAdapter`、`bindMatch`）；`planMovement`、ZoC、`computeDamage`、`getCounterBonus`、`loneKingTimeoutAtTurnEnd` 只放寬參數型別。
- 使用者批准 OD-01、02、03、07、08、09、19、21、23（2026-12-12），已同步各規格。
- 測試 1,817 → 1,869（+52；V2 共 52 個測試，`tests/game/v2/`）。
- **V2-B.1（同一 PR #16，可靠性修正）**：F01 對局建立完整軍備 / 佈陣驗證；F02 軍令、補給的合法查詢不再執行抽牌（只走前置檢查）；F03 保守的 `mayReshuffle`；F04 合法宣告帶 `expectedStateVersion`；F05 擴充狀態不變式、固定牌組容量與卡牌實例守恆；F06 受控 `createV2Adapter`；F07 列舉修剪（與暴力參考完全相同，8 張手牌查詢 9.71 → 1.28 ms）。測試 1,869 → 1,900（+31）。

## V2-A — Card-driven Warfare Specification & Architecture（2026-12-12，`docs/v2-a-card-driven-warfare-spec`）
只有規格與架構文件，沒有實作 V2 Engine、沒有修改 V1 規則 / 數值 / Engine / UI、沒有模擬（0 場）。
- 新增 `docs/v2/`：Ruleset v2.0 規則、36 種卡牌形式化規格、AP 與牌庫、狀態效果、預設與測試牌組、引擎架構與版本隔離、AI 遷移、平衡假說、測試規格、開發計畫、待決事項（OD-01 ~ OD-24）。
- 新增紙面計算 `scripts/analysis/v2_paper_math.py` 與測試（Python unittest 39 → 45）。
- PROJECT_HANDOVER 標示 V1（凍結）/ V2（規格中）狀態。
- **V2-A.1（同一 PR #15，Review 修正）**：F01 固若金湯需要步 / 弓 / 馬任一（只剩主帥時自動重抽）＋ 36 種「抽牌有效性 vs 出牌合法性」對照；F02 統一抽牌批次隔離（自動重抽、燒牌、整軍棄置、來源卡）；F03 換防推薦語意（仍待決 OD-18）；F04 多段卡 A / B / C 三類與終端前綴宣告；F05 V2-B 核心 12 種與 `V2_CORE_TEST` 牌組、未實作卡牌規則；F06 確定性 / 隱藏資訊 Preview、AI chance boundary 與決定性預算、noninterference 測試；F07 紙面模型修正並重新計算；架構檢查（重疊 CardId、家族 parser、Replay engine 隔離、共用函式稽核、`FamilyTypes` / `BoundMatch`）。Python unittest 45 → 54。OD-01 ~ OD-24 全部仍待決。
- **V2-A.2（同一 PR #15，最後一輪規格修正）**：F08 棄牌順序（來源卡獨立於批次隔離區、最後進棄牌堆）與 Python 模型 / 測試一致；F09 偵察預覽改為 `mayEnterChoice`，完整偵察偽程式碼（牌庫不足、洗回、全部無效、選牌區清理、`picked` 0 / 1、底部順序、超時、投降守恆）；F10 UI 逐步宣告查詢合約（CARD_CATALOG_V2 §2.14）；F11 「每回合約 1.15 張」改稱簡化穩態估計，重新計算紙面報表。Python unittest 54 → 59。OD 全部仍待決。

## Phase 3D — Playable MVP & Deployment Readiness（2026-12-11，`feat/phase-3d-playable-mvp`）
定位為 **Local Playtest MVP v0.1.0**。沒有修改規則、兵種 / 卡牌數值與 AP、孤王、騎兵正式設定、AI、回合時間政策；沒有重構 Engine 或 AnimationDirector；沒有模擬（0 場）。
- F08 Presentation Store 播放操作（`markThrough` / `setBoard` / `dequeue` / `skip`）強制需要 stream + owner Guard；`reset(stream)` 為 Binding 專用正式重置。
- F09 命中同步：箭矢抵達 / 近戰最遠點 = DAMAGE 步驟開始（`impactFraction`、`lungeKeyframes`、`arrowKeyframes`、刀光延遲）。
- F10 卡牌飛行期間 `<details>` 展開收合、棋盤 / 頁面尺寸變化也會取消飛行（事件驅動、無逐幀量測）。
- 玩家介面：首頁版本標示、v1.4-playtest「尚未完成平衡驗證」、設定畫面規則入口、錯誤頁 / 404 頁 / 對局無法開始恢復畫面、「返回首頁」。
- 文件：新增 `docs/PLAYTEST_GUIDE.md`；README、PROJECT_HANDOVER（含 Vercel 部署步驟）、PHASE3_IMPLEMENTATION_PLAN、TESTING_SPEC §30。
- 測試 1,810 → 1,817（+7）；`product-acceptance.py` 新增 `mvp` 組（`--prod` 指向無開發頁的正式建置）。

## Phase 3C.1 — Animation Reliability & Combat Polish（2026-12-11，同一 PR #13）
沒有修改 Engine 規則、兵種 / 卡牌數值、孤王、AI、正式計時政策；沒有模擬（0 場）。細節：`docs/ANIMATION_SPEC.md` §12。
- F01 Presentation Store owner 世代，所有破壞性操作驗證 stream + owner；舊 Director dispose 只清自己。
- F02 播放中切 OFF 立即略過；其他速度下一步生效；OFF → 正常不重播。
- F03 WAAPI 不存在 / 丟例外、Render 例外 → 安全略過並改為即時套用。
- F04 隱藏分頁即時套用、不累積、不重播。
- F05 輪到玩家時最多等 1 秒；播放中提交一律拒絕（投降先略過）。
- F06 卡牌飛行保存起點 + viewport，版面改變時取消飛行。
- F07 歷史上限、cast 起點清理。
- 手感：出牌 彈出 → 飛行 → 落定；HP 在傷害步驟才變；騎兵殘影。
- 測試 1,790 → 1,810（+20）；`product-acceptance.py` 新增 `rel` 組與 4 支影片。

## Phase 3C — Animation & Combat Feedback（2026-12-11，`feat/phase-3c-animation-combat-feedback`）
沒有修改 Ruleset、兵種、卡牌效果 / AP、孤王、AI、計時政策；沒有模擬（0 場）。細節：`docs/ANIMATION_SPEC.md` §11。
- 事件驅動動畫：投影事件加入公開 `batch`；`animation-timeline.ts`（事件 → 步驟、Presentation reducer）；`AnimationDirector`（可注入時間、stream / token 隔離、不重播歷史、略過、失敗恢復、追趕播放、積壓上限）；Presentation Store 加入 `board`、`setBoard`、`markThrough`、速度 `OFF`。
- 十種卡牌、基本移動、四種攻擊、傷害 / 護盾吸收 / 破裂 / 取得、陣亡、抽牌、棄牌、戰術轉換、回合橫幅、終局印章；結算等最後一擊播完（或略過）才出現。
- 設定：動畫速度 正常 / 快速 / 簡化 / 關閉（存入 Preferences；減少動態與系統設定 → 簡化）；播放中「略過 ⏭」與速度切換。
- PR #12 P2：**F08** 戰術轉換「剩餘額度」與「目前是否可轉換（合法操作）」分開顯示；**F09** 提交被拒時以 `clearIfOwner` 重新讀取 Store，只清除同一操作的選取；**F10** 效果用棋盤相對百分比定位，卡牌飛行在開始時才讀取矩形，不快取座標。
- 戰況紀錄改用自己的事件游標（不再與動畫共用破壞性佇列）。
- 開發局面新增 `finale`（主帥擊殺終局驗收）。
- 測試 1,760 → 1,790（+30）；`product-acceptance.py` 新增 `anim` 組與 6 支正式產品影片。

## Phase 3B.1 — Interaction Reliability & Mobile UX Refinement（2026-12-11，同一 PR #12）
沒有修改 Ruleset、兵種、卡牌效果 / AP、孤王、AI；沒有模擬（0 場）。
- **F01**：操作在「開始時」記住 event stream / viewer / view version / client action id（`beginOperation`、Interaction Store `origin`），提交時用原始身分（`createOperationSubmitter` 把原始 view version 當 `expectedViewVersion`）；適用棋子、卡牌、多步宣告、拖曳、棄牌、效果選單、投降確認、佈陣。舊操作即使在新狀態仍合法也會被丟棄。`bindMatchStores().submit()` 可帶入原始 `expectedViewVersion`。
- **F02**：`DragTracker` 拖曳 session（pointer id、項目、原始身分、階段）；view version / stream / viewer 改變、超時、重置、Escape、pointercancel、視窗失焦 / 隱藏、卸載都立即取消（移除 ghost、全域監聽、選取，不執行 onDrop）；其他 pointer 與 pointerup 後的 click 不重複提交；佈陣拖曳同樣處理。
- **F03**：`preview-summary.ts`：目標標籤只用該目標的傷害事件（同目標多次攻擊加總、護盾 / 相剋 / 擊殺各自計算）；整張卡合計另外顯示。
- **F04**：鐵騎衝鋒選完終點後，瞄準線從宣告的終點出發並標示終點（不移動正式棋子）。
- **F05**：不完整宣告只高亮、不顯示數字；兩種模式只有在兩個預覽都成功且相同時才自動選擇。
- **F06**：Mobile 戰鬥改為單欄：頂部（回合 / 上限、AP、時間）→ 敵方摘要 → 棋盤 → 提示 → 手牌（數量、轉換狀態）→ 底部固定操作列（結束回合、取消、完成出牌；≥ 44px；safe area）。棋盤到手牌 68px（原約 140px）。
- **F07**：Mobile 精簡資訊：敵方各兵種存活數、手牌 / 牌庫 / 棄牌（可展開公開棄牌）、己方手牌 / 上限、戰術轉換、孤王倒數、可展開戰況。
- 其他：調兵等「Normal Move」改為「一般移動」；AP 顯示「可用 / 本回合上限」（第一回合 1/1）；「僅可轉換」與「不可用」卡牌分開標示；桌面手牌緊貼棋盤；重開對局或換 viewer 時戰況、Modal、Hover、單位快取、選取全部重置（畫面以 event stream 為 key）。
- 測試 1,738 → 1,760（+22）；`product-acceptance.py` 新增拖曳超時 / Escape、過期操作、跨對局、多目標預覽、衝鋒方向、Mobile 版面幾何檢查。

## Phase 3B — Core Battle Interaction & Player UI（2026-12-11，`feat/phase-3b-core-battle-interaction`）
沒有修改任何 Ruleset、兵種數值、卡牌效果 / AP、孤王規則、AI；沒有執行模擬；沒有重構 Runtime。細節：`docs/PHASE3_IMPLEMENTATION_PLAN.md` Phase 3B。
- PR #11 P2 修正：**F08** AI 回覆完整驗證（`isAiDecisionResponse`：requestId、ok、`nextRandomState` 用 `isAgentRandomState`、成功需 action、失敗需 reason），WorkerAiRunner 與 Controller 都檢查，格式錯誤不碰 Agent RNG、走既有復原 / fallback；**F09** `bindMatchStores().submit()` 只在提交前後 stream 與 viewer 相同時更新 `lastSubmit`；**F10** Presentation Store 需由 `reset(stream)` 設定目前 stream，舊 stream 的 `enqueue` 被忽略（不切換、不還原），eventStream 加上 Controller instance id（重建 Runtime 不再撞名）。
- Runtime 小擴充（不改規則）：`previewAction(seat, action)`（BASIC_MOVE / BASIC_ATTACK / PLAY_CARD 在引擎副本試算，只回公開差異）；開發用 `startDevScenario`（只有 devDiagnostics Runtime 可用）與 `runtime/dev-scenarios.ts`。
- 正式玩家介面：首頁、對局設定、秘密佈陣、亮陣、戰鬥（棋盤優先出牌、拖曳 / 點擊、傷害預估、⇄ 0 AP、完成出牌、效果選單、棄牌、計時 / ∞、投降確認）、本機雙人換手遮罩、AI 回合顯示、孤王倒數、結算、規則頁、設定頁；Mobile 390 / 360。
- 新增 `scripts/web/product-acceptance.py`（正式產品瀏覽器驗收）；截圖與短片由此腳本產生到 `design/screenshots/phase3b/`（不進 git，與既有截圖慣例相同）。
- 測試 1,676 → 1,738（+62）。

## Phase 3A.1 — Runtime Reliability & Information Boundary Fix（2026-12-11，同一 PR #11）
沒有修改 v1.3 / v1.4-playtest 數值、騎兵規則、回合時間選項、AI 權重；沒有新增模擬。細節：`docs/LOCAL_MATCH_RUNTIME.md` §9。
- F01：AI 結果與真人遵守同一 deadline；過期結果不改 GameState / Agent RNG，timeout 後重新驗證 generation / requestId / viewVersion / 行動方。
- F02 / F06：`WorkerAiRunner` 移入 runtime（可注入 Worker / Scheduler）；保存完整 pending 請求；啟動失敗、postMessage 例外、error、messageerror、格式錯誤、10 秒 Watchdog 皆轉交 Inline Runner；取消不復活、不重複 RNG / 提交；AI 例外 → `AI_ERROR` → 安全 fallback；所有 AI 計時器有完整生命週期。
- F03：一般玩家 API 只對本機玩家座位回私有投影；AI 座位與非法 viewer → 公開觀戰投影；revision 與通知改為逐 viewer（秘密佈陣不洩漏活動）。
- F04：AI 操作必須是 AI 座位，否則不執行並走 fallback（不替人類投降 / 改軍隊）。
- F05：`bindMatchStores`：viewer 與 view 原子更新、換手 / 重置先清 Interaction / Presentation、清除 lastSubmit；Presentation 游標依 stream 隔離。
- F07：Snapshot 與事件深度凍結。
- 其他：clientActionId 依座位隔離；重入通知修正（不再讓訂閱者停在過期 Snapshot）。
- CI：三個完整對局整合測試設 30 秒（coverage 下 6.7 秒超過預設 5 秒，非卡住）；Next build 改為獨立 job。
- 測試 1,638 → 1,676（+38）；瀏覽器檢查 17 → 20 項。

## Phase 3A — Local Game Runtime & v1.4 Playtest Ruleset（2026-12-11，`feat/phase-3a-local-game-runtime`）
Gameplay UX V2.1 已通過 Design Review。沒有修改 v1.3 / v1.2-baseline / 實驗規則、其他兵種數值、卡牌效果、孤王規則、AI 權重；沒有執行大型模擬。
- **Ruleset `v1.4-playtest`**（使用者批准的真人測試規則，**未平衡驗證**）：v1.3 + 騎兵 Basic Move 直線 1~2 格。新增 `PLAYTEST_RULESETS`、`getPlaytestRuleset`、`getShippedRuleset`；`FORMAL_RULESETS` 與 `DEFAULT_RULESET`（v1.3）不變；Simulator 可解析 `v1.4-playtest`（不可 patch）。設計原型改為 re-export Engine 物件。
- **前端專案**：Next.js 16.5.1（App Router、Turbopack）、React 19.3.1、Tailwind CSS 4.3.5、Zustand 5.1.0；`npm run dev / build / start`；`tsconfig.web.json`（Engine 的 tsconfig 維持無 DOM）；既有依賴版本 0 變動。
- **Local Match Runtime**：`LocalMatchController`（唯一持有 MatchState）、`MatchRuntime` 介面（ACCEPTED / REJECTED / STALE / WRONG_SEAT / TIMEOUT）、Match Settings（不限時 / 30 / 45 預設 / 60 / 90、佈陣 60）、deadline 制 `TimerController`、PlayerView / 合法操作 / 事件投影、AI Host（Web Worker，`BASELINE_1D1B`）、三個 Zustand store（Match View / Interaction / Presentation 契約）。
- **`/dev/runtime`** Runtime Debug Page（只在 `next dev`，或 `PAPER_TACTICS_DEV_PAGES=1`）；`scripts/web/runtime-smoke.py` 瀏覽器檢查。
- CI：engine job 加入 `npm run build`；覆蓋率納入 runtime / store 並另設門檻。
- 測試：1,560 → 1,638（+78）；新增模擬 8 場 + 2 場固定種子 AI 對局。
- 文件：新增 LOCAL_MATCH_RUNTIME、FRONTEND_ARCHITECTURE、PHASE3_IMPLEMENTATION_PLAN、DESIGN_INDEX；更新 UI_DESIGN_BRIEF、PROJECT_HANDOVER、GAME_RULES、DECISION_LOG §5.17、TESTING_SPEC §24、DEVELOPMENT_PLAN、PHASE3_FRONTEND_HANDOFF（H1 完成）。

## Phase 2 — Gameplay UX V2.1 Final Refinement（2026-12-10，同一 PR #10）
只處理 Design Review F01–F05；美術、兵種數值、卡牌 AP / 效果、AI、正式引擎、v1.3 皆未修改；沒有執行模擬。細節：`docs/UX_REFINEMENT_V2.md` §8。
- F01：所有新版設計稿統一回合時間 不限時／30／45（預設）／60／90；設計系統頁加入 ∞ 計時器。
- F02：單行提示、可用卡狀態、目標上方預估（傷害 / 擊殺、剋 +1、盾 n）、帶箭頭的攻擊方向線。
- F03：出牌動畫改為 手牌浮起 → 飛向目標 → 放大＋水墨印記 → 效果 → 進棄牌堆；受擊與傷害重疊；單次出牌約 0.57~0.73 秒。
- F04：Mobile 選卡不插入面板（提示在狀態列、按鈕在固定操作列、選單浮在手牌上方）；390 / 360px 棋盤不位移；堅守陣地選單顯示護盾 +2 / +1；360px 頂列不換行。
- F05：騎兵三組情境 A / B / C（`cav-a-open`、`cav-b-blocked`、`cav-c-zoc`）與示範；確認需在 Phase 3 同步正式引擎。
- 交付：`design/screenshots/v21_deliver.py`（只產生受影響的 22 張 PNG 與 7 支影片）；驗收 28 項；PHASE3_FRONTEND_HANDOFF 新增 §0（H1–H8）與 V2.1 狀態機。

## Phase 2 — Gameplay UX Refinement V2（2026-12-10，同一 PR #10）
正式引擎、v1.3、AI、成本、卡牌效果、孤王規則皆未修改；沒有重跑實驗或校準。細節：`docs/UX_REFINEMENT_V2.md`。
- 回合時間：開局前選 不限時／30／45（預設）／60／90；不限時顯示 ∞、不會超時；行動與棄牌共用；佈陣 60 秒。
- 出牌流程：棋盤優先；兩種模式的卡不先選模式；完整宣告最後一下即送出；效果不同才顯示就地小選單；「完成出牌」；萬箭齊發 / 鐵騎衝鋒卡旁 ⇄ 0 AP；桌面拖曳 / hover 放大；預覽傷害標籤與攻擊方向線；Esc / 空白取消；基本攻擊不再確認（設定可開）。
- 動畫：出的卡以小卡從手牌飛到棋盤邊、結束後飛入棄牌堆（取代中央卡名橫幅）。
- 真人測試規則 `v1.4-playtest`（原型限定）：騎兵基礎移動 1~2 格；對局設定可切回 v1.3。`npm run design:check` 以真引擎檢查 §8 回歸項目（含 AI、PlayerView、Replay 版本相容）。
- 新情境 `cav-2`、`cav-zoc1`、`timer-unlimited`、`card-flow`；新示範 `cav-2`、`cav-zoc1`、`cav-2-attack`；新截圖 `*-v2-*`；驗收腳本 `design/screenshots/v2_acceptance.py`。

## Phase 2 Addendum — Game Animation & Combat Feedback（2026-12-10，同一 PR #10）
規則、數值、引擎、AI 都不變；沒有執行模擬。
- 事件驅動動畫：`design/prototype/src/anim.ts`（`Stage`：投影事件 → 動畫佇列 → Presentation State），接入所有戰鬥操作與 AI 回合；輸入鎖定、略過、正常 / 快速 / 簡化、`prefers-reduced-motion`。
- 效果：選取、合法提示、移動（高速 / 旋身 / 阻擊）、四種攻擊（印章斬、墨刃、弧線箭、突擊）、十張卡牌、傷害 / 相剋 / 卡牌加成、護盾、陣亡、抽牌 / 棄牌 / 戰術轉換、AP、回合切換、佈陣鎖定、亮陣、孤王觸發與最後回合、終局（斬首 / 攻陷 / 孤王 / 和局）、結算印章。
- Animation Showcase `#/animations`（33 個示範，28 個由引擎真實事件驅動）。
- 文件：`docs/ANIMATION_SPEC.md`；更新 DESIGN_SYSTEM、UI_PROTOTYPE_SPEC、PHASE3_FRONTEND_HANDOFF、DECISION_LOG（T-2-7～9）。
- 匯出：`design/screenshots/record.py`（showcase-all.mp4、mobile-battle.mp4、29 個 GIF）；PNG 88 張。

## Phase 2 — UI/UX Design & Interactive Prototype（2026-12-10）
規則、數值、`ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`、`AI_POLICY_VERSION`、預設 AI、所有 hash 都不變；沒有執行任何模擬。
- 互動原型 `design/prototype/`（單一 HTML，打包正式引擎 v1.3）：主畫面、對局設定、秘密佈陣、等待與亮陣、戰鬥（選取、移動、攻擊預覽、10 張卡牌、模式選擇、多步驟宣告、戰術轉換、棄牌、孤王倒數、AI 逐步播放）、本機雙人遮蔽、結算（7 種原因）、規則與設定、開發者沙盒（預留）、設計系統頁、畫面流程頁、39 個情境。
- 文件：`DESIGN_SYSTEM.md`、`UI_PROTOTYPE_SPEC.md`、`PHASE3_FRONTEND_HANDOFF.md`；更新 PROJECT_HANDOVER、DEVELOPMENT_PLAN、DECISION_LOG §5.14。
- 工具：`npm run design:build`、`npm run design:typecheck`（併入 `typecheck`）、`design/screenshots/capture.py`（81 張 PNG）。

## Phase 1E.1 — UI Design Handoff Fix（2026-12-10，同一 PR #9）
規則、數值、Engine 判負語意、AI、所有 hash 都不變；沒有新增模擬。
- F01：`docs/UI_DESIGN_BRIEF.md` §11 重寫孤王倒數顯示契約（全域回合 / 剩餘己方回合 / 是否含本回合 / 截止回合 / FINISHED 歷史，雙孤王、DISCARD、最後一回合、回合上限先到）；新增共用純函式 `getLoneKingCountdowns`（`src/game/view/lone-king-countdown.ts`，公開 API）。確認「在己方回合成為孤王」在正式合法操作中不可達，GAME_RULES §7.6 範例修正。
- F02：戰術轉換順序（先抽替換卡、再把來源卡移入棄牌堆、最後用掉額度）。
- F03：只有兩種用法的卡才顯示模式選擇；戰術轉換標示 0 AP；專屬不可用 ≠ 轉換不可用。
- F04：`rulesetIssues()` 使用範圍確認（僅測試）；沙盒自訂 ruleset 驗證需求寫入 §14。
- F05：移除「Go 後端」，改為 Server-authoritative Online Multiplayer（引用 Q15）。
- 其他：資訊邊界（§0）、投降只在 BATTLE、佈陣 Undo 待開發、hot-seat 遮蔽流程、結算歷史資料來源。
- 測試：`tests/game/view/lone-king-countdown.test.ts`（6）；API 匯出清單 +1；Vitest 1,554 → 1,560；覆蓋率 95.16 / 91.09 / 98.86 / 96.87。

## v1.3 — Phase 1E Ruleset Finalization（2026-12-10）
使用者批准 A3。正式 ruleset **`v1.3`** = `v1.2-baseline` + 孤王倒數（GAME_RULES §7.6）；其他所有數值不變。`ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`（2）、`AI_POLICY_VERSION`（1D.3a）、預設 AI 不變；`v1.2-baseline` 內容 hash（`99f62725…`）、正式 7,200 場 manifest（`52111dbe…`）與所有歷史實驗不變。**v1.3 未做正式 7,200 場平衡驗證。**
- 規則：孤王後再進行 5 個己方完整回合，截止回合 TURN_END 判負（`LONE_KING_TIMEOUT`）；倒數中可斬首 / 攻陷反勝；初始 King-only 豁免（需真人驗證）。
- 程式：`Ruleset.loneKing` 正式欄位、`src/game/config/v1.3.ts`、`FORMAL_RULESETS` / `getFormalRuleset`、`DEFAULT_RULESET = V1_3`；`resolveRuleset` 接受正式 id；`effectiveGameRules`、`rulesetIssues`。
- 相容性：v1.2 對局照常驗證與 replay；replay 拒絕跨版本；模擬結果記錄 ruleset id 與 hash。
- 小修：`competitiveBySide` 拒絕重複結果；lone-king-terminal-sim 的 `loneAtTurn` 同時排除 null / undefined。
- 測試：v1.3 等價與相容性（單元 10 + 模擬 4）、重複結果 1；Vitest 1,539 → 1,554（+15）；覆蓋率 95.14 / 91.05 / 98.86 / 96.86；新增模擬 20 場。
- 文件：新增 `UI_DESIGN_BRIEF.md`（Phase 2 設計輸入）；更新 GAME_RULES、GDD、DECISION_LOG §5.12、DEVELOPMENT_PLAN、RULESET_RECOMMENDATION、TESTING_SPEC、PROJECT_HANDOVER。

## Phase 1D.3b.1 — Endgame & Balance Report Fix（2026-12-10，同一 PR #8）
正式規則、AI、正式 7,200 場結果（digest `dcd60a37…`、manifest `52111dbe…`）與所有歷史實驗結果都不變；沒有重跑任何實驗（新增模擬 32 場，僅用於回歸 / 重現）。
- F01（P1）：孤王合法終局（倒數中 / 初始孤王被斬首）不再被狀態驗證誤判；終局歷史保留。
- F02（P1）：balance-report 陣容 / 對戰分數改用 aggregator 的競爭口徑（排除鏡像、`competitiveMatchCount`、零樣本 null）；重新產生所有平衡報告；選擇結果不變，A3 仍通過護欄。
- F03（P2）：正式 ruleset 比較必須有已驗證的差異契約（`rulesetContractIssues`），缺少時拒絕或僅探索性。
- F04（P2）：倒數截止回合上下限（剩餘己方回合 ≤ ownTurns、不早於目前回合）。
- 測試 +27（Vitest 1,512 → 1,539）；覆蓋率 95.13 / 91.00 / 98.86 / 96.85。

## Phase 1D.3b — Ruleset Sensitivity & Formal Balance Experiments（2026-12-10）
正式 `v1.2-baseline`、`ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`、`AI_POLICY_VERSION`（1D.3a）、正式預設 AI 都不變；baseline 內容 hash、S1 manifest（`52111dbe…`）與 baseline 結果 digest 不變。
- 前置：worker 終止未確認 → 停止派發、不替換、INTERRUPTED checkpoint；`rulesetComparisons` 差異白名單；分層 bootstrap、Holm、零配對 p = N/A。
- 實驗性規則：`LONE_KING`（ARMY_ELIMINATED / COUNTDOWN）完整整合 engine、驗證、PlayerView、AI 沙盒 / 立即勝利 / 評估、replay、模擬器、結果驗證；`ZONE_OF_CONTROL`（GALLOP_EXEMPT / OFF）；`execution.endgameDiagnostics`。
- 修正：結果驗證改由 manifest 的部署取得自訂陣型組成（K0 之前被誤拒）。
- 工具：`balance-configs.ts`、`balance-report.ts`。
- 實驗：screening 1,056、初始孤王 96、卡牌 AP 交叉 128、獨立確認 1,152、跨 profile 384、正式 7,200 場基準。
- 文件：BALANCE_EXPERIMENT_PLAN（事前）、BALANCE_EXPERIMENT_REPORT、LONE_KING_EXPERIMENT、RULESET_SENSITIVITY_REPORT、RULESET_RECOMMENDATION。
- 測試 +46（Vitest 1,466 → 1,512）。

## Phase 1D.3a.1 — Paired Experiment Statistical Integrity（2026-12-10，同一 PR #7）
Ruleset、`ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`、`AI_POLICY_VERSION`（1D.3a）、所有 AI profile 與正式預設（BASELINE_1D1B）都不變；S1 manifest hash 不變（`52111dbe…`），仍未執行。
- F01 / F02：新增 `statistics/pairing.ts`（`pairRuns`、`POLICY_COMPARISON` / `RULESET_COMPARISON` 契約、STRICT / PARTIAL、pairing identity、完整性欄位）；`pairedComparison` 只接受已驗證配對，每項估計附 n；每場比率平均差與總和比率差分開。`calibration-report.ts` 的 `loadRun` 保留 manifest / hash / config / index，新增 `--contract`、`--partial`。
- F03：exact McNemar 改為對數空間（`mcnemarExactLog`、`mcnemarExactLog10`），非法輸入拋出 RangeError；bootstrap 驗證 iterations / seed / 有限值；`assertFiniteReport`。
- F04：worker shutdown watchdog（`execution.watchdog.shutdownTimeoutMs`，預設 10 s）、`postMessage` 失敗處理、`terminate()` 拒絕的回報。
- F05：基本動作指標改名（`basicAttackUnusedTurnRatio`、`basicMoveReversalRatio`、`basicMovesCreatingAttackRatio`）並說明範圍；engagement schema 不變。
- 以本機原始結果重建 `tuning-comparison.json`（48 × 3）、`validation-comparison.json`（144）：完整配對，數值與 1D.3a 相同。
- 測試 +33（1,433 → 1,466）。

## Phase 1D.3a — AI Calibration & Combat Engagement（2026-12-10）
Ruleset `v1.2-baseline`、`ENGINE_VERSION` phase-1c、`ENGINE_RANDOM_VERSION` 2 不變；沒有遊戲數值或規則變更。`AI_POLICY_VERSION` 1D.1b → **1D.3a**（預設策略行為逐場不變）；S1 manifest hash `d4c508c0…` → `52111dbe…`（cases / seeds 不變，仍未執行）。
- Worker watchdog（初始化 / 每場逾時 → WORKER_FAILURE、terminate 後替換、timer 清除）。
- 驗證器：陣容成本與位置重建、BUDGET_VIOLATION 證據、`engagement` 選用區塊驗證；違規原因列出條件。
- Engagement 診斷（`execution.engagementDiagnostics`），case-study / calibration-configs / calibration-report 工具，配對統計（McNemar、paired bootstrap）。
- AI：評估模型 `TURN_END_1D3A`（4 個權重鍵，預設 0）；校準 profiles（BASELINE_1D1B、CANDIDATE_A/B/C、ARCHER_PRESSURE）。
- 校準：tuning 192、獨立驗證 288、交叉驗證 48、弓兵 56 場；正式預設 AI 保留 BASELINE_1D1B（AI_CALIBRATION_REPORT）。
- 新文件：AI_CALIBRATION_PLAN、AI_CALIBRATION_REPORT、ARCHER_PRESSURE_PROFILE、PROJECT_HANDOVER。
- 測試 +53（Vitest 1,380 → 1,433）；S1 pinned hash 更新。

## Phase 1D.2b — Persistence & Concurrency Boundary Fix（2026-12-10，同一 PR #6）
Ruleset、`ENGINE_VERSION`、`ENGINE_RANDOM_VERSION`、`AI_POLICY_VERSION` 都不變；沒有規則、數值、AI 或戰鬥結算變更；manifest 不變（S1 hash `d4c508c0…`）。
- F08：run lock 改為 fail-closed（從不自動刪除既有 lock；`parseLock` 嚴格 schema；`probePid` 區分 ESRCH / EPERM / 未知；`diagnoseLock` 診斷與人工恢復訊息；lock 寫入 / fsync 失敗安全處理）。resume 子集合選擇改在 lock 與所有權驗證之後讀取；已知結果檔 / 目錄為 symlink 或型別不符時拒絕。
- F09：`validateSimulationResult` 補齊陣容驗證（對照 manifest）、`report` 全部必要欄位、SeatMetrics、卡牌統計與實作推得的關係、和局訊號與分類、AP 交叉一致與比例、每席搜尋預算對照 StrategyConfig、BUDGET_VIOLATION 證據規則、SURRENDER / AFK 實驗政策；修正 1D.2a 對中途失敗結果錯誤要求 AP 相等（會使真實失敗無法保存）。
- F10：`writeAll` 完整寫入契約與可注入 `WriteOps`，用於 LineAppender、writeAtomic、lock、JSONL 補換行；LineAppender 寫入失敗後拒絕再寫；writeAtomic 失敗刪除暫存檔。
- F11：watchdog 延後到 Phase 1D.3a，列為正式 7,200 場前置條件（設計：SIMULATOR_IMPLEMENTATION §8.11）。
- 測試 +18（Vitest 1362 → 1380），含真正的多行程 lock 競爭測試。300 筆歷史結果仍全部通過新驗證。

## Phase 1D.2a — Simulator Reliability & Data Integrity（2026-12-05，同一 PR #6）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_VERSION` `phase-1c`、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` `1D.1b` 都不變。沒有規則、數值、AI 或戰鬥結算變更；manifest 不變（S1 hash `d4c508c0…`）。
- F01：`scanJsonLines` / `repairJsonLinesTail`（位元組層級；中間壞行拒絕；驗證後才截斷或補換行）；`LineAppender` 關閉後拒絕寫入。
- F02：新增 `src/game/simulator/result-validation.ts`（`validateSimulationResult`、`assertValidResults`）與共用的 `computeResultDigest`；用於 checkpoint 載入、worker 結果、`sim:report`、`writeReport`。
- F03：worker pool 集中 idempotent abort、協定驗證、可注入 worker factory；主機改為「驗證 → artifact → JSONL」；abort 時寫入 INTERRUPTED checkpoint；worker 不再繼承 `--input-type`。
- F04：新增 `scripts/simulator/output-dir.ts`（所有權標記、realpath / symlink 檢查、安全 restart、fresh run 規則、單一寫入者 lock 與 stale lock 政策）；`sim:report`、`sim:manifest` 也持有 lock。
- F05：aggregate schema 2：competitive / behavioural / failed 樣本範圍與分母、預算分開、`notAttempted`；formation / strategy CSV 欄位改名並新增分母欄位。
- F06：`parseCheckpoint` 嚴格解析；checkpoint schema v2（`SUBSET_COMPLETE`），v1 可讀；checkpoint 超前 JSONL 時重跑並回報。
- F07：`artifactFileName`（可讀前綴 + 完整 case id 的雜湊）用於失敗檔、replay、replay-error、重現；retry-failed 移除舊失敗檔。
- §11：resume / retry-failed 沿用原執行的子集合選擇（之前會擴大為整份 manifest）。
- 測試 +44（Vitest 1318 → 1362）。歷史 pilot 報表保留；300 筆歷史結果通過新驗證，重建報表數字相同；Pilot C 重跑 digest 相同。

## Phase 1D.2 — Battle Simulator & Experiment Infrastructure（2026-12-05，PR #6）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_VERSION` `phase-1c`、`ENGINE_RANDOM_VERSION` 2、`AI_POLICY_VERSION` `1D.1b` 都不變。沒有規則、數值或 AI 決策變更。
- `src/game/simulator/`（純 TS）：`runHeadlessMatch`（8 種狀態、safety limits、每決策預算監控、陣容與先手驗證）、嚴格 experiment config、決定性 manifest（unique case id、canonical input key、重複偵測、鏡像、席位 × 先手平衡、CRN、seed 碰撞偵測）、experimental ruleset registry（內容 hash）、F01–F08、replay 取樣、統計（Wilson CI、三種勝率定義）、CSV / Markdown / JSONL、純 SHA-256。
- `scripts/simulator/`（Node）：worker pool、checkpoint / resume / retry / restart、失敗重現、report writer、benchmark、CLI（`npm run sim:*`）。
- Replay：新增 `createReplayAccumulator`（O(n)，結果與 schema 不變）。
- 新 dev dependency：`tsx`、`@types/node`（只供 scripts tsconfig）；`npm run typecheck` 檢查三個專案；ESLint / Prettier 涵蓋 `scripts/simulator`。
- 實驗設定：`experiments/configs/`（Pilot A / B / C、負面範例、benchmark、正式 7,200 dry run）；代表性結果：`docs/reports/simulator/`。
- 測試 +145（1173 → 1318）；`search-budget.test.ts` 根合法集合測試改為完整 key 比較；CI 新增 simulator job。
- 新文件：SIMULATOR_IMPLEMENTATION、EXPERIMENT_CONFIG_SPEC、EXPERIMENT_REPORT_SPEC、SIMULATOR_BENCHMARK_REPORT、SIMULATOR_PILOT_REPORT。

## Phase 1D.1b — Search Budget Boundary Fix（2026-12-05，同一 PR #5）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_RANDOM_VERSION` 仍為 2；`ENGINE_VERSION` 仍為 `phase-1c`。沒有規則、數值或玩法變更。`AI_POLICY_VERSION = '1D.1b'`。
- F08：所有搜尋預算改為真正的硬上限：`SearchWork.tryConsumeEvaluation / tryConsumeExpansion / tryConsumeGeneratedCandidate / tryConsumeCardCandidate`（先取得額度才做工作）；基礎移動 / 攻擊逐一計入；卡牌候選在呼叫 resolver 前原子消耗 generated + dry-run，被拒即停止列舉。`CardWork` 介面改為 `tryConsumeCardCandidate()`（內部）。
- F09：回合結束必然和局且 AP 低於最便宜行動時，戰術轉換不再加上用不到的卡牌效用（`cheapestActionCost`）。
- F10：1D.2 的 manifest 去重 / 樣本計算要求寫入 BALANCE_SIMULATION_SPEC 與 DEVELOPMENT_PLAN；歷史 manifest 與結果不變。
- Smoke runner 新增 `budgetViolations`（必須為 0，`smoke:ai` 斷言）、`maxWork`、`workCheckedDecisions`；比較報表新增 Budget Violations 列。
- 96 場 IN 重跑：1D.1a 實測 274 次超額 → 1D.1b 0 次；結果與回合數 96/96 相同。`docs/reports/ai-smoke-results/C-IN-1D1b.json`、`C-IN-1D1a-remeasured.json`。
- 測試 +35（Vitest 1138 → 1173）；`tests/bench/search-budget.perf.ts`。

## Phase 1D.1a — AI Decision Hardening & Draw Diagnostics（2026-12-05，同一 PR #5）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_RANDOM_VERSION` 仍為 2；`ENGINE_VERSION` 仍為 `phase-1c`。沒有規則、數值或玩法變更。`AI_POLICY_VERSION = '1D.1a'`。
- F01：評估模型 `TURN_END_1D1A`（放棄 AP 的機會成本、engagement、進展急迫度、和局感知回合結束）；PR #5 語意保留為 `LEGACY_1D1`。`completeTurn` 的和局判定抽成 `drawAtTurnEnd` / `previewPlayerTurnEnd`（行為不變）。
- F02：FIXED_PRESET / FIXED_COMPOSITION 嚴格、無 fallback（新失敗原因 `DEPLOYMENT_TARGET_UNREACHABLE`）；實驗 Host 陣型驗證與 `EXPERIMENT_CONFIGURATION_MISMATCH`。
- F03：生成預算、`SearchWorkMetrics`、耗盡原因；F04：獨立於預算的立即勝利偵測；F05：合併分開回報；F06：嚴格設定驗證（巢狀未知鍵、卡牌 id、null、非有限值、deep-freeze）、`validateStrategyConfigForRules`；F07：AgentContext 防護與契約文件。
- 診斷：END_TURN 原因、分差、`turnEndDraw`；主機端 `MatchAnalytics`（AP、首傷、重複盤面、和局訊號、逐卡統計）。
- 公開 API 新增：`AI_POLICY_VERSION`、`validateStrategyConfigForRules`、型別 `EvaluationModel`、`EndTurnReason`、`SearchWorkMetrics`、`BudgetExhaustionReason`。`StrategyConfig` 新增 `evaluationModel`、`search` 新增兩個預算欄位；`DEFAULT_WEIGHTS` 多一層評估模型（內部）。
- 測試 +76（Vitest 1062 → 1138）；`npm run smoke:experiment`（paired experiment，手動）；`scripts/reports/ai_smoke_compare.py`；benchmark 12 情境。
- 新文件：AI_DRAW_DIAGNOSTICS、AI_SMOKE_COMPARISON_REPORT；`docs/reports/` manifest 與結果 JSON。

## Phase 1D.1 — AI Strategy Engine（2026-12-05）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_RANDOM_VERSION` 仍為 2；`ENGINE_VERSION` 仍為 `phase-1c`。沒有規則、數值或玩法變更。
- P2-01：預設陣型依目前 Ruleset 完整驗證（resolver 與 AI 查詢共用）；實驗 Ruleset 下空白自動補足的適配政策；`placementsForComposition`。
- P2-02：`recordStep` 筆數上限；Replay 位元組上界與 1D.2 處理計畫（REPLAY_SPEC §9）。
- 新增 AI 策略引擎：`chooseAgentAction`、`createStrategy`、`getStrategyConfig`、`createStrategyConfig`、`createAgentRandomState`、`STRATEGY_IDS`；六種策略（Random、Aggressive、Defensive、Cavalry Rush、Balanced、Tactical）；佈陣三模式；評估函式；威脅分類；卡牌效用；Canonical Action；觀察式 Search Sandbox；Beam Search；診斷。
- 相容性：Phase 1C 的 `AgentStrategy {chooseAction}` 型別（沒有實作）改為 `{id, config, decide}`；`BattleView.turn` 新增兩個公開布林值。
- 測試 +68（Vitest 994 → 1062）；`npm run smoke:ai`（96 場，CI 獨立 job）；`npm run bench` 新增 AI benchmark。
- 新文件：AI_STRATEGY_SPEC、AI_EVALUATION_SPEC、AI_SEARCH_SPEC、AI_BENCHMARK_REPORT。

## Phase 1C.1 — Match Hardening & AI Readiness（2026-12-05）
Ruleset 仍為 `v1.2-baseline`；`ENGINE_RANDOM_VERSION` 仍為 2；`ENGINE_VERSION` 仍為 `phase-1c`。沒有規則、數值或玩法變更。
- F01：`createAgentContext` 改為三層架構（一次完整驗證 → 共用資格檢查的列舉 → `{seat, observation, legalActions}`），不再對每個候選執行 `applyMatchAction`。回傳型別改為 `AgentContextResult`（新錯誤碼 `INVALID_SEAT`）。測試用 legacy oracle 證明清單相同；benchmark 見 AI_INTEGRATION_SPEC.md §6。
- F02：REVEAL 驗證整個棋子集合（非法 owner 不再被靜默略過）；本陣必須在主帥列且等於主帥。
- F03：`validateMatchState(input: unknown)` = 結構層（`validateMatchStateStructure`）+ 領域層，對 JSON 相容輸入永不丟例外；DEPLOYMENT `r₀ + r₁ = stateVersion` 與 id 碰撞不變式。
- F04：安全限制文件化（混淆 ≠ 資訊投影 ≠ 密碼學安全；Phase 5 清單）。
- F05：`ReplayLimits` / `DEFAULT_REPLAY_LIMITS`（10,000 筆 / 5 MiB）、`REPLAY_LIMIT_EXCEEDED`；驗證順序；final 版本 = 筆數。
- F06 / F07：MVP 政策與 Phase 1D 方向寫入 DECISION_LOG T-1C1-*；新文件 `AI_INTEGRATION_SPEC.md`。

## Phase 1C — Deployment Engine & Player State Projection（2026-12-05）
Ruleset 仍為 `v1.2-baseline`，`ENGINE_RANDOM_VERSION` 仍為 2；沒有數值或核心玩法變更。
- 新增完整對局生命週期 `MatchState`：`createMatch`、`applyMatchAction`、trusted `applyMatchSystemCommand`（`DEPLOYMENT_TIMEOUT`、`REVEAL_COMPLETE`、`TIMEOUT`）、`validateMatchState`。
- 秘密佈陣：7 種佈陣 Action、部分 / 完整驗證、4 種固定預設陣型、決定性自動補足（Python cross-validation）、手動鎖定、超時、同步亮陣、獨立先手串流、永久本陣、延續版本的 `createBattle`。
- 資訊邊界：`projectPlayerState`（allowlist `PlayerView`）、佈陣事件投影（owner-only、fail-closed）、`createAgentContext`（AI 邊界）。
- Replay：schema v1（`startReplay` / `recordStep` / `serializeReplay` / `parseReplay` / `replayGame`）。
- 1B.1 P2-A：AFK / DRAW 終局 AP = 0、AFK 不得有玩家行動、AFK 計數 ≤ 已完成己方回合數（部分既有測試 fixture 的回合數因此調整，語意不變）。
- Python：`auto_deploy.PRESETS`、`fixtures/cross-validation/deployment.json`、新增 1 個 unittest。

## Phase 1B.1 — Card & Turn Engine Hardening（2026-12-04）
Ruleset 仍為 `v1.2-baseline`，沒有數值或核心玩法變更。
- 產品決策 Q16–Q19（堅守陣地通用限己方、鐵騎衝鋒攻陷本陣 `targetId = null`、DISCARD 共用回合期限、BATTLE 中隨時投降）同步至 GAME_RULES / CARD_CATALOG / DECISION_LOG。
- F01：公開 Action 解析拒絕稀疏陣列與非 plain 物件（修正前會在結算中拋出 `TypeError`）。
- F02：合法卡牌查詢先驗證 GameState；`validateGameState` 對損壞的 players 不再拋例外；`null` 與 `"null"` 的選擇不再混淆；低風險預先過濾（附 benchmark）。
- F03：END_TURN 立即放棄剩餘 AP；DISCARD 狀態 AP 必須為 0。
- F04：終局 Result Invariant Matrix；無進展計數不得超過已完成回合數。
- F05：CardInstance ID 改為獨立串流產生的不透明 ID（`ENGINE_RANDOM_VERSION = 2`，`GameState.engineRandomVersion`；同 seed 的卡種順序不變）；新增 `projectEventsForPlayer`（allowlist 玩家事件投影）。

## Phase 1B — Card System & Turn Engine（2026-12-04）
Ruleset 仍為 `v1.2-baseline`，**沒有任何數值或規則變更**。
- 新增：卡牌系統、seeded PRNG、牌庫、戰術轉換、完整回合引擎、超時（trusted）、AFK、hpOnly 和局、投降、合法卡牌查詢、私密事件標記（`CARD_ENGINE_IMPLEMENTATION.md`、`TURN_ENGINE_IMPLEMENTATION.md`）。
- 公開 API：新增卡牌查詢、`createBattle` / `applyTimeout`（trusted）、`isPrivateEvent`；`ValidationResult` 改為 `{ok:true} | {ok:false, error}`。
- 實作釐清（待確認）：堅守陣地通用效果限己方棋子；鐵騎衝鋒攻陷本陣時不得帶目標；DISCARD 共用回合期限；AFK 判負時不更新無進展計數（GAME_RULES §7.4 原文）。

## v1.2-baseline — Phase 0.1 Ruleset Finalization（2026-12-04）

正式 MVP 開發基準。所有數值為 **MVP Baseline**，未經實戰驗證。

### 數值變更（v1.1-original → v1.2-baseline）
| 項目 | v1.1-original | v1.2-baseline | 決策 |
|---|---|---|---|
| 主帥 HP | 3 | 4 | Q5 |
| 夾擊 AP | 2 | 1 | Q6 |
| 萬箭齊發 AP | 2 | 1 | Q6 |
| 萬箭齊發 / 鐵騎衝鋒通用效果 | 1 AP 普通攻擊 | 0 AP 戰術轉換（每回合共用 1 次） | Q7 |
| 轉陣 | 2 張 | 3 張 | Q8 |
| 調兵 | 4 張 | 3 張 | Q13 |
| 牌組總數 / 種類 | 30 / 10 | 30 / 10（不變） | — |

### 已確認規則（原本未定義或有多種解讀）
- 先手第 1 回合抽 2（Q1）。
- 夾擊第一擊擊殺 → 第二擊取消，攻擊次數不消耗（Q2）；萬箭齊發同理。
- 鐵騎衝鋒一次宣告，必須有目標，攻陷本陣除外（Q3）。
- 和局 `hpOnly`：只有實際 HP 損失或擊殺算進展；以 `hadProgressThisTurn` 在 TURN_END 單點更新計數器（Q4）。
- 60 回合 = 雙方合計；5~15 分鐘是目標，不是上限（最長戰鬥 30 分鐘）。
- AFK：區分 Turn Timeout 與 AFK Timeout，連續 3 次 AFK Timeout 判負（Q14）。
- 戰術轉換完整規則與 9 項邊界（GAME_RULES §6.4）。
- 回合階段 TURN_START / ACTION / DISCARD / TURN_END；AP 0 不自動結束回合。
- 自動補足 5 層 tie-break 與完整位置規則。
- 伺服器權威時間：`serverTime ≥ deadline` 即超時，TIMEOUT 優先於逾期操作（TECHNICAL_SPEC §8.4）。

### 修正的規格矛盾 / 分析錯誤
- **PR #1 的 `cavalry_rush.py` king_kill 搜尋**把各棋子行動獨立組合後才檢查最終位置，未處理行動順序與中間盤面。已改為 Sequential Atomic Action Search（`action_search.py`），每個結果附可重播驗證的 witness。
- **PR #1 結論「步兵前方 + 兩側三面守 → 騎兵無法攻陷本陣」是錯的**：那是只考慮移動的單兵 BFS。依序搜尋顯示騎兵可先攻擊擊殺前方步兵（其阻擊立即解除）再衝入本陣：後手 T4、先手 T5（防守方不行動的下限）。
- **`deck_probability.py` 的 `useful()`** 只看兵種組成，卻被描述成卡牌可用率。已拆成 `composition_based_card_utility` 與 `ap_aware_card_utility`，並明確標註 board-aware legal utility 需等 Phase 1 Engine。
- 「Oldest Discard」不再被描述為正式棄牌方式（正常棄牌由玩家選擇）。
- 分析輸出依 Ruleset 版本分目錄（`output/v1.1-original/`、`output/v1.2-baseline/`、`output/comparison/`），每份報告標明版本與前提。

### 仍需模擬驗證的平衡風險
- 萬箭齊發 1 AP 對步兵：2 枚弓兵 1 AP 4 傷；4 枚弓兵一回合 8 傷。
- 主帥 HP 4：後手 T4 理論斬首線（疾行 + 破軍，再重擊）仍在。
- 本陣：主帥離開後，即使三面步兵守，騎兵仍可在 T4/T5 攻陷（下限）。
- 缺兵種陣容的戰術轉換額外循環（每局 +2.5~3.9 張）。
- 先手優勢方向。
- 和局率與回合時長。

### 新增
- `docs/CHANGELOG.md`
- `scripts/analysis/rulesets.py`、`auto_deploy.py`、`action_search.py`
- `scripts/analysis/tests/`（35 個 unittest）
- `.github/workflows/analysis-ci.yml`

## v1.1-original — Phase 0（PR #1 初版）
- 差異化移動：王八方向、弓斜向、馬直線（卡牌 ≤3、疾行 ≤4）、步兵阻擊。
- 原始卡牌數值（見上表左欄）。
- 首版 GDD 審查、數學分析與規格文件。

### v1.0-original → v1.1-original 移動差異
| 兵種 | v1.0-original | v1.1-original |
|---|---|---|
| 王 | 十字 1 | 八方向 1（平均合法格 3.43 → 6.37） |
| 步 | 十字 1 | 十字 1（不變） |
| 弓 | 十字 1 | 斜向 1（只能到達同色 24 或 25 格） |
| 馬 基礎 | 十字 1 | 十字 1（不變） |
| 馬 卡牌 | ≤3，可轉彎（平均 16.41 格） | 直線 ≤3，不可轉彎（平均 8.57 格）；疾行 ≤4 |
| 攻擊 | 王/步/馬十字近戰；弓 Manhattan 2~3 | 王改八方向近戰；其餘相同 |

## v1.0-original
- 最初移動規則（Q12 提供）：王、步、弓、馬皆十字移動 1 格；馬正常卡牌移動最多 3 格，可在合法路徑中轉彎；不可穿越棋子；王、步、馬十字近戰；弓 Manhattan 2~3。
- 只用於比較，不作為開發規格。
