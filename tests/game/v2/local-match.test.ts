import { expect, it, vi } from 'vitest';
import { LocalV2Match, fill } from '../../../src/features/match/runtime/v2-match';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import { DEFAULT_TURN_TIME, UNLIMITED } from '../../../src/features/match/runtime/match-settings';
import { planCard, eventNotes } from '../../../src/features/match/ui/model/v2-play';
import {
  createBattleV2,
  decideV2,
  projectPlayerStateV2,
  type GameStateV2,
  type PlayerViewV2,
  type CardIdV2,
} from '../../../src/game/v2';
import { must, arrange, withAP, standardSetup, R } from './helpers';

function session(hot = true, unlimited = false) {
  const clock = new ManualTimeSource();
  const game = new LocalV2Match({
    clock,
    mode: hot ? 'HOT_SEAT' : 'PLAYER_VS_AI',
    limit: unlimited ? UNLIMITED : DEFAULT_TURN_TIME,
    matchId: 'local',
    seed: 67,
  });
  const snap = () => game.snapshot();
  const rev = () => snap().revision;
  const view = () => must(snap().view);
  const enter = () => {
    expect(game.lock(rev())).toBe(true);
    if (hot) {
      expect(game.confirm(rev())).toBe(true);
      expect(game.lock(rev())).toBe(true);
    }
    expect(view().hand).toEqual([]);
    clock.advance(3000);
    expect(game.tick()).toBe(true);
    if (hot) {
      expect(snap().view).toBeNull();
      expect(game.confirm(rev())).toBe(true);
    }
    expect(snap().seat).toBe(0);
  };
  return { game, clock, snap, rev, view, enter };
}
const card = (v: PlayerViewV2, id: CardIdV2) => must(v.hand.find((c) => c.definitionId === id));

it('rejects stale or illegal edits, auto-fills and waits behind a private deployment curtain', () => {
  const { game, clock, rev, snap } = session();
  expect(game.edit(0, [{ type: 'KING', position: { x: 3, y: 6 } }])).toBe(false);
  expect(game.edit(0, [])).toBe(true);
  expect(game.edit(0, fill(0, []))).toBe(false);
  expect(game.lock(rev())).toBe(false);
  clock.advance(60000);
  expect(game.tick()).toBe(true);
  expect(snap()).toMatchObject({ covered: true, seat: 1, placed: [], events: [], view: null });
  expect(game.remaining()).toBeNull();
  expect(game.lock(rev())).toBe(false);
  expect(game.confirm(rev())).toBe(true);
  expect(game.remaining()).toBe(60);
  expect(game.lock(rev())).toBe(true);
  expect(snap().stage).toBe('REVEAL');
});

it('keeps the original deadline through scout and masks both choices and cards on timeout', () => {
  const { game, clock, enter, view, rev, snap } = session();
  enter();
  clock.advance(40000);
  const play = must(planCard(view(), card(view(), 'SCOUT'), [])?.action);
  expect(game.submit(rev(), play)).toBe(true);
  expect(game.remaining()).toBe(5);
  expect(view().pendingChoice?.options.length).toBeGreaterThan(0);
  expect(eventNotes(snap().events).join()).toContain('查看');
  expect(game.submit(rev(), play)).toBe(false);
  clock.advance(5000);
  expect(
    game.submit(rev(), { type: 'END_TURN', seat: 0, expectedStateVersion: view().stateVersion }),
  ).toBe(false);
  expect(snap()).toMatchObject({ seat: 1, covered: true, view: null, events: [], before: [] });
  expect(game.confirm(rev())).toBe(true);
  expect(view().pendingChoice).toBeNull();
  expect(view().viewer).toBe(1);
});

it('commits only selectable scout choices and returns a spectator result', () => {
  const { game, enter, view, rev, snap } = session(false, true);
  enter();
  expect(game.remaining()).toBeNull();
  expect(game.submit(rev(), must(planCard(view(), card(view(), 'SCOUT'), [])?.action))).toBe(true);
  const c = must(view().pendingChoice);
  const a = {
    type: 'CHOOSE_CARD',
    seat: 0,
    expectedStateVersion: view().stateVersion,
    choiceId: c.choiceId,
  } as const;
  expect(game.submit(rev(), { ...a, cardInstanceId: 'foreign' })).toBe(false);
  const id = must(c.selectable[0]);
  expect(game.submit(rev(), { ...a, cardInstanceId: id })).toBe(true);
  expect(view().hand.map((x) => x.id)).toContain(id);
  expect(
    game.submit(rev(), { type: 'SURRENDER', seat: 0, expectedStateVersion: view().stateVersion }),
  ).toBe(true);
  expect(snap().stage).toBe('FINISHED');
  expect(view().hand).toEqual([]);
});

it('cancels stale AI work and refreshes even when the deadline arrives before dispatch', async () => {
  const { game, enter, clock, rev, view, snap } = session(false);
  enter();
  expect(
    game.submit(rev(), { type: 'END_TURN', seat: 0, expectedStateVersion: view().stateVersion }),
  ).toBe(true);
  const refresh = vi.fn(),
    cancel = vi.fn();
  const run = (s: GameStateV2) => ({
    cancel,
    result: Promise.resolve({
      matchId: s.matchId,
      stateVersion: s.stateVersion,
      decision: decideV2(projectPlayerStateV2(s, 1)),
      outcome: 'WORKER' as const,
    }),
  });
  const start = rev();
  must(game.startAI(start, run, refresh))();
  await Promise.resolve();
  expect(cancel).toHaveBeenCalledOnce();
  expect(refresh).not.toHaveBeenCalled();
  expect(rev()).toBe(start);
  game.startAI(start, run, refresh);
  await Promise.resolve();
  expect(rev()).toBe(start + 1);
  expect(refresh).toHaveBeenCalledOnce();
  if (snap().ai) {
    clock.advance(45000);
    game.startAI(rev(), run, refresh);
    expect(refresh).toHaveBeenCalledTimes(2);
    expect(snap().ai).toBe(false);
  }
});

it('builds legal movement, discard choices and disaster previews from player information alone', () => {
  const r = createBattleV2(R, standardSetup(), {
    deck: {
      id: 'UI_TEST',
      cards: { MOBILIZE: 1, HEAVENLY_FIRE: 1, EARTHQUAKE: 1, REGROUP: 1, ATTACK: 26 },
    },
  });
  if (!r.ok) throw new Error(r.error.message);
  const v = projectPlayerStateV2(
    arrange(withAP(r.state, 0, 10), 0, {
      hand: ['HEAVENLY_FIRE', 'EARTHQUAKE', 'REGROUP', 'MOBILIZE', 'ATTACK'],
    }),
    0,
  );
  const move = card(v, 'MOBILIZE');
  const pick = must(planCard(v, move, [])?.cells.values().next().value);
  const dest = must(planCard(v, move, [pick])?.cells.values().next().value);
  expect(planCard(v, move, [pick, dest])?.preview?.ok).toBe(true);
  const quake = card(v, 'EARTHQUAKE');
  const line = must(planCard(v, quake, [])?.lines[0]);
  expect(planCard(v, quake, [line])?.area).toHaveLength(7);
  const fire = card(v, 'HEAVENLY_FIRE');
  const center = must(planCard(v, fire, [])?.cells.values().next().value);
  expect(planCard(v, fire, [center])?.area.length).toBeGreaterThanOrEqual(3);
  const regroup = card(v, 'REGROUP');
  expect(planCard(v, regroup, [])?.hands).toEqual(
    new Set(v.hand.filter((c) => c !== regroup).map((c) => c.id)),
  );
});
