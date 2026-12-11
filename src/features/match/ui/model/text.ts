/**
 * Player-facing copy (Traditional Chinese). Card texts follow docs/CARD_CATALOG.md
 * exactly (names, AP, counts, effects); nothing here changes a rule.
 */
import type { CardId, GameResult, UnitType } from '../../../../game';

export const UNIT_GLYPH: Record<UnitType, string> = {
  KING: '王',
  INFANTRY: '步',
  ARCHER: '弓',
  CAVALRY: '馬',
};

export const UNIT_NAME: Record<UnitType, string> = {
  KING: '主帥',
  INFANTRY: '步兵',
  ARCHER: '弓兵',
  CAVALRY: '騎兵',
};

export const UNIT_MOVE: Record<UnitType, string> = {
  KING: '八方向 1 格',
  INFANTRY: '十字 1 格',
  ARCHER: '斜向 1 格',
  CAVALRY: '十字直線 1 格（卡牌：直線 1~3）',
};

/** Movement text from the ACTIVE ruleset (v1.4-playtest: cavalry basic 1–2). */
export const unitMoveText = (type: UnitType, basicMax: number): string =>
  type === 'CAVALRY' ? `十字直線 1~${basicMax} 格（卡牌：直線 1~3；疾行 1~4）` : UNIT_MOVE[type];

export const UNIT_ATTACK: Record<UnitType, string> = {
  KING: '八方向相鄰',
  INFANTRY: '十字相鄰',
  ARCHER: '距離 2~3（Manhattan），可越過棋子',
  CAVALRY: '十字相鄰',
};

export const UNIT_COUNTER: Record<UnitType, string> = {
  KING: '不參與相剋',
  INFANTRY: '剋騎兵（+1 傷害）',
  ARCHER: '剋步兵（+1 傷害）',
  CAVALRY: '剋弓兵（+1 傷害）',
};

export const UNIT_ROLE: Record<UnitType, string> = {
  KING: '勝負核心。被擊殺即敗。',
  INFANTRY: '坦克與戰線。相鄰格形成阻擊，敵方騎兵進入即停下。',
  ARCHER: '遠程消耗。只能斜走，格子顏色固定（轉陣可改變）。',
  CAVALRY: '機動突襲。卡牌可長距離直線移動。',
};

export type CardType = '攻擊' | '移動' | '戰術';

export interface CardText {
  readonly id: CardId;
  readonly name: string;
  readonly type: CardType;
  readonly count: number;
  readonly ap: number;
  /** Units the exclusive effect needs (null = any own unit). */
  readonly units: string;
  readonly exclusive: string;
  readonly exclusiveShort: string;
  /** Second use, or null for single-mode cards. */
  readonly second: null | { readonly label: string; readonly ap: number; readonly text: string };
  readonly condition: string;
}

export const CARDS: Record<CardId, CardText> = {
  ASSAULT: {
    id: 'ASSAULT',
    name: '破軍',
    type: '攻擊',
    count: 6,
    ap: 1,
    units: '任一己方棋子',
    exclusive: '一枚本回合未攻擊的己方棋子攻擊一次，傷害 +1。',
    exclusiveShort: '攻擊一次・傷害 +1',
    second: null,
    condition: '攻擊者本回合尚未攻擊，且有合法目標。',
  },
  HEAVY_STRIKE: {
    id: 'HEAVY_STRIKE',
    name: '重擊',
    type: '攻擊',
    count: 2,
    ap: 2,
    units: '任一己方棋子',
    exclusive: '一枚本回合未攻擊的己方棋子攻擊一次，傷害 +2。',
    exclusiveShort: '攻擊一次・傷害 +2',
    second: null,
    condition: '需要 2 AP（先手第 1 回合無法使用）。',
  },
  PINCER: {
    id: 'PINCER',
    name: '夾擊',
    type: '攻擊',
    count: 2,
    ap: 1,
    units: '兩枚不同的己方棋子',
    exclusive:
      '兩枚不同、本回合未攻擊的己方棋子依序攻擊同一目標。第一擊擊殺目標時，第二擊取消且不消耗第二枚的攻擊次數。',
    exclusiveShort: '兩枚依序攻擊同一目標',
    second: null,
    condition: '宣告時兩枚都必須能合法攻擊該目標。',
  },
  MOBILIZE: {
    id: 'MOBILIZE',
    name: '調兵',
    type: '移動',
    count: 3,
    ap: 1,
    units: '任一己方棋子',
    exclusive: '一枚本回合未移動的己方棋子 Normal Move（騎兵直線 1~3，其餘同基本移動）。',
    exclusiveShort: '任一枚 Normal Move',
    second: null,
    condition: '該棋子本回合尚未移動。',
  },
  MARCH: {
    id: 'MARCH',
    name: '行軍',
    type: '移動',
    count: 3,
    ap: 1,
    units: '步兵',
    exclusive: '1~2 枚本回合未移動的步兵，各十字移動 1 格，依宣告順序結算。',
    exclusiveShort: '1~2 枚步兵各十字 1 格',
    second: { label: '通用：調兵', ap: 1, text: '任意一枚己方棋子 Normal Move。' },
    condition: '專屬需要未移動的步兵。',
  },
  GALLOP: {
    id: 'GALLOP',
    name: '疾行',
    type: '移動',
    count: 3,
    ap: 1,
    units: '騎兵',
    exclusive: '一枚本回合未移動的騎兵直線 1~4 格（受阻擋與阻擊）。',
    exclusiveShort: '騎兵直線 1~4 格',
    second: { label: '通用：調兵', ap: 1, text: '任意一枚己方棋子 Normal Move。' },
    condition: '專屬需要未移動的騎兵。',
  },
  REPOSITION: {
    id: 'REPOSITION',
    name: '轉陣',
    type: '移動',
    count: 3,
    ap: 1,
    units: '弓兵',
    exclusive: '1~2 枚本回合未移動的弓兵，各八方向移動 1 格（唯一能改變弓兵格色的方式）。',
    exclusiveShort: '1~2 枚弓兵各八方向 1 格',
    second: { label: '通用：調兵', ap: 1, text: '任意一枚己方棋子 Normal Move。' },
    condition: '專屬需要未移動的弓兵。',
  },
  ARROW_VOLLEY: {
    id: 'ARROW_VOLLEY',
    name: '萬箭齊發',
    type: '戰術',
    count: 3,
    ap: 1,
    units: '弓兵',
    exclusive: '1~2 枚不同、本回合未攻擊的弓兵各攻擊一次，目標可相同或不同，依宣告順序結算。',
    exclusiveShort: '1~2 枚弓兵各攻擊一次',
    second: {
      label: '戰術轉換',
      ap: 0,
      text: '0 AP：先抽 1 張替換牌，再把此卡放入棄牌堆。每個己方回合限一次。',
    },
    condition: '專屬需要未攻擊且有目標的弓兵；戰術轉換不需要弓兵。',
  },
  CAVALRY_CHARGE: {
    id: 'CAVALRY_CHARGE',
    name: '鐵騎衝鋒',
    type: '戰術',
    count: 2,
    ap: 1,
    units: '騎兵',
    exclusive:
      '一枚本回合未移動也未攻擊的騎兵 Normal Move 後立即攻擊。終點為敵方本陣時立即勝利，不需攻擊目標。',
    exclusiveShort: '騎兵移動後立即攻擊',
    second: {
      label: '戰術轉換',
      ap: 0,
      text: '0 AP：先抽 1 張替換牌，再把此卡放入棄牌堆。每個己方回合限一次。',
    },
    condition: '專屬需要未移動且未攻擊的騎兵；戰術轉換不需要騎兵。',
  },
  FORTIFY: {
    id: 'FORTIFY',
    name: '堅守陣地',
    type: '戰術',
    count: 3,
    ap: 1,
    units: '步兵',
    exclusive: '一枚步兵獲得 2 點護盾（不疊加，取較大值），持續到你的下一個回合開始。',
    exclusiveShort: '步兵獲得 2 護盾',
    second: {
      label: '通用：護盾',
      ap: 1,
      text: '任意一枚己方棋子（含主帥）獲得 1 點護盾。',
    },
    condition: '專屬需要步兵。',
  },
};

export const CARD_ORDER: readonly CardId[] = [
  'ASSAULT',
  'HEAVY_STRIKE',
  'PINCER',
  'MOBILIZE',
  'MARCH',
  'GALLOP',
  'REPOSITION',
  'ARROW_VOLLEY',
  'CAVALRY_CHARGE',
  'FORTIFY',
];

export const REASON_TEXT: Record<GameResult['reason'], { title: string; detail: string }> = {
  KING_KILLED: { title: '斬首', detail: '主帥 HP 歸零。' },
  BASE_CAPTURED: { title: '攻陷本陣', detail: '棋子以合法移動進入敵方本陣。' },
  LONE_KING_TIMEOUT: {
    title: '孤王倒數',
    detail: '只剩主帥後的 5 個己方回合用完，仍未斬首或攻陷本陣。',
  },
  SURRENDER: { title: '投降', detail: '一方選擇投降。' },
  AFK: { title: '連續未操作', detail: '連續 3 個回合完全沒有操作並超時。' },
  ARMY_ELIMINATED: { title: '全軍覆沒', detail: '（實驗規則，v1.3 不會出現）' },
  DRAW_NO_PROGRESS: { title: '無進展和局', detail: '連續 20 個回合沒有任何 HP 損失。' },
  DRAW_TURN_LIMIT: { title: '回合上限和局', detail: '雙方合計第 60 回合結束仍未分出勝負。' },
};

export const PRESET_NAME: Record<string, string> = {
  BALANCED: '均衡陣',
  DEFENSIVE: '鐵壁陣',
  CAVALRY_RUSH: '突擊陣',
  ARCHER_PRESSURE: '箭雨陣',
};

export const PRESET_DESC: Record<string, string> = {
  BALANCED: '步 2・弓 2・馬 2（20 點）',
  DEFENSIVE: '步 4・弓 1・馬 1（19 點）',
  CAVALRY_RUSH: '弓 1・馬 4（19 點）',
  ARCHER_PRESSURE: '步 2・弓 4（18 點）',
};

/**
 * One-line hint for the current card step (Phase 3B §10: one line, never duplicated).
 * `modes` = still-possible modes; with both alive the broader (GENERIC) wording is used.
 */
export function cardHint(
  card: CardId,
  modes: readonly ('EXCLUSIVE' | 'GENERIC')[],
  picks: number,
): string {
  const mode =
    modes.includes('GENERIC') && modes.length > 1 ? 'GENERIC' : (modes[0] ?? 'EXCLUSIVE');
  const labels =
    mode === 'GENERIC'
      ? card === 'FORTIFY'
        ? ['選擇一枚己方棋子（含主帥）']
        : ['選擇要移動的棋子', '選擇移動位置']
      : EXCLUSIVE_STEPS[card];
  return labels[picks] ?? labels.at(-1) ?? '';
}

const EXCLUSIVE_STEPS: Record<CardId, readonly string[]> = {
  ASSAULT: ['選擇攻擊者', '指定攻擊目標'],
  HEAVY_STRIKE: ['選擇攻擊者', '指定攻擊目標'],
  PINCER: ['選擇第一枚攻擊者', '選擇第二枚攻擊者', '指定共同目標'],
  MOBILIZE: ['選擇要移動的棋子', '選擇移動位置'],
  MARCH: ['選擇第一枚步兵', '選擇移動位置', '第二枚步兵，或完成出牌', '選擇移動位置'],
  GALLOP: ['選擇騎兵', '選擇移動位置（直線 1~4）'],
  REPOSITION: ['選擇第一枚弓兵', '選擇移動位置', '第二枚弓兵，或完成出牌', '選擇移動位置'],
  ARROW_VOLLEY: ['選擇第一枚弓兵', '指定攻擊目標', '第二枚弓兵，或完成出牌', '指定攻擊目標'],
  CAVALRY_CHARGE: ['選擇騎兵', '選擇衝鋒終點', '指定攻擊目標'],
  FORTIFY: ['選擇步兵'],
};

export const PHASE_TEXT = {
  ACTION: '行動',
  DISCARD: '棄牌',
} as const;
