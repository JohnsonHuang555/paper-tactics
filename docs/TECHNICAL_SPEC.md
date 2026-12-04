# 技術規格（TECHNICAL_SPEC）

> 適用 Phase 1~5。Phase 0 不實作任何程式碼（分析腳本除外）。套件版本於初始化時確認。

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

interface PlayerState {
  readonly seat: Seat;
  readonly base: Position;
  readonly hand: readonly CardInstance[];
  readonly deck: readonly CardInstance[];      // 頂端在陣列尾
  readonly discard: readonly CardInstance[];
  readonly ap: number;
  readonly consecutiveTimeouts: number;
  readonly deckRngState: RngState;
}

type Phase = 'DEPLOYMENT' | 'REVEAL' | 'BATTLE' | 'FINISHED';

interface GameState {
  readonly rulesetVersion: string;
  readonly rulesetHash: string;
  readonly phase: Phase;
  readonly version: number;          // 每個成功 Action +1（線上競態控制）
  readonly turnNumber: number;       // 全域玩家回合，1 起
  readonly activeSeat: Seat;
  readonly firstSeat: Seat | null;
  readonly units: readonly Unit[];
  readonly unitFlags: Readonly<Record<string, UnitTurnFlags>>;
  readonly players: readonly [PlayerState, PlayerState];
  readonly deployments: readonly [DeploymentDraft | null, DeploymentDraft | null];
  readonly turnsWithoutProgress: number;
  readonly progressThisTurn: boolean;
  readonly result: GameResult | null;
  readonly setupRngState: RngState;
}

type GameResult =
  | { kind: 'KING_KILLED' | 'BASE_CAPTURED' | 'SURRENDER' | 'AFK'; winner: Seat }
  | { kind: 'DRAW_NO_PROGRESS' | 'DRAW_TURN_LIMIT' };
```

所有狀態為不可變（immutable）資料；`applyAction` 回傳新狀態（實作可用結構共享）。

### 2.1 RulesetConfig

```ts
interface RulesetConfig {
  version: string;                         // 'v1.1-original' | 'v1.1-proposed' | …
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
  deck: Array<{ cardId: CardId; count: number }>;
  cards: Record<CardId, CardDefinition>;   // AP 等數值
  draw: { noProgressTurns: 20; maxTurns: 60; progressMode: 'hpOnly' | 'hit' };
  afk: { timeoutLimit: 3 };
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
  | { type: 'END_TURN'; seat: Seat; discards?: string[] }
  | { type: 'TIMEOUT'; seat: Seat }            // 只能由伺服器 / 模擬器發出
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
  | { type: 'TURN_STARTED' | 'TURN_ENDED'; seat; turnNumber }
  | { type: 'GAME_FINISHED'; result };
```

`CardParams` 依卡牌而異（例 `CAVALRY_CHARGE: { unitId, to, targetId? }`、`PINCER: { attackerIds: [a1, a2], targetId }`）。每張卡的 schema 由 `CardDefinition.paramsSchema` 驗證。

### 3.2 State Machine

```
DEPLOYMENT ──(雙方 LOCK 或計時到 → autoCompleteDeployment)──► REVEAL
REVEAL ──(revealDeployment：決定 firstSeat、發初始手牌)──► BATTLE
BATTLE: startTurn → [actions]* → endTurn → (切換 seat) …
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
| `startTurn(state)` / `endTurn(state, discards?)` | — | `{ state, events }` | 由 applyAction 內部呼叫，亦匯出供測試 |
| `projectPlayerState(state, seat)` | — | `PlayerView` | 移除對手手牌內容、牌庫順序、RNG 狀態、未公開佈陣 |
| `serializeReplay(header, actions)` | — | `string`（JSON） | header = ruleset hash + seed + 雙方佈陣 |
| `replayGame(replay)` | — | `{ state, events, hash }` | 重播並比對 hash |

錯誤碼範例：`NOT_YOUR_TURN`、`UNIT_NOT_OWNED`、`ALREADY_MOVED`、`ALREADY_ATTACKED`、`INSUFFICIENT_AP`、`CARD_NOT_IN_HAND`、`ILLEGAL_DESTINATION`、`ILLEGAL_TARGET`、`ZOC_VIOLATION`、`INVALID_SEQUENCE`、`GAME_FINISHED`、`STALE_VERSION`、`DUPLICATE_ACTION`。

### 6.1 決定性
- Engine 內禁止 `Math.random()`、`Date.now()`、`new Date()`、迭代順序不確定的結構（`Object.keys` 於數字鍵以外需排序）。
- 相同 `(initialState, rulesetVersion, seed, actions)` → 相同 `GameState` 與 `GameEvent[]`；以 replay hash 驗證。
- 時間只以 `TIMEOUT` Action 的形式進入 Engine，由外部（伺服器 / 模擬器）判定。

## 7. AI 架構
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
2. 伺服器驗證身分（Supabase Auth JWT）→ 在一個資料庫交易中 `SELECT … FOR UPDATE` 讀取 `match_secret_state`。
3. `actionId` 已存在 → 回傳既有結果（冪等）。
4. `version ≠ expectedVersion` → `STALE_VERSION`。
5. 以伺服器時間檢查 `now() ≤ turn_deadline_at`（逾時則先結算 TIMEOUT，再拒絕原 Action）。
6. `applyAction` → 寫入新狀態、兩份 PlayerView、事件，`version += 1`，提交。
7. Realtime 通知雙方。

### 8.4 計時：不依賴前端計時器、不依賴 serverless setTimeout、不假設 Realtime 會結算

| 方案 | 做法 | 優點 | 缺點 |
|---|---|---|---|
| A. 惰性結算 | 任何請求（含輪詢 / 重連）讀取時，若 `now > deadline` 先套用 TIMEOUT | 零額外服務、成本最低 | 雙方都離線時不會推進 |
| B. 對手領取 | 等待方的前端在 deadline 後呼叫 `claim-timeout`；伺服器以自己的時間驗證 | 即時、仍是伺服器權威 | 依賴至少一方在線 |
| C. 定期清掃 | Supabase `pg_cron` 或 Vercel Cron 定期呼叫清掃函式，處理所有過期對局 | 保證最終推進（AFK 判負） | 粒度受排程最小間隔限制（需在 Phase 5 依實際方案確認） |
| D. 延遲訊息佇列 | 每回合排一則延遲訊息（例如 Upstash QStash） | 秒級準確 | 新增付費服務與失敗重送處理 |
| E. 常駐 worker | Fly.io / Railway 上的 Node 程序持有計時器 | 最即時 | 需要維運，違背「低營運成本」 |

**推薦：A + B + C**。A/B 保證正常對局即時；C 每分鐘級清掃保證 AFK 局最終結束。所有路徑都以同一個 `version` 競爭，TIMEOUT 與玩家操作同時到達時，先提交者勝、後者得到 `STALE_VERSION`。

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
