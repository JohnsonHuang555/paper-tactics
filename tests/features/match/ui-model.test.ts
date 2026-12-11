/**
 * Phase 3B UI model: board orientation, board-first card flow for all ten cards (through the
 * real runtime + engine), basic unit interaction, deployment helpers, submission safety,
 * preview safety, tactical conversion at 0 AP, discard and stale operations.
 */
import { describe, expect, it } from 'vitest';
import type { CardChoice } from '../../../src/game/cards/legal-card-actions';
import type { CardId } from '../../../src/game/config/ruleset';
import type { PlayCardAction } from '../../../src/game/domain/action';
import type { GameState } from '../../../src/game/domain/game-state';
import type { Position } from '../../../src/game/domain/position';
import { createBattleState } from '../../../src/game/testing/fixtures';
import type { BattleView } from '../../../src/game/view/player-view';
import {
  buildDevScenario,
  DEV_SCENARIO_IDS,
  isDevScenarioId,
  type DevScenarioId,
} from '../../../src/features/match/runtime/dev-scenarios';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { rulesetOf, type LocalRulesetId } from '../../../src/features/match/runtime/match-settings';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  axisLabels,
  isRotated,
  posKey,
  samePos,
  screenCells,
  toScreen,
  toWorld,
} from '../../../src/features/match/ui/model/board-coords';
import {
  actingUnit,
  actionFor,
  back,
  canConvert,
  declarationOf,
  finish,
  flowFrom,
  legalModes,
  pick,
  pickedUnits,
  startCard,
  stepOf,
  targetPreviews,
  type CardFlow,
  type CardFlowSource,
  type CardOutcome,
} from '../../../src/features/match/ui/model/card-flow';
import {
  canPlaceType,
  deployActionAt,
  has,
  moveCells,
  placeCells,
  presets,
} from '../../../src/features/match/ui/model/deployment-model';
import {
  createSubmitter,
  intentIsCurrent,
  makeIntent,
  needsResync,
} from '../../../src/features/match/ui/model/intent';
import { cardHint, CARD_ORDER, CARDS } from '../../../src/features/match/ui/model/text';
import {
  actionableUnits,
  apBlocked,
  attackOn,
  moveTo,
  unitAt,
  unitOptions,
  unitStatus,
} from '../../../src/features/match/ui/model/unit-flow';
import { counterEntropy, deploy, expectOk, isBattle, SEEDS, setup } from './runtime-helpers';

const SIZE = { width: 7, height: 7 };

function scenario(id: DevScenarioId, rulesetId: LocalRulesetId = 'v1.4-playtest') {
  return fromBattle(buildDevScenario(id, rulesetId), rulesetId);
}

function fromBattle(
  battle: GameState,
  rulesetId: LocalRulesetId = 'v1.4-playtest',
  mode = 'PLAYER_VS_AI',
) {
  const time = new ManualTimeSource(0);
  const ctrl = new LocalMatchController({ time, entropy: counterEntropy(), devDiagnostics: true });
  const r = ctrl.startDevScenario({ rulesetId, mode }, battle);
  if (!r.ok) throw new Error(r.issues.join('; '));
  return { time, ctrl };
}

const view0 = (ctrl: LocalMatchController): BattleView => {
  const v = ctrl.getSnapshot(0).view;
  if (!isBattle(v)) throw new Error('not battle');
  return v;
};

const handId = (ctrl: LocalMatchController, def: CardId): string => {
  const c = view0(ctrl).own?.hand.find((h) => h.definitionId === def);
  if (c === undefined) throw new Error(`no ${def}`);
  return c.id;
};

function source(ctrl: LocalMatchController, cardId: string): CardFlowSource {
  return {
    next: (mode, prefix) => ctrl.getNextCardChoices(0, cardId, mode, prefix),
    preview: (a) => ctrl.previewAction(0, a),
  };
}

const U = (unitId: string): CardChoice => ({ kind: 'UNIT', unitId });
const C = (x: number, y: number): CardChoice => ({ kind: 'CELL', position: { x, y } });
const T = (targetId: string | null): CardChoice => ({ kind: 'TARGET', targetId });

/** Start a card and apply the given picks; returns the last outcome. */
function play(ctrl: LocalMatchController, def: CardId, picks: readonly CardChoice[]) {
  const legal = ctrl.getLegalActions(0);
  const id = handId(ctrl, def);
  const src = source(ctrl, id);
  const flow0 = startCard(legal, id, def);
  if (flow0 === null) throw new Error(`${def} not playable`);
  let flow: CardFlow = flow0;
  let out: CardOutcome = { kind: 'CONTINUE', flow, step: stepOf(flow, src) };
  for (const c of picks) {
    if (out.kind !== 'CONTINUE') throw new Error(`flow ended early: ${out.kind}`);
    out = pick(flow, c, src, legal);
    if (out.kind === 'CONTINUE') flow = out.flow;
  }
  return { out, flow, src, legal, id };
}

const submitted = (o: CardOutcome): PlayCardAction => {
  if (o.kind !== 'SUBMIT') throw new Error(`expected SUBMIT, got ${o.kind}`);
  return o.action;
};

describe('board coordinates: own army always at the bottom', () => {
  it('round-trips every cell for both seats; home rows at the bottom', () => {
    for (const viewer of [0, 1, 'SPECTATOR'] as const)
      for (const c of screenCells(viewer, SIZE)) {
        expect(toScreen(c.world, viewer, SIZE)).toEqual(c.screen);
        expect(toWorld(c.screen, viewer, SIZE)).toEqual(c.world);
      }
    expect(toScreen({ x: 3, y: 0 }, 0, SIZE).row).toBe(6); // seat 0 home row bottom
    expect(toScreen({ x: 3, y: 6 }, 1, SIZE).row).toBe(6); // seat 1 home row bottom
    expect(toScreen({ x: 0, y: 6 }, 1, SIZE).col).toBe(6); // 180° rotation, not a mirror
    expect(isRotated(1)).toBe(true);
    expect(isRotated('SPECTATOR')).toBe(false);
    expect(axisLabels(0, SIZE)).toEqual({
      files: ['A', 'B', 'C', 'D', 'E', 'F', 'G'],
      ranks: ['7', '6', '5', '4', '3', '2', '1'],
    });
    expect(axisLabels(1, SIZE).ranks[0]).toBe('1');
    expect(samePos({ x: 1, y: 2 }, { x: 1, y: 2 })).toBe(true);
    expect(posKey({ x: 1, y: 2 })).toBe('1,2');
  });
});

describe('dev scenarios (acceptance fixtures) are valid for both local rulesets', () => {
  it('every scenario starts', () => {
    for (const id of DEV_SCENARIO_IDS)
      for (const r of ['v1.4-playtest', 'v1.3'] as const)
        expect(view0(scenario(id, r).ctrl).phase).toBe('BATTLE');
    expect(isDevScenarioId('discard')).toBe(true);
    expect(isDevScenarioId('nope')).toBe(false);
  });

  it('a production runtime refuses dev scenarios', () => {
    const t = setup();
    expect(() => t.ctrl.startDevScenario({}, buildDevScenario('discard', 'v1.3'))).toThrow();
  });

  it('an invalid prepared state is refused', () => {
    const c = new LocalMatchController({
      time: new ManualTimeSource(0),
      entropy: () => 1,
      devDiagnostics: true,
    });
    const bad = createBattleState({
      units: [{ id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 }],
      validate: false,
    });
    expect(c.startDevScenario({ rulesetId: 'v1.3' }, bad).ok).toBe(false);
    expect(c.startDevScenario({ rulesetId: 'nope' }, bad).ok).toBe(false);
  });
});

describe('board-first card flow: all ten cards through the engine', () => {
  it('ASSAULT 破軍: unit → target submits directly (single effect: no mode step)', () => {
    const { ctrl } = scenario('cards-attack');
    const { flow } = play(ctrl, 'ASSAULT', []);
    expect(flow.modes).toEqual(['EXCLUSIVE']);
    const r = play(ctrl, 'ASSAULT', [U('I1'), T('EI')]);
    const a = submitted(r.out);
    expect(a.params).toEqual({ attackerId: 'I1', targetId: 'EI' });
    expectOk(ctrl.submitAction(0, a));
  });

  it('HEAVY_STRIKE 重擊: preview shows the card bonus, kill and absorbed shield come from the engine', () => {
    const { ctrl } = scenario('cards-attack');
    const r = play(ctrl, 'HEAVY_STRIKE', [U('I1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const prev = targetPreviews(r.out.flow, r.src, r.legal).get('EI');
    expect(prev?.ok).toBe(true);
    if (prev?.ok !== true) return;
    expect(prev.damage[0]).toMatchObject({ attackerId: 'I1', targetId: 'EI', cardBonus: 2 });
    expect(prev.apCost).toBe(2);
    expectOk(ctrl.submitAction(0, submitted(play(ctrl, 'HEAVY_STRIKE', [U('I1'), T('EI')]).out)));
  });

  it('PINCER 夾擊: two different units then one target; cannot finish early', () => {
    const { ctrl } = scenario('cards-attack');
    const r1 = play(ctrl, 'PINCER', [U('I1')]);
    if (r1.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r1.out.step.canFinish).toBe(false);
    expect(r1.out.step.units).not.toContain('I1');
    expect(pickedUnits(r1.out.flow)).toEqual(['I1']);
    const second = r1.out.step.units[0] ?? '';
    const r = play(ctrl, 'PINCER', [U('I1'), U(second)]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const target = r.out.step.targets[0] ?? '';
    const a = submitted(play(ctrl, 'PINCER', [U('I1'), U(second), T(target)]).out);
    expect(a.params).toMatchObject({ attackerIds: ['I1', second], targetId: target });
    expectOk(ctrl.submitAction(0, a));
  });

  it('MOBILIZE 調兵: unit → cell (cavalry Normal Move 1–3)', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'MOBILIZE', [U('C1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r.out.step.cells.some((p) => p.x === 3 && p.y === 0)).toBe(false); // own king there
    expect(actingUnit(r.out.flow)).toBe('C1');
    const cell = r.out.step.cells[0] as Position;
    expectOk(
      ctrl.submitAction(0, submitted(play(ctrl, 'MOBILIZE', [U('C1'), C(cell.x, cell.y)]).out)),
    );
  });

  it('MARCH 行軍: 1–2 infantry, early finish after one; same effect in both modes → no menu', () => {
    const { ctrl } = scenario('cards-move');
    const { flow } = play(ctrl, 'MARCH', []);
    expect(flow.modes).toEqual(['EXCLUSIVE', 'GENERIC']);
    const r = play(ctrl, 'MARCH', [U('I1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r.out.flow.modes).toEqual(['EXCLUSIVE', 'GENERIC']);
    const cell = r.out.step.cells[0] as Position;
    const r2 = play(ctrl, 'MARCH', [U('I1'), C(cell.x, cell.y)]);
    if (r2.out.kind !== 'CONTINUE') throw new Error('continue: second infantry offered');
    expect(r2.out.step.canFinish).toBe(true);
    expect(r2.out.step.units).toEqual(['I2']);
    const done = finish(r2.out.flow, r2.src, r2.legal);
    expect(submitted(done).mode).toBe('EXCLUSIVE');
    expectOk(ctrl.submitAction(0, submitted(done)));
  });

  it('MARCH with a non-infantry unit locks the generic mode (never another effect)', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'MARCH', [U('C1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r.out.flow.modes).toEqual(['GENERIC']);
  });

  it('MARCH two infantry → submits after the second destination', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'MARCH', [U('I1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const c1 = r.out.step.cells[0] as Position;
    const r2 = play(ctrl, 'MARCH', [U('I1'), C(c1.x, c1.y), U('I2')]);
    if (r2.out.kind !== 'CONTINUE') throw new Error('continue');
    const c2 = r2.out.step.cells[0] as Position;
    const a = submitted(play(ctrl, 'MARCH', [U('I1'), C(c1.x, c1.y), U('I2'), C(c2.x, c2.y)]).out);
    expect(declarationOf(a)).toHaveLength(4);
    expectOk(ctrl.submitAction(0, a));
  });

  it('GALLOP 疾行: a 4-cell line is exclusive only; a shared cell submits exclusive', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'GALLOP', [U('C1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const far = r.out.step.cells.find((p) => Math.abs(p.x - 3) + Math.abs(p.y - 2) === 4);
    if (far !== undefined)
      expect(submitted(play(ctrl, 'GALLOP', [U('C1'), C(far.x, far.y)]).out).mode).toBe(
        'EXCLUSIVE',
      );
    const near = r.out.step.cells.find(
      (p) => Math.abs(p.x - 3) + Math.abs(p.y - 2) === 1,
    ) as Position;
    const a = submitted(play(ctrl, 'GALLOP', [U('C1'), C(near.x, near.y)]).out);
    expect(a.mode).toBe('EXCLUSIVE');
    expectOk(ctrl.submitAction(0, a));
  });

  it('REPOSITION 轉陣: archer moves 8 directions, early finish allowed', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'REPOSITION', [U('A1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const cell = r.out.step.cells.find((p) => p.x !== 1 && p.y !== 2) ?? r.out.step.cells[0];
    if (cell === undefined) throw new Error('no cell');
    const r2 = play(ctrl, 'REPOSITION', [U('A1'), C(cell.x, cell.y)]);
    if (r2.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r2.out.step.canFinish).toBe(true);
    const a = submitted(finish(r2.out.flow, r2.src, r2.legal));
    expectOk(ctrl.submitAction(0, a));
  });

  it('ARROW_VOLLEY 萬箭齊發: one or two archers, early finish, previews per target', () => {
    const { ctrl } = scenario('cards-tactic');
    const r = play(ctrl, 'ARROW_VOLLEY', [U('A1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(targetPreviews(r.out.flow, r.src, r.legal).size).toBe(r.out.step.targets.length);
    const t = r.out.step.targets[0] ?? '';
    const r2 = play(ctrl, 'ARROW_VOLLEY', [U('A1'), T(t)]);
    if (r2.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(r2.out.step.canFinish).toBe(true);
    expect(r2.out.step.units).toEqual(['A2']);
    const t2 = play(ctrl, 'ARROW_VOLLEY', [U('A1'), T(t), U('A2')]);
    if (t2.out.kind !== 'CONTINUE') throw new Error('continue');
    const a = submitted(
      play(ctrl, 'ARROW_VOLLEY', [U('A1'), T(t), U('A2'), T(t2.out.step.targets[0] ?? '')]).out,
    );
    expectOk(ctrl.submitAction(0, a));
  });

  it('CAVALRY_CHARGE 鐵騎衝鋒: unit → cell → target', () => {
    const { ctrl } = scenario('cards-tactic');
    const r = play(ctrl, 'CAVALRY_CHARGE', [U('C1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    for (const cell of r.out.step.cells) {
      const r2 = play(ctrl, 'CAVALRY_CHARGE', [U('C1'), C(cell.x, cell.y)]);
      if (r2.out.kind !== 'CONTINUE') continue;
      expect(r2.out.step.targets.length).toBeGreaterThan(0);
      const a = submitted(
        play(ctrl, 'CAVALRY_CHARGE', [U('C1'), C(cell.x, cell.y), T(r2.out.step.targets[0] ?? '')])
          .out,
      );
      expectOk(ctrl.submitAction(0, a));
      return;
    }
    throw new Error('no charge cell with targets');
  });

  it('CAVALRY_CHARGE onto the enemy base never asks for a target and wins', () => {
    for (const r of ['v1.4-playtest', 'v1.3'] as const) {
      const { ctrl } = scenario('charge-base', r);
      const out = play(ctrl, 'CAVALRY_CHARGE', [U('C1'), C(3, 6)]).out;
      const a = submitted(out);
      expect(a.params).toEqual({ unitId: 'C1', destination: { x: 3, y: 6 }, targetId: null });
      const prev = ctrl.previewAction(0, a);
      expect(prev).toMatchObject({
        ok: true,
        result: { kind: 'WIN', winner: 0, reason: 'BASE_CAPTURED' },
      });
      expectOk(ctrl.submitAction(0, a));
      expect(view0(ctrl).result).toMatchObject({ reason: 'BASE_CAPTURED' });
    }
  });

  it('FORTIFY 堅守陣地: infantry → the two effects differ → mode menu; king → generic directly', () => {
    const { ctrl } = scenario('cards-tactic');
    const r = play(ctrl, 'FORTIFY', [U('I1')]);
    expect(r.out.kind).toBe('CHOOSE_MODE');
    if (r.out.kind !== 'CHOOSE_MODE') return;
    expect(r.out.options.map((o) => o.mode)).toEqual(['EXCLUSIVE', 'GENERIC']);
    const king = submitted(play(ctrl, 'FORTIFY', [U('K0')]).out);
    expect(king.mode).toBe('GENERIC');
    const ex = r.out.options[0]?.action as PlayCardAction;
    expect(ctrl.previewAction(0, ex)).toMatchObject({
      ok: true,
      shields: [{ unitId: 'I1', shield: 2 }],
    });
    expectOk(ctrl.submitAction(0, ex));
  });

  it('every card in CARD_ORDER is covered by a scenario hand', () => {
    const seen = new Set<string>();
    for (const id of ['cards-attack', 'cards-move', 'cards-tactic'] as const)
      for (const c of view0(scenario(id).ctrl).own?.hand ?? []) seen.add(c.definitionId);
    for (const c of CARD_ORDER) expect(seen.has(c), c).toBe(true);
    expect(Object.keys(CARDS)).toHaveLength(10);
  });
});

describe('card flow: cancel, back, invalid picks and hints consume nothing', () => {
  it('selecting, picking, backing and cancelling never change the match', () => {
    const { ctrl } = scenario('cards-attack');
    const before = JSON.stringify(ctrl.getSnapshot(0));
    const r = play(ctrl, 'PINCER', [U('I1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    const b = back(r.out.flow, r.legal);
    expect(b?.prefix).toEqual([]);
    expect(back(b as CardFlow, r.legal)).toBeNull();
    expect(pick(r.out.flow, U('EI'), r.src, r.legal).kind).toBe('INVALID');
    expect(pick(r.out.flow, C(0, 0), r.src, r.legal).kind).toBe('INVALID');
    targetPreviews(r.out.flow, r.src, r.legal);
    expect(JSON.stringify(ctrl.getSnapshot(0))).toBe(before);
  });

  it('a hand card with no legal play cannot be started; finish without a complete play is invalid', () => {
    const { ctrl } = scenario('charge-base');
    const legal = ctrl.getLegalActions(0);
    const volley = handId(ctrl, 'ARROW_VOLLEY');
    expect(startCard(legal, volley, 'ARROW_VOLLEY')).toBeNull();
    expect(legalModes(legal, volley)).toEqual([]);
    expect(canConvert(legal, volley)).toBe(true); // exclusive unusable ≠ conversion unusable
    const { flow, src } = play(ctrl, 'MOBILIZE', []);
    expect(finish(flow, src, legal).kind).toBe('INVALID');
    expect(actionFor(legal, flow, 'EXCLUSIVE')).toBeNull();
    expect(actingUnit(flow)).toBeNull();
  });

  it('flowFrom rebuilds the same narrowed flow from stored picks', () => {
    const { ctrl } = scenario('cards-move');
    const r = play(ctrl, 'MARCH', [U('C1')]);
    if (r.out.kind !== 'CONTINUE') throw new Error('continue');
    expect(flowFrom(r.legal, r.id, 'MARCH', [U('C1')], r.src)).toEqual(r.out.flow);
    expect(flowFrom(r.legal, r.id, 'MARCH', [U('EI')], r.src)).toBeNull();
    expect(flowFrom(r.legal, 'nope', 'MARCH', [], r.src)).toBeNull();
  });

  it('hints are one line per step', () => {
    expect(cardHint('PINCER', ['EXCLUSIVE'], 2)).toBe('指定共同目標');
    expect(cardHint('MARCH', ['EXCLUSIVE', 'GENERIC'], 0)).toBe('選擇要移動的棋子');
    expect(cardHint('FORTIFY', ['GENERIC'], 0)).toContain('含主帥');
    expect(cardHint('ASSAULT', ['EXCLUSIVE'], 9)).toBe('指定攻擊目標');
  });
});

describe('preview safety (§14)', () => {
  it('does not change state, RNG, AP or hand; refuses hidden-consequence actions', () => {
    const { ctrl } = scenario('cards-attack');
    const before = JSON.stringify([
      ctrl.getSnapshot(0),
      ctrl.getSnapshot('SPECTATOR'),
      ctrl.getDevDiagnostics(),
    ]);
    const atk = unitOptions(ctrl.getLegalActions(0), 'I1').attacks[0];
    const p = ctrl.previewAction(0, atk);
    expect(p).toMatchObject({ ok: true, apCost: 1 });
    expect(
      JSON.stringify([
        ctrl.getSnapshot(0),
        ctrl.getSnapshot('SPECTATOR'),
        ctrl.getDevDiagnostics(),
      ]),
    ).toBe(before);
    expect(ctrl.previewAction(0, { type: 'END_TURN', seat: 0 })).toEqual({
      ok: false,
      code: 'NOT_PREVIEWABLE',
    });
    expect(
      ctrl.previewAction(0, { type: 'TACTICAL_CONVERSION', seat: 0, cardInstanceId: 'x' }).ok,
    ).toBe(false);
    expect(ctrl.previewAction(0, null)).toEqual({ ok: false, code: 'MALFORMED' });
    expect(ctrl.previewAction(0, { ...atk, seat: 1 })).toEqual({ ok: false, code: 'WRONG_SEAT' });
    expect(ctrl.previewAction(1, atk).ok).toBe(false); // AI seat: no private queries
    expect(ctrl.previewAction(0, { ...atk, targetId: 'K1' }).ok).toBe(false);
    expect(JSON.stringify(p)).not.toMatch(/hand|deck|rng|seed/i);
    const t = setup();
    expect(t.ctrl.previewAction(0, atk)).toEqual({ ok: false, code: 'NOT_AVAILABLE' });
  });
});

describe('basic unit interaction (§9)', () => {
  it('own unit → legal moves and attacks; 2 clicks; statuses', () => {
    const { ctrl } = scenario('cards-attack');
    const legal = ctrl.getLegalActions(0);
    expect(actionableUnits(legal).has('I1')).toBe(true);
    expect(actionableUnits(legal).has('EI')).toBe(false);
    const o = unitOptions(legal, 'I1');
    expect(attackOn(o, 'EI')).not.toBeNull();
    expect(attackOn(o, 'K1')).toBeNull();
    const dest = o.moves[0]?.destination as Position;
    expect(moveTo(o, dest)).not.toBeNull();
    expect(moveTo(o, { x: 6, y: 6 })).toBeNull();
    expectOk(ctrl.submitAction(0, attackOn(o, 'EI')));
    const v = view0(ctrl);
    const i1 = unitAt(v, { x: 2, y: 3 });
    expect(i1?.id).toBe('I1');
    expect(unitStatus(v, i1 as never)).toEqual({ moved: false, attacked: true });
    expect(unitAt(v, { x: 0, y: 6 })).toBeNull();
  });

  it('cavalry basic move: v1.4-playtest reaches 2 cells, v1.3 only 1 (engine decides)', () => {
    const reach = (r: LocalRulesetId) => {
      const { ctrl } = scenario('cards-attack', r);
      return unitOptions(ctrl.getLegalActions(0), 'C1').moves.map(
        (m) => Math.abs(m.destination.x - 3) + Math.abs(m.destination.y - 2),
      );
    };
    expect(Math.max(...reach('v1.4-playtest'))).toBe(2);
    expect(Math.max(...reach('v1.3'))).toBe(1);
  });

  it('cavalry stopped by Zone of Control: the preview says so', () => {
    const rules = rulesetOf('v1.4-playtest');
    const battle = createBattleState({
      rules,
      activeSeat: 0,
      turnNumber: 3,
      units: [
        { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 },
        { id: 'C1', owner: 0, type: 'CAVALRY', x: 3, y: 1 },
        { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 },
        { id: 'EI', owner: 1, type: 'INFANTRY', x: 4, y: 2 },
      ],
    });
    const { ctrl } = fromBattle(battle);
    const moves = unitOptions(ctrl.getLegalActions(0), 'C1').moves;
    const up = moves.find((m) => m.destination.x === 3 && m.destination.y === 2);
    expect(up).toBeDefined();
    expect(moves.find((m) => m.destination.x === 3 && m.destination.y === 3)).toBeUndefined();
    expect(ctrl.previewAction(0, up)).toMatchObject({
      ok: true,
      moves: [{ stoppedByZoneOfControl: true }],
    });
  });

  it('AP 0: units show AP-blocked; 0 AP tactical conversion still legal (once per turn)', () => {
    const rules = rulesetOf('v1.4-playtest');
    const battle = createBattleState({
      rules,
      opaqueIds: true,
      activeSeat: 0,
      turnNumber: 3,
      actionPoints: 0,
      units: [
        { id: 'K0', owner: 0, type: 'KING', x: 3, y: 0 },
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 3, y: 2 },
        { id: 'K1', owner: 1, type: 'KING', x: 3, y: 6 },
      ],
      hands: [['ARROW_VOLLEY', 'CAVALRY_CHARGE'], ['ASSAULT']],
    });
    const { ctrl } = fromBattle(battle);
    const legal = ctrl.getLegalActions(0);
    const v = view0(ctrl);
    const i1 = v.units.find((u) => u.id === 'I1');
    expect(apBlocked(v, i1 as never, legal)).toBe(true);
    const volley = handId(ctrl, 'ARROW_VOLLEY');
    expect(canConvert(legal, volley)).toBe(true);
    const handBefore = view0(ctrl).own?.hand.map((c) => c.id) ?? [];
    const res = ctrl.submitAction(0, {
      type: 'TACTICAL_CONVERSION',
      seat: 0,
      cardInstanceId: volley,
    });
    expectOk(res);
    if (res.status === 'ACCEPTED') {
      const types = res.events.map((e) => e.event.type);
      expect(types.indexOf('CARDS_DRAWN')).toBeLessThan(types.indexOf('TACTICAL_CONVERTED'));
    }
    const hand = view0(ctrl).own?.hand.map((c) => c.id) ?? [];
    expect(hand).not.toContain(volley);
    expect(hand).toHaveLength(handBefore.length);
    expect(canConvert(ctrl.getLegalActions(0), handId(ctrl, 'CAVALRY_CHARGE'))).toBe(false); // once per turn
    // the opponent (spectator projection) sees a count, never the drawn card
    const drawn = hand.find((id) => !handBefore.includes(id)) ?? '';
    expect(JSON.stringify(ctrl.getSnapshot('SPECTATOR'))).not.toContain(drawn);
    expect(JSON.stringify(ctrl.getEvents('SPECTATOR'))).not.toContain(drawn);
  });

  it('AP 0 does not end the turn by itself; discard when the hand exceeds the limit', () => {
    const { ctrl } = scenario('discard');
    expectOk(ctrl.submitAction(0, { type: 'END_TURN', seat: 0 }));
    const v = view0(ctrl);
    expect(v.turn).toMatchObject({ activeSeat: 0, phase: 'DISCARD' });
    const legal = ctrl.getLegalActions(0);
    const d = legal.find((a) => a.type === 'SELECT_DISCARDS');
    expect(d?.type === 'SELECT_DISCARDS' ? d.cardInstanceIds.length : 0).toBe(1);
    expect(legal.some((a) => a.type === 'PLAY_CARD')).toBe(false);
    expectOk(ctrl.submitAction(0, d));
    expect(view0(ctrl).turn.activeSeat).toBe(1);
  });
});

describe('deployment helpers (§7)', () => {
  it('cells, types, presets and drops come from the legal list', () => {
    const { ctrl, time } = setup();
    ctrl.startMatch({ seeds: SEEDS });
    time.flush();
    let legal = ctrl.getLegalActions(0);
    expect(placeCells(legal, 'KING').every((p) => p.y === 0)).toBe(true);
    expect(placeCells(legal, 'INFANTRY').every((p) => p.y <= 1)).toBe(true);
    expect(canPlaceType(legal, 'KING')).toBe(true);
    expect(presets(legal)).toContain('BALANCED');
    expect(has(legal, 'LOCK_DEPLOYMENT')).toBe(false); // no king yet
    expect(deployActionAt(legal, { kind: 'TYPE', unitType: 'KING' }, { x: 3, y: 5 })).toBeNull(); // illegal drop
    const place = deployActionAt(legal, { kind: 'TYPE', unitType: 'KING' }, { x: 3, y: 0 });
    expectOk(ctrl.submitAction(0, place));
    legal = ctrl.getLegalActions(0);
    const v = ctrl.getSnapshot(0).view;
    const kingId = v?.phase === 'DEPLOYMENT' ? (v.own?.units[0]?.id ?? '') : '';
    expect(moveCells(legal, kingId).length).toBeGreaterThan(0);
    const mv = deployActionAt(
      legal,
      { kind: 'UNIT', unitId: kingId },
      moveCells(legal, kingId)[0] as Position,
    );
    expectOk(ctrl.submitAction(0, mv));
    expect(has(ctrl.getLegalActions(0), 'LOCK_DEPLOYMENT')).toBe(true);
    expect(canPlaceType(ctrl.getLegalActions(0), 'KING')).toBe(false); // exactly one king
  });
});

describe('submission safety (§17)', () => {
  it('stale intents are dropped; double submits are blocked; accepted ids are not reused', () => {
    const { ctrl, time } = setup();
    ctrl.startMatch({ seeds: SEEDS, turnTime: { kind: 'SECONDS', seconds: 30 } });
    time.flush();
    deploy(ctrl, 0);
    time.advance(3_000);
    time.flush();
    const ident = () => {
      const s = ctrl.getSnapshot(0);
      return { eventStream: s.eventStream, viewer: 0 as const, viewVersion: s.viewVersion };
    };
    let calls = 0;
    const submit = createSubmitter(ident, (a, o) => {
      calls += 1;
      return ctrl.submitAction(0, a, { ...o, expectedViewVersion: ident().viewVersion });
    });
    const v = view0(ctrl);
    expect(v.turn.activeSeat).toBe(0); // fixed seeds: the human starts
    const i1 = makeIntent(ident(), { type: 'END_TURN', seat: 0 }, 'c1');
    expect(intentIsCurrent(i1, ident())).toBe(true);
    const r = submit(i1);
    expect(r.status).not.toBe('DROPPED');
    expect(submit(i1).status).toBe('DROPPED'); // same id
    expect(calls).toBe(1);
    expect(needsResync({ status: 'DROPPED' })).toBe(true);
  });

  it('a selection made before a turn timeout is never submitted into the next turn', () => {
    const { ctrl, time } = setup();
    ctrl.startMatch({ seeds: SEEDS, turnTime: { kind: 'SECONDS', seconds: 30 } });
    time.flush();
    deploy(ctrl, 0);
    time.advance(3_000);
    time.flush();
    const ident = () => {
      const s = ctrl.getSnapshot(0);
      return { eventStream: s.eventStream, viewer: 0 as const, viewVersion: s.viewVersion };
    };
    const legal = ctrl.getLegalActions(0);
    const anyMove = legal.find((a) => a.type === 'BASIC_MOVE');
    expect(view0(ctrl).turn.activeSeat).toBe(0);
    if (anyMove === undefined) throw new Error('no move');
    const intent = makeIntent(ident(), anyMove, 'late');
    time.advance(30_001); // the turn times out while the player is still choosing
    time.flush();
    expect(intentIsCurrent(intent, ident())).toBe(false);
    const submit = createSubmitter(ident, () => {
      throw new Error('must not submit');
    });
    expect(submit(intent)).toEqual({ status: 'DROPPED' });
    const other = { eventStream: null, viewer: 0 as const, viewVersion: null };
    expect(intentIsCurrent(makeIntent(other, anyMove, 'x'), other)).toBe(false);
  });

  it('a throwing submit releases the in-flight guard', () => {
    const ident = () => ({ eventStream: 's', viewer: 0 as const, viewVersion: 'v' });
    let n = 0;
    const submit = createSubmitter(ident, () => {
      n += 1;
      if (n === 1) throw new Error('boom');
      return { status: 'WRONG_SEAT', message: '' };
    });
    expect(() => submit(makeIntent(ident(), {}, 'a'))).toThrow();
    expect(submit(makeIntent(ident(), {}, 'b')).status).toBe('WRONG_SEAT');
  });
});
