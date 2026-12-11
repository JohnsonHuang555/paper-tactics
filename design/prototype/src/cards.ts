/**
 * Multi-step card declarations, derived ONLY from the engine's legal action list
 * (createAgentContext). A declaration is a token sequence; the UI walks it step
 * by step and submits the exact legal action that matches the picks.
 */
import type { CardId, MatchAction, PlayCardAction, Position } from '../../../src/game';

export type TokKind = 'unit' | 'target' | 'cell';
export interface Tok {
  readonly k: TokKind;
  readonly v: string;
}
export const posKey = (p: Position): string => `${p.x},${p.y}`;
export const parseKey = (k: string): Position => {
  const [x, y] = k.split(',').map(Number);
  return { x: x ?? 0, y: y ?? 0 };
};

export function tokens(a: PlayCardAction): Tok[] {
  const p = a.params as unknown as Record<string, unknown>;
  if (Array.isArray(p['attackerIds'])) {
    const ids = p['attackerIds'] as string[];
    return [
      { k: 'unit', v: ids[0] ?? '' },
      { k: 'unit', v: ids[1] ?? '' },
      { k: 'target', v: String(p['targetId']) },
    ];
  }
  if (Array.isArray(p['attacks'])) {
    return (p['attacks'] as { attackerId: string; targetId: string }[]).flatMap((s) => [
      { k: 'unit' as const, v: s.attackerId },
      { k: 'target' as const, v: s.targetId },
    ]);
  }
  if (Array.isArray(p['moves'])) {
    return (p['moves'] as { unitId: string; destination: Position }[]).flatMap((s) => [
      { k: 'unit' as const, v: s.unitId },
      { k: 'cell' as const, v: posKey(s.destination) },
    ]);
  }
  if (typeof p['attackerId'] === 'string') {
    return [
      { k: 'unit', v: p['attackerId'] },
      { k: 'target', v: String(p['targetId']) },
    ];
  }
  if (p['destination'] !== undefined) {
    const out: Tok[] = [
      { k: 'unit', v: String(p['unitId']) },
      { k: 'cell', v: posKey(p['destination'] as Position) },
    ];
    if ('targetId' in p && typeof p['targetId'] === 'string')
      out.push({ k: 'target', v: p['targetId'] });
    return out;
  }
  return [{ k: 'unit', v: String(p['unitId']) }];
}

/** ANY = both modes as one tree (V2 default for dual-mode cards); the picks decide the mode. */
export type CardUse = 'ANY' | 'EXCLUSIVE' | 'GENERIC' | 'CONVERT';

export interface Declaration {
  readonly candidates: readonly PlayCardAction[];
  readonly picks: readonly string[];
  /** Distinct next tokens. */
  readonly next: readonly Tok[];
  /** The legal action exactly matching the picks (declaration may be submitted). */
  readonly complete: PlayCardAction | null;
  /** Every legal action exactly matching the picks (EXCLUSIVE and GENERIC may both match). */
  readonly completes: readonly PlayCardAction[];
  readonly maxLen: number;
}

export function cardCandidates(
  legal: readonly MatchAction[],
  cardInstanceId: string,
  mode: 'EXCLUSIVE' | 'GENERIC',
): PlayCardAction[] {
  return legal.filter(
    (a): a is PlayCardAction =>
      a.type === 'PLAY_CARD' && a.cardInstanceId === cardInstanceId && a.mode === mode,
  );
}

/** Both modes of a card as ONE declaration tree (the board shows the union; V2 §5). */
export function allCardCandidates(
  legal: readonly MatchAction[],
  cardInstanceId: string,
): PlayCardAction[] {
  return [
    ...cardCandidates(legal, cardInstanceId, 'EXCLUSIVE'),
    ...cardCandidates(legal, cardInstanceId, 'GENERIC'),
  ];
}

export function declaration(
  cands: readonly PlayCardAction[],
  picks: readonly string[],
): Declaration {
  const matching = cands.filter((c) => {
    const t = tokens(c);
    return picks.every((p, i) => t[i]?.v === p);
  });
  const seen = new Set<string>();
  const next: Tok[] = [];
  let complete: PlayCardAction | null = null;
  const completes: PlayCardAction[] = [];
  let maxLen = 0;
  for (const c of matching) {
    const t = tokens(c);
    maxLen = Math.max(maxLen, t.length);
    if (t.length === picks.length) {
      complete ??= c;
      completes.push(c);
    }
    const n = t[picks.length];
    if (n !== undefined && !seen.has(`${n.k}:${n.v}`)) {
      seen.add(`${n.k}:${n.v}`);
      next.push(n);
    }
  }
  return { candidates: matching, picks, next, complete, completes, maxLen };
}

/** Step prompts per card + mode (index = token index). */
export function stepLabels(card: CardId, mode: 'EXCLUSIVE' | 'GENERIC'): string[] {
  if (mode === 'GENERIC') {
    return card === 'FORTIFY'
      ? ['選擇一枚己方棋子（含主帥）']
      : ['選擇要移動的棋子', '選擇移動位置'];
  }
  switch (card) {
    case 'ASSAULT':
    case 'HEAVY_STRIKE':
      return ['選擇攻擊者', '指定攻擊目標'];
    case 'PINCER':
      return ['選擇第一枚攻擊者', '選擇第二枚攻擊者', '指定共同目標'];
    case 'MOBILIZE':
      return ['選擇要移動的棋子', '選擇移動位置'];
    case 'MARCH':
      return ['選擇第一枚步兵', '選擇移動位置', '第二枚步兵（可略過）', '選擇移動位置'];
    case 'GALLOP':
      return ['選擇騎兵', '選擇移動位置（直線 1~4）'];
    case 'REPOSITION':
      return ['選擇第一枚弓兵', '選擇移動位置', '第二枚弓兵（可略過）', '選擇移動位置'];
    case 'ARROW_VOLLEY':
      return ['選擇第一枚弓兵', '指定攻擊目標', '第二枚弓兵（可略過）', '指定攻擊目標'];
    case 'CAVALRY_CHARGE':
      return ['選擇騎兵', '選擇移動位置', '指定攻擊目標'];
    case 'FORTIFY':
      return ['選擇步兵'];
  }
}
