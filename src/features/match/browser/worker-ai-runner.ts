/**
 * Browser AI runner: the platform-free WorkerAiRunner (runtime/worker-ai-runner.ts) with a
 * real Web Worker. Turbopack bundles `new Worker(new URL('./ai.worker.ts', import.meta.url))`.
 * If the Worker cannot be created (or later crashes / hangs) the runner falls back to the
 * inline runner on its own.
 */
import type { Clock, Scheduler } from '../runtime/time-source';
import { WorkerAiRunner, type AiWorkerPort } from '../runtime/worker-ai-runner';

const realWorker = (): AiWorkerPort =>
  new Worker(new URL('./ai.worker.ts', import.meta.url), {
    type: 'module',
  }) as unknown as AiWorkerPort;

export function createBrowserAiRunner(time: Clock & Scheduler): WorkerAiRunner {
  return new WorkerAiRunner({ time, createWorker: realWorker });
}

/**
 * DEVELOPMENT FAULT INJECTION (/dev/runtime only): a real Worker that receives the first
 * request and then "crashes" (its error handler fires while it is processing). Proves the
 * browser recovery path end to end.
 */
export function createCrashingBrowserAiRunner(time: Clock & Scheduler): WorkerAiRunner {
  return new WorkerAiRunner({
    time,
    createWorker: () => {
      const w = realWorker();
      const post = w.postMessage.bind(w);
      w.postMessage = (m) => {
        post(m);
        queueMicrotask(() => {
          w.onerror?.(new Error('simulated worker crash'));
        });
      };
      return w;
    },
  });
}
