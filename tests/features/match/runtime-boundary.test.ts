/**
 * Phase 3A.1 F03 (player-facing privacy), F07 (immutability) and §11 contract checks
 * (per-seat client ids, cross-match staleness, re-entrant notification).
 */
import { describe, expect, it } from 'vitest';
import type { Seat } from '../../../src/game/domain/unit';
import type { ViewerKey } from '../../../src/features/match/runtime/runtime-types';
import {
  activeSeat,
  allKeys,
  deploy,
  expectOk,
  hotSeatBattle,
  isBattle,
  ManualAiRunner,
  SEEDS,
  setup,
} from './runtime-helpers';

/** PLAYER_VS_AI with the AI on `aiSeat`, taken into battle; the AI acts instantly. */
function vsAi(aiSeat: Seat, preset = 'BALANCED') {
  const t = setup({ dev: true });
  t.ctrl.startMatch({
    seeds: SEEDS,
    ai: { seat: aiSeat, profileId: 'BASELINE_1D1B' },
    turnTime: { kind: 'UNLIMITED' },
  });
  t.time.flush();
  const human: Seat = aiSeat === 0 ? 1 : 0;
  deploy(t.ctrl, human, preset);
  t.time.advance(3_000);
  t.time.flush();
  return { ...t, human, aiSeat };
}

/**
 * Full-match integration tests play a whole fixed-seed game (bounded by a 400-step cap and
 * must still end): ~1–2 s normally, ~3–4× slower under CI coverage instrumentation
 * (Phase 3A.1: CI timed out at the 5 s default while the game was still progressing).
 * Only these tests get a longer limit; unit tests keep the default.
 */
const FULL_MATCH = { timeout: 30_000 };

describe('F03 — private projections only for local human seats', () => {
  for (const aiSeat of [0, 1] as const) {
    it(`AI on seat ${aiSeat}: getSnapshot / getEvents of the AI seat give the public view only`, () => {
      const t = vsAi(aiSeat);
      const s = t.ctrl.getSnapshot(aiSeat);
      expect(s.viewer).toBe('SPECTATOR');
      if (!isBattle(s.view)) throw new Error('battle');
      expect(s.view.own).toBeNull(); // no AI hand
      expect(s.view.viewer).toBe('SPECTATOR');
      expect(t.ctrl.getSnapshot(aiSeat)).toBe(t.ctrl.getSnapshot('SPECTATOR'));
      const aiEvents = t.ctrl.getEvents(aiSeat);
      expect(aiEvents).toEqual(t.ctrl.getEvents('SPECTATOR'));
      // no private draw of ANY seat in the public stream
      expect(aiEvents.some((e) => e.event.type === 'CARDS_DRAWN')).toBe(false);
      // the human seat still gets its own private view
      const h = t.ctrl.getSnapshot(t.human);
      expect(h.viewer).toBe(t.human);
      expect(isBattle(h.view) && h.view.own?.seat).toBe(t.human);
    });
  }

  it('invalid viewers never default to seat 0', () => {
    const t = vsAi(1);
    for (const bad of [2, -1, 'x', null, undefined, 0.5, '0']) {
      const s = t.ctrl.getSnapshot(bad as unknown as ViewerKey);
      expect(s.viewer, String(bad)).toBe('SPECTATOR');
      expect(isBattle(s.view) && s.view.own).toBeNull();
      expect(t.ctrl.getEvents(bad as unknown as ViewerKey)).toEqual(t.ctrl.getEvents('SPECTATOR'));
    }
  });

  it('secret deployment: AI-seat queries, revision and notifications reveal nothing', () => {
    const humanSide = (preset: string) => {
      const ai = new ManualAiRunner();
      const t = setup({ aiRunner: ai });
      t.ctrl.startMatch({ seeds: SEEDS });
      let notified = 0;
      t.ctrl.subscribe(() => (notified += 1), 0);
      const rev0 = t.ctrl.getSnapshot(0).revision;
      ai.respond(0, { type: 'APPLY_FORMATION_PRESET', seat: 1, presetId: preset });
      // a hidden edit: nothing the human (or a spectator) can see changed
      expect(t.ctrl.getSnapshot(0).revision).toBe(rev0);
      expect(notified).toBe(0);
      ai.respond(1, { type: 'LOCK_DEPLOYMENT', seat: 1 }); // the lock flag is public
      expect(notified).toBe(1);
      const snaps = [0, 1, 'SPECTATOR'].map((v) => t.ctrl.getSnapshot(v as ViewerKey));
      // eventStream carries a per-instance id (F10): compare everything else
      return JSON.stringify({ snaps, e: [t.ctrl.getEvents(0), t.ctrl.getEvents(1)] }).replace(
        /"r[^":]*:g/g,
        '"g',
      );
    };
    const a = humanSide('CAVALRY_RUSH');
    expect(humanSide('DEFENSIVE')).toBe(a);
    expect(humanSide('ARCHER_PRESSURE')).toBe(a);
    expect(a).not.toContain('"units":[{'); // no deployed unit of anyone is visible yet
  });

  it(
    "the AI's private draws (incl. tactical conversion) never reach the human or AI-seat streams",
    FULL_MATCH,
    () => {
      const t = vsAi(1);
      for (let i = 0; i < 300 && t.ctrl.getSnapshot(0).status === 'RUNNING'; i += 1) {
        const legal = t.ctrl.getLegalActions(0);
        const conv = legal.find((a) => a.type === 'TACTICAL_CONVERSION');
        const a =
          conv ??
          legal.find((x) => x.type === 'SELECT_DISCARDS') ??
          legal.find((x) => x.type === 'END_TURN');
        if (a !== undefined) t.ctrl.submitAction(0, a);
        t.time.flush();
      }
      const publicEvents = t.ctrl.getEvents('SPECTATOR');
      const conversions = publicEvents.filter((e) => e.event.type === 'TACTICAL_CONVERTED');
      expect(conversions.length).toBeGreaterThan(0);
      for (const stream of [t.ctrl.getEvents(0), t.ctrl.getEvents(1)]) {
        for (const e of stream) {
          if (e.event.type === 'CARDS_DRAWN') expect(e.event.seat).toBe(0); // own draws only
          if (e.event.type === 'TACTICAL_CONVERTED' && e.event.seat === 1)
            expect(e.event.sourceCardInstanceId).toBeNull();
        }
      }
      expect(allKeys(t.ctrl.getDevDiagnostics()).has('view')).toBe(false);
    },
  );

  it('HOT_SEAT: both seats are local humans, each gets its own private view', () => {
    const t = hotSeatBattle();
    const v0 = t.ctrl.getSnapshot(0);
    const v1 = t.ctrl.getSnapshot(1);
    expect([v0.viewer, v1.viewer]).toEqual([0, 1]);
    expect(isBattle(v0.view) && v0.view.own?.seat).toBe(0);
    expect(isBattle(v1.view) && v1.view.own?.seat).toBe(1);
  });
});

describe('F07 — snapshots and events are deeply immutable', () => {
  it('external mutation throws and never reaches the controller; reference stability holds', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const s = t.ctrl.getSnapshot(seat);
    const before = JSON.stringify(s);
    expect(() => {
      (s.humanSeats as Seat[]).push(1);
    }).toThrow(TypeError);
    expect(() => {
      if (isBattle(s.view)) (s.view.units[0] as { hp: number }).hp = 99;
    }).toThrow(TypeError);
    expect(() => {
      if (isBattle(s.view)) (s.view.own?.hand as unknown[]).length = 0;
    }).toThrow(TypeError);
    expect(() => {
      (s.settings as { rulesetId: string }).rulesetId = 'v1.3';
    }).toThrow(TypeError);
    const ev = t.ctrl.getEvents(seat);
    expect(() => {
      (ev[0] as { seq: number }).seq = 999;
    }).toThrow(TypeError);
    expect(() => {
      (ev[0]?.event as { type: string }).type = 'X';
    }).toThrow(TypeError);
    expect(JSON.stringify(t.ctrl.getSnapshot(seat))).toBe(before);
    expect(t.ctrl.getSnapshot(seat)).toBe(s); // same object until a change
    const mv = t.ctrl.getLegalActions(seat).find((a) => a.type === 'BASIC_MOVE');
    if (mv === undefined) throw new Error('fixture');
    const r = t.ctrl.submitAction(seat, mv);
    if (r.status !== 'ACCEPTED') throw new Error('accept');
    expect(Object.isFrozen(r.events[0]?.event)).toBe(true);
    expect(t.ctrl.getSnapshot(seat)).not.toBe(s);
  });
});

describe('§11 contract checks', () => {
  it('clientActionId duplicates are per seat (hot-seat players may reuse an id)', () => {
    const t = setup();
    t.ctrl.startMatch({ mode: 'HOT_SEAT', seeds: SEEDS });
    const p = (seat: Seat) => ({ type: 'APPLY_FORMATION_PRESET', seat, presetId: 'BALANCED' });
    expectOk(t.ctrl.submitAction(0, p(0), { clientActionId: 'a1' }));
    expectOk(t.ctrl.submitAction(1, p(1), { clientActionId: 'a1' }));
    expect(t.ctrl.submitAction(1, p(1), { clientActionId: 'a1' })).toMatchObject({
      status: 'STALE',
      reason: 'DUPLICATE',
    });
  });

  it('an action built in an earlier match is STALE after reset', () => {
    const t = setup();
    t.ctrl.startMatch({ mode: 'HOT_SEAT', seeds: SEEDS });
    const vv = t.ctrl.getSnapshot(0).viewVersion;
    t.ctrl.resetMatch();
    const r = t.ctrl.submitAction(
      0,
      { type: 'APPLY_FORMATION_PRESET', seat: 0, presetId: 'BALANCED' },
      { expectedViewVersion: vv },
    );
    expect(r).toMatchObject({ status: 'STALE', reason: 'VIEW_VERSION' });
    expect(t.ctrl.getSnapshot(0).eventStream).not.toBe('g1:0');
  });

  it('re-entrant change: every subscriber ends on the latest snapshot', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const seen: Record<string, unknown> = {};
    let submitted = false;
    t.ctrl.subscribe(() => {
      seen['a'] = t.ctrl.getSnapshot(seat);
      if (!submitted) {
        submitted = true;
        expectOk(t.ctrl.submitAction(seat, { type: 'END_TURN', seat }));
      }
    }, seat);
    t.ctrl.subscribe(() => {
      seen['b'] = t.ctrl.getSnapshot(seat);
    }, seat);
    const mv = t.ctrl.getLegalActions(seat).find((a) => a.type === 'BASIC_MOVE');
    if (mv === undefined) throw new Error('fixture');
    expectOk(t.ctrl.submitAction(seat, mv));
    const latest = t.ctrl.getSnapshot(seat);
    expect(seen['a']).toBe(latest);
    expect(seen['b']).toBe(latest); // notified again after the nested END_TURN
    expect(activeSeat(t.ctrl)).not.toBe(seat);
  });
});
