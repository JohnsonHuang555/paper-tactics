/**
 * The eight Phase 0 reference formations (GDD §6.1, BALANCE_SIMULATION_SPEC §4)
 * plus validation against any ruleset. Compositions are FIXED here; army cost
 * is always computed from the ruleset in use, never hard-coded. Placement is
 * the deterministic FIXED_COMPOSITION template (`placementsForComposition`).
 */
import type { Ruleset } from '../config/ruleset';
import { compositionCost, isLegalComposition, type ArmyComposition } from '../deployment/army';
import { placementsForComposition } from '../deployment/auto-complete';

export interface FormationDefinition {
  readonly id: string;
  readonly name: string;
  readonly composition: ArmyComposition;
}

export const REFERENCE_FORMATIONS: readonly FormationDefinition[] = Object.freeze(
  [
    { id: 'F01', name: 'BALANCED 均衡流', composition: { INFANTRY: 2, ARCHER: 2, CAVALRY: 2 } },
    { id: 'F02', name: 'DEFENSIVE 鐵壁流', composition: { INFANTRY: 4, ARCHER: 1, CAVALRY: 1 } },
    { id: 'F03', name: 'CAVALRY_RUSH 騎兵流', composition: { INFANTRY: 0, ARCHER: 1, CAVALRY: 4 } },
    {
      id: 'F04',
      name: 'ARCHER_PRESSURE 箭雨流',
      composition: { INFANTRY: 2, ARCHER: 4, CAVALRY: 0 },
    },
    {
      id: 'F05',
      name: 'INFANTRY_ARCHER 重步兵流',
      composition: { INFANTRY: 4, ARCHER: 2, CAVALRY: 0 },
    },
    {
      id: 'F06',
      name: 'ARCHER_CAVALRY 弓騎混合流',
      composition: { INFANTRY: 0, ARCHER: 4, CAVALRY: 2 },
    },
    {
      id: 'F07',
      name: 'INFANTRY_CAVALRY 步騎混合流',
      composition: { INFANTRY: 4, ARCHER: 0, CAVALRY: 2 },
    },
    {
      id: 'F08',
      name: 'MOBILE_MIX 混合突擊流',
      composition: { INFANTRY: 1, ARCHER: 1, CAVALRY: 3 },
    },
  ].map((f) => Object.freeze({ ...f, composition: Object.freeze(f.composition) })),
);

export const findReferenceFormation = (id: string): FormationDefinition | undefined =>
  REFERENCE_FORMATIONS.find((f) => f.id === id);

/** Problems with using `f` under `rules` (empty = legal for both seats with the fixed template). */
export function formationIssues(rules: Ruleset, f: FormationDefinition): string[] {
  if (!isLegalComposition(rules, f.composition)) {
    return [
      `${f.id} (I${f.composition.INFANTRY}/A${f.composition.ARCHER}/C${f.composition.CAVALRY}, cost ${compositionCost(rules, f.composition)}) is not a legal army under ${rules.version}`,
    ];
  }
  const out: string[] = [];
  for (const seat of [0, 1] as const) {
    const p = placementsForComposition(rules, seat, f.composition);
    if (!p.ok) out.push(`${f.id}: no deterministic placement for seat ${seat} (${p.reason})`);
  }
  return out;
}
