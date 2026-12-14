import { expect, it } from 'vitest';
import { ManualTimeSource } from '../../../src/features/match/runtime/time-source';
import {
  requestV2Ai,
  type V2AiPort,
  type V2AiRequest,
} from '../../../src/features/match/runtime/v2-ai-runner';
import { decideV2, projectPlayerStateV2, createBattleV2, BEAM_V2 } from '../../../src/game/v2';
import { battle, apply, arrange, play, R, standardSetup, must } from './helpers';
class Port implements V2AiPort {
  onmessage: V2AiPort['onmessage'] = null;
  onerror: V2AiPort['onerror'] = null;
  onmessageerror: V2AiPort['onmessageerror'] = null;
  stopped = 0;
  request: V2AiRequest | null = null;
  postMessage(message: V2AiRequest) {
    this.request = message;
  }
  terminate() {
    this.stopped++;
  }
}
it('posts only a projected request, accepts the current version once and clears the timer', async () => {
  const s = battle(),
    time = new ManualTimeSource(),
    w = new Port();
  const job = requestV2Ai(s, time, () => w, 500);
  expect(w.request).toEqual({ view: projectPlayerStateV2(s, 0), budget: BEAM_V2 });
  const { view, budget } = must(w.request);
  const decision = must(decideV2(view, budget));
  w.onmessage?.({ data: decision });
  job.cancel();
  time.advance(501);
  expect(await job.result).toEqual({
    matchId: s.matchId,
    stateVersion: s.stateVersion,
    outcome: 'WORKER',
    decision,
  });
  expect(w.stopped).toBe(1);
});
it('drops cancelled work, ignores late replies, and falls back on errors or a stale version', async () => {
  const time = new ManualTimeSource(),
    s = battle();
  for (const cause of ['cancel', 'crash', 'stale', 'illegal', 'create', 'watchdog']) {
    const w = new Port();
    const job = requestV2Ai(
      s,
      time,
      () => {
        if (cause === 'create') throw new Error('offline');
        return w;
      },
      100,
    );
    const good = must(decideV2(projectPlayerStateV2(s, 0)));
    if (cause === 'cancel') job.cancel();
    if (cause === 'crash') w.onerror?.();
    if (cause === 'illegal')
      w.onmessage?.({
        data: {
          ...good,
          action: {
            type: 'PLAY_CARD',
            seat: 0,
            cardInstanceId: 'unknown',
            params: {},
            expectedStateVersion: s.stateVersion,
          },
        },
      });
    if (cause === 'stale')
      w.onmessage?.({
        data: { ...good, action: { ...good.action, expectedStateVersion: s.stateVersion + 1 } },
      });
    time.advance(101);
    w.onmessage?.({ data: good });
    const answer = await job.result;
    expect(answer.outcome).toBe(
      cause === 'cancel' ? 'CANCELLED' : cause === 'watchdog' ? 'WATCHDOG' : 'ERROR',
    );
    if (cause === 'cancel') expect(answer.decision).toBeNull();
    else expect(must(answer.decision).action.type).toBe('END_TURN');
    expect(w.stopped).toBe(cause === 'create' ? 0 : 1);
  }
});
it('watchdog during a scout chooses a valid option instead of attempting END_TURN', async () => {
  const r = createBattleV2(R, standardSetup());
  if (!r.ok) throw new Error(r.error.message);
  const s = arrange(r.state, 0, { hand: ['SCOUT'], deckTop: ['ATTACK'] });
  const pending = apply(s, play(s, 0, 'SCOUT', {}));
  const time = new ManualTimeSource();
  const job = requestV2Ai(pending, time, () => new Port(), 50);
  time.advance(51);
  const answer = await job.result;
  expect(answer.outcome).toBe('WATCHDOG');
  expect(apply(pending, must(answer.decision).action).pendingChoice).toBeNull();
});
