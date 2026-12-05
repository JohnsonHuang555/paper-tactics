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
  readonly testHooks?: { readonly crashOnIndex?: number; readonly exitOnIndex?: number };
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
