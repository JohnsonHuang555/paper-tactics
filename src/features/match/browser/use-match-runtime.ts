'use client';
/**
 * React binding of a LocalMatchController (Phase 3A).
 * - The controller is created in an effect and disposed in its cleanup, so React Strict
 *   Mode's mount → unmount → mount leaves exactly one live runtime (timers, worker, listeners).
 * - Snapshots are read with useSyncExternalStore (getSnapshot returns a stable object).
 * - Visibility / focus changes call runtime.poll(): an overdue deadline is applied as soon
 *   as the tab is visible again, so background throttling never extends a limited turn.
 */
import { useEffect, useState, useSyncExternalStore } from 'react';
import { LocalMatchController } from '../runtime/local-match-controller';
import type { RuntimeSnapshot, ViewerKey } from '../runtime/runtime-types';
import { browserEntropy, browserTimeSource } from './browser-time-source';
import { createBrowserAiRunner, createCrashingBrowserAiRunner } from './worker-ai-runner';
import { InlineAiRunner } from '../runtime/ai-runner';

export interface UseMatchRuntimeOptions {
  /** WORKER_CRASH: development fault injection (see createCrashingBrowserAiRunner). */
  readonly ai: 'WORKER' | 'INLINE' | 'WORKER_CRASH';
  readonly devDiagnostics?: boolean;
}

export function useMatchRuntime(options: UseMatchRuntimeOptions): LocalMatchController | null {
  const [runtime, setRuntime] = useState<LocalMatchController | null>(null);
  const { ai, devDiagnostics } = options;
  useEffect(() => {
    const rt = new LocalMatchController({
      time: browserTimeSource,
      entropy: browserEntropy,
      aiRunner:
        ai === 'WORKER'
          ? createBrowserAiRunner(browserTimeSource)
          : ai === 'WORKER_CRASH'
            ? createCrashingBrowserAiRunner(browserTimeSource)
            : new InlineAiRunner(browserTimeSource, 350),
      devDiagnostics: devDiagnostics === true,
    });
    const poll = () => {
      rt.poll();
    };
    document.addEventListener('visibilitychange', poll);
    window.addEventListener('focus', poll);
    setRuntime(rt);
    return () => {
      document.removeEventListener('visibilitychange', poll);
      window.removeEventListener('focus', poll);
      rt.dispose();
      setRuntime((cur) => (cur === rt ? null : cur));
    };
  }, [ai, devDiagnostics]);
  return runtime;
}

const NOOP_SUBSCRIBE = () => () => undefined;

export function useRuntimeSnapshot(
  runtime: LocalMatchController | null,
  viewer: ViewerKey,
): RuntimeSnapshot | null {
  return useSyncExternalStore(
    runtime === null ? NOOP_SUBSCRIBE : (cb) => runtime.subscribe(cb, viewer),
    () => (runtime === null ? null : runtime.getSnapshot(viewer)),
    () => null,
  );
}

/**
 * Remaining ms of the snapshot's deadline, re-rendered ~4× per second for DISPLAY only
 * (the runtime decides timeouts from the deadline, never from this value).
 */
export function useRemainingMs(
  runtime: LocalMatchController | null,
  snapshot: RuntimeSnapshot | null,
): number | null {
  const deadlineAt = snapshot?.timer?.deadlineAt ?? null;
  const [, setTick] = useState(0);
  useEffect(() => {
    if (deadlineAt === null) return;
    const id = window.setInterval(() => {
      setTick((n) => n + 1);
    }, 250);
    return () => {
      window.clearInterval(id);
    };
  }, [deadlineAt]);
  if (runtime === null || deadlineAt === null) return null;
  return Math.max(0, deadlineAt - runtime.now());
}
