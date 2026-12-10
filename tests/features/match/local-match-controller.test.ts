/**
 * Phase 3A: LocalMatchController — lifecycle, PlayerView isolation, submission results,
 * timers (45 s default / 30 / 60 / 90 / 不限時, DISCARD sharing, exactly-once timeout,
 * turn switch, reset, end, Strict-Mode style re-creation, background tabs), AI host
 * (stale results ignored), event projection and disposal.
 */
import { describe, expect, it } from 'vitest';
import type { MatchAction } from '../../../src/game/domain/action';
import type { Seat } from '../../../src/game/domain/unit';
import { V1_3, V1_4_PLAYTEST } from '../../../src/game/config';
import { decide } from '../../../src/features/match/runtime/ai-runner';
import { LocalMatchController } from '../../../src/features/match/runtime/local-match-controller';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  activeSeat,
  allKeys,
  counterEntropy,
  deploy,
  expectOk,
  firstOf,
  hotSeatBattle,
  isBattle,
  ManualAiRunner,
  SEEDS,
  setup,
} from './runtime-helpers';

const PRIVATE_KEYS = [
  'seed',
  'rngState',
  'deck',
  'deckOrder',
  'matchSeed',
  'aiSeed',
  'randomState',
];

/** PLAYER_VS_AI (human seat 0) taken into battle; AI decides instantly on the manual clock. */
function vsAiBattle(turnTime?: unknown, rulesetId = 'v1.4-playtest') {
  const t = setup();
  const r = t.ctrl.startMatch({
    mode: 'PLAYER_VS_AI',
    rulesetId,
    seeds: SEEDS,
    ...(turnTime === undefined ? {} : { turnTime }),
  });
  if (!r.ok) throw new Error(r.issues.join('; '));
  t.time.flush(); // AI deploys + locks
  deploy(t.ctrl, 0);
  t.time.advance(3_000); // reveal (3 s) → battle
  t.time.flush(); // AI turn if it moves first
  return t;
}

/**
 * Full-match integration tests play a whole fixed-seed game (bounded by a 400-step cap and
 * must still end): ~1–2 s normally, ~3–4× slower under CI coverage instrumentation
 * (Phase 3A.1: CI timed out at the 5 s default while the game was still progressing).
 * Only these tests get a longer limit; unit tests keep the default.
 */
const FULL_MATCH = { timeout: 30_000 };

describe('lifecycle and match creation', () => {
  it('starts in secret deployment with a 60 s deadline; reveal lasts 3 s; then battle', () => {
    const { time, ctrl } = setup();
    expect(ctrl.getSnapshot(0).status).toBe('IDLE');
    expect(ctrl.startMatch({ seeds: SEEDS })).toEqual({ ok: true });
    const s = ctrl.getSnapshot(0);
    expect(s.status).toBe('RUNNING');
    expect(s.view?.phase).toBe('DEPLOYMENT');
    expect(s.view?.rulesetVersion).toBe('v1.4-playtest');
    expect(s.timer).toMatchObject({ kind: 'DEPLOYMENT', durationMs: 60_000 });
    expect(s.humanSeats).toEqual([0]);
    expect(s.settings?.turnTime).toEqual({ kind: 'SECONDS', seconds: 45 });
    time.flush(); // AI seat locks
    expect(ctrl.getSnapshot(0).view).toMatchObject({ phase: 'DEPLOYMENT', locked: [false, true] });
    deploy(ctrl, 0);
    expect(ctrl.getSnapshot(0).view?.phase).toBe('REVEAL');
    expect(ctrl.getSnapshot(0).timer).toMatchObject({ kind: 'REVEAL', durationMs: 3_000 });
    expect(ctrl.getSnapshot(0).awaiting).toEqual({ kind: 'SYSTEM' });
    time.advance(2_999);
    expect(ctrl.getSnapshot(0).view?.phase).toBe('REVEAL');
    time.advance(1);
    expect(ctrl.getSnapshot(0).view?.phase).toBe('BATTLE');
  });

  it('refuses invalid settings and leaves the runtime untouched', () => {
    const { ctrl } = setup();
    const r = ctrl.startMatch({ turnTime: { kind: 'SECONDS', seconds: 0 } });
    expect(r.ok).toBe(false);
    expect(ctrl.getSnapshot(0).status).toBe('IDLE');
    expect(ctrl.resetMatch().ok).toBe(false);
  });

  it('every engine module of the match uses the selected ruleset (v1.3 → 1 cell, v1.4 → 2 cells)', () => {
    for (const [id, rules, reach] of [
      ['v1.3', V1_3, 1],
      ['v1.4-playtest', V1_4_PLAYTEST, 2],
    ] as const) {
      const { ctrl, time } = setup();
      ctrl.startMatch({ mode: 'HOT_SEAT', rulesetId: id, seeds: SEEDS });
      expect(ctrl.getSnapshot(0).view?.rulesetVersion).toBe(rules.version);
      deploy(ctrl, 0, 'CAVALRY_RUSH');
      deploy(ctrl, 1, 'DEFENSIVE');
      time.advance(3_000);
      const seat = activeSeat(ctrl);
      const legal = ctrl.getLegalActions(seat);
      const v = ctrl.getSnapshot(seat).view;
      if (!isBattle(v)) throw new Error('battle');
      const far = legal.filter((a) => {
        if (a.type !== 'BASIC_MOVE') return false;
        const u = v.units.find((x) => x.id === a.unitId);
        return (
          u?.type === 'CAVALRY' &&
          Math.abs(u.position.x - a.destination.x) + Math.abs(u.position.y - a.destination.y) === 2
        );
      });
      expect(far.length > 0, id).toBe(reach === 2);
    }
  });

  it(
    'a full PLAYER_VS_AI match runs to a result (human ends turns, AI plays BASELINE_1D1B)',
    FULL_MATCH,
    () => {
      const { time, ctrl } = vsAiBattle({ kind: 'UNLIMITED' });
      for (let i = 0; i < 400 && ctrl.getSnapshot(0).status === 'RUNNING'; i += 1) {
        const legal = ctrl.getLegalActions(0);
        const discard = legal.find((a) => a.type === 'SELECT_DISCARDS');
        const end = legal.find((a) => a.type === 'END_TURN');
        if (discard !== undefined) expectOk(ctrl.submitAction(0, discard));
        else if (end !== undefined) expectOk(ctrl.submitAction(0, end));
        time.flush();
      }
      const s = ctrl.getSnapshot(0);
      expect(s.status).toBe('FINISHED');
      expect(isBattle(s.view) && s.view.result).not.toBeNull();
      expect(s.timer).toBeNull();
      expect(s.awaiting).toEqual({ kind: 'NONE' });
      expect(time.pending).toBe(0);
      expect(ctrl.getEvents(0).at(-1)?.event.type).toBe('GAME_FINISHED');
    },
  );
});

describe('PlayerView boundary', () => {
  it('secret deployment: the human snapshot / events / legal actions hold nothing about the AI army', () => {
    const { time, ctrl } = setup();
    ctrl.startMatch({ seeds: SEEDS });
    time.flush(); // AI applies a preset and locks
    const s = ctrl.getSnapshot(0);
    if (s.view?.phase !== 'DEPLOYMENT') throw new Error('deployment');
    expect(s.view.own?.seat).toBe(0);
    expect(s.view.own?.units).toEqual([]);
    expect(s.view.locked).toEqual([false, true]); // the only public fact
    expect(JSON.stringify(s)).not.toContain(String(SEEDS.match));
    expect(ctrl.getLegalActions(1)).toEqual([]); // the AI seat is not queryable
    expect(ctrl.getEvents(0).map((e) => e.event.type)).not.toContain('FORMATION_PRESET_APPLIED');
    // the opponent's lock does not change our view version (no activity leak)
    const vv = s.viewVersion;
    expect(vv).toBe('g1:D:0:0');
  });

  it('secret deployment: two different AI armies give the human an IDENTICAL view and log', () => {
    const humanSide = (preset: string) => {
      const ai = new ManualAiRunner();
      const t = setup({ aiRunner: ai });
      t.ctrl.startMatch({ seeds: SEEDS });
      const r0 = ai.requests[0];
      if (r0 === undefined) throw new Error('request');
      r0.done({
        requestId: r0.req.requestId,
        ok: true,
        action: { type: 'APPLY_FORMATION_PRESET', seat: 1, presetId: preset as 'DEFENSIVE' },
        nextRandomState: r0.req.randomState,
      });
      const r1 = ai.requests[1];
      if (r1 === undefined) throw new Error('request');
      r1.done({
        requestId: r1.req.requestId,
        ok: true,
        action: { type: 'LOCK_DEPLOYMENT', seat: 1 },
        nextRandomState: r1.req.randomState,
      });
      const s = t.ctrl.getSnapshot(0);
      return JSON.stringify({ view: s.view, vv: s.viewVersion, events: t.ctrl.getEvents(0) });
    };
    const a = humanSide('CAVALRY_RUSH');
    expect(a).toContain('"locked":[false,true]');
    expect(humanSide('DEFENSIVE')).toBe(a);
    expect(humanSide('ARCHER_PRESSURE')).toBe(a);
  });

  it('battle: own hand only, opponent hand / deck order / seeds / RNG never in snapshots or events', () => {
    const { ctrl } = vsAiBattle();
    const s = ctrl.getSnapshot(0);
    if (!isBattle(s.view)) throw new Error('battle');
    expect(s.view.own?.seat).toBe(0);
    expect(s.view.seats[1]).not.toHaveProperty('hand');
    const keys = allKeys({ s, e: ctrl.getEvents(0) });
    for (const k of PRIVATE_KEYS) expect(keys.has(k), k).toBe(false);
    const text = JSON.stringify({ s, e: ctrl.getEvents(0) });
    expect(text).not.toContain(String(SEEDS.match));
    // opponent draws are counts only
    const drawn = ctrl.getEvents(0).filter((e) => e.event.type === 'CARDS_DRAWN');
    expect(drawn.every((e) => e.event.type === 'CARDS_DRAWN' && e.event.seat === 0)).toBe(true);
  });

  it('getSnapshot returns the same object until something changes (useSyncExternalStore-safe)', () => {
    const { ctrl } = vsAiBattle();
    const a = ctrl.getSnapshot(0);
    expect(ctrl.getSnapshot(0)).toBe(a);
    expect(Object.isFrozen(a)).toBe(true);
  });
});

describe('submitAction results', () => {
  it('ACCEPTED legal action; REJECTED illegal action consumes nothing', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const before = t.ctrl.getSnapshot(seat);
    const bad = t.ctrl.submitAction(seat, {
      type: 'BASIC_MOVE',
      seat,
      unitId: 'nope',
      destination: { x: 3, y: 3 },
    });
    expect(bad.status).toBe('REJECTED');
    expect(t.ctrl.getSnapshot(seat)).toBe(before); // same snapshot: nothing changed
    const move = firstOf(t.ctrl.getLegalActions(seat), 'BASIC_MOVE');
    const ok = t.ctrl.submitAction(seat, move, { expectedViewVersion: before.viewVersion });
    expect(ok.status).toBe('ACCEPTED');
    if (ok.status === 'ACCEPTED') {
      expect(ok.events.map((e) => e.event.type)).toEqual(['AP_SPENT', 'UNIT_MOVED']);
      expect(ok.viewVersion).not.toBe(before.viewVersion);
    }
  });

  it('STALE: an outdated view version or a duplicate client id applies nothing', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const vv = t.ctrl.getSnapshot(seat).viewVersion;
    const [a, b] = t.ctrl.getLegalActions(seat).filter((x) => x.type === 'BASIC_MOVE');
    if (a === undefined || b === undefined) throw new Error('fixture');
    expectOk(t.ctrl.submitAction(seat, a, { expectedViewVersion: vv, clientActionId: 'c1' }));
    const after = t.ctrl.getSnapshot(seat);
    expect(t.ctrl.submitAction(seat, b, { expectedViewVersion: vv })).toEqual({
      status: 'STALE',
      reason: 'VIEW_VERSION',
      currentViewVersion: after.viewVersion,
    });
    expect(t.ctrl.submitAction(seat, a, { clientActionId: 'c1' })).toMatchObject({
      status: 'STALE',
      reason: 'DUPLICATE',
    });
    expect(t.ctrl.getSnapshot(seat)).toBe(after);
  });

  it('WRONG_SEAT: AI seat, mismatched action.seat, not-your-turn; malformed input REJECTED', () => {
    const { ctrl } = vsAiBattle();
    expect(ctrl.submitAction(1, { type: 'END_TURN', seat: 1 }).status).toBe('WRONG_SEAT');
    expect(ctrl.submitAction(0, { type: 'END_TURN', seat: 1 }).status).toBe('WRONG_SEAT');
    expect(ctrl.submitAction(2 as Seat, { type: 'END_TURN', seat: 2 }).status).toBe('WRONG_SEAT');
    expect(ctrl.submitAction(0, 'END_TURN')).toMatchObject({
      status: 'REJECTED',
      code: 'MALFORMED_SUBMISSION',
    });
    const hs = hotSeatBattle();
    const idle = activeSeat(hs.ctrl) === 0 ? 1 : 0;
    expect(hs.ctrl.submitAction(idle, { type: 'END_TURN', seat: idle }).status).toBe('WRONG_SEAT');
  });

  it('getNextCardChoices answers from the engine for the active human seat only', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const v = t.ctrl.getSnapshot(seat).view;
    if (!isBattle(v) || v.own === null) throw new Error('battle');
    const card = v.own.hand[0];
    if (card === undefined) throw new Error('hand');
    const r = t.ctrl.getNextCardChoices(seat, card.id, 'GENERIC');
    expect(Array.isArray(r.choices)).toBe(true);
    const other: Seat = seat === 0 ? 1 : 0;
    expect(t.ctrl.getNextCardChoices(other, card.id, 'GENERIC')).toEqual({
      choices: [],
      canFinish: false,
    });
  });
});

describe('turn timer', () => {
  it('45 s by default; 30 / 60 / 90 as chosen; a new turn starts a new deadline', () => {
    for (const [tt, ms] of [
      [undefined, 45_000],
      [{ kind: 'SECONDS', seconds: 30 }, 30_000],
      [{ kind: 'SECONDS', seconds: 60 }, 60_000],
      [{ kind: 'SECONDS', seconds: 90 }, 90_000],
    ] as const) {
      const t = hotSeatBattle(tt);
      const seat = activeSeat(t.ctrl);
      const timer = t.ctrl.getSnapshot(seat).timer;
      expect(timer).toMatchObject({ kind: 'TURN', durationMs: ms, deadlineAt: t.time.now() + ms });
      t.time.advance(5_000);
      expectOk(t.ctrl.submitAction(seat, { type: 'END_TURN', seat }));
      const next = t.ctrl.getSnapshot(seat).timer;
      expect(next).toMatchObject({ startedAt: t.time.now(), durationMs: ms });
    }
  });

  it('AP 0 does not end the turn', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    let guard = 0;
    for (;;) {
      const mv = t.ctrl.getLegalActions(seat).find((a) => a.type === 'BASIC_MOVE');
      const v = t.ctrl.getSnapshot(seat).view;
      if (mv === undefined || !isBattle(v) || v.turn.actionPoints === 0 || guard++ > 5) break;
      expectOk(t.ctrl.submitAction(seat, mv));
    }
    const v = t.ctrl.getSnapshot(seat).view;
    expect(isBattle(v) && v.turn.actionPoints).toBe(0);
    expect(isBattle(v) && v.turn.activeSeat).toBe(seat);
    t.time.advance(10_000);
    expect(activeSeat(t.ctrl)).toBe(seat);
  });

  it('timeout fires once, is a formal TURN_TIMED_OUT, and the next turn gets a fresh deadline', () => {
    const t = hotSeatBattle({ kind: 'SECONDS', seconds: 30 });
    const seat = activeSeat(t.ctrl);
    t.time.advance(29_999);
    expect(activeSeat(t.ctrl)).toBe(seat);
    t.time.advance(1);
    expect(activeSeat(t.ctrl)).not.toBe(seat);
    const timedOut = t.ctrl.getEvents(0).filter((e) => e.event.type === 'TURN_TIMED_OUT');
    expect(timedOut).toHaveLength(1);
    t.ctrl.poll();
    t.ctrl.poll();
    expect(t.ctrl.getEvents(0).filter((e) => e.event.type === 'TURN_TIMED_OUT')).toHaveLength(1);
    expect(t.ctrl.getSnapshot(0).timer).toMatchObject({
      startedAt: t.time.now(),
      durationMs: 30_000,
    });
  });

  it('DISCARD shares the ACTION deadline of the same turn', () => {
    const t = hotSeatBattle();
    let found = false;
    for (let i = 0; i < 12 && !found; i += 1) {
      const seat = activeSeat(t.ctrl);
      const deadline = t.ctrl.getSnapshot(seat).timer?.deadlineAt;
      t.time.advance(1_000);
      expectOk(t.ctrl.submitAction(seat, { type: 'END_TURN', seat }));
      const v = t.ctrl.getSnapshot(seat).view;
      if (isBattle(v) && v.turn.phase === 'DISCARD') {
        found = true;
        expect(t.ctrl.getSnapshot(seat).timer?.deadlineAt).toBe(deadline);
        // the shared deadline passes during DISCARD: formal timeout handles the discard
        t.time.set(deadline ?? 0);
        expect(activeSeat(t.ctrl)).not.toBe(seat);
      }
    }
    expect(found).toBe(true);
  });

  it('不限時: no turn deadline, no TIMEOUT, no AFK — reveal / deployment deadlines still apply', () => {
    const t = setup();
    t.ctrl.startMatch({ mode: 'HOT_SEAT', turnTime: { kind: 'UNLIMITED' }, seeds: SEEDS });
    expect(t.ctrl.getSnapshot(0).timer).toMatchObject({ kind: 'DEPLOYMENT', durationMs: 60_000 });
    deploy(t.ctrl, 0);
    deploy(t.ctrl, 1);
    expect(t.ctrl.getSnapshot(0).timer?.kind).toBe('REVEAL');
    t.time.advance(3_000);
    const seat = activeSeat(t.ctrl);
    expect(t.ctrl.getSnapshot(seat).timer).toBeNull();
    expect(t.time.pending).toBe(0);
    t.time.advance(24 * 3_600_000);
    t.ctrl.poll();
    const v = t.ctrl.getSnapshot(seat).view;
    expect(isBattle(v) && v.turn.activeSeat).toBe(seat);
    expect(isBattle(v) && v.seats.map((x) => x.consecutiveAfkTimeouts)).toEqual([0, 0]);
    expect(t.ctrl.getEvents(0).some((e) => e.event.type === 'TURN_TIMED_OUT')).toBe(false);
  });

  it('不限時 keeps the engine draw rules: 60-turn limit still ends the match', () => {
    const t = setup();
    t.ctrl.startMatch({ mode: 'HOT_SEAT', turnTime: { kind: 'UNLIMITED' }, seeds: SEEDS });
    deploy(t.ctrl, 0, 'DEFENSIVE');
    deploy(t.ctrl, 1, 'DEFENSIVE');
    t.time.advance(3_000);
    for (let i = 0; i < 200 && t.ctrl.getSnapshot(0).status === 'RUNNING'; i += 1) {
      const seat = activeSeat(t.ctrl);
      const legal = t.ctrl.getLegalActions(seat);
      const a: MatchAction =
        legal.find((x) => x.type === 'SELECT_DISCARDS') ?? firstOf(legal, 'END_TURN');
      expectOk(t.ctrl.submitAction(seat, a));
    }
    const v = t.ctrl.getSnapshot(0).view;
    expect(isBattle(v) && v.result).toEqual({ kind: 'DRAW', reason: expect.any(String) as string });
  });

  it('background tab: callbacks throttled, the deadline still holds — late action gets TIMEOUT', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    t.time.delayCallbacks = true;
    t.time.advance(50_000); // 45 s passed, callback not delivered
    expect(activeSeat(t.ctrl)).toBe(seat);
    const r = t.ctrl.submitAction(seat, { type: 'END_TURN', seat });
    expect(r).toEqual({ status: 'TIMEOUT', kind: 'TURN' });
    expect(activeSeat(t.ctrl)).not.toBe(seat);
    expect(t.ctrl.getEvents(0).filter((e) => e.event.type === 'TURN_TIMED_OUT')).toHaveLength(1);
    t.time.delayCallbacks = false;
    t.time.flush(); // the late callback is stale now
    expect(t.ctrl.getEvents(0).filter((e) => e.event.type === 'TURN_TIMED_OUT')).toHaveLength(1);
  });

  it('action and timeout at the same instant: the deadline is inclusive → TIMEOUT', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    const dl = t.ctrl.getSnapshot(seat).timer?.deadlineAt ?? 0;
    t.time.delayCallbacks = true;
    t.time.set(dl);
    expect(t.ctrl.submitAction(seat, { type: 'END_TURN', seat }).status).toBe('TIMEOUT');
  });

  it('poll() applies an overdue deadline (visibility change)', () => {
    const t = hotSeatBattle();
    const seat = activeSeat(t.ctrl);
    t.time.delayCallbacks = true;
    t.time.advance(46_000);
    t.ctrl.poll();
    expect(activeSeat(t.ctrl)).not.toBe(seat);
  });

  it('reset: new generation, old deadline and AI request gone, fresh 60 s deployment', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    expect(ai.requests).toHaveLength(1);
    t.time.advance(20_000);
    expect(t.ctrl.resetMatch()).toEqual({ ok: true });
    expect(ai.cancelled).toContain(ai.requests[0]?.req.requestId);
    const s = t.ctrl.getSnapshot(0);
    expect(s.viewVersion.startsWith('g2:')).toBe(true);
    expect(s.timer).toMatchObject({
      kind: 'DEPLOYMENT',
      startedAt: t.time.now(),
      durationMs: 60_000,
    });
    expect(t.time.pending).toBe(1);
  });

  it('React Strict Mode: mount → dispose → mount leaves exactly one live runtime', () => {
    const time = new ManualTimeSource(0);
    const mk = () => new LocalMatchController({ time, entropy: counterEntropy() });
    const a = mk();
    let aCalls = 0;
    a.subscribe(() => (aCalls += 1));
    a.startMatch({ seeds: SEEDS });
    a.dispose(); // first effect cleanup
    const calls = aCalls;
    const b = mk();
    b.startMatch({ seeds: SEEDS });
    expect(time.pending).toBe(2); // b: deployment deadline + its AI request only
    time.advance(70_000);
    expect(aCalls).toBe(calls);
    expect(a.getSnapshot(0).status).toBe('DISPOSED');
    expect(b.getSnapshot(0).view?.phase).not.toBe('DEPLOYMENT');
  });
});

describe('AI host integration', () => {
  it('the AI receives only AgentContext / ruleset id / agent RNG / config', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    const req = ai.requests[0]?.req;
    expect(Object.keys(req ?? {}).sort()).toEqual(
      [
        'config',
        'context',
        'generation',
        'randomState',
        'requestId',
        'rulesetId',
        'viewVersion',
      ].sort(),
    );
    expect(Object.keys(req?.context ?? {}).sort()).toEqual(['legalActions', 'observation', 'seat']);
    expect(req?.rulesetId).toBe('v1.4-playtest');
    expect(JSON.stringify(req)).not.toContain(String(SEEDS.match));
    expect(allKeys(req).has('deployments')).toBe(false); // no MatchState
  });

  it('a result for an old match (reset) or an outdated view is ignored', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai, dev: true });
    t.ctrl.startMatch({ seeds: SEEDS });
    t.ctrl.resetMatch();
    ai.answer(0); // answer of the cancelled first match
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(1);
    expect(t.ctrl.getSnapshot(0).view).toMatchObject({
      phase: 'DEPLOYMENT',
      locked: [false, false],
    });
    // deadline passes while the AI "thinks": auto-complete moves on; its late answer is dropped
    t.time.advance(60_000);
    expect(t.ctrl.getSnapshot(0).view?.phase).toBe('REVEAL');
    ai.answer(1);
    expect(t.ctrl.getDevDiagnostics()?.staleAiResults).toBe(2);
    expect(t.ctrl.getSnapshot(0).view?.phase).toBe('REVEAL');
  });

  it('a current result is applied through the engine and the AI continues its turn', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    ai.answer(0); // e.g. apply preset
    expect(ai.requests.length).toBe(2); // asked again for the new state
    ai.answer(1); // lock
    expect(t.ctrl.getSnapshot(0).view).toMatchObject({ locked: [false, true] });
  });

  it('the inline runner decides like chooseAgentAction (same request → same action)', () => {
    const ai = new ManualAiRunner();
    const t = setup({ aiRunner: ai });
    t.ctrl.startMatch({ seeds: SEEDS });
    const req = ai.requests[0]?.req;
    if (req === undefined) throw new Error('request');
    expect(decide(req)).toEqual(decide(req));
    expect(decide({ ...req, rulesetId: 'v9' })).toMatchObject({
      ok: false,
      reason: 'UNKNOWN_RULESET',
    });
  });
});

describe('events for the animation contract', () => {
  it(
    'battle events carry what V2.1 animation needs (move, attack, damage, turn, finish)',
    FULL_MATCH,
    () => {
      const { time, ctrl } = vsAiBattle({ kind: 'UNLIMITED' });
      for (let i = 0; i < 400 && ctrl.getSnapshot(0).status === 'RUNNING'; i += 1) {
        const legal = ctrl.getLegalActions(0);
        const a =
          legal.find((x) => x.type === 'BASIC_ATTACK') ??
          legal.find((x) => x.type === 'PLAY_CARD') ??
          legal.find((x) => x.type === 'BASIC_MOVE') ??
          legal.find((x) => x.type === 'SELECT_DISCARDS') ??
          legal.find((x) => x.type === 'END_TURN');
        if (a !== undefined) ctrl.submitAction(0, a);
        time.flush();
      }
      const types = new Set(ctrl.getEvents(0).map((e) => e.event.type));
      for (const t of [
        'CARD_PLAYED',
        'UNIT_MOVED',
        'UNIT_ATTACKED',
        'DAMAGE_RESOLVED',
        'UNIT_REMOVED',
        'AP_SPENT',
        'TURN_STARTED',
        'TURN_ENDED',
        'GAME_FINISHED',
      ])
        expect(types.has(t as never), t).toBe(true);
      const seqs = ctrl.getEvents(0).map((e) => e.seq);
      expect(seqs).toEqual(seqs.map((_, i) => i + 1));
      expect(ctrl.getEvents(0, seqs.length - 1)).toHaveLength(1);
    },
  );
});

describe('disposal', () => {
  it('after dispose nothing can change the match; timers and listeners are gone', () => {
    const t = setup({ dev: true });
    t.ctrl.startMatch({ seeds: SEEDS });
    let calls = 0;
    t.ctrl.subscribe(() => (calls += 1));
    t.ctrl.dispose();
    expect(t.time.pending).toBe(0);
    expect(t.ctrl.submitAction(0, { type: 'LOCK_DEPLOYMENT', seat: 0 })).toMatchObject({
      status: 'REJECTED',
      code: 'NOT_RUNNING',
    });
    expect(t.ctrl.startMatch({}).ok).toBe(false);
    expect(t.ctrl.getLegalActions(0)).toEqual([]);
    expect(t.ctrl.getSnapshot(0).status).toBe('DISPOSED');
    expect(t.ctrl.getDevDiagnostics()).toBeNull();
    const after = calls;
    t.time.advance(100_000);
    t.ctrl.poll();
    t.ctrl.dispose();
    expect(calls).toBe(after);
    const unsub = t.ctrl.subscribe(() => undefined);
    expect(() => {
      unsub();
    }).not.toThrow();
  });

  it('dev diagnostics are off unless enabled (they contain the seed)', () => {
    const t = setup();
    t.ctrl.startMatch({ seeds: SEEDS });
    expect(() => t.ctrl.getDevDiagnostics()).toThrow(/disabled/);
    const d = setup({ dev: true });
    d.ctrl.startMatch({ seeds: SEEDS });
    expect(d.ctrl.getDevDiagnostics()).toMatchObject({
      matchSeed: SEEDS.match,
      rulesetVersion: 'v1.4-playtest',
      validationIssues: [],
    });
  });
});
