# 技術規格（TECHNICAL_SPEC）

> 規則基準：Ruleset `v1.2-baseline`（`GAME_RULES.md`）。技術棧（Q15）：TypeScript Engine + Next.js + Supabase。
> 適用 Phase 1~5。Phase 0 / 0.1 不實作 Engine、不串接 Supabase、不部署。套件版本於初始化時確認。

## 1. 專案結構（建議 monorepo，pnpm workspaces）

```
apps/web                  Next.js + React + Zustand + Tailwind（Phase 2+）
packages/engine           純 TypeScript Game Engine（Phase 1）
packages/ai               AI 策略（只依賴 engine 的型別與 PlayerView API）
packages/sim              平衡模擬器 CLI（Node）
supabase/                 migrations、RLS、Edge Functions（Phase 5）
docs/                     規格
scripts/analysis/         Phase 0 分析腳本（Python）
```

`packages/engine` 的 `package.json` 不得有任何 runtime dependency；ESLint `no-restricted-imports` 禁止 `react`、`zustand`、`@supabase/*`，`no-restricted-globals` 禁止 `window`、`document`、`fetch`、`Math.random`（以 lint rule `no-restricted-properties`）、`Date`。

## 2. Domain Models

```ts
type Seat = 0 | 1;
type UnitType = 'KING' | 'INFANTRY' | 'ARCHER' | 'CAVALRY';
interface Position { readonly x: number; readonly y: number }   // 0..6

interface Unit {
  readonly id: string;              // 'u0-INF-1'，部署時決定性產生
  readonly owner: Seat;
  readonly type: UnitType;
  readonly pos: Position;
  readonly hp: number;
  readonly shield: number;
  readonly shieldExpiresAtTurnOf: Seat | null; // 於該 seat 下一次 startTurn 清除
}

interface UnitTurnFlags { moved: boolean; attacked: boolean }

interface CardInstance {
  readonly instanceId: string;      // 'c0-17'
  readonly cardId: CardId;
  readonly acquiredSeq: number;     // 手牌上限棄牌依據
}

interface PlayerTurnState {           // 每個己方回合開始時重置（TURN_START）
  readonly actionPoints: number;
  readonly tacticalConversionUsed: boolean;
  readonly hadPlayerActionThisTurn: boolean;   // AFK 判定用（GAME_RULES §7.3）
}

interface PlayerState {
  readonly seat: Seat;
  readonly base: Position;
  readonly turn: PlayerTurnState;              // 非 active seat 時保留上一回合的值，不參與判定
  readonly consecutiveAfkTimeouts: number;     // 0..3
  readonly hand: readonly CardInstance[];
  readonly deck: readonly CardInstance[];      // 頂端在陣列尾
  readonly discard: readonly CardInstance[];
  readonly nextAcquiredSeq: number;
  readonly deckRngState: RngState;
}

type Phase = 'DEPLOYMENT' | 'REVEAL' | 'BATTLE' | 'FINISHED';
type TurnPhase = 'TURN_START' | 'ACTION' | 'DISCARD' | 'TURN_END';   // 只在 BATTLE 有意義

interface GameState {
  readonly rulesetVersion: string;
  readonly rulesetHash: string;
  readonly phase: Phase;
  readonly version: number;          // 每個成功 Action +1（線上競態控制）
  readonly turnNumber: number;       // 全域玩家回合，1 起；60 = 雙方合計
  readonly turnId: string;           // `${matchId}:${turnNumber}`，TIMEOUT 身分的一部分
  readonly turnPhase: TurnPhase;
  readonly activeSeat: Seat;
  readonly firstSeat: Seat | null;
  readonly units: readonly Unit[];
  readonly unitFlags: Readonly<Record<string, UnitTurnFlags>>;
  readonly players: readonly [PlayerState, PlayerState];
  readonly deployments: readonly [DeploymentDraft | null, DeploymentDraft | null];
  readonly turnsWithoutProgress: number;
  readonly hadProgressThisTurn: boolean;   // hpOnly：任何 ≥1 HP 損失時設 true；只在 TURN_END 讀取
  readonly result: GameResult | null;
  readonly setupRngState: RngState;
}

type GameResult =
  | { kind: 'KING_KILLED' | 'BASE_CAPTURED' | 'SURRENDER' | 'AFK'; winner: Seat }   // 注意：Engine 狀態不含任何時間戳；deadline 由伺服器保存
  | { kind: 'DRAW_NO_PROGRESS' | 'DRAW_TURN_LIMIT' };
```

所有狀態為不可變（immutable）資料；`applyAction` 回傳新狀態（實作可用結構共享）。

### 2.1 RulesetConfig

```ts
interface RulesetConfig {
  version: 'v1.2-baseline' | 'v1.1-original' | 'v1.0-original' | string;   // 實驗變體自訂名稱
  board: { width: 7; height: 7; deployRows: 2 };
  units: Record<UnitType, {
    hp: number; baseDamage: number; cost: number; maxCount: number;
    basicMove: MovementProfileId; normalMove: MovementProfileId; attack: AttackProfileId;
  }>;
  counters: Array<{ attacker: UnitType; target: UnitType; bonus: number }>;
  army: { budget: 20; maxNonKingUnits: 6 };
  turn: { initialHand: 4; drawPerTurn: 2; firstPlayerFirstTurnDraw: 2; ap: 2; firstPlayerFirstTurnAp: 1;
          handLimit: 6; turnSeconds: 30; deploySeconds: 60 };
  zoc: { enabled: true; sourceTypes: ['INFANTRY']; affectedTypes: ['CAVALRY'] };
  deck: Array<{ cardId: CardId; count: number }>;      // 總數必須 = 30、種類 = 10（啟動時驗證）
  cards: Record<CardId, CardDefinition>;               // AP、專屬/通用效果
  tacticalConversion: { enabled: true; apCost: 0; perTurn: 1; sourceCards: ['ARROW_VOLLEY', 'CAVALRY_CHARGE'] };
  draw: { noProgressTurns: 20; maxTurns: 60; progressMode: 'hpOnly' };
  afk: { consecutiveAfkTimeouts: 3 };
  presets: Record<string, DeploymentTemplate>;
}
```
`rulesetHash = sha256(canonicalJson(config))`，寫入每場對局與 replay。

## 3. Engine 架構

```
Action ──► validateAction ──► (Result<ValidatedAction, RuleError>)
                               │
                               ▼
                    resolve (純函數，產生 GameEvent[])
                               │  每個原子行動後 VictoryResolver
                               ▼
                    reduce(state, events) ──► new GameState
```

| 模組 | 責任 |
|---|---|
| `Position` | 座標、距離（manhattan / chebyshev）、方向常數 |
| `MovementStrategy` | 給定兵種、模式、盤面 → 合法終點與路徑 |
| `ZoneOfControlResolver` | 計算阻擊格；路徑逐格停止判定 |
| `AttackStrategy` | 合法攻擊目標 |
| `DamageResolver` | 傷害、相剋、護盾 |
| `VictoryResolver` | 斬首、攻陷、和局 |
| `TurnManager` | startTurn / endTurn、AP、護盾到期、計數器 |
| `DeckManager` | 抽牌、重洗、棄牌、手牌上限 |
| `CardEffectResolver` | 卡牌 → 原子行動序列 |
| `DeploymentValidator` / `AutoDeployment` | 佈陣驗證與補足 |
| `LegalActionGenerator` | 列舉合法 Action（AI 與 UI 共用） |
| `StateProjection` | 每個 seat 的可見狀態 |
| `Replay` | 序列化與重播 |
| `Rng` | SplitMix64 / xoshiro128**，可序列化狀態 |

### 3.1 Action / Event

```ts
type GameAction =
  | { type: 'PLACE_DEPLOYMENT'; seat: Seat; placements: Placement[] }
  | { type: 'LOCK_DEPLOYMENT'; seat: Seat }
  | { type: 'BASIC_MOVE'; seat: Seat; unitId: string; to: Position }
  | { type: 'BASIC_ATTACK'; seat: Seat; unitId: string; targetId: string }
  | { type: 'PLAY_CARD'; seat: Seat; cardInstanceId: string; mode: 'EXCLUSIVE' | 'GENERIC'; params: CardParams }
  | { type: 'TACTICAL_CONVERSION'; seat: Seat; cardInstanceId: string }
  | { type: 'END_TURN'; seat: Seat }
  | { type: 'SELECT_DISCARDS'; seat: Seat; cardInstanceIds: string[] }   // 只在 DISCARD 階段
  | { type: 'TIMEOUT'; seat: Seat; phase: 'DEPLOYMENT' | 'BATTLE'; turnId: string | null; deadlineAt: string }
    // 只能由伺服器 / 模擬器發出；turnId + deadlineAt 必須與目前狀態相符，否則為 no-op（過期 TIMEOUT）
  | { type: 'SURRENDER'; seat: Seat };

type GameEvent =
  | { type: 'UNIT_MOVED'; unitId; from; to; stoppedByZoc: boolean }
  | { type: 'UNIT_ATTACKED'; attackerId; targetId; damage; absorbed; hpLoss }
  | { type: 'UNIT_REMOVED'; unitId }
  | { type: 'SHIELD_SET' | 'SHIELD_EXPIRED'; unitId; value }
  | { type: 'CARD_PLAYED'; seat; cardId; mode }      // 公開
  | { type: 'CARD_DRAWN'; seat; instanceId; cardId } // 投影時對手只看到 instanceId 不含 cardId
  | { type: 'CARDS_DISCARDED'; seat; instanceIds; reason: 'HAND_LIMIT' | 'TIMEOUT' }
  | { type: 'DECK_RESHUFFLED'; seat }
  | { type: 'AP_CHANGED'; seat; ap }
  | { type: 'TACTICAL_CONVERSION_USED'; seat; sourceCardId; drawnInstanceId; drawnCardId } // 對手投影：只有 sourceCardId
  | { type: 'TURN_TIMEOUT'; seat; turnNumber; afk: boolean; consecutiveAfkTimeouts }
  | { type: 'TURN_STARTED' | 'TURN_ENDED'; seat; turnNumber }
  | { type: 'GAME_FINISHED'; result };
```

### 3.1.1 TACTICAL_CONVERSION 驗證規則
依序檢查，任一失敗即拒絕且狀態不變：
1. `phase === 'BATTLE' && turnPhase === 'ACTION' && activeSeat === seat` → 否則 `NOT_ALLOWED_IN_PHASE` / `NOT_YOUR_TURN`。
2. `!players[seat].turn.tacticalConversionUsed` → 否則 `CONVERSION_ALREADY_USED`。
3. `cardInstanceId` 在手上且 `cardId ∈ {ARROW_VOLLEY, CAVALRY_CHARGE}` → 否則 `CARD_NOT_IN_HAND` / `NOT_CONVERTIBLE`。
4. `deck.length + discard.length ≥ 1` → 否則 `NO_CARD_TO_DRAW`。
5. **不檢查 AP**（0 AP）。
結算：從手牌移出來源卡 → 抽 1（牌庫空則先將棄牌堆洗為牌庫，此時不含來源卡）→ 來源卡入棄牌堆 → `tacticalConversionUsed = true`、`hadPlayerActionThisTurn = true`。不改變 `hadProgressThisTurn`，不觸碰計時。

`CardParams` 依卡牌而異（例 `CAVALRY_CHARGE: { unitId, to, targetId? }`、`PINCER: { attackerIds: [a1, a2], targetId }`）。每張卡的 schema 由 `CardDefinition.paramsSchema` 驗證。

### 3.1.2 Phase 1B 實作對照（與上方設計的差異）
本節記錄 Phase 1B 實作與本規格草案的差異；規則本身沒有改變。詳細見 `CARD_ENGINE_IMPLEMENTATION.md`、`TURN_ENGINE_IMPLEMENTATION.md`。

| 草案 | 實作 | 理由 |
|---|---|---|
| `Rng`：SplitMix64 / xoshiro128** | mulberry32（uint32 狀態），每席一條串流（`deriveSeatRngState`） | JSON 安全、不需 BigInt；介面同為「可序列化狀態 + 純函式」，可替換。**非密碼學安全**，抗預測靠 seed / rngState 不外流 |
| `deckRngState` / `setupRngState` | `players[seat].rngState`（佈陣 RNG 於 Phase 1C 加入） | 1B 只有牌庫需要亂數 |
| `players[seat].turn.tacticalConversionUsed` | `state.turn.tacticalConversionUsed`（只有行動方有回合紀錄） | 與 Phase 1A 的 `TurnState` 一致 |
| `NOT_ALLOWED_IN_PHASE` | `INVALID_PHASE` / `INVALID_TURN_PHASE` | 沿用 Phase 1A 錯誤碼 |
| 戰術轉換檢查順序（已使用 → 手牌） | context → `CARD_NOT_IN_HAND` → `NOT_CONVERTIBLE` → `CONVERSION_ALREADY_USED` → `NO_CARD_TO_DRAW` | 與 `PLAY_CARD` 一致：先確認卡牌，再檢查次數 |
| `CardDefinition.paramsSchema`、`CAVALRY_CHARGE {unitId, to, targetId?}` | `cards/card-registry.ts` 依「卡種 + mode」選 schema；`{unitId, destination, targetId: string \| null}` | 欄位名稱與 `BASIC_MOVE` 一致；`null` 明確表示「攻陷本陣不需目標」 |
| `acquiredSeq` | 手牌陣列順序（index 0 = 最早取得） | 抽牌一律 append，不需另存序號 |
| CardInstance ID（未規定） | （1B.1）`s{seat}-` + 8 hex，由獨立的卡牌 ID 串流產生；`ENGINE_RANDOM_VERSION = 2` 存在 `GameState.engineRandomVersion` | ID 不得暴露卡種、牌庫位置或抽牌順序；版本號保護日後的 replay 相容性 |
| 事件投影（§9「`CARD_DRAWN` 對手版本不含 cardId」） | （1B.1）`projectEventsForPlayer(events, viewerSeat)` allowlist 投影；對手看 `CARDS_DRAWN_COUNT`，公開卡牌事件只有卡種 | 內部權威事件與玩家事件分離 |
| `createGame(config, seed)` → DEPLOYMENT | `createBattle(rules, setup)` → BATTLE（trusted）；Phase 1C：`createMatch(rules, {matchId, seed})` → DEPLOYMENT | 佈陣屬於 Phase 1C；`createBattle` 是佈陣完成後的介面，Phase 1C 由 `REVEAL_COMPLETE` 以延續版本呼叫 |
| `autoCompleteDeployment(config, seat, draft)`、`revealDeployment` | （1C）`AUTO_COMPLETE_DEPLOYMENT` / `DEPLOYMENT_TIMEOUT`（內部 `autoCompletePlacements(rules, seat, ownUnits)`）；亮陣在第二位鎖定或超時的同一次轉移中發生 | 不需要獨立的亮陣 Action；不存在單方已看到的中間狀態 |
| `PlayerView` | （1C）`projectPlayerState(state, rules, viewer)` allowlist discriminated union | 見 PLAYER_STATE_PROJECTION.md |
| `serializeReplay` / `replayGame` | （1C）schema v1，見 REPLAY_SPEC.md | — |
| `TIMEOUT` 為一般 Action | 獨立的 trusted `applyTimeout`，綁定 `{matchId, turnNumber, seat}` | 玩家無法提交 TIMEOUT；stale / 重複的計時器不影響新回合 |

### 3.2 State Machine

```
DEPLOYMENT ──(雙方 LOCK 或計時到 → autoCompleteDeployment)──► REVEAL
REVEAL ──(revealDeployment：決定 firstSeat、發初始手牌)──► BATTLE
BATTLE（每個玩家回合）:
  TURN_START（系統）→ ACTION（玩家行動 / END_TURN）→ [DISCARD（手牌 > 6）] → TURN_END（系統：AFK → 和局）→ 下一個 TURN_START
  TIMEOUT：ACTION 或 DISCARD 中 → 自動棄牌 → TURN_END
BATTLE ──(VictoryResolver 判定)──► FINISHED
任何 phase ──SURRENDER/AFK──► FINISHED
```
REVEAL 的 3 秒動畫屬於 UI，Engine 中 REVEAL 為瞬時。

## 4. Movement Strategy

```ts
interface MovementProfile {
  id: MovementProfileId;
  directions: Direction[];        // ORTHOGONAL | DIAGONAL | EIGHT（展開為向量）
  minDistance: number;            // 1
  maxDistance: number;            // 1, 3, 4
  allowTurn: boolean;             // MVP 一律 false（KnightJump 等未來擴充）
  pathMode: 'STEP' | 'STRAIGHT_LINE' | 'JUMP';
  zocApplies: boolean;
}

interface MovementOverride {      // 卡牌修改
  maxDistance?: number;
  allowedDirections?: Direction[];
  maxUnits?: number;
  allowTurn?: boolean;
}
```

- 已登錄 profile：`OrthogonalStep`、`DiagonalStep`、`EightDirectionStep`、`OrthogonalStraightLine(max)`。
- `resolveProfile(unit, source, override?)`：由 `RulesetConfig.units[type].basicMove/normalMove` 加上卡牌 override 得到最終 profile。**Override 只能修改 profile 欄位，最後一律經過 `PathValidation → OccupancyValidation → ZoneOfControlValidation`**，卡牌無法跳過任何核心驗證。
- `getMovementPath(state, unitId, to, profile)` 回傳逐格路徑或錯誤；`getLegalMoves()` 由它組合。
- 未來 Knight Jump = 新增 `pathMode: 'JUMP'` 與向量清單；既有兵種不需改動。

## 5. Attack Strategy

```ts
interface AttackProfile { id: 'OrthogonalMelee' | 'EightDirectionMelee' | 'ManhattanRange';
  metric: 'MANHATTAN' | 'CHEBYSHEV'; min: number; max: number; ignoresBlockers: boolean }
```
OrthogonalMelee = Manhattan 1；EightDirectionMelee = Chebyshev 1；ManhattanRange = Manhattan 2~3 無視阻擋。攻擊與移動完全分離。

## 6. Engine API

| API | 輸入 | 輸出 | 責任 |
|---|---|---|---|
| `createGame(config, seed, matchMeta)` | ruleset、seed | `GameState`（DEPLOYMENT） | 初始化 RNG、牌庫（尚未洗）|
| `validateDeployment(config, seat, draft)` | 佈陣草稿 | `Result<void, DeploymentError[]>` | 預算、數量、位置、主帥 |
| `autoCompleteDeployment(config, seat, draft)` | 部分草稿 | 完整草稿 | §GAME_RULES 8.3，純函數 |
| `lockDeployment(state, seat, draft)` | — | `GameState` | 驗證後鎖定；不揭露給對方 |
| `revealDeployment(state)` | 雙方已鎖定 | `GameState` + events | 放置棋子、設定本陣、決定先手、洗牌、發牌 |
| `getLegalMoves(state, unitId, source)` | source = BASIC / NORMAL / GALLOP / REPOSITION | `Position[]` | — |
| `getMovementPath(state, unitId, to, source)` | — | `Position[] \| RuleError` | 逐格路徑、阻擊停止點 |
| `getThreatenedCells(state, seat)` | — | `Map<cellKey, unitId[]>` | 該 seat 所有棋子本回合可攻擊的格（UI 危險提示 / AI） |
| `getLegalAttackTargets(state, unitId)` | — | `unitId[]` | — |
| `getLegalActions(state, seat)` | — | `GameAction[]` | 完整列舉（含卡牌參數組合）；AI / fuzz 使用 |
| `calculateDamage(state, attackerId, targetId, cardBonus)` | — | `{damage, absorbed, hpLoss}` | 無副作用預覽 |
| `validateAction(state, action)` | — | `Result<ValidatedAction, RuleError>` | 所有合法性檢查 |
| `applyAction(state, action)` | — | `{ state, events } \| RuleError` | 唯一能改變狀態的入口 |
| `resolveCardEffect(state, validated)` | — | `GameEvent[]` | 卡牌 → 原子行動序列，中途勝負即停 |
| `checkVictory(state)` | — | `GameResult \| null` | — |
| `startTurn(state)` / `endTurn(state)` | — | `{ state, events }` | 由 applyAction 內部呼叫，亦匯出供測試 |
| `applyTimeout(state, timeout)` | TIMEOUT 身分 | `{ state, events }` | 身分不符 → no-op；否則自動棄牌、AFK 判定、和局判定、換手 |
| `useTacticalConversion` | （經 applyAction） | — | §3.1.1 驗證與結算 |
| `projectPlayerState(state, seat)` | — | `PlayerView` | 移除對手手牌內容、牌庫順序、RNG 狀態、未公開佈陣 |
| `serializeReplay(header, actions)` | — | `string`（JSON） | header = ruleset hash + seed + 雙方佈陣 |
| `replayGame(replay)` | — | `{ state, events, hash }` | 重播並比對 hash |

錯誤碼範例：`NOT_YOUR_TURN`、`UNIT_NOT_OWNED`、`ALREADY_MOVED`、`ALREADY_ATTACKED`、`INSUFFICIENT_AP`、`CARD_NOT_IN_HAND`、`ILLEGAL_DESTINATION`、`ILLEGAL_TARGET`、`ZOC_VIOLATION`、`INVALID_SEQUENCE`、`GAME_FINISHED`、`STALE_VERSION`、`DUPLICATE_ACTION`。

### 6.1 決定性
- Engine 內禁止 `Math.random()`、`Date.now()`、`new Date()`、迭代順序不確定的結構（`Object.keys` 於數字鍵以外需排序）。
- 相同 `(initialState, rulesetVersion, seed, actions)` → 相同 `GameState` 與 `GameEvent[]`；以 replay hash 驗證。
- 時間只以 `TIMEOUT` Action 的形式進入 Engine，由外部（伺服器 / 模擬器）判定。

## 7. AI 架構
> Phase 1C.1：AI 取得資訊的唯一入口與效能設計見 `AI_INTEGRATION_SPEC.md`（三層：trusted query context → 合法行動列舉 → `AgentContext`）。
> **Phase 1D.1 已實作**（`AI_STRATEGY_SPEC.md` / `AI_EVALUATION_SPEC.md` / `AI_SEARCH_SPEC.md`）。與本節原始設計的差異：預算以**計數**（節點 / 候選 / 深度 / 寬度）而非毫秒設定；TACTICAL 只搜尋己方回合（對手回合搜尋停用）；不做未見牌決定化取樣（觀察式 sandbox）；AI 亂數由 Host 提供的 agent seed 衍生；Web Worker 屬於 UI 階段。下表是設計目標，實際特徵以 AI_EVALUATION_SPEC 為準。
- 輸入：`PlayerView` + `aiRng` + 預算（節點數或毫秒）。輸出：`GameAction`（一次一個，直到 END_TURN）。
- 評估函式（線性加權，權重存在 AI config，可由模擬調整）：

| 特徵 | 說明 |
|---|---|
| ImmediateWin / ImmediateLossThreat | 本回合可勝 = +∞；對手下回合（以可見資訊 + 未見牌最壞情況）可斬首/攻陷 = 大負值 |
| KingSafety | 主帥 HP + 護盾 − 可被攻擊的威脅數 × 最大傷害 |
| BaseSafety | 敵方棋子到我方本陣的最短回合數（考慮阻擊） |
| UnitMaterial / HPAdvantage | 以軍備成本加權的存活棋子、HP 差 |
| CounterMatchup | 相剋關係下的可攻擊對 |
| MovementReachability / AttackCoverage | 下回合可達格、可攻擊格 |
| CavalryThreat | 我方騎兵到敵方本陣 / 主帥相鄰格的回合數 |
| InfantryZOC | 阻擊格覆蓋我方本陣與主帥周邊 |
| ArcherPositioning | 弓兵是否在十字相鄰威脅下、是否與敵方本陣同色 |
| AP / CardEfficiency | 未使用 AP、手牌價值 |

- 搜尋：本回合行動序列 Beam Search（寬度、深度、節點上限可配置）；Tactical 加 1 層對手回應（對未見牌決定化取樣）。
- 瀏覽器：AI 在 Web Worker 執行，主執行緒只傳 `PlayerView`。

## 8. 線上對戰架構（Phase 5）

### 8.1 原則
- **Server-authoritative**：伺服器執行同一份 `packages/engine`；前端只送 Action、只收 `PlayerView` 與投影後的事件。
- Supabase Realtime 僅推播「版本已變更」或投影後的事件；不承擔驗證、不承擔計時。

### 8.2 資料表（概要）
| 表 | 內容 | 前端可讀？ |
|---|---|---|
| `matches` | id、ruleset、status、version、active_seat、turn_deadline_at、deploy_deadline_at | 參與者（RLS） |
| `match_secret_state` | 完整 GameState（含手牌、牌庫、RNG） | **否**（僅 service role） |
| `match_player_views` | 每個 seat 的 PlayerView 快照 | 只限該 seat 本人 |
| `match_actions` | action_id（unique）、seat、expected_version、payload、result | 只限本人的列 |
| `match_events_public` | 投影後事件（雙方共用部分） | 參與者 |

Realtime 只訂閱 `match_player_views` 中自己的列與 `match_events_public`，以 RLS 限制，避免 broadcast 洩漏。

### 8.3 Action 流程
1. 前端 `POST /api/matches/:id/actions { actionId, expectedVersion, action }`（Vercel Function，或 Supabase Edge Function）。
2. 伺服器驗證身分（Supabase Auth JWT），由 JWT 決定 seat（不信任 payload 的 seat）。
3. 進入 §8.4 的原子交易：取鎖 → 取鎖後讀權威時間 → 檢查 phase → 檢查 deadline（逾時先結算 TIMEOUT 並拒絕原行動）→ 檢查 actionId（冪等）與 expectedVersion → 驗證並套用 → 寫入狀態、兩份 PlayerView、事件，`version += 1` → 提交。
4. Realtime 通知雙方（只送「版本已變更」或投影後的事件）。

### 8.4 權威時間、超時與併發

**原則**
- 唯一權威時間 = 伺服器 / 資料庫時間；**不接受**客戶端提供的任何時間。前端倒數只用於顯示。
- `serverTime >= deadline` 即超時（相等視為超時）；之後該玩家的遊戲行動一律拒絕（`TURN_EXPIRED`）。
- TIMEOUT 優先於已逾期的玩家操作。
- State Version 只防競態，**不能**取代時間合法性檢查。
- 不依賴前端計時器、不依賴長時間 serverless `setTimeout`、不假設 Realtime 會執行超時結算。

**資料**：`matches.phase`、`matches.turn_id`、`matches.turn_deadline_at`、`matches.deploy_deadline_at`、`matches.version`。

**原子交易（每個玩家行動與每個 TIMEOUT 都走同一流程）**
```
BEGIN;
  SELECT … FROM matches WHERE id = $1 FOR UPDATE;          -- 1. 取得鎖與最新狀態
  SELECT clock_timestamp() AS now;                          -- 2. 取鎖「之後」才取權威時間
  -- 3. 檢查 phase
  -- 4. 檢查 deadline：now >= deadline ?
  -- 5. 若已超時：在同一交易內結算 TIMEOUT（自動棄牌 → TURN_END：AFK → 和局），寫入新狀態、version+1；
  --    若本請求是玩家行動 → 提交後回傳 TURN_EXPIRED（行動不套用）
  -- 6. 未超時：檢查 actionId（重複則回傳原結果）與 expectedVersion（不符 → STALE_VERSION）
  -- 7. validateAction / applyAction
  -- 8. 寫入狀態、兩份 PlayerView、事件；version+1；新回合寫入新的 turn_id 與 turn_deadline_at = now + 30s
COMMIT;
```
- **注意**：PostgreSQL 的 `now()` / `CURRENT_TIMESTAMP` 回傳**交易開始時間**。若交易在 `FOR UPDATE` 等待鎖而延遲，用交易開始時間會錯誤放行剛好逾期的行動；因此必須在取得鎖之後使用 `clock_timestamp()`（或等效的「取鎖後再讀時間」）。
- 新回合的 deadline 以結算時的 `now` 起算，而不是以前一個 deadline 累加。

**TIMEOUT 身分與冪等**
- TIMEOUT 請求帶 `(matchId, phase, turnId, deadlineAt)`；`phase = DEPLOYMENT` 時 `turnId = null`、`deadlineAt = deploy_deadline_at`。
- 若與目前 `phase / turn_id / deadline` 不符（例如上一回合的過期 TIMEOUT、或該回合已被玩家正常結束）→ no-op，回傳目前狀態；**不得**影響下一個回合。
- 同一身分的 TIMEOUT 重複到達：第一次結算，之後皆 no-op（冪等）。
- 佈陣超時：對每個尚未鎖定的 seat 執行 `autoCompleteDeployment` 並鎖定，再 `revealDeployment`；佈陣超時不計入 AFK。

**三種互補的觸發方式（全部走上面的同一交易）**
| 方案 | 做法 | 角色 |
|---|---|---|
| A. 惰性結算 | 任何讀取 / 寫入請求（含重連、輪詢）先檢查 deadline | 正常對局的主要路徑，零額外服務 |
| B. 對手領取 | 等待方前端在顯示倒數歸零後呼叫 `claim-timeout`；伺服器以自己的時間判定 | 即時推進；客戶端只觸發、不決定 |
| C. 定期清掃 | `pg_cron` 或 Vercel Cron 定期掃描 `deadline < now` 的對局 | 保證雙方都離線時也會推進到 AFK / 和局；最小排程間隔需在 Phase 5 依實際方案確認 |
| D/E（不採用） | 延遲訊息佇列、常駐 worker | 成本或維運較高，保留為未來選項 |

### 8.5 斷線重連
重連 = 重新讀取自己的 `match_player_views` + `version`；伺服器在讀取時執行惰性結算。前端無本地權威狀態。

### 8.6 秘密佈陣
佈陣草稿只寫入 `match_secret_state`；`match_player_views` 只顯示對方「已鎖定 / 未鎖定」。揭露在 `revealDeployment` 的同一交易內完成。

## 9. 安全

| 威脅 | 對策 |
|---|---|
| 非本人回合操作 | `NOT_YOUR_TURN`；seat 由 JWT 對應，不信任 payload 中的 seat |
| 操作敵方棋子 / 偽造手牌 | Engine 驗證 `unit.owner`、`hand` 內含 `cardInstanceId` |
| 偽造傷害 | 前端不送傷害；伺服器計算 |
| 重複 Action ID | unique 約束 + 回傳原結果 |
| 過期 State Version / 同時提交 | 交易內版本檢查 |
| 敵方手牌 / 佈陣外洩 | 秘密表不開放 RLS；PlayerView 投影；事件投影（`CARD_DRAWN` 對手版本不含 cardId） |
| seed 外洩 | 正式對局 seed 只存在 secret 表；replay 在對局結束後才公開 |
| 重連資訊隔離 | 重連只回傳該 seat 的 PlayerView |

### 9.1 隨機性安全：Phase 5 必要工作（Phase 1B.1 記錄，尚未實作）
目前的 mulberry32 只用於本機對局、決定性 Engine、模擬與回歸測試。它**不是**密碼學安全的 PRNG；32-bit seed 可被暴力搜尋，因此正式線上競技**不得**只依賴隱藏的 32-bit seed 作為防作弊方案。Phase 1B.1 的不透明 CardInstance ID 只消除「ID 直接洩漏牌庫順序 / 卡種」，**不是**完成的線上防作弊。

Phase 5 必須完成：
1. **伺服器安全亂數來源**：seed 由伺服器以 CSPRNG（如 Node.js `crypto`）產生，永不由客戶端提供。
2. **足夠的 seed entropy**：至少 128-bit；32-bit seed 只保留給本機 / 模擬。必要時以 CSPRNG 直接做伺服器權威洗牌。
3. **隨機狀態隔離**：牌庫 RNG 狀態、seed、卡牌 ID 串流只存在伺服器的 secret 表，與玩家可讀資料分表；RLS 不開放。
4. **客戶端不可取得完整 RNG state**：任何 API、事件、PlayerView、錯誤訊息都不含 `rngState` / seed。
5. **不公開可還原牌庫的內部資訊**：牌庫順序、對手手牌、對手 CardInstance ID、尚未抽出的卡都只在伺服器（`projectPlayerState` + `projectEventsForPlayer`）。
6. **可信任的 replay randomness record**：對局中保存的 seed / 洗牌紀錄只在對局結束後公開，並可由第三方重算驗證（必要時加上 commit–reveal：開局公布 seed 的 hash，結束後公開 seed）。
7. **安全的伺服器權威洗牌**：所有洗牌、抽牌只在伺服器執行；客戶端只收到投影後的結果。

本階段**不實作**：密碼學 PRNG、Node.js crypto 整合、Browser Crypto API、commit–reveal、Supabase secret table。

### 9.2 Phase 1C 之後仍需 Phase 5 完成的信任邊界（Phase 1C 記錄，尚未實作）
Phase 1C 完成的是純 Domain Engine 與資訊投影，**不是**線上防作弊。Phase 5 必須完成：
1. 玩家身份認證；2. 對局參與者驗證（由伺服器決定 `projectPlayerState` 的 viewer，不信任客戶端）；3. Server-authoritative `MatchState`（前端**不得**下載完整 MatchState，只收 `PlayerView` 與投影後事件）；4. 權威 Ruleset；5. 原子資料庫交易；6. Deadline 驗證與 Timeout Scheduler（產生 `DEPLOYMENT_TIMEOUT` / `REVEAL_COMPLETE` / `TIMEOUT`）；7. CAS / State Version（DEPLOYMENT 由伺服器序列化；BATTLE 以 `revealVersion + publicVersion` 換算）；8. Action ID 冪等；9. Supabase RLS；10. 私密狀態儲存（seed、unit-id 計數器、牌庫、手牌、Replay 紀錄）；11. 密碼學安全亂數（§9.1）；12. 安全重連（只回傳該 seat 的 PlayerView）。

### 9.3 Obfuscation、資訊投影與密碼學安全的區分（Phase 1C.1 F04，尚未實作）
- **資訊投影**（`projectPlayerState`、事件投影 allowlist）：誠實客戶端看不到不該看的欄位。
- **混淆**（不透明卡牌 id、`fmix32` unit id、獨立 salt 串流）：id 不直接透露順序或編輯次數。unit id 由 32-bit seed 推導，`fmix32` 可逆，**可被暴力搜尋 seed 破解**；玩家本來就知道自己的 unit id、抽牌、先手與卡牌 id。這**不是**安全機制。
- **密碼學安全**：尚未實作。Phase 5 必要工作：(1) CSPRNG entropy；(2) 安全的 unit / card id；(3) domain separation；(4) 先手與洗牌隔離；(5) 不得從公開 id 推測抽牌；(6) 不暴露 seed / RNG；(7) trusted Replay randomness record；(8) 伺服器權威洗牌與私密儲存；(9) 正式威脅模型與安全測試。詳見 `AI_INTEGRATION_SPEC.md` §8。
- 本階段不實作 CSPRNG / Node.js crypto / Browser Crypto API / Commit-Reveal / Supabase Secret Storage；`ENGINE_RANDOM_VERSION` 維持 2。

### 9.4 AI 與 Replay 的信任邊界（Phase 1C.1）
- AI Strategy 只拿 `AgentContext`；`MatchState`、Replay Record、內部查詢 context 只在 trusted host（`AI_INTEGRATION_SPEC.md`）。
- 未信任的 Replay 有資源上限（`REPLAY_SPEC.md` §8）；digest 只是一致性檢查。Phase 5 需要佈陣 Action 速率限制與 Replay 簽章 / 權威儲存。

### 9.5 AI 決策強化（Phase 1D.1a）
- 回合結束的和局判定抽成 `drawAtTurnEnd` / `previewPlayerTurnEnd`（`turn-manager.ts`）：Engine 的 `completeTurn` 與 AI 的回合結束預覽共用同一個函式（Engine 行為不變，既有測試全部通過）。
- 卡牌合法宣告列舉可接受 dry-run 預算（`legalCardPlaysBudgeted`，內部）；正式 API 與 Host 的完整合法清單不受影響。
- AgentContext 為 trusted typed context + 輕量防護（`AI_INTEGRATION_SPEC.md` §9.2）；跨 Web Worker 的序列化邊界需在 Phase 3/4 重新建立或完整驗證。
- 實驗工具（`src/game/experiment/`：陣型驗證、對局分析）屬 trusted host，不是公開 API，從不傳給 agent。

### 9.6 Simulator 邊界（Phase 1D.2）
- `src/game/simulator/` 是純 TypeScript（純 SHA-256、無 Date / Math.random / Node API；`tsconfig.engine.json` 與 ESLint 規則涵蓋）；瀏覽器 / Web Worker 未來可直接重用 runner 與統計。
- Node 專屬功能（`worker_threads`、`fs`、CLI、CPU 偵測、checkpoint 檔案）只在 `scripts/simulator/`，有自己的 `tsconfig.json`（`types: ["node"]`）；`npm run typecheck` 同時檢查三個專案。
- TypeScript 執行：`tsx`（固定版本 dev dependency）；`@types/node` 只供 scripts 專案。
- 輸出目錄 `reports/` 不提交；代表性結果複製到 `docs/reports/simulator/`。
