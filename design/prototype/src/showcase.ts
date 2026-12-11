/**
 * Animation Showcase (Design Review only; not on the player home screen).
 * Every battle demo builds a real engine state, applies real actions and plays the
 * resulting PROJECTED events through the same Stage as the game screen.
 */
import { type CardId, type MatchAction, type Seat } from '../../../src/game';
import {
  createBattleState,
  type BattleSpec,
  type UnitSpec,
} from '../../../src/game/testing/fixtures';
import { LocalHost } from './authority';
import { V1_4_PLAYTEST } from './rulesets';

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
const K0 = u('K0', 0, 'KING', 3, 0);
const K1 = u('K1', 1, 'KING', 3, 6);
const battle = (spec: Omit<BattleSpec, 'rules'>) =>
  LocalHost.fromBattle(
    createBattleState({
      bases: B,
      activeSeat: 0,
      turnNumber: 8,
      hands: [
        ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
        ['ASSAULT', 'MARCH', 'GALLOP'],
      ],
      ...spec,
      rules: V1_4_PLAYTEST,
    }),
    V1_4_PLAYTEST,
  );
export const cardId = (h: LocalHost, def: CardId): string => {
  const v = h.view(0);
  if (v.phase !== 'BATTLE') return '';
  return v.own?.hand.find((c) => c.definitionId === def)?.id ?? '';
};

export type DemoKind = 'battle' | 'select' | 'lock' | 'reveal' | 'result';
export interface Demo {
  readonly id: string;
  readonly group: string;
  readonly title: string;
  readonly timing: string;
  readonly note: string;
  readonly kind: DemoKind;
  readonly build?: () => LocalHost;
  readonly actions?: (h: LocalHost) => MatchAction[];
  /** for kind 'select': the unit to select */
  readonly unit?: string;
  readonly result?: 'win' | 'lose' | 'draw';
}

const card =
  (def: CardId, mode: 'EXCLUSIVE' | 'GENERIC', params: unknown) =>
  (h: LocalHost): MatchAction[] => [
    { type: 'PLAY_CARD', seat: 0, cardInstanceId: cardId(h, def), mode, params } as MatchAction,
  ];

// Shared mid-board used by most demos.
const BASE_UNITS: UnitSpec[] = [
  K0,
  u('I0', 0, 'INFANTRY', 2, 2),
  u('I0b', 0, 'INFANTRY', 4, 2),
  u('A0', 0, 'ARCHER', 1, 1),
  u('A0b', 0, 'ARCHER', 5, 1),
  u('C0', 0, 'CAVALRY', 6, 2),
  K1,
  u('I1', 1, 'INFANTRY', 1, 4, { shield: 1 }),
  u('C1', 1, 'CAVALRY', 4, 3),
  u('A1', 1, 'ARCHER', 6, 3),
];
const allCards: CardId[] = [
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'MOBILIZE',
  'MARCH',
  'GALLOP',
  'REPOSITION',
  'ARROW_VOLLEY',
];
const base =
  (hand: CardId[] = allCards, extra: Partial<BattleSpec> = {}) =>
  () =>
    battle({ units: BASE_UNITS, hands: [hand, ['ASSAULT', 'MARCH', 'GALLOP']], ...extra });

export const DEMOS: readonly Demo[] = [
  // ---- V2: cavalry basic move 1~2 (v1.4-playtest) + card-play flight
  {
    id: 'cav-2',
    group: 'V2 真人測試規則',
    title: '騎兵基礎移動 2 格（v1.4-playtest）',
    timing: '150 + 60×2 = 270ms',
    note: '基礎移動直線 1~2 格，仍 1 AP、不可轉彎、不可穿越。尚未經正式平衡驗證。',
    kind: 'battle',
    build: () =>
      battle({ units: [K0, u('C0', 0, 'CAVALRY', 1, 1), K1, u('A1', 1, 'ARCHER', 5, 5)] }),
    actions: () => [{ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 1, y: 3 } }],
  },
  {
    id: 'cav-blocked',
    group: 'V2 真人測試規則',
    title: '中間有棋子：不可穿越，只走 1 格',
    timing: '150 + 60 = 210ms',
    note: '右方第二格有敵方弓兵：騎兵最多走到它前一格，不能跳過。',
    kind: 'battle',
    build: () =>
      battle({ units: [K0, u('C0', 0, 'CAVALRY', 2, 2), K1, u('A1', 1, 'ARCHER', 4, 2)] }),
    actions: () => [{ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 3, y: 2 } }],
  },
  {
    id: 'cav-zoc1',
    group: 'V2 真人測試規則',
    title: '第一格觸發步兵阻擊 → 立即停止',
    timing: '移動 210ms + 「阻擊」標記',
    note: '敵方步兵 (D4) 的阻擊格包含騎兵上方第一格：進入即停止，不能走第二格。',
    kind: 'battle',
    build: () =>
      battle({ units: [K0, u('C0', 0, 'CAVALRY', 2, 2), K1, u('I1', 1, 'INFANTRY', 3, 3)] }),
    actions: () => [{ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 2, y: 3 } }],
  },
  {
    id: 'cav-2-attack',
    group: 'V2 真人測試規則',
    title: '騎兵移動 2 格後攻擊（剋弓 +1）',
    timing: '移動 270ms → 衝鋒 460ms',
    note: '移動與攻擊是兩個 1 AP 行動；每回合仍各最多一次。',
    kind: 'battle',
    build: () =>
      battle({ units: [K0, u('C0', 0, 'CAVALRY', 1, 1), K1, u('A1', 1, 'ARCHER', 1, 4)] }),
    actions: () => [
      { type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 1, y: 3 } },
      { type: 'BASIC_ATTACK', seat: 0, unitId: 'C0', targetId: 'A1' },
    ],
  },
  // ---- basics
  {
    id: 'select',
    group: '基本操作',
    title: '選取與合法移動提示',
    timing: '選取 100ms・提示 160ms（依距離錯開 25ms）',
    note: '選取：金色外環彈起；提示圓圈由近而遠淡入。',
    kind: 'select',
    build: base(),
    unit: 'I0',
  },
  {
    id: 'move',
    group: '基本操作',
    title: '棋子移動（含 AP 消耗）',
    timing: '150～350ms（150 + 60/格）',
    note: '沿引擎回傳的路徑移動；AP 菱形同時 −1。',
    kind: 'battle',
    build: base(),
    actions: () => [{ type: 'BASIC_MOVE', seat: 0, unitId: 'I0', destination: { x: 2, y: 3 } }],
  },
  {
    id: 'turn',
    group: '基本操作',
    title: '回合切換與抽牌',
    timing: '回合 300ms・抽牌 300ms',
    note: '對手結束回合 → 「你的回合」橫幅 → 你抽 2 張（正面）。對手抽牌只顯示牌背。',
    kind: 'battle',
    build: () =>
      battle({
        units: BASE_UNITS,
        activeSeat: 1,
        turnNumber: 9,
        hands: [
          ['ASSAULT', 'MOBILIZE', 'FORTIFY'],
          ['ASSAULT', 'MARCH', 'GALLOP'],
        ],
      }),
    actions: () => [{ type: 'END_TURN', seat: 1 }],
  },
  // ---- four unit attacks
  {
    id: 'atk-king',
    group: '四種兵種攻擊',
    title: '主帥攻擊（印章斬）',
    timing: '近戰 320ms（命中 140ms）',
    note: '主帥撲擊 + 「王」印章落下。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 3, 3),
          u('I0', 0, 'INFANTRY', 1, 1),
          K1,
          u('I1', 1, 'INFANTRY', 4, 4),
        ],
      }),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'K0', targetId: 'I1' }],
  },
  {
    id: 'atk-inf',
    group: '四種兵種攻擊',
    title: '步兵近戰（相剋騎兵）',
    timing: '近戰 320ms・傷害 480ms',
    note: '墨刃斬擊；「相剋 +1」與傷害數字同時出現。',
    kind: 'battle',
    build: base(),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'I0b', targetId: 'C1' }],
  },
  {
    id: 'atk-archer',
    group: '四種兵種攻擊',
    title: '弓兵射擊（相剋 + 護盾吸收）',
    timing: '弓兵 420ms（飛行 300ms）',
    note: '弧線箭矢；護盾先吸收 1 點。',
    kind: 'battle',
    build: base(),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'A0', targetId: 'I1' }],
  },
  {
    id: 'atk-cav',
    group: '四種兵種攻擊',
    title: '騎兵突擊（擊殺弓兵）',
    timing: '突擊 460ms・陣亡 420ms',
    note: '長距離衝刺 + 橫掃；目標墨暈消散。',
    kind: 'battle',
    build: base(),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'C0', targetId: 'A1' }],
  },
  // ---- ten cards
  {
    id: 'c-assault',
    group: '十種卡牌',
    title: '破軍 ASSAULT：強化斬擊',
    timing: '出牌 420ms + 近戰',
    note: '雙重墨刃，「卡牌 +1」。',
    kind: 'battle',
    build: base(),
    actions: card('ASSAULT', 'EXCLUSIVE', { attackerId: 'I0b', targetId: 'C1' }),
  },
  {
    id: 'c-heavy',
    group: '十種卡牌',
    title: '重擊 HEAVY_STRIKE：重擊與撞擊',
    timing: '出牌 420ms + 近戰 + 震波',
    note: '粗墨刃、震波環、棋盤輕震，「卡牌 +2」。',
    kind: 'battle',
    build: base(),
    actions: card('HEAVY_STRIKE', 'EXCLUSIVE', { attackerId: 'I0b', targetId: 'C1' }),
  },
  {
    id: 'c-pincer',
    group: '十種卡牌',
    title: '夾擊 PINCER：依序兩擊',
    timing: '出牌 + 兩次攻擊（依事件順序）',
    note: '步兵先擊、弓兵再射同一目標。',
    kind: 'battle',
    build: base(),
    actions: card('PINCER', 'EXCLUSIVE', { attackerIds: ['I0b', 'A0b'], targetId: 'C1' }),
  },
  {
    id: 'c-mobilize',
    group: '十種卡牌',
    title: '調兵 MOBILIZE：棋子移動',
    timing: '出牌 + 移動（騎兵高速）',
    note: '騎兵 Normal Move 3 格。',
    kind: 'battle',
    build: base(),
    actions: card('MOBILIZE', 'EXCLUSIVE', { unitId: 'C0', destination: { x: 6, y: 0 } }),
  },
  {
    id: 'c-march',
    group: '十種卡牌',
    title: '行軍 MARCH：兩枚步兵行進',
    timing: '出牌 + 兩次移動',
    note: '兩枚步兵依宣告順序各前進一格。',
    kind: 'battle',
    build: base(),
    actions: card('MARCH', 'EXCLUSIVE', {
      moves: [
        { unitId: 'I0', destination: { x: 2, y: 3 } },
        { unitId: 'I0b', destination: { x: 3, y: 2 } },
      ],
    }),
  },
  {
    id: 'c-gallop',
    group: '十種卡牌',
    title: '疾行 GALLOP：高速騎兵',
    timing: '出牌 + 高速移動 260ms',
    note: '速度線與殘影；阻擊停下時顯示「阻擊」。',
    kind: 'battle',
    build: () =>
      battle({
        units: [K0, u('C0', 0, 'CAVALRY', 0, 1), K1, u('I1', 1, 'INFANTRY', 1, 5)],
        hands: [['GALLOP'], ['ASSAULT']],
      }),
    actions: card('GALLOP', 'EXCLUSIVE', { unitId: 'C0', destination: { x: 0, y: 5 } }),
  },
  {
    id: 'c-reposition',
    group: '十種卡牌',
    title: '轉陣 REPOSITION：弓兵轉位',
    timing: '出牌 + 旋轉移動',
    note: '兩枚弓兵旋身換位（十字方向改變格色）。',
    kind: 'battle',
    build: base(),
    actions: card('REPOSITION', 'EXCLUSIVE', {
      moves: [
        { unitId: 'A0', destination: { x: 1, y: 2 } },
        { unitId: 'A0b', destination: { x: 5, y: 2 } },
      ],
    }),
  },
  {
    id: 'c-volley',
    group: '十種卡牌',
    title: '萬箭齊發 ARROW_VOLLEY：多箭集火',
    timing: '出牌 + 每枚弓兵 3 支箭',
    note: '兩枚弓兵依序各射一輪。',
    kind: 'battle',
    build: base(),
    actions: card('ARROW_VOLLEY', 'EXCLUSIVE', {
      attacks: [
        { attackerId: 'A0', targetId: 'I1' },
        { attackerId: 'A0b', targetId: 'C1' },
      ],
    }),
  },
  {
    id: 'c-charge',
    group: '十種卡牌',
    title: '鐵騎衝鋒 CAVALRY_CHARGE：移動接攻擊',
    timing: '出牌 + 高速移動 + 突擊',
    note: '騎兵衝到終點後立即突擊。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          K0,
          u('C0', 0, 'CAVALRY', 0, 1),
          K1,
          u('C1', 1, 'CAVALRY', 1, 4),
          u('A1', 1, 'ARCHER', 5, 5),
        ],
        hands: [['CAVALRY_CHARGE'], ['ASSAULT']],
      }),
    actions: card('CAVALRY_CHARGE', 'EXCLUSIVE', {
      unitId: 'C0',
      destination: { x: 0, y: 4 },
      targetId: 'C1',
    }),
  },
  {
    id: 'c-fortify',
    group: '十種卡牌',
    title: '堅守陣地 FORTIFY：護盾展開',
    timing: '出牌 + 護盾 320ms',
    note: '步兵展開 2 點護盾。',
    kind: 'battle',
    build: base(['FORTIFY', 'ASSAULT']),
    actions: card('FORTIFY', 'EXCLUSIVE', { unitId: 'I0' }),
  },
  // ---- damage / shields / cards flow
  {
    id: 'shield-full',
    group: '傷害・護盾・陣亡',
    title: '護盾完全吸收',
    timing: '傷害 480ms・護盾 320ms',
    note: '弓兵對步兵 2 傷（相剋）被 2 護盾全部吸收：「擋 2」，HP 不變。',
    kind: 'battle',
    build: () =>
      battle({
        units: [K0, u('A0', 0, 'ARCHER', 3, 2), K1, u('I1', 1, 'INFANTRY', 3, 4, { shield: 2 })],
      }),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'A0', targetId: 'I1' }],
  },
  {
    id: 'death',
    group: '傷害・護盾・陣亡',
    title: '棋子陣亡',
    timing: '陣亡 420ms',
    note: '墨暈擴散、棋子模糊消散。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          K0,
          u('I0', 0, 'INFANTRY', 3, 3),
          K1,
          u('A1', 1, 'ARCHER', 3, 4, { hp: 1 }),
          u('I1', 1, 'INFANTRY', 0, 5),
        ],
      }),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' }],
  },
  {
    id: 'conversion',
    group: '抽牌・棄牌・轉換',
    title: '戰術轉換（0 AP）',
    timing: '抽牌 300ms → 入棄牌堆 250ms',
    note: '先抽替換卡（只有自己看到牌面）→ 來源卡入棄牌堆 → 額度用完。',
    kind: 'battle',
    build: () =>
      battle({
        units: BASE_UNITS,
        actionPoints: 0,
        hadPlayerActionThisTurn: true,
        hands: [['ARROW_VOLLEY', 'MARCH'], ['ASSAULT']],
      }),
    actions: (h) => [
      { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: cardId(h, 'ARROW_VOLLEY') },
    ],
  },
  {
    id: 'discard',
    group: '抽牌・棄牌・轉換',
    title: '棄牌',
    timing: '每張 300ms（錯開 80ms）',
    note: '棄掉的牌飛入公開棄牌堆，接著換手。',
    kind: 'battle',
    build: () =>
      battle({
        units: BASE_UNITS,
        turnPhase: 'DISCARD',
        actionPoints: 0,
        hands: [
          [
            'ASSAULT',
            'MARCH',
            'MOBILIZE',
            'FORTIFY',
            'PINCER',
            'GALLOP',
            'REPOSITION',
            'ARROW_VOLLEY',
          ],
          ['ASSAULT'],
        ],
      }),
    actions: (h) => [
      {
        type: 'SELECT_DISCARDS',
        seat: 0,
        cardInstanceIds: [cardId(h, 'ASSAULT'), cardId(h, 'MARCH')],
      },
    ],
  },
  // ---- deployment / reveal
  {
    id: 'lock',
    group: '佈陣與亮陣',
    title: '秘密佈陣鎖定',
    timing: '420ms',
    note: '「鎖」印章蓋在己方佈陣區；不顯示任何敵方資訊。',
    kind: 'lock',
  },
  {
    id: 'reveal',
    group: '佈陣與亮陣',
    title: '雙方亮陣',
    timing: '700ms（每枚錯開 45ms）',
    note: '雙方棋子由墨暈中浮現，先後手印章落下。',
    kind: 'reveal',
  },
  // ---- lone king
  {
    id: 'lk-trigger',
    group: '孤王倒數',
    title: '孤王倒數觸發',
    timing: '520ms',
    note: '擊殺敵方最後一枚普通兵種 → 敵方主帥環圈 + 「孤」印章。',
    kind: 'battle',
    build: () =>
      battle({
        units: [K0, u('I0', 0, 'INFANTRY', 3, 3), K1, u('A1', 1, 'ARCHER', 3, 4, { hp: 1 })],
        turnNumber: 9,
        loneKing: { exempt: [false, false], deadline: [null, null] },
      }),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'A1' }],
  },
  {
    id: 'lk-final',
    group: '孤王倒數',
    title: '孤王最後回合警告',
    timing: '回合 300ms + 警告 460ms',
    note: '對手結束回合 → 你的最後一回合開始。',
    kind: 'battle',
    build: () =>
      battle({
        units: [u('K0', 0, 'KING', 3, 2), K1, u('I1', 1, 'INFANTRY', 2, 4)],
        activeSeat: 1,
        turnNumber: 17,
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
    actions: () => [{ type: 'END_TURN', seat: 1 }],
  },
  // ---- finales
  {
    id: 'f-king',
    group: '終局演出',
    title: '主帥斬首',
    timing: '終局 1,200ms',
    note: '全盤墨刃 + 「斬首」印章。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          K0,
          u('I0', 0, 'INFANTRY', 1, 3),
          u('C0', 0, 'CAVALRY', 3, 5),
          u('K1', 1, 'KING', 1, 4, { hp: 1 }),
          u('I1', 1, 'INFANTRY', 5, 5),
        ],
        turnNumber: 14,
      }),
    actions: () => [{ type: 'BASIC_ATTACK', seat: 0, unitId: 'I0', targetId: 'K1' }],
  },
  {
    id: 'f-base',
    group: '終局演出',
    title: '本陣攻陷',
    timing: '移動 + 終局 1,200ms',
    note: '騎兵進入敵營 + 「攻陷」印章。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          K0,
          u('I0', 0, 'INFANTRY', 1, 3),
          u('C0', 0, 'CAVALRY', 3, 5),
          u('K1', 1, 'KING', 1, 4, { hp: 1 }),
          u('I1', 1, 'INFANTRY', 5, 5),
        ],
        turnNumber: 14,
      }),
    actions: () => [{ type: 'BASIC_MOVE', seat: 0, unitId: 'C0', destination: { x: 3, y: 6 } }],
  },
  {
    id: 'f-pincer-cut',
    group: '終局演出',
    title: '多效果卡中途終局（夾擊）',
    timing: '出牌 + 一擊 + 終局',
    note: '第一擊斬首 → 第二擊不發生，動畫也不播放（引擎沒有後續事件）。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          K0,
          u('I0', 0, 'INFANTRY', 3, 3),
          u('A0', 0, 'ARCHER', 3, 2),
          u('K1', 1, 'KING', 3, 4, { hp: 1 }),
          u('I1', 1, 'INFANTRY', 0, 5),
        ],
        hands: [['PINCER'], ['ASSAULT']],
      }),
    actions: card('PINCER', 'EXCLUSIVE', { attackerIds: ['I0', 'A0'], targetId: 'K1' }),
  },
  {
    id: 'f-lk',
    group: '終局演出',
    title: '孤王倒數判負',
    timing: '終局 1,200ms',
    note: '最後一回合結束 → 「孤王」印章。',
    kind: 'battle',
    build: () =>
      battle({
        units: [
          u('K0', 0, 'KING', 4, 4),
          u('K1', 1, 'KING', 4, 5, { hp: 1 }),
          u('I1', 1, 'INFANTRY', 2, 3),
        ],
        turnNumber: 18,
        loneKing: { exempt: [false, false], deadline: [18, null] },
      }),
    actions: () => [{ type: 'END_TURN', seat: 0 }],
  },
  {
    id: 'f-draw',
    group: '終局演出',
    title: '和局（回合上限）',
    timing: '終局 1,200ms',
    note: '墨色淡淡鋪滿 + 「和」印章。',
    kind: 'battle',
    build: () => battle({ units: BASE_UNITS, turnNumber: 60 }),
    actions: () => [{ type: 'END_TURN', seat: 0 }],
  },
  {
    id: 'r-win',
    group: '結算畫面',
    title: '勝利',
    timing: '印章 500ms',
    note: '金色「勝」印章蓋下，面板上浮。',
    kind: 'result',
    result: 'win',
  },
  {
    id: 'r-lose',
    group: '結算畫面',
    title: '失敗',
    timing: '印章 500ms',
    note: '朱色「敗」印章（不使用羞辱性文字）。',
    kind: 'result',
    result: 'lose',
  },
  {
    id: 'r-draw',
    group: '結算畫面',
    title: '和局',
    timing: '印章 500ms',
    note: '灰色「和」印章。',
    kind: 'result',
    result: 'draw',
  },
];
