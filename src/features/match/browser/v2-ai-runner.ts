import type { GameStateV2, AiBudgetV2 } from '../../../game/v2';
import { requestV2Ai, type V2AiPort } from '../runtime/v2-ai-runner';
import { browserTimeSource } from './browser-time-source';

export function requestBrowserV2Ai(state: GameStateV2, watchdogMs: number, budget?: AiBudgetV2) {
  return requestV2Ai(
    state,
    browserTimeSource,
    () =>
      new Worker(new URL('./v2-ai.worker.ts', import.meta.url), {
        type: 'module',
      }) as unknown as V2AiPort,
    watchdogMs,
    budget,
  );
}
