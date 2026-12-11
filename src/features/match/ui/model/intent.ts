/**
 * Submission safety (Phase 3B §17). Every user intent remembers the stream, viewer and view
 * version it was made for, plus a client action id. It is submitted only while all three still
 * match the shown view; otherwise it is dropped (never re-applied to a newer view). The runtime
 * additionally rejects a stale view version and a repeated client action id.
 */
import type { SubmitResult, ViewerKey } from '../../runtime/runtime-types';
import type { InteractionStore } from '../../store/interaction-store';

export interface ViewIdentity {
  readonly eventStream: string | null;
  readonly viewer: ViewerKey;
  readonly viewVersion: string | null;
}

export interface Intent {
  readonly stream: string | null;
  readonly viewer: ViewerKey;
  readonly viewVersion: string | null;
  readonly clientActionId: string;
  readonly action: unknown;
}

export function makeIntent(view: ViewIdentity, action: unknown, clientActionId: string): Intent {
  return {
    stream: view.eventStream,
    viewer: view.viewer,
    viewVersion: view.viewVersion,
    clientActionId,
    action,
  };
}

export const intentIsCurrent = (i: Intent, view: ViewIdentity): boolean =>
  i.stream !== null &&
  i.stream === view.eventStream &&
  i.viewer === view.viewer &&
  i.viewVersion === view.viewVersion;

export type IntentResult = SubmitResult | { readonly status: 'DROPPED' };

/**
 * Submit through the store binding (which adds expectedViewVersion), or drop a stale intent.
 * `inFlight` guards a synchronous double submit (pointer + click of the same gesture).
 */
export function createSubmitter(
  current: () => ViewIdentity,
  submit: (action: unknown, opts: { clientActionId: string }) => SubmitResult,
): (i: Intent) => IntentResult {
  let inFlight = false;
  const done = new Set<string>();
  return (i) => {
    if (inFlight || done.has(i.clientActionId) || !intentIsCurrent(i, current()))
      return { status: 'DROPPED' };
    inFlight = true;
    done.add(i.clientActionId);
    try {
      return submit(i.action, { clientActionId: i.clientActionId });
    } finally {
      inFlight = false;
    }
  };
}

/** Needs a fresh view / legal list after this result (anything but an accepted action). */
export const needsResync = (r: IntentResult): boolean => r.status !== 'ACCEPTED';

/**
 * Phase 3B.1 F01 — the identity of an OPERATION is taken when the operation starts (unit /
 * card selection, drag start, discard selection, opening a confirm dialog, rendering a one-click
 * button) and travels with it to the submission. It is never refreshed from the store at submit
 * time, so an old operation can never be re-wrapped into the newest view version.
 */
export interface OperationOrigin extends ViewIdentity {
  readonly clientActionId: string;
}

export function beginOperation(view: ViewIdentity, nextId: () => string): OperationOrigin {
  return {
    eventStream: view.eventStream,
    viewer: view.viewer,
    viewVersion: view.viewVersion,
    clientActionId: nextId(),
  };
}

export const intentFrom = (origin: OperationOrigin, action: unknown): Intent =>
  makeIntent(origin, action, origin.clientActionId);

/** Sequential client action ids (`prefix-1`, `prefix-2`, …) — unique per page / runtime. */
export function clientIdGenerator(prefix: string): () => string {
  let n = 0;
  return () => {
    n += 1;
    return `${prefix}-${n}`;
  };
}

/**
 * Submitter for origin-bound operations: dropped unless the origin still matches the shown view;
 * the runtime receives the ORIGIN's view version as `expectedViewVersion` (never the current
 * one) and the origin's client action id; one origin submits at most once.
 */
export function createOperationSubmitter(
  current: () => ViewIdentity,
  submit: (
    action: unknown,
    opts: { readonly clientActionId: string; readonly expectedViewVersion: string },
  ) => SubmitResult,
): (origin: OperationOrigin, action: unknown) => IntentResult {
  let inFlight = false;
  const used = new Set<string>();
  return (origin, action) => {
    const i = intentFrom(origin, action);
    if (
      inFlight ||
      used.has(i.clientActionId) ||
      i.viewVersion === null ||
      !intentIsCurrent(i, current())
    )
      return { status: 'DROPPED' };
    inFlight = true;
    used.add(i.clientActionId);
    try {
      return submit(action, {
        clientActionId: i.clientActionId,
        expectedViewVersion: i.viewVersion,
      });
    } finally {
      inFlight = false;
    }
  };
}

/**
 * Phase 3C F09 — after an operation ends (accepted or refused) clear the selection ONLY if it
 * still belongs to that operation: the store is read again now, so an old callback never
 * clears a selection the player made in the meantime. Returns whether it cleared.
 */
export function clearIfOwner(store: InteractionStore, origin: OperationOrigin): boolean {
  const st = store.getState();
  if (st.origin?.clientActionId !== origin.clientActionId) return false;
  st.clear();
  return true;
}
