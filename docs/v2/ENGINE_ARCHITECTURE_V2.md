# V2 引擎架構（ENGINE_ARCHITECTURE_V2）

> **狀態：V2-A 架構評估（2026-12-12；V2-A.1 修正），不含實作。** 依據 main `7f5d8b6`（PR #14 已合併）的 V1 程式碼。
> 目標：在**不修改任何 V1 規則、數值、Ruleset 內容雜湊或 Replay 語意**的前提下加入 v2.0，並避免以大量 `if (ruleset === 'v2.0')` 讓兩套邏輯互相污染。

## 1. V1 現況（相關部分）

| 層 | 位置 | 說明 |
|---|---|---|
| Ruleset | `src/game/config/`（`ruleset.ts`、`v1.2-baseline.ts`、`v1.3.ts`、`v1.4-playtest.ts`、`index.ts`） | 純資料、`deepFreeze`；`FORMAL_RULESETS` / `PLAYTEST_RULESETS` registry；模擬器以內容雜湊識別 Ruleset。V1 已經盡量「以資料區分版本」（v1.3 / v1.4 沒有任何版本字串判斷）。 |
| Domain | `src/game/domain/` | `GameState`、`TurnState`（`actionPoints`、`movedUnitIds`、`attackedUnitIds`、`tacticalConversionUsed`）、`PlayerState`（deck / hand / discard / RNG）、`GameAction`（BASIC_MOVE、BASIC_ATTACK、PLAY_CARD + mode、TACTICAL_CONVERSION、SELECT_DISCARDS…）、事件。 |
| 幾何 / 棋盤 | `board/`、`movement/`（`planMovement`、ZoC）、`combat/`（相剋、傷害、護盾） | 純函式；參數型別是整個 `Ruleset`，實際只讀 `board`、`units`、`counters`（護盾讀 `shields`）。 |
| 佈陣 | `deployment/`、`match/`（`match-engine.ts`：DEPLOYMENT → REVEAL → BATTLE） | 規則與 V2 相同（已批准沿用）。 |
| 戰鬥引擎 | `engine/`（`apply-action.ts`、`atomic.ts`、`eligibility.ts`、`lone-king.ts`、`victory-resolver.ts`、`state-validation.ts`）、`turn/turn-manager.ts` | 交易式結算：在副本上依序結算，失敗即丟棄。`atomicMove` / `atomicAttack` 寫入 `movedUnitIds` / `attackedUnitIds`（V1 每回合次數限制）。 |
| 卡牌 | `cards/`（registry、resolution、deck-manager、legal-card-actions、tactical-conversion） | 10 種卡、專屬 / 通用模式、戰術轉換。 |
| 視圖 | `view/`（`player-view.ts`、`event-projection.ts`、`lone-king-countdown.ts`） | 依觀看者投影；對手看不到手牌與 Card ID。 |
| Replay | `replay/replay.ts` | 記錄 seed + 輸入序列 + `rulesetVersion` + `engineRandomVersion` + stateDigest。 |
| AI | `ai/`（AgentContext、beam search、evaluation、card-value、deployment） | 依 V1 的 BASIC_MOVE / ATTACK + 卡牌 + 戰術轉換列舉。 |
| 模擬器 | `simulator/` | 7,200 場等實驗；V1 專用。 |
| Runtime / UI | `src/features/match/`（LocalMatchController、Worker AI、stores、AnimationDirector、battle-screen） | Runtime 直接呼叫 `match-engine` 與 V1 的 legal query；UI 的出牌流程（card-flow）建立在 V1 的 `getNextCardChoices`。 |

## 2. V1 / V2 架構差異

| 面向 | V1 | V2 | 影響 |
|---|---|---|---|
| 玩家行動 | BASIC_MOVE、BASIC_ATTACK、PLAY_CARD(mode)、TACTICAL_CONVERSION、SELECT_DISCARDS、END_TURN、SURRENDER | PLAY_CARD（無 mode）、CHOOSE_CARD、END_TURN、SURRENDER | 新的 Action union 與 parser |
| 回合階段 | ACTION、DISCARD | ACTION、CARD_CHOICE | 新 TurnState |
| AP | 全域：每回合 2，先手第 1 回合 1 | 每席：`min(ownTurnNumber, 10)` + 背水一戰暫時 AP | 新 PlayerState 欄位 |
| 每棋子次數 | 移動 1、攻擊 1 | 無限制 | 原子行動不再寫入使用紀錄 |
| 抽牌 | 回合開始 2；回合結束棄到 6 | 回合開始 1；抽到時滿 8 棄新牌；無效重抽；批次暫置 | 新 deck 模組 |
| 卡牌 | 10 種，專屬 / 通用 | 36 種，單一效果；新原子效果（治療、固定傷害、交換、狀態、抽牌、選牌、暫時 AP） | 新 registry 與 resolver |
| 狀態 | 護盾 | 護盾、奮勇、迷霧、寒霜 | 新欄位與時序 |
| 私有選擇 | 無（DISCARD 是公開結果） | CARD_CHOICE（偵察，私有選項） | 新 pending 狀態、投影、Replay |
| 孤王 | 己方回合成為孤王不可達 | 天災可擊殺己方 → 可達；可雙方同時 | 共用模組需涵蓋（OD-20） |

## 3. 可重用模組（不需修改行為）

| 模組 | 重用方式 | 必要調整 |
|---|---|---|
| Geometry：`board/coordinates`、`board/distance`、`board/path`、`board/occupancy` | 直接重用 | 無 |
| Movement：`movement/legal-moves.planMovement`、`getMovementPath`、`movement/zone-of-control` | 直接重用：V2 把卡牌指定的 `MovementProfile`（標準 / 疾行 1~4 / 衝鋒 1~3 / 弓兵八方向）傳進 `planMovement` | `rules: Ruleset` 參數改成結構子集 `CoreRules`（§5.2，純型別變更）。**`movement-profile.resolveMovementProfile` 不重用**：它的 `MoveMode`（BASIC / NORMAL / REPOSITION / GALLOP）是 V1 概念 |
| Deployment：`deployment/*`、`match/deployment-actions`、超時補足、預設陣型 | 直接重用（軍備規則相同） | 參數改 `CoreRules` |
| Unit：`domain/unit`（`Unit`、`Seat`、`UnitType`） | 重用；V2 的狀態欄位放在 V2 專屬的 `UnitV2 = Unit & { valor; frozenForTurn }` | 無 |
| Damage：`combat/damage`（相剋、`computeDamage`）、`combat/shield.absorbWithShield` | 重用攻擊傷害與 `absorbWithShield`；固定傷害、精準射擊放在 `v2/combat` | V1 函式不改。**`combat/shield.grantShield` 不可重用**：它透過 `config/limits` 讀 V1 的 `rules.shields`（堅守陣地 2 / 1），V2 有 3 護盾（固若金湯）→ V2 自己的 `grantShieldV2` |
| ZoC | 同 Movement | 無 |
| Lone King：`engine/lone-king`（`isLoneKing`、截止回合公式）、`view/lone-king-countdown` | 重用純判定與公式；`settleLoneKing` / `loneKingTimeoutAtTurnEnd` 的參數型別是 V1 `GameState`，V2 以 `Pick<…, 'units' \| 'turn' \| 'loneKing'>` 形狀呼叫或寫薄包裝 | 參數改 `CoreRules & { loneKing }` 與結構子集；OD-20 決定是否需要擴充 |
| Runtime：`LocalMatchController`、`TimerController`、`TimeSource`、Worker AI runner | 重用骨架（stream、版本、Deadline、換手、AI 排程）；引擎呼叫改經 `MatchEngineAdapter`（§5.4） | 抽出 adapter 介面 |
| PlayerView | 重用 `projectPlayerState` 的資訊隔離原則與測試方法；V2 另寫 `projectPlayerStateV2`（AP、狀態、pendingChoice） | 新檔，不改 V1 |
| Timer | 重用（回合時間是 Host 設定，不在 Ruleset） | CARD_CHOICE 與 ACTION 共用 Deadline |
| Animation：`AnimationDirector`、`animation-timeline`、`FxLayer`、stores | 重用播放架構（佇列、所有權、速度、略過、失敗恢復）；V2 增加事件到步驟的轉換（固定傷害、治療、狀態、AP、燒牌、自動重抽、偵察） | `buildSteps` 依事件型別擴充 |
| UI：棋盤、手牌、卡牌外觀、結算、設定、遮罩 | 重用元件；V2-E 新增 AP 水晶、狀態圖示、選牌對話框、出牌流程 | 戰鬥畫面的「點棋子直接移動 / 攻擊」流程在 V2 不使用 |
| Replay：`replay/replay.ts` | 重用紀錄格式（seed + 輸入 + `rulesetVersion` + digest）；以 `rulesetVersion` 決定引擎家族 | `MatchEngineAdapter` 選擇；V1 紀錄解讀不變 |
| PRNG / 洗牌：`random/*`、`generateCardIds` | 直接重用 | 無 |

## 4. 必須重寫或新增的模組（V2 專屬）

| 模組 | 原因 | V2 位置（建議） |
|---|---|---|
| Card Engine | 36 種卡、單一效果、新原子效果、新參數 schema；V1 registry 的 mode / 通用 / 戰術轉換不適用 | `src/game/v2/cards/registry.ts`、`resolve.ts`、`params.ts` |
| AP Management | 每席 AP、成長、暫時 AP、背水一戰 | `src/game/v2/turn/ap.ts` |
| Deck Management | 起始 5、每回合 1、滿手燒牌、無效重抽、批次暫置、結算區、選牌區 | `src/game/v2/deck/` |
| Turn Manager | 新階段（CARD_CHOICE）、新開始 / 結束順序、狀態時序 | `src/game/v2/turn/turn-manager.ts` |
| Legal Action Enumeration | 只剩卡牌；無次數限制使同一棋子可重複出現；多段卡的依序模擬；需要預算（AP 最高 12） | `src/game/v2/legal/` |
| Card Preview | 同一 resolver 在副本上執行；回傳公開事件、取消步驟、勝利提示 | `src/game/v2/legal/preview.ts` |
| Status Effects | VALOR、FOG、FROST 與時序；SHIELD 沿用 | `src/game/v2/status/` |
| Atomic effects | V1 `atomicMove` / `atomicAttack` 會寫入每回合次數；V2 需要不寫入的版本，加上固定傷害、治療、交換 | `src/game/v2/engine/atomic.ts`（呼叫共用的 movement / combat 純函式） |
| State validation | 新欄位與不變式（AP、區域守恆、狀態） | `src/game/v2/engine/state-validation.ts` |
| PlayerView / 事件投影 | AP、狀態、pendingChoice、偵察的私有 / 公開事件 | `src/game/v2/view/` |
| AI Evaluation / Search | 行動空間與價值完全不同 | `src/game/v2/ai/`（AI_MIGRATION_PLAN_V2） |

## 5. 版本隔離方案（推薦）

### 5.1 原則
1. **以「規則家族」做一次分派**，不在共用程式裡散佈版本判斷：`family: 'V1' | 'V2'` 只在 adapter 選擇處讀一次。
2. **V1 程式不改行為、V1 Ruleset 資料不改一個位元組**：V1 Ruleset 物件不加欄位（加欄位會改變模擬器的內容雜湊、破壞 7,200 場與 Replay 的對照）。
3. **共用的只有純函式**（幾何、移動、ZoC、傷害、佈陣、孤王公式、PRNG），它們不知道 AP、手牌或回合規則。
4. **V2 引擎是獨立目錄**，可以 import 共用純函式，但**不得** import V1 的 `engine/`、`cards/`、`turn/`、`ai/`；V1 也不得 import `v2/`。以 ESLint `no-restricted-imports` 強制。

### 5.2 型別
```ts
// src/game/config/core-rules.ts（新）— 兩個家族共同的結構子集
export interface CoreRules {
  readonly board: Ruleset['board'];
  readonly deployment: Ruleset['deployment'];
  readonly units: Ruleset['units'];          // V2 使用自己的 units 資料，但形狀相同
  readonly counters: Ruleset['counters'];
  readonly army: Ruleset['army'];
}
// V1 的 Ruleset 結構上就滿足 CoreRules：共用函式把參數型別從 Ruleset 改成 CoreRules，
// 是純型別變更，不改任何執行行為，也不改 V1 Ruleset 物件。

// src/game/v2/config/ruleset-v2.ts（新）
export interface RulesetV2 extends CoreRules {
  readonly family: 'V2';
  readonly version: 'v2.0';
  readonly ap: { readonly cap: 10; readonly lastStandBonus: 2 };
  readonly hand: { readonly initial: 5; readonly drawPerTurn: 1; readonly limit: 8 };
  readonly deck: { readonly size: 30; readonly composition: Readonly<Record<CardIdV2, number>> };
  readonly cards: Readonly<Record<CardIdV2, CardDefinitionV2>>;   // AP 與效果參數（傷害、護盾…）
  readonly draw: { readonly noProgressTurnLimit: 20; readonly totalTurnLimit: 60; readonly progressMode: 'hpOnly' };
  readonly afk: { readonly consecutiveAfkTimeoutLimit: 3 };
  readonly loneKing: LoneKingRule;
}
export type AnyRuleset = Ruleset /* V1, 沒有 family 欄位 */ | RulesetV2;
export const isV2 = (r: AnyRuleset): r is RulesetV2 => 'family' in r && r.family === 'V2';
```
- `CardIdV2` 是 36 個字串的聯集，與 V1 `CardId`（10 個）**重疊**（例如 `'MOBILIZE'`）；型別名稱不能防止誤用，隔離靠執行期的家族 registry 與 `BoundMatch`（§5.4、§5.6、OD-19）。
- `getShippedRuleset(version)` 仍只回傳 V1；新增 `getRulesetAny(version): AnyRuleset | null` 與 `V2_RULESETS` registry。V1 既有呼叫端不變。

### 5.3 狀態
```ts
export interface GameStateV2 {
  readonly family: 'V2';
  readonly matchId: string; readonly rulesetVersion: 'v2.0';
  readonly engineRandomVersion: number; readonly stateVersion: number;
  readonly phase: GamePhase;                      // 共用
  readonly turn: TurnStateV2;                     // activeSeat, turnNumber, phase: 'ACTION' | 'CARD_CHOICE', hadProgress…, hadPlayerAction…
  readonly units: readonly UnitV2[];
  readonly bases: readonly [Position, Position];
  readonly firstSeat: Seat;
  readonly players: readonly [PlayerStateV2, PlayerStateV2];
  readonly seatStatus: readonly [SeatStatusV2, SeatStatusV2];   // fog
  readonly pendingChoice: PendingCardChoice | null;
  readonly noProgressTurnCount: number;
  readonly result: GameResult | null;             // 共用
  readonly loneKing: LoneKingState;               // 共用
}
```
`MatchState` 的佈陣部分共用；BATTLE 之後依家族持有 `GameState`（V1）或 `GameStateV2`。

### 5.4 分派點（只有這幾處）
```ts
// 家族 → 型別對應（V2-A.1：保留 state / action / ruleset / view 之間的對應，不用聯集）
interface FamilyTypes {
  V1: { rules: Ruleset;   state: GameState;   action: GameAction;   view: PlayerView;   };
  V2: { rules: RulesetV2; state: GameStateV2; action: GameActionV2; view: PlayerViewV2; };
}
type Family = keyof FamilyTypes;

interface MatchEngineAdapter<F extends Family> {
  readonly family: F;
  createBattle(rules: FamilyTypes[F]['rules'], setup: BattleSetup): FamilyTypes[F]['state'];
  parseAction(rules: FamilyTypes[F]['rules'], input: unknown): FamilyTypes[F]['action'] | GameError;
  applyAction(rules: FamilyTypes[F]['rules'], state: FamilyTypes[F]['state'], input: unknown): Result<FamilyTypes[F]['state']>;
  applySystem(rules: FamilyTypes[F]['rules'], state: FamilyTypes[F]['state'], cmd: TimeoutCommand): Result<FamilyTypes[F]['state']>;
  project(state: FamilyTypes[F]['state'], viewer: Seat | 'SPECTATOR'): FamilyTypes[F]['view'];
  legalActions(state: FamilyTypes[F]['state'], seat: Seat): FamilyTypes[F]['action'][];          // 完整
  legalActionsBudgeted(state: FamilyTypes[F]['state'], seat: Seat, budget: SearchBudget): FamilyTypes[F]['action'][]; // AI
  preview(state: FamilyTypes[F]['state'], action: FamilyTypes[F]['action']): Preview;
}

// 執行期配對：rules、state、adapter 一起保存，不能分開傳遞
type BoundMatch =
  | { family: 'V1'; rules: Ruleset;   state: GameState;   adapter: MatchEngineAdapter<'V1'> }
  | { family: 'V2'; rules: RulesetV2; state: GameStateV2; adapter: MatchEngineAdapter<'V2'> };
function bindMatch(rules: AnyRuleset, state: GameState | GameStateV2): BoundMatch // 家族不符 → 拋錯
```
- Runtime、Replay、AI runner 只持有 `BoundMatch`；以 `family` 收窄後才呼叫 adapter，因此不會把 V2 state 交給 V1 adapter。
- `match-engine` 的 REVEAL_COMPLETE → 建立戰鬥：呼叫 `adapterFor(rules).createBattle`。
- Runtime（LocalMatchController）、Replay、AI runner、模擬器各自只在建立時選一次 adapter。
- UI 依 `view.family` 選擇 V1 或 V2 的戰鬥畫面元件；共用元件（棋盤、卡牌、動畫）不分家族。

### 5.5 Replay 相容（V2-A.1 修正：明確隔離）
| 欄位 | V1 紀錄（不變） | V2 紀錄（新） |
|---|---|---|
| `schemaVersion` | 1 | 1（共用外層格式），但由 `engine` 決定內容解讀 |
| `engine` | `paper-tactics-engine` | `paper-tactics-engine-v2` |
| `engineVersion` | `phase-1c` | V2 自己的版本序列（例如 `v2-b`） |
| `rulesetVersion` | v1.x | `v2.0` |
| 輸入 | V1 `MatchAction` | V2 `MatchActionV2`（含 `CHOOSE_CARD`） |
- 載入時先依 `engine` 選家族，再檢查 `rulesetVersion` 是否屬於同一家族；任何交叉（V1 engine + v2.0、V2 engine + v1.x）→ `REPLAY_VERSION_MISMATCH`。
- 現有 V1 `replayMatch` 已檢查 `engine === 'paper-tactics-engine'`，因此 V2 紀錄送進 V1 重播會被拒絕；V1 程式不需修改。
- `engineRandomVersion` 照舊記錄；V2 的洗牌用法（批次隔離後才進棄牌堆）屬於 V2 自己的版本號，不影響 V1。
- V1 既有 Replay fixture 與 stateDigest 在每個 V2 PR 都要原樣通過。

### 5.6 V2-A.1 架構檢查（Review §9）
| 檢查 | 結論 |
|---|---|
| `CardIdV2` 與 V1 `CardId` 是重疊字串聯集 | 型別名稱**無法**防止跨家族誤用（`'MOBILIZE'` 同時屬於兩者）。執行期隔離：每個家族有自己的 registry 物件與 parser；卡牌查詢一律經由 `BoundMatch.rules` 的家族 registry；`GameStateV2.family = 'V2'` 判別；ESLint 禁止 V1 `cards/` 與 `v2/cards/` 互相 import。可選：模組邊界使用 branded type（OD-19）。 |
| Runtime parser 依家族使用正確 registry | `adapter.parseAction(rules, input)` 是唯一入口；Runtime 不直接 import 任一家族的 parser。V1 的 `PLAY_CARD` 有 `mode` 欄位，V2 沒有：同一份 JSON 只會被一個家族接受。 |
| V1 / V2 Replay schema 與 engine version 隔離 | 見 §5.5：以 `engine` 字串分家族，交叉組合一律拒絕。 |
| 共用純函式不依賴 V1 AP、行動次數或手牌規則 | 稽核結果（main `7f5d8b6`）：`board/*`、`movement/legal-moves`、`movement/zone-of-control`、`combat/attack`（`isTargetInAttackRange`、`getAttackProfile`）、`combat/damage`、`combat/shield.absorbWithShield`、`deployment/*`、`random/*`、`lone-king.isLoneKing` 只讀 `board`、`units`、`counters`、`army`、`deployment`、`loneKing`、回合號，不讀 AP、`movedUnitIds` / `attackedUnitIds` 或手牌 → 可共用。**不可共用**：`combat/shield.grantShield`（讀 V1 `shields`）、`movement-profile.resolveMovementProfile`（V1 `MoveMode`）、`engine/atomic`（寫入每回合次數）、`engine/eligibility`、`turn/*`、`cards/*`。V2-B 以 ESLint 規則把「可共用清單」固定下來。 |
| `MatchEngineAdapter` 保留家族型別對應 | 見 §5.4：`FamilyTypes` 對應表 + `BoundMatch` 判別聯集；不提供接受 `GameState \| GameStateV2` 聯集的 adapter 方法。 |
| V1 Ruleset 雜湊與既有 Replay 不變 | V1 Ruleset 物件不加欄位；`CoreRules` 只是型別；家族判別用 `'family' in r`。每個 V2 PR 比對 V1 Ruleset fixture、模擬器內容雜湊、Replay fixture（TESTING_SPEC_V2 §6）。 |

### 5.7 不採用的方案
| 方案 | 不採用原因 |
|---|---|
| 在 V1 `Ruleset` 加 `family`、`apGrowth` 等欄位，在 `turn-manager` / `card-resolution` 內分支 | 改變 V1 內容雜湊；每個分支都要在兩套規則下測試；DISCARD、戰術轉換、每回合次數等 V1 概念會滲入 V2 |
| 複製整個 `src/game` 為 `src/game-v2` | 幾何、ZoC、傷害、佈陣、PRNG 會出現兩份，修正無法同步 |
| 直接把 V1 改成 V2（刪除 V1） | 違反需求：V1 Ruleset、Replay 與 7,200 場紀錄必須保留 |

## 6. 目錄結構（V2-B 起）
```
src/game/
  config/core-rules.ts            # 新：結構子集（型別）
  v2/
    config/   ruleset-v2.ts, v2.0.ts, decks.ts
    domain/   state.ts, action.ts, event.ts, card.ts
    deck/     draw-batch.ts, zones.ts, validity.ts
    turn/     ap.ts, turn-manager.ts
    status/   shield.ts, valor.ts, fog.ts, frost.ts
    engine/   atomic.ts, apply.ts, state-validation.ts
    cards/    registry.ts, params.ts, resolve.ts, effects/*.ts
    legal/    enumerate.ts, preview.ts, next-choices.ts
    view/     player-view.ts, event-projection.ts
    adapter.ts
    ai/       （V2-D）
src/features/match/
  runtime/engine-adapter.ts       # 新：V1 / V2 adapter 選擇
  ui/v2/                          # V2-E：V2 戰鬥畫面、AP 水晶、選牌
```

## 7. 風險
| 風險 | 緩解 |
|---|---|
| 共用純函式的型別變更意外改變 V1 行為 | 只改參數型別；V1 全部測試、Ruleset fixture、Replay fixture、模擬器小型基準必須不變（TESTING_SPEC_V2 §6） |
| 行動空間爆炸（AP 12、無次數限制、多段卡） | 列舉採預算與正規化（同卡同參數去重），AI 使用取樣（AI_MIGRATION_PLAN_V2） |
| 私有選牌造成資訊洩漏 | PlayerView / 事件投影的屬性測試：對手投影不含任何選牌 ID 或卡種 |
| V1 / V2 UI 分歧 | 共用元件以 props 驅動，不讀家族；V2 專屬互動放在 `ui/v2/` |
