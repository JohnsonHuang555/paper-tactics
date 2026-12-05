import { isPlainRecord } from '../domain/input';
import type { AgentContext } from './agent-context';

/**
 * AgentContext runtime contract (Phase 1D.1a F07, AI_INTEGRATION_SPEC.md §9.2).
 *
 * CONTRACT: `chooseAgentAction` is specified for contexts produced by the
 * trusted host's `createAgentContext` (Option A, trusted typed context). It is
 * NOT a parser for arbitrary JSON. This guard is a cheap SAFETY NET for normal
 * use (wrong seat, wrong viewer, missing arrays, a legal list of the wrong
 * seat) so a mistaken host gets `INVALID_CONTEXT` instead of an exception —
 * it does not prove that an arbitrary object is a faithful projection.
 * Contexts crossing a serialization boundary (e.g. a Web Worker in Phase 3/4)
 * must be re-created by the trusted host or fully validated there.
 */
const PHASES = ['DEPLOYMENT', 'REVEAL', 'BATTLE', 'FINISHED'];

const arr = (v: unknown): v is readonly unknown[] => Array.isArray(v);
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function isWellFormedAgentContext(c: unknown): c is AgentContext {
  if (!isPlainRecord(c)) return false;
  const seat = c['seat'];
  const obs = c['observation'];
  const legal = c['legalActions'];
  if ((seat !== 0 && seat !== 1) || !isPlainRecord(obs) || !arr(legal)) return false;
  if (obs['viewer'] !== seat || typeof obs['phase'] !== 'string') return false;
  if (!PHASES.includes(obs['phase'])) return false;
  for (const a of legal) {
    if (!isPlainRecord(a) || typeof a['type'] !== 'string' || a['seat'] !== seat) return false;
  }
  const own = obs['own'];
  if (obs['phase'] === 'DEPLOYMENT') {
    return (
      isPlainRecord(own) &&
      own['seat'] === seat &&
      arr(own['units']) &&
      typeof own['locked'] === 'boolean'
    );
  }
  if (obs['phase'] === 'REVEAL') return arr(obs['units']);
  // BATTLE / FINISHED
  const turn = obs['turn'];
  const seats = obs['seats'];
  const bases = obs['bases'];
  return (
    isPlainRecord(own) &&
    own['seat'] === seat &&
    arr(own['hand']) &&
    arr(own['discardPile']) &&
    arr(obs['units']) &&
    arr(bases) &&
    bases.length === 2 &&
    isPlainRecord(turn) &&
    num(turn['activeSeat']) &&
    num(turn['turnNumber']) &&
    num(turn['actionPoints']) &&
    typeof turn['phase'] === 'string' &&
    arr(turn['movedUnitIds']) &&
    arr(turn['attackedUnitIds']) &&
    num(obs['noProgressTurnCount']) &&
    arr(seats) &&
    seats.length === 2 &&
    seats.every((s) => isPlainRecord(s) && num(s['handCount']) && arr(s['discardPile']))
  );
}
