/**
 * Fixed mock boards for review (UI_DESIGN_BRIEF + Phase 2 brief §23: "固定 Mock Data 與預設棋盤情境").
 * Every board is built with the engine's own fixture builder and VALIDATED by the engine
 * (LocalHost.fromBattle); every follow-up action is applied by the real engine.
 * The human is always Seat 0 (bottom of the screen; Seat 0 deploys on y = 0–1).
 */
import { type CardId, type MatchAction, type Seat } from '../../../src/game';
import {
  createBattleState,
  type BattleSpec,
  type UnitSpec,
} from '../../../src/game/testing/fixtures';
import { LocalHost } from './authority';
import { V1_4_PLAYTEST } from './rulesets';

export interface UiPreset {
  /** Select an own unit (by id). */
  readonly unit?: string;
  /** Open a hand card (by definition; first matching instance) with an optional mode. */
  readonly card?: CardId;
  readonly mode?: 'EXCLUSIVE' | 'GENERIC' | 'CONVERT';
  /** Picks for the multi-step declaration (unit ids, "x,y" cells, target ids). */
  readonly picks?: readonly string[];
  /** Pre-chosen basic attack target (shows the confirm/preview panel). */
  readonly target?: string;
  /** Discard selection (card definitions, first matching instances). */
  readonly discard?: readonly CardId[];
  readonly sheet?: 'log' | 'unit' | 'card';
  readonly toast?: string;
}

export interface Scenario {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly desc: string;
  /** 'ai': Seat 1 is the AI and plays automatically; 'view': AI waits for the ▶ button. */
  readonly mode: 'ai' | 'view' | 'hotseat';
  readonly build: () => LocalHost;
  readonly ui?: UiPreset;
  /** Turn time for this board (default 45; null = 不限時). */
  readonly turnSeconds?: number | null;
}

/** Review boards use the prototype's playtest ruleset (cavalry basic 1~2). */
const rules = V1_4_PLAYTEST;
const B: readonly [{ x: number; y: number }, { x: number; y: number }] = [
  { x: 3, y: 0 },
  { x: 3, y: 6 },
];
const u = (
  id: string,
  owner: Seat,
  type: UnitSpec['type'],
  x: number,
  y: number,
  extra: Partial<UnitSpec> = {},
): UnitSpec => ({ id, owner, type, x, y, ...extra });

const battle = (spec: Omit<BattleSpec, 'rules'>): LocalHost =>
  LocalHost.fromBattle(createBattleState({ bases: B, ...spec, rules }), rules);

const then = (h: LocalHost, ...actions: MatchAction[]): LocalHost => {
  for (const a of actions) {
    const r = h.apply(a);
    if (!r.ok) throw new Error(`scenario action rejected: ${r.message}`);
  }
  return h;
};

// ---------------------------------------------------------------- boards

/** Mid-game: counters, shield absorption, a cavalry kill, every hand card usable. */
const MIDGAME_UNITS: UnitSpec[] = [
  u('K0', 0, 'KING', 3, 0),
  u('I0a', 0, 'INFANTRY', 2, 2),
  u('I0b', 0, 'INFANTRY', 4, 2),
  u('A0a', 0, 'ARCHER', 1, 1),
  u('A0b', 0, 'ARCHER', 5, 1),
  u('C0', 0, 'CAVALRY', 6, 3),
  u('K1', 1, 'KING', 3, 6),
  u('I1', 1, 'INFANTRY', 1, 4, { shield: 1 }),
  u('I1b', 1, 'INFANTRY', 3, 5),
  u('C1', 1, 'CAVALRY', 4, 3),
  u('A1', 1, 'ARCHER', 6, 4),
];
const MIDGAME_HAND: CardId[] = [
  'ASSAULT',
  'PINCER',
  'MARCH',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'FORTIFY',
];
const midgame = (extra: Partial<BattleSpec> = {}) =>
  battle({
    units: MIDGAME_UNITS,
    activeSeat: 0,
    turnNumber: 8,
    hands: [MIDGAME_HAND, ['ASSAULT', 'MOBILIZE', 'GALLOP', 'FORTIFY']],
    discards: [
      ['MOBILIZE', 'GALLOP'],
      ['MARCH', 'REPOSITION', 'ASSAULT'],
    ],
    noProgressTurnCount: 2,
    ...extra,
  });

/** Movement cards: cavalry + zone of control, archers, infantry. */
const MOVES_UNITS: UnitSpec[] = [
  u('K0', 0, 'KING', 3, 0),
  u('I0a', 0, 'INFANTRY', 2, 1),
  u('I0b', 0, 'INFANTRY', 4, 1),
  u('A0a', 0, 'ARCHER', 1, 0),
  u('A0b', 0, 'ARCHER', 5, 0),
  u('C0', 0, 'CAVALRY', 0, 1),
  u('C0b', 0, 'CAVALRY', 6, 1),
  u('K1', 1, 'KING', 3, 6),
  u('I1', 1, 'INFANTRY', 1, 4),
  u('A1', 1, 'ARCHER', 4, 5),
  u('C1', 1, 'CAVALRY', 5, 5),
];

/** Victory options: an adjacent 1-HP enemy king and an empty enemy base next to a cavalry. */
const VICTORY_UNITS: UnitSpec[] = [
  u('K0', 0, 'KING', 3, 0),
  u('I0', 0, 'INFANTRY', 1, 3),
  u('C0', 0, 'CAVALRY', 3, 5),
  u('A0', 0, 'ARCHER', 5, 2),
  u('K1', 1, 'KING', 1, 4, { hp: 1 }),
  u('I1', 1, 'INFANTRY', 5, 5),
  u('A1', 1, 'ARCHER', 6, 6),
];

/** Lone king (Seat 0 has only its king). */
const LONE_UNITS: UnitSpec[] = [
  u('K0', 0, 'KING', 3, 1),
  u('K1', 1, 'KING', 3, 6),
  u('I1', 1, 'INFANTRY', 2, 3),
  u('A1', 1, 'ARCHER', 5, 4),
  u('C1', 1, 'CAVALRY', 1, 5),
];
/** Lone king, last turn, with a counter-attack available (enemy king 1 HP adjacent). */
const LONE_FINAL_UNITS: UnitSpec[] = [
  u('K0', 0, 'KING', 4, 4),
  u('K1', 1, 'KING', 4, 5, { hp: 1 }),
  u('I1', 1, 'INFANTRY', 2, 3),
  u('A1', 1, 'ARCHER', 5, 2),
];
const NO_COUNTDOWN = { exempt: [false, false] as const, deadline: [null, null] as const };

export const SCENARIOS: readonly Scenario[] = [
  // ------------------------------------------------------------ battle basics
  {
    id: 'midgame',
    group: '戰鬥主畫面',
    title: '中盤：一般回合',
    desc: '第 8 回合，己方 2 AP。可練習選取、移動、攻擊、相剋、護盾吸收。',
    mode: 'ai',
    build: () => midgame(),
  },
  {
    id: 'select-king',
    group: '選取與基本操作',
    title: '選取主帥',
    desc: '主帥八方向移動 1 格、八方向相鄰攻擊。',
    mode: 'view',
    build: () => midgame(),
    ui: { unit: 'K0' },
  },
  {
    id: 'select-infantry',
    group: '選取與基本操作',
    title: '選取步兵（剋騎兵）',
    desc: '步兵對騎兵 +1 傷害；攻擊前顯示預覽。',
    mode: 'view',
    build: () => midgame(),
    ui: { unit: 'I0b', target: 'C1' },
  },
  {
    id: 'select-archer',
    group: '選取與基本操作',
    title: '選取弓兵（相剋 + 護盾吸收）',
    desc: '弓兵距離 2~3 攻擊、可越過棋子；目標步兵有 1 護盾。',
    mode: 'view',
    build: () => midgame(),
    ui: { unit: 'A0a', target: 'I1' },
  },
  {
    id: 'select-cavalry',
    group: '選取與基本操作',
    title: '選取騎兵（剋弓兵、擊殺）',
    desc: '騎兵對弓兵 +1 傷害，可一擊擊殺。',
    mode: 'view',
    build: () => midgame(),
    ui: { unit: 'C0', target: 'A1' },
  },
  {
    id: 'cav-a-open',
    group: 'V2.1：騎兵（v1.4-playtest）與回合時間',
    title: 'A. 騎兵空曠地形移動 2 格',
    desc: '選取騎兵：十字直線 1~2 格、1 AP；不可斜向、不可轉彎。點最遠的圓圈即移動 2 格。',
    mode: 'view',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 5, 0),
          u('C0', 0, 'CAVALRY', 2, 2),
          u('K1', 1, 'KING', 3, 6),
          u('A1', 1, 'ARCHER', 6, 5),
        ],
        activeSeat: 0,
        turnNumber: 6,
        hands: [['ASSAULT', 'GALLOP'], ['ASSAULT']],
      }),
    ui: { unit: 'C0' },
  },
  {
    id: 'cav-b-blocked',
    group: 'V2.1：騎兵（v1.4-playtest）與回合時間',
    title: 'B. 中間有棋子，不可穿越',
    desc: '上方第一格有己方步兵：該方向 0 格；右方第二格有敵方弓兵：只能走 1 格（不可跳過）。',
    mode: 'view',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 5, 0),
          u('C0', 0, 'CAVALRY', 2, 2),
          u('I0', 0, 'INFANTRY', 2, 3),
          u('K1', 1, 'KING', 3, 6),
          u('A1', 1, 'ARCHER', 4, 2),
        ],
        activeSeat: 0,
        turnNumber: 6,
        hands: [['ASSAULT', 'GALLOP'], ['ASSAULT']],
      }),
    ui: { unit: 'C0' },
  },
  {
    id: 'cav-c-zoc',
    group: 'V2.1：騎兵（v1.4-playtest）與回合時間',
    title: 'C. 第一格觸發步兵阻擊',
    desc: '敵方步兵 (D4) 的阻擊格包含騎兵上方第一格 (C4)：進入即停止，不能繼續走第二格。斜線格 = 阻擊格。',
    mode: 'view',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 5, 0),
          u('C0', 0, 'CAVALRY', 2, 2),
          u('K1', 1, 'KING', 3, 6),
          u('I1', 1, 'INFANTRY', 3, 3),
        ],
        activeSeat: 0,
        turnNumber: 6,
        hands: [['ASSAULT', 'GALLOP'], ['ASSAULT']],
      }),
    ui: { unit: 'C0' },
  },
  {
    id: 'timer-unlimited',
    group: 'V2.1：騎兵（v1.4-playtest）與回合時間',
    title: '不限時對局（可操作）',
    desc: '回合時間設為「不限時」：顯示 ∞，不會超時、不會 AFK 判負。對 AI，可正常遊玩。',
    mode: 'ai',
    build: () => midgame(),
    turnSeconds: null,
  },
  {
    id: 'card-flow',
    group: 'V2.1：騎兵（v1.4-playtest）與回合時間',
    title: '新出牌流程（可操作）',
    desc: '點卡或拖曳卡到棋盤 → 棋盤標示可用棋子 → 點目標即出牌。固守點步兵會出現兩種效果選單。',
    mode: 'ai',
    build: () => midgame(),
  },
  {
    id: 'acted',
    group: '選取與基本操作',
    title: '已移動 / 已攻擊',
    desc: '本回合已移動與已攻擊的棋子標記；剩 1 AP。',
    mode: 'view',
    build: () => midgame({ actionPoints: 1, movedUnitIds: ['I0a'], attackedUnitIds: ['I0b'] }),
    ui: { unit: 'I0b' },
  },
  {
    id: 'ap-zero',
    group: '選取與基本操作',
    title: 'AP 歸零 → 戰術轉換 → 棄牌（流程 D）',
    desc: 'AP 0：移動與攻擊不可用，但 0 AP 的戰術轉換仍可用；結束回合時手牌 7 張需棄 1 張。',
    mode: 'ai',
    build: () =>
      midgame({
        actionPoints: 0,
        hadPlayerActionThisTurn: true,
        hands: [
          ['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'ASSAULT', 'MARCH', 'MOBILIZE', 'FORTIFY', 'PINCER'],
          ['ASSAULT', 'MOBILIZE', 'GALLOP', 'FORTIFY'],
        ],
      }),
    ui: { unit: 'I0a' },
  },
  {
    id: 'win-attack',
    group: '選取與基本操作',
    title: '攻擊可立即獲勝（斬首）',
    desc: '敵方主帥 1 HP，相鄰的步兵可直接斬首。',
    mode: 'view',
    build: () =>
      battle({
        units: VICTORY_UNITS,
        activeSeat: 0,
        turnNumber: 14,
        hands: [
          ['ASSAULT', 'MOBILIZE'],
          ['FORTIFY', 'MARCH'],
        ],
      }),
    ui: { unit: 'I0', target: 'K1' },
  },
  {
    id: 'win-base',
    group: '選取與基本操作',
    title: '移動可攻陷本陣',
    desc: '敵方本陣（主帥已離開）為空，騎兵一步進入即獲勝。本陣位置永久固定。',
    mode: 'view',
    build: () =>
      battle({
        units: VICTORY_UNITS,
        activeSeat: 0,
        turnNumber: 14,
        hands: [
          ['ASSAULT', 'MOBILIZE'],
          ['FORTIFY', 'MARCH'],
        ],
      }),
    ui: { unit: 'C0' },
  },
  // ------------------------------------------------------------ cards
  {
    id: 'card-hand',
    group: '卡牌',
    title: '手牌與卡牌詳情',
    desc: '精簡卡面；點擊查看完整效果。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'ARROW_VOLLEY', sheet: 'card' },
  },
  {
    id: 'card-mode',
    group: '卡牌',
    title: '萬箭齊發：直接選弓兵與目標',
    desc: 'V2：專屬效果直接在棋盤上選；戰術轉換改為卡旁「⇄ 0 AP」快捷鈕（AP 0 也可用）。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'ARROW_VOLLEY' },
  },
  {
    id: 'card-mode-blocked',
    group: '卡牌',
    title: '專屬不可用，戰術轉換仍可用',
    desc: '沒有弓兵時萬箭齊發的專屬效果停用：點卡直接開啟戰術轉換說明（或用卡旁 ⇄ 0 AP）。',
    mode: 'view',
    build: () =>
      battle({
        units: MIDGAME_UNITS.filter((x) => x.type !== 'ARCHER' || x.owner === 1),
        activeSeat: 0,
        turnNumber: 8,
        hands: [MIDGAME_HAND, ['ASSAULT', 'MOBILIZE', 'GALLOP', 'FORTIFY']],
      }),
    ui: { card: 'ARROW_VOLLEY' },
  },
  {
    id: 'pincer',
    group: '多步驟卡牌',
    title: '夾擊：兩枚攻擊者 → 同一目標',
    desc: '先選第一枚，再選第二枚，最後選共同目標。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'PINCER', mode: 'EXCLUSIVE', picks: ['I0b', 'A0b'] },
  },
  {
    id: 'march',
    group: '多步驟卡牌',
    title: '行軍：1~2 枚步兵',
    desc: '已選第一枚步兵與終點，可再選第二枚或直接完成。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'MARCH', mode: 'EXCLUSIVE', picks: ['I0a', '2,3'] },
  },
  {
    id: 'reposition',
    group: '多步驟卡牌',
    title: '轉陣：1~2 枚弓兵',
    desc: '弓兵八方向 1 格（可改變格色）。',
    mode: 'view',
    build: () =>
      battle({
        units: MOVES_UNITS,
        activeSeat: 0,
        turnNumber: 6,
        hands: [
          ['REPOSITION', 'GALLOP', 'MARCH', 'MOBILIZE', 'CAVALRY_CHARGE'],
          ['ASSAULT', 'MOBILIZE', 'FORTIFY', 'MARCH'],
        ],
      }),
    ui: { card: 'REPOSITION', mode: 'EXCLUSIVE', picks: ['A0a'] },
  },
  {
    id: 'gallop',
    group: '多步驟卡牌',
    title: '疾行：騎兵直線 1~4（阻擊）',
    desc: '敵方步兵的阻擊格會讓騎兵停下（斜線格）。',
    mode: 'view',
    build: () =>
      battle({
        units: MOVES_UNITS,
        activeSeat: 0,
        turnNumber: 6,
        hands: [
          ['REPOSITION', 'GALLOP', 'MARCH', 'MOBILIZE', 'CAVALRY_CHARGE'],
          ['ASSAULT', 'MOBILIZE', 'FORTIFY', 'MARCH'],
        ],
      }),
    ui: { card: 'GALLOP', mode: 'EXCLUSIVE', picks: ['C0'] },
  },
  {
    id: 'volley',
    group: '多步驟卡牌',
    title: '萬箭齊發：兩枚弓兵各自指定目標',
    desc: '第一枚弓兵已指定目標，正在選第二枚。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'ARROW_VOLLEY', mode: 'EXCLUSIVE', picks: ['A0a', 'I1'] },
  },
  {
    id: 'volley-preview',
    group: '多步驟卡牌',
    title: '萬箭齊發：最終預覽',
    desc: '兩擊都已宣告；提交前顯示整個序列的結果。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'ARROW_VOLLEY', mode: 'EXCLUSIVE', picks: ['A0a', 'I1', 'A0b', 'C1'] },
  },
  {
    id: 'charge',
    group: '多步驟卡牌',
    title: '鐵騎衝鋒：移動 → 攻擊',
    desc: '騎兵、終點、攻擊目標一次宣告。',
    mode: 'view',
    build: () => midgame(),
    ui: { card: 'CAVALRY_CHARGE', mode: 'EXCLUSIVE', picks: ['C0', '5,3'] },
  },
  {
    id: 'charge-base',
    group: '多步驟卡牌',
    title: '鐵騎衝鋒：終點為敵方本陣',
    desc: '終點是敵方本陣時立即勝利，不需要攻擊目標。',
    mode: 'view',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 3, 0),
          u('C0', 0, 'CAVALRY', 3, 3),
          u('I0', 0, 'INFANTRY', 1, 2),
          u('K1', 1, 'KING', 5, 6),
          u('I1', 1, 'INFANTRY', 0, 5),
          u('A1', 1, 'ARCHER', 6, 4),
        ],
        activeSeat: 0,
        turnNumber: 12,
        hands: [
          ['CAVALRY_CHARGE', 'ASSAULT', 'MARCH'],
          ['ASSAULT', 'FORTIFY', 'MARCH', 'MOBILIZE'],
        ],
      }),
    ui: { card: 'CAVALRY_CHARGE', mode: 'EXCLUSIVE', picks: ['C0', '3,6'] },
  },
  {
    id: 'conversion',
    group: '戰術轉換與棄牌',
    title: '戰術轉換（0 AP）',
    desc: '選擇萬箭齊發的戰術轉換：先抽替換卡 → 來源卡入棄牌堆 → 本回合額度用完。',
    mode: 'view',
    build: () =>
      midgame({
        actionPoints: 0,
        hadPlayerActionThisTurn: true,
        hands: [
          ['ARROW_VOLLEY', 'CAVALRY_CHARGE', 'ASSAULT', 'MARCH', 'MOBILIZE', 'FORTIFY', 'PINCER'],
          ['ASSAULT', 'MOBILIZE', 'GALLOP', 'FORTIFY'],
        ],
      }),
    ui: { card: 'ARROW_VOLLEY', mode: 'CONVERT' },
  },
  {
    id: 'discard',
    group: '戰術轉換與棄牌',
    title: '棄牌階段',
    desc: '手牌 8 張需棄 2 張；與行動共用回合期限；超時棄最早取得的牌。',
    mode: 'view',
    build: () =>
      midgame({
        turnPhase: 'DISCARD',
        actionPoints: 0,
        hands: [
          [
            'ARROW_VOLLEY',
            'ASSAULT',
            'MARCH',
            'MOBILIZE',
            'FORTIFY',
            'PINCER',
            'GALLOP',
            'REPOSITION',
          ],
          ['ASSAULT', 'MOBILIZE', 'GALLOP', 'FORTIFY'],
        ],
        discards: [[], ['MARCH']],
      }),
    ui: { discard: ['GALLOP'] },
  },
  // ------------------------------------------------------------ lone king
  {
    id: 'lk-self-enter',
    group: '孤王倒數',
    title: '己方進入孤王',
    desc: '對手回合中失去最後一枚普通兵種；倒數從你的下一個回合開始（本回合不計）。',
    mode: 'view',
    build: () =>
      battle({
        units: LONE_UNITS,
        activeSeat: 1,
        turnNumber: 9,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
    ui: { toast: '你的最後一枚普通兵種陣亡：進入孤王倒數' },
  },
  {
    id: 'lk-enemy-enter',
    group: '孤王倒數',
    title: '敵方進入孤王（擊殺最後一兵）',
    desc: '擊殺敵方最後一枚普通兵種後，對手開始 5 個回合的倒數。',
    mode: 'view',
    build: () =>
      then(
        battle({
          units: [
            u('K0', 0, 'KING', 3, 0),
            u('I0', 0, 'INFANTRY', 3, 3),
            u('C0', 0, 'CAVALRY', 1, 2),
            u('K1', 1, 'KING', 3, 6),
            u('A1', 1, 'ARCHER', 3, 4, { hp: 1 }),
          ],
          activeSeat: 0,
          turnNumber: 9,
          hands: [
            ['ASSAULT', 'MARCH', 'FORTIFY'],
            ['ASSAULT', 'MARCH', 'GALLOP', 'MOBILIZE'],
          ],
          loneKing: NO_COUNTDOWN,
        }),
        { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' },
      ),
    ui: { toast: '敵方只剩主帥：對手再撐 5 個回合即判負' },
  },
  {
    id: 'lk-5',
    group: '孤王倒數',
    title: '孤王：剩 5 個己方回合',
    desc: '第一個倒數回合（含本回合）。',
    mode: 'view',
    build: () =>
      battle({
        units: LONE_UNITS,
        activeSeat: 0,
        turnNumber: 10,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY', 'MARCH'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
  },
  {
    id: 'lk-1',
    group: '孤王倒數',
    title: '孤王：最後一回合（可反攻）',
    desc: '本回合結束即判負；敵方主帥 1 HP 相鄰，斬首仍可獲勝（流程 E）。',
    mode: 'view',
    build: () =>
      battle({
        units: LONE_FINAL_UNITS,
        activeSeat: 0,
        turnNumber: 18,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
    ui: { unit: 'K0' },
  },
  {
    id: 'lk-both',
    group: '孤王倒數',
    title: '雙方皆孤王',
    desc: '兩個倒數各自顯示；先到截止回合的一方先判負。',
    mode: 'view',
    build: () =>
      battle({
        units: [u('K0', 0, 'KING', 2, 2), u('K1', 1, 'KING', 4, 5)],
        activeSeat: 0,
        turnNumber: 18,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [20, 19] },
      }),
  },
  {
    id: 'lk-discard',
    group: '孤王倒數',
    title: 'DISCARD 中的孤王最後回合',
    desc: '棄牌後本回合結束即判負；棄牌階段仍顯示最後回合警告。',
    mode: 'view',
    build: () =>
      battle({
        units: LONE_UNITS,
        activeSeat: 0,
        turnNumber: 18,
        turnPhase: 'DISCARD',
        actionPoints: 0,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY', 'MARCH', 'PINCER', 'GALLOP', 'REPOSITION'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
  },
  {
    id: 'lk-turnlimit',
    group: '孤王倒數',
    title: '總回合上限先到',
    desc: '截止回合（64）晚於回合上限（60）：倒數不會觸發，改顯示回合上限。',
    mode: 'view',
    build: () =>
      battle({
        units: LONE_UNITS,
        activeSeat: 0,
        turnNumber: 56,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
        loneKing: { exempt: [false, false], deadline: [64, null] },
      }),
  },
  {
    id: 'lk-exempt',
    group: '孤王倒數',
    title: '開局僅主帥（豁免，無倒數）',
    desc: '開局就只帶主帥的一方不適用倒數，不顯示警告（不作為推薦玩法）。',
    mode: 'view',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 3, 0),
          u('K1', 1, 'KING', 3, 6),
          u('I1', 1, 'INFANTRY', 2, 5),
          u('A1', 1, 'ARCHER', 4, 6),
        ],
        activeSeat: 0,
        turnNumber: 4,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
      }),
  },
  // ------------------------------------------------------------ AI
  {
    id: 'ai-turn',
    group: 'AI 回合',
    title: 'AI 回合逐步播放',
    desc: '對手（標準 AI）行動中：輸入鎖定，可調整播放速度。',
    mode: 'ai',
    build: () =>
      battle({
        units: MIDGAME_UNITS,
        activeSeat: 1,
        turnNumber: 9,
        hands: [MIDGAME_HAND, ['ASSAULT', 'PINCER', 'GALLOP', 'FORTIFY', 'MARCH']],
      }),
  },
  // ------------------------------------------------------------ results (all produced by the engine)
  {
    id: 'r-king',
    group: '結算',
    title: '勝利：斬首',
    desc: 'KING_KILLED',
    mode: 'view',
    build: () =>
      then(
        battle({
          units: VICTORY_UNITS,
          activeSeat: 0,
          turnNumber: 14,
          hands: [['ASSAULT'], ['FORTIFY', 'MARCH']],
        }),
        { type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'K1' },
      ),
  },
  {
    id: 'r-base',
    group: '結算',
    title: '勝利：攻陷本陣',
    desc: 'BASE_CAPTURED',
    mode: 'view',
    build: () =>
      then(
        battle({
          units: VICTORY_UNITS,
          activeSeat: 0,
          turnNumber: 14,
          hands: [['ASSAULT'], ['FORTIFY', 'MARCH']],
        }),
        { type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 3, y: 6 } },
      ),
  },
  {
    id: 'r-lk-win',
    group: '結算',
    title: '勝利：孤王反攻斬首',
    desc: '孤王最後一回合斬首敵方主帥。',
    mode: 'view',
    build: () =>
      then(
        battle({
          units: LONE_FINAL_UNITS,
          activeSeat: 0,
          turnNumber: 18,
          hands: [['ASSAULT'], ['ASSAULT', 'MARCH', 'GALLOP']],
          loneKing: { exempt: [false, false], deadline: [18, null] },
        }),
        { type: 'BASIC_ATTACK', seat: 0, unitId: 'K0', targetId: 'K1' },
      ),
  },
  {
    id: 'r-lk-timeout',
    group: '結算',
    title: '失敗：孤王倒數',
    desc: 'LONE_KING_TIMEOUT',
    mode: 'view',
    build: () =>
      then(
        battle({
          units: LONE_FINAL_UNITS,
          activeSeat: 0,
          turnNumber: 18,
          hands: [['ASSAULT'], ['ASSAULT', 'MARCH', 'GALLOP']],
          loneKing: { exempt: [false, false], deadline: [18, null] },
        }),
        { type: 'END_TURN', seat: 0 },
      ),
  },
  {
    id: 'r-surrender',
    group: '結算',
    title: '失敗：投降',
    desc: 'SURRENDER',
    mode: 'view',
    build: () => then(midgame(), { type: 'SURRENDER', seat: 0 }),
  },
  {
    id: 'r-afk',
    group: '結算',
    title: '失敗：連續未操作',
    desc: 'AFK（第 3 次完全未操作的超時）',
    mode: 'view',
    build: () => {
      const h = midgame({ afk: [2, 0] });
      h.turnTimeout();
      return h;
    },
  },
  {
    id: 'r-noprogress',
    group: '結算',
    title: '和局：無進展',
    desc: 'DRAW_NO_PROGRESS（連續 20 回合無 HP 損失）',
    mode: 'view',
    build: () =>
      then(midgame({ turnNumber: 30, noProgressTurnCount: 19 }), { type: 'END_TURN', seat: 0 }),
  },
  {
    id: 'r-turnlimit',
    group: '結算',
    title: '和局：回合上限',
    desc: 'DRAW_TURN_LIMIT（第 60 回合結束）',
    mode: 'view',
    build: () => then(midgame({ turnNumber: 60 }), { type: 'END_TURN', seat: 0 }),
  },
];

export const scenarioById = (id: string): Scenario | undefined =>
  SCENARIOS.find((s) => s.id === id);
