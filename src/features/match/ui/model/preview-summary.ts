/**
 * Phase 3B.1 F03 / F05 — reading an ENGINE preview (`previewAction`) per target and per card.
 * No damage formula here: every number is a field of the engine's DAMAGE_RESOLVED breakdown.
 *  - targetSummary: only the attacks on THAT target (several hits on one target are summed;
 *    "killed" means that target dies). Attacks the engine cancelled (target already removed,
 *    game already over) are simply absent from the preview, so they add nothing.
 *  - cardSummary: the whole card (total HP loss, kills, result) — shown separately, never mixed
 *    into a single target's chip.
 */
import type { ActionPreview, PreviewDamage } from '../../runtime/runtime-types';

export interface TargetSummary {
  readonly targetId: string;
  readonly hits: number;
  readonly hpLoss: number;
  readonly baseDamage: number;
  readonly counterBonus: number;
  readonly cardBonus: number;
  readonly absorbedDamage: number;
  readonly killed: boolean;
  readonly remainingHp: number;
  readonly remainingShield: number;
  readonly damage: readonly PreviewDamage[];
}

export function targetSummary(
  p: ActionPreview | undefined,
  targetId: string,
): TargetSummary | null {
  if (p?.ok !== true) return null;
  const d = p.damage.filter((x) => x.targetId === targetId);
  const last = d.at(-1);
  if (last === undefined) return null;
  const sum = (f: (x: PreviewDamage) => number) => d.reduce((n, x) => n + f(x), 0);
  return {
    targetId,
    hits: d.length,
    hpLoss: sum((x) => x.hpLoss),
    baseDamage: sum((x) => x.baseDamage),
    counterBonus: sum((x) => x.counterBonus),
    cardBonus: sum((x) => x.cardBonus),
    absorbedDamage: sum((x) => x.absorbedDamage),
    killed: d.some((x) => x.killed),
    remainingHp: last.remainingHp,
    remainingShield: last.remainingShield,
    damage: d,
  };
}

export interface CardSummary {
  readonly attacks: number;
  readonly targets: number;
  readonly totalHpLoss: number;
  readonly kills: number;
  readonly wins: boolean;
}

export function cardSummary(p: ActionPreview | undefined): CardSummary | null {
  if (p?.ok !== true) return null;
  return {
    attacks: p.damage.length,
    targets: new Set(p.damage.map((d) => d.targetId)).size,
    totalHpLoss: p.damage.reduce((n, d) => n + d.hpLoss, 0),
    kills: p.damage.filter((d) => d.killed).length,
    wins: p.result?.kind === 'WIN',
  };
}

export type ChipKind = 'dmg' | 'kill' | 'ctr' | 'shd';
export interface Chip {
  readonly text: string;
  readonly kind: ChipKind;
}

/** Chips above one target: −n or 擊殺, 剋+n, 盾n — from that target's own summary only. */
export function chipsFor(t: TargetSummary | null): Chip[] | undefined {
  if (t === null) return undefined;
  const out: Chip[] = [
    t.killed ? { text: '擊殺', kind: 'kill' } : { text: `−${t.hpLoss}`, kind: 'dmg' },
  ];
  if (t.counterBonus > 0) out.push({ text: `剋+${t.counterBonus}`, kind: 'ctr' });
  if (t.absorbedDamage > 0) out.push({ text: `盾${t.absorbedDamage}`, kind: 'shd' });
  return out;
}
