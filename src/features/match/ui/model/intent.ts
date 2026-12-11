/**
 * Submission safety (Phase 3B §17). Every user intent remembers the stream, viewer and view
 * version it was made for, plus a client action id. It is submitted only while all three still
 * match the shown view; otherwise it is dropped (never re-applied to a newer view). The runtime
 * additionally rejects a stale view version and a repeated client action id.
 */
import type { SubmitResult, ViewerKey } from '../../runtime/runtime-types';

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
