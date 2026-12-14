import type { Seat } from '../../domain/unit';
import type { RulesetV2 } from '../config/ruleset-v2';
import { actorOf, applySequenceStep, type SeqStepV2, type SequenceSpecV2 } from '../cards/sequence';
import { forkWork, type CardWorkV2, type StepOutcomeV2 } from '../cards/work';
import type { CardParamsV2 } from '../domain/action';
import type { GameStateV2 } from '../domain/state';
import { inStandardRange, isErr, unitById } from '../engine/atomic';
import {
  cellC,
  choiceKey,
  compareChoices,
  reachableCells,
  startsWithChoices,
  targetC,
  unitC,
  type CardChoiceV2,
  type LegalQueryStatsV2,
} from './choices';

/**
 * PREFIX-DRIVEN legal enumeration of sequence cards (V2-C.1). Never a cartesian product:
 * 1. validate the prefix with the SHARED step rule (`applySequenceStep`, the resolver's own code);
 * 2. on the temporary board left by that prefix, generate the next step's candidates with exact
 *    geometry (actor types, distinct / same unit, reachable cells, standard / ghost ranges);
 * 3. stop at a victory (terminal prefix) or at `maxSteps`.
 * The complete listing (`enumerateSequence`, for the UI / tests — never truncated) and the lazy
 * step-by-step query (`sequenceNextChoices`, one step ahead) use the same three operations.
 */
interface StepOption {
  readonly step: SeqStepV2;
  readonly choices: readonly CardChoiceV2[];
}

export interface SequencePlay {
  readonly params: CardParamsV2;
  readonly choices: readonly CardChoiceV2[];
  readonly terminalVictory: boolean;
  readonly cancelsLaterStep: boolean;
}

interface Ctx {
  readonly rules: RulesetV2;
  readonly seat: Seat;
  readonly spec: SequenceSpecV2;
  readonly origin: GameStateV2;
  readonly stats: LegalQueryStatsV2 | undefined;
}

/**
 * Choices of one step: UNIT + CELL / TARGET; a SAME-unit follow-up step is only its CELL (FORCED_MARCH,
 * HIT_AND_RUN's move) or TARGET (CHAIN_ATTACK's 2nd hit).
 */
const stepWidth = (spec: SequenceSpecV2, prevLength: number): number =>
  spec.unit === 'SAME' && prevLength > 0 ? 1 : 2;

/** Candidate next steps on the board `s` (after `prev`), deterministic order. */
function stepOptions(c: Ctx, s: GameStateV2, prev: readonly SeqStepV2[]): StepOption[] {
  const { rules, seat, spec, origin } = c;
  const used = new Set(prev.map(actorOf));
  const first = prev[0];
  const fixed = spec.unit === 'SAME' && first !== undefined ? actorOf(first) : null;
  const actors = s.units.filter(
    (u) =>
      u.owner === seat &&
      (spec.actorTypes === undefined || spec.actorTypes.includes(u.type)) &&
      (fixed === null ? !(spec.unit === 'DISTINCT' && used.has(u.id)) : u.id === fixed),
  );
  const out: StepOption[] = [];
  if (spec.kinds[prev.length] === 'MOVE') {
    for (const u of actors) {
      const profile = spec.moveProfile?.(rules, u);
      if (profile === undefined) continue;
      for (const d of reachableCells(s, rules, u, profile)) {
        out.push({
          step: { kind: 'MOVE', unitId: u.id, destination: d },
          choices: fixed === null ? [unitC(u.id), cellC(d)] : [cellC(d)],
        });
      }
    }
    return out;
  }
  // ATTACK: live enemies + enemies removed earlier by this card (B-class ghosts, last position);
  // a SAME-unit follow-up attack (CHAIN_ATTACK) offers its TARGET only
  const enemies = origin.units.filter((u) => u.owner !== seat);
  for (const a of actors) {
    for (const t of enemies) {
      const pos = unitById(s, t.id)?.position ?? t.position;
      if (!inStandardRange(s, rules, a, pos)) continue;
      out.push({
        step: { kind: 'ATTACK', attackerId: a.id, targetId: t.id },
        choices: fixed === null ? [unitC(a.id), targetC(t.id)] : [targetC(t.id)],
      });
    }
  }
  return out;
}

function tryStep(
  c: Ctx,
  w: CardWorkV2,
  prev: readonly SeqStepV2[],
  st: SeqStepV2,
): { readonly work: CardWorkV2; readonly outcome: StepOutcomeV2 } | null {
  if (c.stats !== undefined) c.stats.stepCalls += 1;
  const b = forkWork(w);
  const o = applySequenceStep(b, c.rules, c.seat, c.spec, c.origin, prev, st);
  return isErr(o) ? null : { work: b, outcome: o };
}

const isComplete = (spec: SequenceSpecV2, length: number, o: StepOutcomeV2): boolean =>
  o === 'VICTORY' || length >= spec.minSteps;

/** Does at least one complete legal declaration extend `prev` (whose last step did not win)? */
function extendable(c: Ctx, w: CardWorkV2, prev: readonly SeqStepV2[]): boolean {
  if (prev.length >= c.spec.maxSteps) return false;
  for (const o of stepOptions(c, w.state, prev)) {
    if (c.stats !== undefined) c.stats.candidates += 1;
    const r = tryStep(c, w, prev, o.step);
    if (r === null) continue;
    const steps = [...prev, o.step];
    if (isComplete(c.spec, steps.length, r.outcome)) return true;
    if (r.outcome !== 'VICTORY' && extendable(c, r.work, steps)) return true;
  }
  return false;
}

/** COMPLETE listing in preorder (a declaration precedes its extensions). Never truncated. */
export function enumerateSequence(
  w0: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  spec: SequenceSpecV2,
  stats?: LegalQueryStatsV2,
): SequencePlay[] {
  const c: Ctx = { rules, seat, spec, origin: w0.state, stats };
  const out: SequencePlay[] = [];
  const visit = (
    w: CardWorkV2,
    prev: readonly SeqStepV2[],
    choices: readonly CardChoiceV2[],
    cancelled: boolean,
  ): void => {
    for (const o of stepOptions(c, w.state, prev)) {
      if (stats !== undefined) stats.candidates += 1;
      const r = tryStep(c, w, prev, o.step);
      if (r === null) continue;
      const steps = [...prev, o.step];
      const all = [...choices, ...o.choices];
      const cancels = cancelled || r.outcome === 'CANCELLED';
      if (isComplete(spec, steps.length, r.outcome)) {
        out.push({
          params: spec.toParams(steps),
          choices: all,
          terminalVictory: r.outcome === 'VICTORY',
          cancelsLaterStep: cancels,
        });
      }
      if (r.outcome !== 'VICTORY' && steps.length < spec.maxSteps) {
        visit(r.work, steps, all, cancels);
      }
    }
  };
  visit(w0, [], [], false);
  return out;
}

export interface SequenceOption {
  readonly choice: CardChoiceV2;
  readonly completesDeclaration: boolean;
  readonly terminalVictory: boolean;
  /** The step this choice completes (or, for a UNIT choice, could complete) is B-cancelled. */
  readonly cancelsLaterStep: boolean;
}

export interface SequenceQueryResult {
  readonly partialValid: boolean;
  readonly canFinish: boolean;
  readonly terminalVictory: boolean;
  readonly nextOptions: readonly SequenceOption[];
  readonly declaration: CardParamsV2 | null;
}

const INVALID: SequenceQueryResult = {
  partialValid: false,
  canFinish: false,
  terminalVictory: false,
  nextOptions: [],
  declaration: null,
};

/**
 * The next choices after `pos` choices of the step being built, from `opts` (candidates of
 * that step). Each returned option extends to at least one complete legal declaration.
 */
function optionsAt(
  c: Ctx,
  w: CardWorkV2,
  prev: readonly SeqStepV2[],
  opts: readonly StepOption[],
  pos: number,
): SequenceOption[] {
  const groups = new Map<
    string,
    {
      choice: CardChoiceV2;
      viable: boolean;
      completes: boolean;
      victory: boolean;
      cancels: boolean;
    }
  >();
  for (const o of opts) {
    const choice = o.choices[pos];
    if (choice === undefined) continue;
    const key = choiceKey(choice);
    const g = groups.get(key) ?? {
      choice,
      viable: false,
      completes: false,
      victory: false,
      cancels: false,
    };
    groups.set(key, g);
    if (c.stats !== undefined) c.stats.candidates += 1;
    const r = tryStep(c, w, prev, o.step);
    if (r === null) continue;
    const length = prev.length + 1;
    const complete = isComplete(c.spec, length, r.outcome);
    const viable =
      complete || (r.outcome !== 'VICTORY' && extendable(c, r.work, [...prev, o.step]));
    if (!viable) continue;
    g.viable = true;
    g.cancels = g.cancels || r.outcome === 'CANCELLED';
    if (pos === o.choices.length - 1) {
      g.completes = g.completes || complete;
      g.victory = g.victory || r.outcome === 'VICTORY';
    }
  }
  return [...groups.values()]
    .filter((g) => g.viable)
    .sort((a, b) => compareChoices(a.choice, b.choice))
    .map((g) => ({
      choice: g.choice,
      completesDeclaration: g.completes,
      terminalVictory: g.victory,
      cancelsLaterStep: g.cancels,
    }));
}

/**
 * LAZY step-by-step query of a sequence card (CARD_CATALOG_V2 §2.14): validates `partial` step
 * by step on the temporary board, then looks ONE step ahead (plus the existence check a
 * mandatory later step needs). Cost grows with the prefix, never with the number of complete
 * declarations.
 */
export function sequenceNextChoices(
  w0: CardWorkV2,
  rules: RulesetV2,
  seat: Seat,
  spec: SequenceSpecV2,
  partial: readonly CardChoiceV2[],
  stats?: LegalQueryStatsV2,
): SequenceQueryResult {
  const c: Ctx = { rules, seat, spec, origin: w0.state, stats };
  let w = w0;
  const prev: SeqStepV2[] = [];
  let last: StepOutcomeV2 | null = null;
  let i = 0;
  while (i < partial.length) {
    if (last === 'VICTORY' || prev.length >= spec.maxSteps) return INVALID;
    const width = stepWidth(spec, prev.length);
    const rest = partial.slice(i, i + width);
    const opts = stepOptions(c, w.state, prev);
    if (rest.length < width) {
      // the partial ends inside a step: options for the rest of this step
      const matching = opts.filter((o) => startsWithChoices(o.choices, rest));
      const nextOptions = optionsAt(c, w, prev, matching, rest.length);
      return { ...INVALID, partialValid: nextOptions.length > 0, nextOptions };
    }
    const o = opts.find((x) => startsWithChoices(x.choices, rest));
    if (o === undefined) return INVALID;
    const r = tryStep(c, w, prev, o.step);
    if (r === null) return INVALID;
    w = r.work;
    prev.push(o.step);
    last = r.outcome;
    i += width;
  }
  const canFinish = last !== null && isComplete(spec, prev.length, last);
  const nextOptions =
    last === 'VICTORY' || prev.length >= spec.maxSteps
      ? []
      : optionsAt(c, w, prev, stepOptions(c, w.state, prev), 0);
  return {
    partialValid: canFinish || nextOptions.length > 0,
    canFinish,
    terminalVictory: canFinish && last === 'VICTORY',
    nextOptions,
    declaration: canFinish ? spec.toParams(prev) : null,
  };
}
