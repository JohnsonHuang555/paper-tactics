/**
 * Phase 3D regressions:
 *  F09 hit synchronisation — the arrow arrives / the lunge peaks exactly when the DAMAGE step
 *      (HP change, hit flash) starts, in NORMAL and FAST; SIMPLE shows no attack effect but
 *      still changes HP only at the DAMAGE step.
 *  (F08 mandatory guards: tests/features/match/stores.test.ts.)
 */
import { describe, expect, it } from 'vitest';
import type { CardId } from '../../../src/game/config/ruleset';
import type { MatchAction } from '../../../src/game/domain/action';
import type { BattleView } from '../../../src/game/view/player-view';
import {
  buildDevScenario,
  type DevScenarioId,
} from '../../../src/features/match/runtime/dev-scenarios';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import {
  createPresentationStore,
  type AnimationSpeed,
} from '../../../src/features/match/store/presentation-store';
import {
  AnimationDirector,
  impactFraction,
  normalTiming,
  stepTiming,
} from '../../../src/features/match/ui/model/animation-director';
import type { AnimStep } from '../../../src/features/match/ui/model/animation-timeline';
import {
  arrowKeyframes,
  lungeKeyframes,
  slashDelayMs,
  SLASH_CENTER,
} from '../../../src/features/match/ui/model/fx-geometry';
import { counterEntropy } from './runtime-helpers';

function harness(id: DevScenarioId, speed: AnimationSpeed) {
  const time = new ManualTimeSource(0);
  const ctrl = new LocalMatchController({
    time,
    entropy: counterEntropy(),
    devDiagnostics: true,
    aiDelayMs: 0,
  });
  const r = ctrl.startDevScenario(
    { rulesetId: 'v1.4-playtest' },
    buildDevScenario(id, 'v1.4-playtest'),
  );
  if (!r.ok) throw new Error(r.issues.join('; '));
  const stores = {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(speed),
  };
  const binding = bindMatchStores(ctrl, stores, 0);
  const director = new AnimationDirector({
    time,
    view: stores.view,
    presentation: stores.presentation,
    events: (v, after) => ctrl.getEvents(v, after),
  });
  const view = () => stores.view.getState().view as BattleView;
  const card = (def: CardId) => view().own?.hand.find((c) => c.definitionId === def)?.id ?? '';
  /** Play `action`, then sample every 1 ms: first ATTACK / DAMAGE effect and the shown HP. */
  const trace = (action: MatchAction, target: string) => {
    binding.submit(action);
    let attackAt: number | null = null;
    let attackMs = 0;
    let attackStyle: string | null = null;
    let damageAt: number | null = null;
    let hpBeforeDamage: number | null = null;
    let hpAtDamage: number | null = null;
    for (let t = 0; t < 4000 && (t < 5 || !director.idle); t += 1) {
      const b = stores.presentation.getState().board;
      const hp = b?.units.find((u) => u.id === target)?.hp ?? null;
      const atk = b?.effects.find((e) => e.step.kind === 'ATTACK');
      if (attackAt === null && atk !== undefined) {
        attackAt = t;
        attackMs = atk.durationMs;
        attackStyle = atk.step.kind === 'ATTACK' ? atk.step.style : null;
      }
      const dmg = b?.effects.find((e) => e.step.kind === 'DAMAGE');
      if (damageAt === null && dmg !== undefined) {
        damageAt = t;
        hpAtDamage = hp;
      } else if (damageAt === null && hp !== null) hpBeforeDamage = hp;
      time.advance(1);
    }
    return { attackAt, attackMs, attackStyle, damageAt, hpBeforeDamage, hpAtDamage };
  };
  return { director, card, trace, view };
}

const volley = (card: string): MatchAction => ({
  type: 'PLAY_CARD',
  seat: 0,
  cardInstanceId: card,
  mode: 'EXCLUSIVE',
  params: {
    attacks: [
      { attackerId: 'A1', targetId: 'E1' },
      { attackerId: 'A2', targetId: 'E2' },
    ],
  },
});
const assault = (card: string): MatchAction => ({
  type: 'PLAY_CARD',
  seat: 0,
  cardInstanceId: card,
  mode: 'EXCLUSIVE',
  params: { attackerId: 'I1', targetId: 'EI' },
});

const attackStep = (style: 'ARROW' | 'MELEE' | 'CHARGE' | 'KING'): AnimStep => ({
  kind: 'ATTACK',
  style,
  attackerId: 'a',
  attackerType: 'INFANTRY',
  owner: 0,
  from: { x: 0, y: 0 },
  targetId: 't',
  to: { x: 0, y: 1 },
});

describe('F09 hit synchronisation', () => {
  it('impact fraction = ATTACK block / show for every style and speed (FAST halves both)', () => {
    for (const style of ['ARROW', 'MELEE', 'CHARGE', 'KING'] as const) {
      const n = normalTiming(attackStep(style));
      expect(impactFraction(style)).toBeCloseTo(n.blockMs / n.showMs, 6);
      const f = stepTiming(attackStep(style), 'FAST');
      expect(f.blockMs / f.showMs).toBeCloseTo(impactFraction(style), 6);
      expect(stepTiming(attackStep(style), 'SIMPLE').showMs).toBe(0); // no attack effect
      expect(impactFraction(style)).toBeGreaterThan(0.3);
      expect(impactFraction(style)).toBeLessThan(0.9);
    }
  });

  it('keyframes put the arrow arrival / lunge peak exactly at the impact; slash centred on it', () => {
    const i = impactFraction('ARROW');
    const arrow = arrowKeyframes(0, -2, i);
    expect(arrow[1]).toMatchObject({ offset: i, opacity: 1, transform: 'translate(0%, -200%)' });
    expect(arrow[0]?.['transform']).toBe('translate(0, 0)');
    for (const style of ['MELEE', 'CHARGE'] as const) {
      const k = impactFraction(style);
      const lunge = lungeKeyframes(1, 0, 0.5, k, style === 'CHARGE');
      expect(lunge.map((f) => f['offset'])).toEqual([0, k, 1]);
      expect(lunge[1]?.['transform']).toBe('translate(50%, 0%)');
    }
    expect(slashDelayMs(i, 420)).toBe(Math.round((i - SLASH_CENTER) * 420));
    expect(slashDelayMs(0.1, 400)).toBe(0); // never negative
  });

  for (const speed of ['NORMAL', 'FAST'] as const) {
    it(`${speed}: arrow and melee — DAMAGE (and the HP change) starts at the impact`, () => {
      const v = harness('volley', speed);
      const a = v.trace(volley(v.card('ARROW_VOLLEY')), 'E2');
      expect(a.attackStyle).toBe('ARROW');
      expect(a.attackAt).not.toBeNull();
      expect(a.damageAt).not.toBeNull();
      const arrowImpact = impactFraction('ARROW') * a.attackMs;
      expect(Math.abs((a.damageAt ?? 0) - (a.attackAt ?? 0) - arrowImpact)).toBeLessThanOrEqual(1);

      const m = harness('cards-attack', speed);
      const before = m.view().units.find((u) => u.id === 'EI')?.hp ?? 0;
      const r = m.trace(assault(m.card('ASSAULT')), 'EI');
      expect(r.attackStyle).toBe('MELEE');
      const meleeImpact = impactFraction('MELEE') * r.attackMs;
      expect(Math.abs((r.damageAt ?? 0) - (r.attackAt ?? 0) - meleeImpact)).toBeLessThanOrEqual(1);
      // HP shown unchanged until the DAMAGE step, changed from it on
      expect(r.hpBeforeDamage).toBe(before);
      expect(r.hpAtDamage).toBeLessThan(before);
      expect(r.hpAtDamage).toBe(m.view().units.find((u) => u.id === 'EI')?.hp);
    });
  }

  it('SIMPLE: no attack effect, HP still changes only at the DAMAGE step', () => {
    const m = harness('cards-attack', 'SIMPLE');
    const before = m.view().units.find((u) => u.id === 'EI')?.hp ?? 0;
    const r = m.trace(assault(m.card('ASSAULT')), 'EI');
    expect(r.attackAt).toBeNull();
    expect(r.damageAt).not.toBeNull();
    expect(r.hpAtDamage).toBeLessThan(before);
  });
});

describe('Phase 3D build label', () => {
  it('BUILD_VERSION follows package.json; the label says Local Playtest MVP', async () => {
    const { BUILD_LABEL, BUILD_VERSION } =
      await import('../../../src/features/match/ui/model/build-info');
    const { readFileSync } = await import('node:fs');
    const pkg = JSON.parse(readFileSync('package.json', 'utf8')) as { version: string };
    expect(BUILD_VERSION).toBe(pkg.version);
    expect(BUILD_LABEL).toBe('Local Playtest MVP');
  });
});
