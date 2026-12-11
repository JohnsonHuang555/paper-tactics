/**
 * Board-first card play (Phase 3B §10–12), as pure data over the RUNTIME's answers:
 *  - which modes of a hand card are legal comes from the legal action list;
 *  - every next choice comes from `getNextCardChoices` (the engine);
 *  - the final action is the legal action whose declaration equals the picks;
 *  - two complete modes are told apart only by the engine's preview (never by UI rules).
 * Nothing here knows a card effect, an AP cost or a damage formula.
 */
import type { CardChoice, NextCardChoices } from '../../../../game/cards/legal-card-actions';
import type { CardId } from '../../../../game/config/ruleset';
import type { MatchAction, PlayCardAction } from '../../../../game/domain/action';
import type { CardMode } from '../../../../game/domain/card';
import type { Position } from '../../../../game/domain/position';
import type { ActionPreview } from '../../runtime/runtime-types';

/** What the flow needs from the runtime (bound to one seat and one hand card). */
export interface CardFlowSource {
  next(mode: CardMode, prefix: readonly CardChoice[]): NextCardChoices;
  preview(action: PlayCardAction): ActionPreview;
}

export interface CardFlow {
  readonly cardInstanceId: string;
  readonly definitionId: CardId;
  /** Modes still possible for the picks so far (EXCLUSIVE first). */
  readonly modes: readonly CardMode[];
  readonly prefix: readonly CardChoice[];
}

/** The board's view of the next step: union of every still-possible mode. */
export interface CardStep {
  readonly units: readonly string[];
  readonly cells: readonly Position[];
  /** null = "no target" (only for a charge ending on the enemy base; never shown to the user). */
  readonly targets: readonly (string | null)[];
  /** Some mode is already a complete legal play ("完成出牌"). */
  readonly canFinish: boolean;
}

export type CardOutcome =
  | { readonly kind: 'CONTINUE'; readonly flow: CardFlow; readonly step: CardStep }
  | { readonly kind: 'SUBMIT'; readonly action: PlayCardAction }
  | {
      readonly kind: 'CHOOSE_MODE';
      readonly flow: CardFlow;
      /** Complete plays whose engine previews differ: the player picks (never auto-chosen). */
      readonly options: readonly { readonly mode: CardMode; readonly action: PlayCardAction }[];
    }
  | { readonly kind: 'INVALID' };

const MODE_ORDER: readonly CardMode[] = ['EXCLUSIVE', 'GENERIC'];

const isPlay = (a: MatchAction): a is PlayCardAction => a.type === 'PLAY_CARD';

/** Legal PLAY_CARD modes of a hand card (conversion is a separate action, not a mode here). */
export function legalModes(legal: readonly MatchAction[], cardInstanceId: string): CardMode[] {
  return MODE_ORDER.filter((m) =>
    legal.some((a) => isPlay(a) && a.cardInstanceId === cardInstanceId && a.mode === m),
  );
}

export function canConvert(legal: readonly MatchAction[], cardInstanceId: string): boolean {
  return legal.some((a) => a.type === 'TACTICAL_CONVERSION' && a.cardInstanceId === cardInstanceId);
}

export function startCard(
  legal: readonly MatchAction[],
  cardInstanceId: string,
  definitionId: CardId,
): CardFlow | null {
  const modes = legalModes(legal, cardInstanceId);
  return modes.length === 0 ? null : { cardInstanceId, definitionId, modes, prefix: [] };
}

const sameChoice = (a: CardChoice, b: CardChoice): boolean => {
  if (a.kind === 'UNIT' && b.kind === 'UNIT') return a.unitId === b.unitId;
  if (a.kind === 'CELL' && b.kind === 'CELL')
    return a.position.x === b.position.x && a.position.y === b.position.y;
  if (a.kind === 'TARGET' && b.kind === 'TARGET') return a.targetId === b.targetId;
  return false;
};

/** The declaration of a legal card action in choice order (UNIT / CELL / TARGET). */
export function declarationOf(a: PlayCardAction): CardChoice[] {
  const p = a.params as unknown as Record<string, unknown>;
  const str = (v: unknown): string => (typeof v === 'string' ? v : '');
  const unit = (id: unknown): CardChoice => ({ kind: 'UNIT', unitId: str(id) });
  const cell = (pos: unknown): CardChoice => ({ kind: 'CELL', position: pos as Position });
  const target = (id: unknown): CardChoice => ({
    kind: 'TARGET',
    targetId: id === null ? null : str(id),
  });
  if (Array.isArray(p['attackerIds'])) {
    const [a1, a2] = p['attackerIds'] as unknown[];
    return [unit(a1), unit(a2), target(p['targetId'])];
  }
  if (Array.isArray(p['attacks']))
    return (p['attacks'] as { attackerId: string; targetId: string }[]).flatMap((s) => [
      unit(s.attackerId),
      target(s.targetId),
    ]);
  if (Array.isArray(p['moves']))
    return (p['moves'] as { unitId: string; destination: Position }[]).flatMap((s) => [
      unit(s.unitId),
      cell(s.destination),
    ]);
  if (typeof p['attackerId'] === 'string') return [unit(p['attackerId']), target(p['targetId'])];
  if (p['destination'] !== undefined) {
    const out = [unit(p['unitId']), cell(p['destination'])];
    if ('targetId' in p) out.push(target(p['targetId']));
    return out;
  }
  return [unit(p['unitId'])];
}

/** The legal action of `mode` whose declaration equals `prefix` exactly (null if none). */
export function actionFor(
  legal: readonly MatchAction[],
  flow: CardFlow,
  mode: CardMode,
): PlayCardAction | null {
  for (const a of legal) {
    if (!isPlay(a) || a.cardInstanceId !== flow.cardInstanceId || a.mode !== mode) continue;
    const d = declarationOf(a);
    if (
      d.length === flow.prefix.length &&
      d.every((c, i) => sameChoice(c, flow.prefix[i] as CardChoice))
    )
      return a;
  }
  return null;
}

/** Union of the next choices of every still-possible mode. */
export function stepOf(flow: CardFlow, src: CardFlowSource): CardStep {
  const units: string[] = [];
  const cells: Position[] = [];
  const targets: (string | null)[] = [];
  let canFinish = false;
  for (const m of flow.modes) {
    const n = src.next(m, flow.prefix);
    canFinish ||= n.canFinish;
    for (const c of n.choices) {
      if (c.kind === 'UNIT' && !units.includes(c.unitId)) units.push(c.unitId);
      else if (
        c.kind === 'CELL' &&
        !cells.some((p) => p.x === c.position.x && p.y === c.position.y)
      )
        cells.push(c.position);
      else if (c.kind === 'TARGET' && !targets.includes(c.targetId)) targets.push(c.targetId);
    }
  }
  return { units, cells, targets, canFinish };
}

const previewKey = (p: ActionPreview): string => JSON.stringify(p);

/**
 * Finish the declaration now. One complete mode → SUBMIT. Several complete modes: identical
 * engine previews (same effect, same AP) → the first (EXCLUSIVE) is submitted, because it is
 * not a different effect; different previews → CHOOSE_MODE.
 */
export function finish(
  flow: CardFlow,
  src: CardFlowSource,
  legal: readonly MatchAction[],
): CardOutcome {
  const options: { mode: CardMode; action: PlayCardAction }[] = [];
  for (const m of flow.modes) {
    if (!src.next(m, flow.prefix).canFinish) continue;
    const action = actionFor(legal, flow, m);
    if (action !== null) options.push({ mode: m, action });
  }
  const [first] = options;
  if (first === undefined) return { kind: 'INVALID' };
  if (options.length === 1) return { kind: 'SUBMIT', action: first.action };
  // Phase 3B.1 F05: only two SUCCESSFUL, identical engine previews mean "the same effect".
  // A failed / missing preview never counts as equal (two errors are not two equal effects).
  const previews = options.map((o) => src.preview(o.action));
  const allOk = previews.every((p) => p.ok);
  const keys = new Set(previews.map(previewKey));
  if (allOk && keys.size === 1) return { kind: 'SUBMIT', action: first.action };
  return { kind: 'CHOOSE_MODE', flow, options };
}

/**
 * Apply one pick. Modes that cannot continue the new prefix are dropped. When nothing more can
 * be chosen the play is finished (auto-submit on the last legal choice). A charge whose only
 * continuation is "no target" (it ends on the enemy base) is completed without asking.
 */
export function pick(
  flow: CardFlow,
  choice: CardChoice,
  src: CardFlowSource,
  legal: readonly MatchAction[],
): CardOutcome {
  const step = stepOf(flow, src);
  const offered =
    (choice.kind === 'UNIT' && step.units.includes(choice.unitId)) ||
    (choice.kind === 'CELL' &&
      step.cells.some((p) => p.x === choice.position.x && p.y === choice.position.y)) ||
    (choice.kind === 'TARGET' && step.targets.includes(choice.targetId));
  if (!offered) return { kind: 'INVALID' };
  let next: CardFlow = { ...flow, prefix: [...flow.prefix, choice] };
  for (;;) {
    const alive = next.modes.filter((m) => {
      const n = src.next(m, next.prefix);
      return n.canFinish || n.choices.length > 0;
    });
    if (alive.length === 0) return { kind: 'INVALID' };
    next = { ...next, modes: alive };
    const s = stepOf(next, src);
    const only = s.targets.length === 1 && s.units.length === 0 && s.cells.length === 0;
    if (only && s.targets[0] === null && !s.canFinish) {
      next = { ...next, prefix: [...next.prefix, { kind: 'TARGET', targetId: null }] };
      continue;
    }
    if (s.units.length === 0 && s.cells.length === 0 && s.targets.length === 0)
      return finish(next, src, legal);
    return { kind: 'CONTINUE', flow: next, step: s };
  }
}

/** Step back one pick (back to the card with nothing picked = the first step). */
export function back(flow: CardFlow, legal: readonly MatchAction[]): CardFlow | null {
  if (flow.prefix.length === 0) return null;
  return {
    ...flow,
    modes: legalModes(legal, flow.cardInstanceId),
    prefix: flow.prefix.slice(0, -1),
  };
}

/** The unit acting at the current step (for the aim line): the last picked unit. */
export function actingUnit(flow: CardFlow): string | null {
  for (let i = flow.prefix.length - 1; i >= 0; i -= 1) {
    const c = flow.prefix[i];
    if (c?.kind === 'UNIT') return c.unitId;
  }
  return null;
}

/** Units already picked (numbered badges on the board). */
export const pickedUnits = (flow: CardFlow): string[] =>
  flow.prefix.flatMap((c) => (c.kind === 'UNIT' ? [c.unitId] : []));

/**
 * Previews for each offered TARGET that would complete the play right now (damage chips).
 * Uses the same finish rule; a target whose completion is ambiguous shows the first preview.
 */
export function targetPreviews(
  flow: CardFlow,
  src: CardFlowSource,
  legal: readonly MatchAction[],
): Map<string, ActionPreview> {
  const out = new Map<string, ActionPreview>();
  for (const t of stepOf(flow, src).targets) {
    if (t === null) continue;
    const f: CardFlow = { ...flow, prefix: [...flow.prefix, { kind: 'TARGET', targetId: t }] };
    for (const m of flow.modes) {
      const a = actionFor(legal, f, m);
      if (a === null) continue;
      const p = src.preview(a);
      if (p.ok) out.set(t, p);
      break;
    }
  }
  return out;
}

/**
 * Rebuild the flow of a selected card from the stored picks (the Interaction Store keeps only
 * card id + picks). Modes are narrowed exactly like `pick` does. null = no longer playable.
 */
export function flowFrom(
  legal: readonly MatchAction[],
  cardInstanceId: string,
  definitionId: CardId,
  prefix: readonly CardChoice[],
  src: CardFlowSource,
): CardFlow | null {
  const start = startCard(legal, cardInstanceId, definitionId);
  if (start === null) return null;
  const modes = start.modes.filter((m) => {
    const n = src.next(m, prefix);
    return n.canFinish || n.choices.length > 0;
  });
  return modes.length === 0 ? null : { ...start, modes, prefix: [...prefix] };
}

/**
 * Phase 3B.1 F04: where the acting unit WILL stand when it acts at the current step — the
 * destination it was declared to move to (e.g. a cavalry charge), else its current cell.
 * Derived from the legal declaration only; the official unit position is never changed.
 */
export function actingPosition(
  flow: CardFlow,
  positionOf: (unitId: string) => Position | undefined,
): Position | null {
  for (let i = flow.prefix.length - 1; i >= 0; i -= 1) {
    const c = flow.prefix[i];
    if (c?.kind !== 'UNIT') continue;
    const after = flow.prefix.slice(i + 1).find((x) => x.kind === 'CELL');
    if (after?.kind === 'CELL') return after.position;
    return positionOf(c.unitId) ?? null;
  }
  return null;
}

/**
 * Phase 3C F08 — tactical conversion: the remaining quota this turn (display) is NOT the same
 * as "a conversion can be done now" (needs a source card in hand, ACTION phase, a card to
 * draw, …). `available` comes only from the runtime's legal actions.
 */
export function conversionStatus(
  legal: readonly MatchAction[],
  usedThisTurn: boolean,
  perTurn: number,
): { readonly quota: number; readonly available: boolean } {
  return {
    quota: usedThisTurn ? 0 : perTurn,
    available: legal.some((a) => a.type === 'TACTICAL_CONVERSION'),
  };
}
