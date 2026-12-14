import {
  BEAM_V2,
  V2_0,
  previewPlayV2,
  decideV2,
  projectPlayerStateV2,
  type AiBudgetV2,
  type DecisionV2,
  type GameStateV2,
  type PlayerViewV2,
} from '../../../game/v2';
import { isPlainRecord, hasExactKeys } from '../../../game/domain/input';
import type { Scheduler, TimerHandle } from './time-source';

export interface V2AiRequest {
  readonly view: PlayerViewV2;
  readonly budget: AiBudgetV2;
}
export interface V2AiPort {
  postMessage(request: V2AiRequest): void;
  onmessage: ((e: { data: DecisionV2 | null }) => void) | null;
  onerror: (() => void) | null;
  onmessageerror: (() => void) | null;
  terminate(): void;
}
export interface V2AiAnswer {
  readonly matchId: string;
  readonly stateVersion: number;
  readonly decision: DecisionV2 | null;
  readonly outcome: 'WORKER' | 'WATCHDOG' | 'ERROR' | 'CANCELLED';
}

function validReply(state: GameStateV2, data: DecisionV2 | null): boolean {
  const raw: unknown = data;
  if (!isPlainRecord(raw) || !isPlainRecord(raw['action'])) return false;
  const a = raw['action'];
  if (a['seat'] !== state.turn.activeSeat || a['expectedStateVersion'] !== state.stateVersion)
    return false;
  const common = ['type', 'seat', 'expectedStateVersion'];
  if (state.pendingChoice !== null) {
    return (
      a['type'] === 'CHOOSE_CARD' &&
      hasExactKeys(a, [...common, 'choiceId', 'cardInstanceId']) &&
      a['choiceId'] === state.pendingChoice.choiceId &&
      typeof a['cardInstanceId'] === 'string' &&
      state.pendingChoice.selectable.includes(a['cardInstanceId'])
    );
  }
  if (a['type'] === 'END_TURN') return hasExactKeys(a, common);
  return a['type'] === 'PLAY_CARD' && previewPlayV2(state, V2_0, a).ok;
}

/** One isolated worker per request. The host cancels on match reset and checks identity before commit. */
export function requestV2Ai(
  state: GameStateV2,
  time: Scheduler,
  createWorker: () => V2AiPort,
  watchdogMs: number,
  budget: AiBudgetV2 = BEAM_V2,
) {
  const view = projectPlayerStateV2(state, state.turn.activeSeat);
  let cancel = () => {};
  const result = new Promise<V2AiAnswer>((resolve) => {
    let worker: V2AiPort | undefined;
    let timer: TimerHandle | undefined;
    let done = false;
    function finish(outcome: V2AiAnswer['outcome'], decision: DecisionV2 | null = null) {
      if (done) return;
      done = true;
      if (timer !== undefined) time.clearTimer(timer);
      worker?.terminate();
      if (outcome === 'ERROR' || outcome === 'WATCHDOG')
        decision = decideV2(view, { ...BEAM_V2, maxExpandedNodes: 0 });
      resolve({ matchId: view.matchId, stateVersion: view.stateVersion, outcome, decision });
    }
    cancel = () => {
      finish('CANCELLED');
    };
    if (view.phase !== 'BATTLE') {
      cancel();
      return;
    }
    try {
      worker = createWorker();
      worker.onmessage = ({ data }) => {
        if (done) return;
        if (!validReply(state, data)) finish('ERROR');
        else finish('WORKER', data);
      };
      worker.onerror = worker.onmessageerror = () => {
        finish('ERROR');
      };
      timer = time.setTimer(() => {
        finish('WATCHDOG');
      }, watchdogMs);
      worker.postMessage({
        view,
        budget: {
          maxCandidatesPerStep: budget.maxCandidatesPerStep,
          maxExpandedNodes: budget.maxExpandedNodes,
          maxDepth: budget.maxDepth,
          beamWidth: budget.beamWidth,
        },
      });
    } catch {
      finish('ERROR');
    }
  });
  return {
    result,
    cancel: () => {
      cancel();
    },
  };
}
