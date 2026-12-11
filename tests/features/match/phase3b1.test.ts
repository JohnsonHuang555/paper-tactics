/**
 * Phase 3B.1 regressions:
 *  F01 operations submit with the identity they STARTED with (through the real UI wiring:
 *      View / Interaction / Presentation stores + bindMatchStores + the operation submitter);
 *  F02 drag session lifecycle (DragTracker);
 *  F03 per-target / per-card preview summaries from the formal engine preview;
 *  F04 charge aim origin; F05 mode equivalence needs successful previews.
 */
import { describe, expect, it, vi } from 'vitest';
import type { CardId } from '../../../src/game/config/ruleset';
import type { MatchAction, PlayCardAction } from '../../../src/game/domain/action';
import type { GameState } from '../../../src/game/domain/game-state';
import { createBattleState, type UnitSpec } from '../../../src/game/testing/fixtures';
import type { BattleView } from '../../../src/game/view/player-view';
import { buildDevScenario } from '../../../src/features/match/runtime/dev-scenarios';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { rulesetOf } from '../../../src/features/match/runtime/match-settings';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import { createInteractionStore } from '../../../src/features/match/store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
} from '../../../src/features/match/store/match-view-store';
import { createPresentationStore } from '../../../src/features/match/store/presentation-store';
import { toScreen } from '../../../src/features/match/ui/model/board-coords';
import {
  actingPosition,
  finish,
  startCard,
  type CardFlow,
} from '../../../src/features/match/ui/model/card-flow';
import { DragTracker } from '../../../src/features/match/ui/model/drag-session';
import {
  beginOperation,
  clientIdGenerator,
  createOperationSubmitter,
  type OperationOrigin,
} from '../../../src/features/match/ui/model/intent';
import {
  cardSummary,
  chipsFor,
  targetSummary,
} from '../../../src/features/match/ui/model/preview-summary';
import { unitOptions } from '../../../src/features/match/ui/model/unit-flow';
import { counterEntropy, isBattle } from './runtime-helpers';

// ------------------------------------------------------------------ the UI wiring (as MatchApp)
function ui(battle: GameState, settings: Record<string, unknown> = {}) {
  const time = new ManualTimeSource(0);
  const ctrl = new LocalMatchController({
    time,
    entropy: counterEntropy(),
    devDiagnostics: true,
    aiDelayMs: 0,
  });
  const r = ctrl.startDevScenario({ rulesetId: 'v1.4-playtest', ...settings }, battle);
  if (!r.ok) throw new Error(r.issues.join('; '));
  const stores = {
    view: createMatchViewStore(),
    interaction: createInteractionStore(),
    presentation: createPresentationStore(),
  };
  const binding = bindMatchStores(ctrl, stores, 0);
  const runtimeSubmit = vi.spyOn(ctrl, 'submitAction');
  const identity = () => {
    const v = stores.view.getState();
    return { eventStream: v.eventStream, viewer: v.viewer, viewVersion: v.viewVersion };
  };
  const submit = createOperationSubmitter(identity, (a, o) => binding.submit(a, o));
  const nextId = clientIdGenerator('t');
  const begin = () => beginOperation(identity(), nextId);
  /** UI: select a card (origin stored in the Interaction Store, as BattleScreen does). */
  const selectCard = (def: CardId): OperationOrigin => {
    const v = stores.view.getState().view as BattleView;
    const c = v.own?.hand.find((h) => h.definitionId === def);
    if (c === undefined) throw new Error(def);
    const origin = begin();
    stores.interaction.getState().selectCard(c.id, null, identity().viewVersion, origin);
    return origin;
  };
  const selectUnit = (id: string): OperationOrigin => {
    const origin = begin();
    stores.interaction.getState().selectUnit(id, identity().viewVersion, origin);
    return origin;
  };
  const view = () => {
    const v = stores.view.getState().view;
    if (!isBattle(v)) throw new Error('not battle');
    return v;
  };
  const handIds = () => view().own?.hand.map((c) => c.id) ?? [];
  return {
    time,
    ctrl,
    stores,
    binding,
    runtimeSubmit,
    submit,
    begin,
    selectCard,
    selectUnit,
    view,
    handIds,
  };
}

const scenario = (id: Parameters<typeof buildDevScenario>[0]) =>
  buildDevScenario(id, 'v1.4-playtest');

const assault = (v: BattleView): PlayCardAction => {
  const c = v.own?.hand.find((h) => h.definitionId === 'ASSAULT');
  if (c === undefined) throw new Error('assault');
  return {
    type: 'PLAY_CARD',
    seat: 0,
    cardInstanceId: c.id,
    mode: 'EXCLUSIVE',
    params: { attackerId: 'I1', targetId: 'EI' },
  };
};

describe('F01 operations keep their original view identity (UI submission flow)', () => {
  it('card selected → turn timeout → (old action still legal) → refused, nothing consumed', () => {
    const t = ui(scenario('cards-attack'), { turnTime: { kind: 'SECONDS', seconds: 30 } });
    const origin = t.selectCard('ASSAULT');
    const oldLegal = t.ctrl.getLegalActions(0).map((a) => JSON.stringify(a));
    t.time.advance(30_001); // timeout → AI turn → back to us (inline AI, no delay)
    t.time.flush();
    expect(t.view().turn.activeSeat).toBe(0);
    expect(t.stores.interaction.getState()).toMatchObject({ selectedCardId: null, origin: null });
    // an action of the old turn that is legal again in the new turn …
    const again = t.ctrl
      .getLegalActions(0)
      .filter((a) => a.type === 'PLAY_CARD' && oldLegal.includes(JSON.stringify(a)));
    const action = again[0] as PlayCardAction | undefined;
    if (action === undefined) throw new Error('no old card action legal again');
    const hand = t.handIds();
    // … but the old operation is dropped and never reaches the runtime
    const before = t.runtimeSubmit.mock.calls.length;
    expect(t.submit(origin, action)).toEqual({ status: 'DROPPED' });
    expect(t.runtimeSubmit.mock.calls.length).toBe(before);
    expect(t.handIds()).toEqual(
      expect.arrayContaining(hand.filter((id) => id !== action.cardInstanceId)),
    );
    expect(t.handIds()).toContain(action.cardInstanceId);
  });

  it('unit selected → the turn passes and comes back → the old move is refused', () => {
    const t = ui(scenario('cards-attack'));
    const origin = t.selectUnit('I1');
    const move = unitOptions(t.ctrl.getLegalActions(0), 'I1').moves[0] as MatchAction;
    expect(t.submit(t.begin(), { type: 'END_TURN', seat: 0 }).status).toBe('ACCEPTED');
    t.time.flush();
    expect(t.view().turn.activeSeat).toBe(0);
    expect(t.ctrl.getLegalActions(0).some((a) => JSON.stringify(a) === JSON.stringify(move))).toBe(
      true,
    );
    expect(t.submit(origin, move)).toEqual({ status: 'DROPPED' });
  });

  it('a delayed old callback after another accepted action is refused', () => {
    const t = ui(scenario('cards-attack'));
    const stale = t.selectUnit('I2');
    const late = unitOptions(t.ctrl.getLegalActions(0), 'I2').moves[0] as MatchAction;
    // the player does something else first (new operation)
    const mv = unitOptions(t.ctrl.getLegalActions(0), 'C1').moves[0] as MatchAction;
    expect(t.submit(t.begin(), mv).status).toBe('ACCEPTED');
    expect(t.submit(stale, late)).toEqual({ status: 'DROPPED' });
  });

  it('the runtime receives the ORIGIN view version (never the current one)', () => {
    const t = ui(scenario('cards-attack'));
    const origin = t.begin();
    t.submit(origin, assault(t.view()));
    const opts = t.runtimeSubmit.mock.calls.at(-1)?.[2];
    expect(opts).toMatchObject({
      expectedViewVersion: origin.viewVersion,
      clientActionId: origin.clientActionId,
    });
  });

  it('viewer switched before submit (hot seat) → refused', () => {
    const t = ui(scenario('cards-attack'), { mode: 'HOT_SEAT' });
    const origin = t.selectCard('ASSAULT');
    const action = assault(t.view());
    t.binding.switchViewer(1);
    expect(t.submit(origin, action)).toEqual({ status: 'DROPPED' });
    expect(t.stores.interaction.getState().origin).toBeNull();
  });

  it('match recreated → an operation of the old match is refused', () => {
    const t = ui(scenario('cards-attack'));
    const origin = t.selectCard('ASSAULT');
    const action = assault(t.view());
    const r = t.ctrl.startDevScenario({ rulesetId: 'v1.4-playtest' }, scenario('cards-attack'));
    expect(r.ok).toBe(true);
    expect(t.submit(origin, action)).toEqual({ status: 'DROPPED' });
    expect(t.stores.interaction.getState().selectedCardId).toBeNull();
  });

  it('the same operation is submitted at most once', () => {
    const t = ui(scenario('cards-attack'));
    const origin = t.selectCard('ASSAULT');
    const action = assault(t.view());
    expect(t.submit(origin, action).status).toBe('ACCEPTED');
    const calls = t.runtimeSubmit.mock.calls.length;
    expect(t.submit(origin, action)).toEqual({ status: 'DROPPED' });
    expect(t.runtimeSubmit.mock.calls.length).toBe(calls);
  });

  it('an origin without a view version never submits; ids are sequential', () => {
    const next = clientIdGenerator('x');
    expect([next(), next()]).toEqual(['x-1', 'x-2']);
    const s = createOperationSubmitter(
      () => ({ eventStream: null, viewer: 0, viewVersion: null }),
      () => {
        throw new Error('must not submit');
      },
    );
    expect(s({ eventStream: null, viewer: 0, viewVersion: null, clientActionId: 'a' }, {})).toEqual(
      { status: 'DROPPED' },
    );
  });
});

const O = (v = 'v1'): OperationOrigin => ({
  eventStream: 's',
  viewer: 0,
  viewVersion: v,
  clientActionId: 'c',
});
const CUR = { eventStream: 's', viewer: 0 as const, viewVersion: 'v1' };

describe('F02 drag session lifecycle', () => {
  it('threshold, single start, owner pointer only, one drop', () => {
    const d = new DragTracker<string>(6);
    expect(d.begin(1, 'card', O(), 0, 0)).toBe(true);
    expect(d.begin(2, 'other', O(), 0, 0)).toBe(false); // second pointer cannot start
    expect(d.move(1, 3, 0)).toBe('PENDING');
    expect(d.move(2, 50, 50)).toBe('IGNORED');
    expect(d.move(1, 10, 0)).toBe('STARTED');
    expect(d.move(1, 20, 0)).toBe('MOVED');
    expect(d.end(2, CUR)).toEqual({ kind: 'IGNORED' });
    expect(d.end(1, CUR)).toEqual({ kind: 'DROP', item: 'card', origin: O() });
    expect(d.end(1, CUR)).toEqual({ kind: 'IGNORED' }); // pointer up twice: no second drop
    expect(d.session).toBeNull();
  });

  it('a press without movement is a click, not a drop', () => {
    const d = new DragTracker<string>();
    d.begin(1, 'card', O(), 0, 0);
    expect(d.end(1, CUR)).toEqual({ kind: 'CLICK' });
  });

  it('view changed during the drag (timeout / turn / reset / viewer) → cancelled, never dropped', () => {
    for (const cur of [
      { ...CUR, viewVersion: 'v2' },
      { ...CUR, eventStream: 's2' },
      { ...CUR, viewer: 1 as const },
    ]) {
      const d = new DragTracker<string>();
      d.begin(1, 'card', O(), 0, 0);
      d.move(1, 30, 0);
      expect(d.isStale(cur)).toBe(true);
      expect(d.end(1, cur)).toEqual({ kind: 'CANCELLED', item: 'card' });
    }
  });

  it('cancel (Escape / pointercancel / blur / unmount) never drops; a new drag can follow', () => {
    const d = new DragTracker<string>();
    expect(d.cancel()).toEqual({ kind: 'IGNORED' });
    d.begin(1, 'card', O(), 0, 0);
    expect(d.cancel()).toEqual({ kind: 'CLICK' }); // nothing visible yet
    d.begin(1, 'card', O(), 0, 0);
    d.move(1, 30, 0);
    expect(d.cancel()).toEqual({ kind: 'CANCELLED', item: 'card' });
    expect(d.end(1, CUR)).toEqual({ kind: 'IGNORED' });
    expect(d.isStale(CUR)).toBe(false);
    expect(d.begin(3, 'card2', O(), 0, 0)).toBe(true); // consecutive drags
  });
});

// ------------------------------------------------------------------ F03 engine previews
function previewCtrl(
  units: readonly UnitSpec[],
  hand: readonly CardId[],
  bases?: readonly [{ x: number; y: number }, { x: number; y: number }],
) {
  const rules = rulesetOf('v1.4-playtest');
  const battle = createBattleState({
    rules,
    opaqueIds: true,
    activeSeat: 0,
    turnNumber: 3,
    units,
    hands: [hand, ['ASSAULT']],
    ...(bases === undefined ? {} : { bases }),
  });
  const ctrl = new LocalMatchController({
    time: new ManualTimeSource(0),
    entropy: counterEntropy(),
    devDiagnostics: true,
  });
  const r = ctrl.startDevScenario({ rulesetId: 'v1.4-playtest' }, battle);
  if (!r.ok) throw new Error(r.issues.join('; '));
  const v = ctrl.getSnapshot(0).view as BattleView;
  const id = (def: CardId) => v.own?.hand.find((c) => c.definitionId === def)?.id ?? '';
  return { ctrl, id };
}

const K0: UnitSpec = { id: 'K0', owner: 0, type: 'KING', x: 0, y: 0 };
const K1: UnitSpec = { id: 'K1', owner: 1, type: 'KING', x: 6, y: 6 };
const A1: UnitSpec = { id: 'A1', owner: 0, type: 'ARCHER', x: 1, y: 1 };
const A2: UnitSpec = { id: 'A2', owner: 0, type: 'ARCHER', x: 5, y: 1 };

function volley(
  units: readonly UnitSpec[],
  attacks: { attackerId: string; targetId: string }[],
  bases?: readonly [{ x: number; y: number }, { x: number; y: number }],
) {
  const { ctrl, id } = previewCtrl(units, ['ARROW_VOLLEY'], bases);
  const p = ctrl.previewAction(0, {
    type: 'PLAY_CARD',
    seat: 0,
    cardInstanceId: id('ARROW_VOLLEY'),
    mode: 'EXCLUSIVE',
    params: { attacks },
  });
  expect(p.ok).toBe(true);
  return p;
}

describe('F03 per-target preview (formal engine preview only)', () => {
  it('A. volley on two targets: the first dies, the second survives', () => {
    const p = volley(
      [
        K0,
        K1,
        A1,
        A2,
        { id: 'E1', owner: 1, type: 'INFANTRY', x: 1, y: 3, hp: 1 },
        { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3 },
      ],
      [
        { attackerId: 'A1', targetId: 'E1' },
        { attackerId: 'A2', targetId: 'E2' },
      ],
    );
    const e1 = targetSummary(p, 'E1');
    const e2 = targetSummary(p, 'E2');
    expect(e1).toMatchObject({ hits: 1, killed: true, counterBonus: 1 });
    expect(e2).toMatchObject({ hits: 1, killed: false, hpLoss: 2, remainingHp: 2 });
    expect(chipsFor(e1)?.[0]).toEqual({ text: '擊殺', kind: 'kill' });
    expect(chipsFor(e2)?.[0]).toEqual({ text: '−2', kind: 'dmg' }); // not mixed with E1's kill
    expect(cardSummary(p)).toMatchObject({ attacks: 2, targets: 2, kills: 1 });
  });

  it('B. both targets survive', () => {
    const p = volley(
      [
        K0,
        K1,
        A1,
        A2,
        { id: 'E1', owner: 1, type: 'INFANTRY', x: 1, y: 3 },
        { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3 },
      ],
      [
        { attackerId: 'A1', targetId: 'E1' },
        { attackerId: 'A2', targetId: 'E2' },
      ],
    );
    expect(targetSummary(p, 'E1')?.killed).toBe(false);
    expect(targetSummary(p, 'E2')?.killed).toBe(false);
    expect(cardSummary(p)).toMatchObject({ kills: 0, totalHpLoss: 4 });
  });

  it('C. different shields are shown per target', () => {
    const p = volley(
      [
        K0,
        K1,
        A1,
        A2,
        { id: 'E1', owner: 1, type: 'INFANTRY', x: 1, y: 3, shield: 1 },
        { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3 },
      ],
      [
        { attackerId: 'A1', targetId: 'E1' },
        { attackerId: 'A2', targetId: 'E2' },
      ],
    );
    expect(targetSummary(p, 'E1')).toMatchObject({ absorbedDamage: 1, hpLoss: 1 });
    expect(targetSummary(p, 'E2')).toMatchObject({ absorbedDamage: 0, hpLoss: 2 });
    expect(chipsFor(targetSummary(p, 'E1'))).toContainEqual({ text: '盾1', kind: 'shd' });
    expect(chipsFor(targetSummary(p, 'E2'))).not.toContainEqual({ text: '盾1', kind: 'shd' });
  });

  it('D. several attacks on the same target are summed for that target', () => {
    const p = volley(
      [K0, K1, A1, A2, { id: 'E', owner: 1, type: 'INFANTRY', x: 3, y: 2 }],
      [
        { attackerId: 'A1', targetId: 'E' },
        { attackerId: 'A2', targetId: 'E' },
      ],
    );
    expect(targetSummary(p, 'E')).toMatchObject({
      hits: 2,
      hpLoss: 4,
      killed: true,
      counterBonus: 2,
    });
  });

  it('E. the first attack ends the game: later attacks are cancelled by the engine', () => {
    const p = volley(
      [
        K0,
        A1,
        A2,
        { id: 'K1', owner: 1, type: 'KING', x: 1, y: 3, hp: 1 },
        { id: 'E2', owner: 1, type: 'INFANTRY', x: 5, y: 3 },
      ],
      [
        { attackerId: 'A1', targetId: 'K1' },
        { attackerId: 'A2', targetId: 'E2' },
      ],
      [
        { x: 0, y: 0 },
        { x: 3, y: 6 },
      ],
    );
    expect(targetSummary(p, 'K1')?.killed).toBe(true);
    expect(targetSummary(p, 'E2')).toBeNull(); // no invented damage for a cancelled attack
    expect(chipsFor(targetSummary(p, 'E2'))).toBeUndefined();
    expect(cardSummary(p)).toMatchObject({ attacks: 1, wins: true });
  });

  it('F. PINCER: the first hit kills, the second is cancelled', () => {
    const { ctrl, id } = previewCtrl(
      [
        K0,
        K1,
        { id: 'I1', owner: 0, type: 'INFANTRY', x: 2, y: 2 },
        { id: 'I2', owner: 0, type: 'INFANTRY', x: 4, y: 2 },
        { id: 'E', owner: 1, type: 'ARCHER', x: 3, y: 2, hp: 1 },
      ],
      ['PINCER'],
    );
    const p = ctrl.previewAction(0, {
      type: 'PLAY_CARD',
      seat: 0,
      cardInstanceId: id('PINCER'),
      mode: 'EXCLUSIVE',
      params: { attackerIds: ['I1', 'I2'], targetId: 'E' },
    });
    expect(targetSummary(p, 'E')).toMatchObject({ hits: 1, killed: true });
    expect(cardSummary(p)).toMatchObject({ attacks: 1, kills: 1 });
    expect(targetSummary({ ok: false, code: 'X' }, 'E')).toBeNull();
    expect(cardSummary(undefined)).toBeNull();
  });
});

describe('F04 charge aim starts at the declared destination', () => {
  const flow = (prefix: CardFlow['prefix']): CardFlow => ({
    cardInstanceId: 'c',
    definitionId: 'CAVALRY_CHARGE',
    modes: ['EXCLUSIVE'],
    prefix,
  });
  const pos = { C1: { x: 3, y: 2 }, I1: { x: 2, y: 3 }, I2: { x: 4, y: 3 } } as Record<
    string,
    { x: number; y: number }
  >;
  const at = (id: string) => pos[id];

  it('unit → cell: the cell; unit only: its own cell; second unit: that unit', () => {
    expect(actingPosition(flow([{ kind: 'UNIT', unitId: 'C1' }]), at)).toEqual({ x: 3, y: 2 });
    expect(
      actingPosition(
        flow([
          { kind: 'UNIT', unitId: 'C1' },
          { kind: 'CELL', position: { x: 3, y: 4 } },
        ]),
        at,
      ),
    ).toEqual({ x: 3, y: 4 });
    expect(
      actingPosition(
        flow([
          { kind: 'UNIT', unitId: 'I1' },
          { kind: 'CELL', position: { x: 2, y: 4 } },
          { kind: 'UNIT', unitId: 'I2' },
        ]),
        at,
      ),
    ).toEqual({ x: 4, y: 3 });
    expect(actingPosition(flow([]), at)).toBeNull();
  });

  it('seat 0 and seat 1 see the same aim direction (180° rotation)', () => {
    const size = { width: 7, height: 7 };
    const from = { x: 3, y: 4 };
    const to = { x: 2, y: 4 };
    const d = (v: 0 | 1) => {
      const a = toScreen(from, v, size);
      const b = toScreen(to, v, size);
      return { dc: b.col - a.col, dr: b.row - a.row };
    };
    expect(d(1).dc).toBe(-d(0).dc || 0);
    expect(d(1).dr).toBe(-d(0).dr || 0);
    expect(Math.abs(d(0).dc) + Math.abs(d(0).dr)).toBe(1);
  });

  it('the official unit position is not changed by the declaration', () => {
    const t = ui(scenario('cards-tactic'));
    const before = JSON.stringify(t.view().units);
    t.ctrl.getNextCardChoices(
      0,
      t.view().own?.hand.find((c) => c.definitionId === 'CAVALRY_CHARGE')?.id ?? '',
      'EXCLUSIVE',
      [
        { kind: 'UNIT', unitId: 'C1' },
        { kind: 'CELL', position: { x: 3, y: 4 } },
      ],
    );
    expect(JSON.stringify(t.view().units)).toBe(before);
  });
});

describe('F05 mode equivalence needs successful previews', () => {
  it('two failed previews are never "the same effect"', () => {
    const t = ui(scenario('cards-move'));
    const legal = t.ctrl.getLegalActions(0);
    const march = t.view().own?.hand.find((c) => c.definitionId === 'MARCH');
    if (march === undefined) throw new Error('march');
    const f0 = startCard(legal, march.id, 'MARCH');
    if (f0 === null) throw new Error('flow');
    const prefix: CardFlow['prefix'] = [
      { kind: 'UNIT', unitId: 'I1' },
      { kind: 'CELL', position: { x: 1, y: 3 } },
    ];
    const f: CardFlow = { ...f0, prefix };
    const real = {
      next: (m: 'EXCLUSIVE' | 'GENERIC', p: CardFlow['prefix']) =>
        t.ctrl.getNextCardChoices(0, march.id, m, p),
      preview: (a: PlayCardAction) => t.ctrl.previewAction(0, a),
    };
    expect(finish(f, real, legal).kind).toBe('SUBMIT'); // real previews: identical effect
    const broken = { ...real, preview: () => ({ ok: false as const, code: 'UNAVAILABLE' }) };
    const o = finish(f, broken, legal);
    expect(o.kind).toBe('CHOOSE_MODE');
  });
});
