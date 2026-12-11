import type { RulesetV2 } from '../config/ruleset-v2';
import type { GameStateV2 } from '../domain/state';

/**
 * Persistent invariants checked after every committed transaction (V2-B): card conservation
 * (deck + hand + discard = deck size per seat), unique card ids across both seats, hand limit,
 * AP bounds, unique unit ids / cells.
 */
export function validateStateV2(s: GameStateV2, rules: RulesetV2, deckSize: number): string[] {
  const issues: string[] = [];
  const ids = new Set<string>();
  for (const seat of [0, 1] as const) {
    const p = s.players[seat];
    const all = [...p.deck, ...p.hand, ...p.discardPile];
    if (all.length !== deckSize)
      issues.push(`seat ${seat} holds ${all.length} cards, expected ${deckSize}`);
    for (const c of all) {
      if (ids.has(c.id)) issues.push(`duplicate card id ${c.id}`);
      ids.add(c.id);
      if (!c.id.startsWith(`s${seat}-`)) issues.push(`card ${c.id} is not seat ${seat}'s`);
    }
    if (p.hand.length > rules.hand.limit) issues.push(`seat ${seat} hand over the limit`);
    if (p.maxAP !== Math.min(p.ownTurnNumber, rules.ap.cap))
      issues.push(`seat ${seat} maxAP mismatch`);
    const cap = p.maxAP + (p.lastStandUsedThisTurn ? rules.ap.lastStandBonus : 0);
    if (p.currentAP < 0 || p.currentAP > cap) issues.push(`seat ${seat} currentAP out of bounds`);
  }
  const unitIds = new Set<string>();
  const cells = new Set<string>();
  for (const u of s.units) {
    const cell = `${u.position.x},${u.position.y}`;
    if (unitIds.has(u.id)) issues.push(`duplicate unit ${u.id}`);
    if (cells.has(cell)) issues.push(`two units on ${cell}`);
    unitIds.add(u.id);
    cells.add(cell);
    if (u.hp <= 0 || u.hp > rules.units[u.type].hp || u.shield < 0)
      issues.push(`unit ${u.id} hp/shield`);
  }
  return issues;
}
