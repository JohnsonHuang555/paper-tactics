/**
 * Simulator worker thread. Long-lived: one worker plays many matches, one at
 * a time, with NO state shared between matches (each `runManifestCase` builds
 * everything from the immutable manifest). Results never depend on which
 * worker ran a case or in which order.
 */
import { parentPort } from 'node:worker_threads';
import { batchContext, runManifestCase, type BatchContext } from '../../src/game/simulator/batch';
import { parseExperimentConfig } from '../../src/game/simulator/experiment-config';
import type { HostToWorker, WorkerInit, WorkerToHost } from './worker-protocol';

const port = parentPort;
if (port === null) throw new Error('worker-entry must run in a worker thread');
let ctx: BatchContext | null = null;
let init: WorkerInit | null = null;
const send = (m: WorkerToHost) => {
  port.postMessage(m);
};

port.on('message', (m: HostToWorker) => {
  if (m.type === 'init') {
    init = m;
    if (m.testHooks?.hangOnInitWorker === m.workerId) hang();
    if (m.testHooks?.initErrorOnWorker === m.workerId) {
      send({ type: 'init-error', workerId: m.workerId, message: 'test hook: init failure' });
      return;
    }
    const p = parseExperimentConfig(m.config);
    if (!p.ok) {
      send({ type: 'init-error', workerId: m.workerId, message: p.issues.join('; ') });
      return;
    }
    if (p.experiment.configHash !== m.manifest.configHash) {
      send({
        type: 'init-error',
        workerId: m.workerId,
        message: 'config hash differs from the manifest',
      });
      return;
    }
    ctx = batchContext(
      { ...p.experiment, config: { ...p.experiment.config, execution: m.execution } },
      m.manifest,
    );
    send({ type: 'ready', workerId: m.workerId });
    return;
  }
  if (m.type === 'stop') {
    if (init !== null && init.testHooks?.hangOnStopWorker === init.workerId) hang();
    port.close();
    return;
  }
  if (ctx === null || init === null) throw new Error('worker not initialised');
  if (init.testHooks?.crashOnIndex === m.index)
    throw new Error(`test hook: crash on case ${m.index}`);
  if (init.testHooks?.exitOnIndex === m.index) process.exit(3);
  if (init.testHooks?.hangOnIndex === m.index) hang();
  const t = performance.now();
  const output = runManifestCase(ctx, m.index, { clock: () => performance.now() });
  const hooks = init.testHooks;
  const msg: WorkerToHost = {
    type: 'result',
    workerId: init.workerId,
    index: hooks?.wrongIndexOnIndex === m.index ? m.index + 1 : m.index,
    output,
    busyMs: performance.now() - t,
  };
  send(msg);
  if (hooks?.duplicateResultOnIndex === m.index) send(msg);
});

/** TEST-ONLY: a CPU-bound hang that never yields (only `terminate()` can stop it). */
function hang(): never {
  for (;;) {
    /* spin */
  }
}
