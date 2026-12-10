/** Messages between the batch host and simulator worker threads. */
import type { ExperimentManifest } from '../../src/game/simulator/experiment-manifest';
import type { ExperimentConfig } from '../../src/game/simulator/experiment-config';
import type { MatchRunOutput } from '../../src/game/simulator/match-runner';

export interface WorkerInit {
  readonly type: 'init';
  readonly workerId: number;
  /** Raw experiment config (re-parsed and re-validated inside the worker). */
  readonly config: unknown;
  readonly manifest: ExperimentManifest;
  readonly execution: ExperimentConfig['execution'];
  /** TEST-ONLY fault injection (never set by the CLI). */
  readonly testHooks?: WorkerTestHooks;
}

/** TEST-ONLY worker-side fault injection (Phase 1D.2 §39 D, 1D.2a F03). */
export interface WorkerTestHooks {
  /** Throw (uncaught) while running this case → 'error' + 'exit'. */
  readonly crashOnIndex?: number;
  /** process.exit(3) while running this case. */
  readonly exitOnIndex?: number;
  /** This worker id answers init with init-error. */
  readonly initErrorOnWorker?: number;
  /** Report the result of this case under another index (protocol violation). */
  readonly wrongIndexOnIndex?: number;
  /** Send the result of this case twice (protocol violation). */
  readonly duplicateResultOnIndex?: number;
  /** This worker id never becomes ready (busy loop during init) → watchdog. */
  readonly hangOnInitWorker?: number;
  /** Busy-loop forever on this case (a hung match) → watchdog. */
  readonly hangOnIndex?: number;
  /** This worker id busy-loops instead of exiting on 'stop' → shutdown watchdog (1D.3a.1 F04). */
  readonly hangOnStopWorker?: number;
}

export interface WorkerRun {
  readonly type: 'run';
  readonly index: number;
}

export type HostToWorker = WorkerInit | WorkerRun | { readonly type: 'stop' };

export type WorkerToHost =
  | { readonly type: 'ready'; readonly workerId: number }
  | { readonly type: 'init-error'; readonly workerId: number; readonly message: string }
  | {
      readonly type: 'result';
      readonly workerId: number;
      readonly index: number;
      readonly output: MatchRunOutput;
      readonly busyMs: number;
    };
