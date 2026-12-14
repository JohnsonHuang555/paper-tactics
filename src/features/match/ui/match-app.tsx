'use client';
/**
 * Player match entry (Phase 3B): setup → secret deployment → reveal → battle → result, on the
 * formal LocalMatchController (Web Worker AI). The three stores are bound through
 * bindMatchStores; the UI never sees MatchState.
 *
 * Hot seat (§18): the viewer is the seat whose input is awaited, but only after that player
 * confirmed a full-screen hand-over mask. When the awaited seat changes, the mask is rendered
 * IN THE SAME RENDER (nothing of the previous player can flash), the binding switches to the
 * public SPECTATOR view (which clears selection and presentation), and only the confirm button
 * switches to the next player's private view.
 */
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useStore } from 'zustand';
import type { MatchAction } from '../../../game/domain/action';
import type { Seat } from '../../../game/domain/unit';
import { useMatchRuntime, useRemainingMs, useRuntimeSnapshot } from '../browser/use-match-runtime';
import type { DevScenarioId } from '../runtime/dev-scenarios';
import type { MatchMode } from '../runtime/match-settings';
import type { ViewerKey } from '../runtime/runtime-types';
import { createInteractionStore } from '../store/interaction-store';
import {
  bindMatchStores,
  createMatchViewStore,
  type MatchStoreBinding,
} from '../store/match-view-store';
import { createPresentationStore } from '../store/presentation-store';
import { BattleScreen } from './battle-screen';
import { DeploymentScreen } from './deployment-screen';
import {
  clientIdGenerator,
  createOperationSubmitter,
  type IntentResult,
  type OperationOrigin,
} from './model/intent';
import { turnTimeLabel } from './model/preferences';
import { V2App } from './v2/app';
import type { TurnTimeLimit } from '../runtime/match-settings';
import { SetupScreen, type SetupChoice } from './setup-screen';
import { usePreferences } from './use-preferences';

export interface MatchAppProps {
  readonly sengoku?: boolean;
  readonly mode: MatchMode;
  /** DEVELOPMENT ONLY (dev pages enabled): start from a prepared battle position. */
  readonly devScenario: DevScenarioId | null;
}

const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

export function MatchApp({ mode, devScenario, sengoku = false }: MatchAppProps) {
  const router = useRouter();
  const [prefs, savePrefs, prefsLoaded] = usePreferences();
  const runtime = useMatchRuntime({ ai: 'WORKER', devDiagnostics: devScenario !== null });
  const [v2, setV2] = useState<TurnTimeLimit | null>(null);
  const [started, setStarted] = useState<SetupChoice | null>(null);
  /** Phase 3D: a match that could not start shows a recovery screen, never a raw error. */
  const [startFailed, setStartFailed] = useState(false);
  const stores = useMemo(
    () => ({
      view: createMatchViewStore(),
      interaction: createInteractionStore(),
      presentation: createPresentationStore(),
    }),
    [],
  );
  const [binding, setBinding] = useState<MatchStoreBinding | null>(null);
  const hotSeat = mode === 'HOT_SEAT';
  /** Hot seat: the seat that confirmed the last hand-over mask (null = nobody yet). */
  const [confirmed, setConfirmed] = useState<Seat | null>(null);

  // public snapshot: who is awaited (no private data) — drives the mask
  const pub = useRuntimeSnapshot(runtime, 'SPECTATOR');
  const awaitedSeat: Seat | null =
    pub?.status === 'RUNNING' && pub.awaiting.kind === 'HUMAN'
      ? (pub.awaiting.seats[0] ?? null)
      : null;
  const humanSeat: Seat = pub?.humanSeats[0] ?? 0;
  const needMask = hotSeat && started !== null && awaitedSeat !== null && awaitedSeat !== confirmed;
  const viewer: ViewerKey = !hotSeat
    ? humanSeat
    : needMask
      ? 'SPECTATOR'
      : (confirmed ?? 'SPECTATOR');

  useEffect(() => {
    if (runtime === null) return;
    const b = bindMatchStores(runtime, stores, 'SPECTATOR');
    setBinding(b);
    return () => {
      b.unbind();
      setBinding(null);
    };
  }, [runtime, stores]);

  useEffect(() => {
    if (binding !== null && binding.viewer !== viewer) binding.switchViewer(viewer);
  }, [binding, viewer]);

  // F01: operations carry the identity they started with; the submitter never refreshes it
  const submitter = useMemo(
    () =>
      binding === null
        ? null
        : createOperationSubmitter(
            () => {
              const v = stores.view.getState();
              return { eventStream: v.eventStream, viewer: v.viewer, viewVersion: v.viewVersion };
            },
            (a, o) => binding.submit(a, o),
          ),
    [binding, stores],
  );
  const nextId = useMemo(() => clientIdGenerator('ui'), []);
  const submit = useCallback(
    (origin: OperationOrigin, action: MatchAction): IntentResult =>
      submitter === null ? { status: 'DROPPED' } : submitter(origin, action),
    [submitter],
  );

  const start = useCallback(
    async (choice: SetupChoice) => {
      if (runtime === null) return;
      const settings = {
        mode,
        rulesetId: choice.rulesetId,
        turnTime: choice.turnTime,
        ...(mode === 'PLAYER_VS_AI' ? { ai: { seat: 1, profileId: 'BASELINE_1D1B' } } : {}),
      };
      setConfirmed(null);
      try {
        if (devScenario !== null) {
          const { buildDevScenario } = await import('../runtime/dev-scenarios');
          const r = runtime.startDevScenario(
            settings,
            buildDevScenario(devScenario, choice.rulesetId),
          );
          if (!r.ok) throw new Error(r.issues.join('; '));
          if (hotSeat) setConfirmed(0);
        } else {
          const r = runtime.startMatch(settings);
          if (!r.ok) throw new Error(r.issues.join('; '));
        }
      } catch (e) {
        console.error('match start failed', e); // details for bug reports, not for players
        setStartFailed(true);
        return;
      }
      setStartFailed(false);
      setStarted(choice);
    },
    [runtime, mode, devScenario, hotSeat],
  );

  const snap = useStore(stores.view);
  const remaining = useRemainingMs(runtime, runtime === null ? null : (pub ?? null));
  const seatName = useCallback(
    (s: Seat): string =>
      hotSeat ? (s === 0 ? '玩家一' : '玩家二') : s === humanSeat ? '我方' : 'AI',
    [hotSeat, humanSeat],
  );
  const goHome = useCallback(() => {
    router.push(sengoku ? '/?theme=sengoku' : '/');
  }, [router, sengoku]);
  const restart = useCallback(() => {
    if (runtime === null || started === null) return;
    void start(started);
  }, [runtime, started, start]);

  if (v2 !== null)
    return (
      <V2App
        sengoku={sengoku}
        limit={v2}
        mode={mode}
        prefs={prefs}
        home={goHome}
        setup={() => {
          setV2(null);
        }}
      />
    );
  if (startFailed)
    return (
      <div className="pt">
        <main className="page" data-start-failed>
          <h2>無法開始對局</h2>
          <p className="muted">對局設定無法套用。請回到設定重新開始，或返回首頁。</p>
          <div className="recover">
            <button
              type="button"
              className="btn btn-primary"
              data-act="back-to-setup"
              onClick={() => {
                setStartFailed(false);
                setStarted(null);
              }}
            >
              回到對局設定
            </button>
            <button type="button" className="btn" data-act="home" onClick={goHome}>
              返回首頁
            </button>
          </div>
        </main>
      </div>
    );

  if (started === null)
    return (
      <div
        data-theme={sengoku ? 'sengoku' : 'ink'}
        className={`pt landscape muster ${prefs.reduceMotion ? 'reduce' : ''}`}
      >
        <SetupScreen
          preferV2={sengoku}
          mode={mode}
          ready={runtime !== null && prefsLoaded}
          defaults={prefs}
          {...(devScenario === null ? { onV2: setV2 } : {})}
          onStart={(c) => {
            void start(c);
          }}
          onBack={goHome}
        />
      </div>
    );

  if (needMask) {
    const deploying = pub?.view?.phase === 'DEPLOYMENT';
    return (
      <div className={`pt ${prefs.reduceMotion ? 'reduce' : ''}`}>
        <div
          className="mask"
          role="dialog"
          aria-modal
          aria-label="交換裝置"
          data-mask={awaitedSeat}
        >
          <div>
            <p className="muted">請將裝置交給</p>
            <h2>{seatName(awaitedSeat)}</h2>
            <p className="muted small">
              {deploying ? '秘密佈陣：對手請勿觀看畫面' : '輪到你的回合：對手請勿觀看手牌'}
              {pub?.timer !== null && pub?.timer !== undefined && remaining !== null
                ? `・剩餘 ${fmt(remaining)}（計時不暫停）`
                : started.turnTime.kind === 'UNLIMITED' && !deploying
                  ? '・不限時'
                  : ''}
            </p>
            <button
              type="button"
              className="btn btn-primary"
              style={{ marginTop: 16, minWidth: 220 }}
              data-act="confirm-handover"
              onClick={() => {
                setConfirmed(awaitedSeat);
              }}
            >
              我是{seatName(awaitedSeat)}，開始
            </button>
          </div>
        </div>
      </div>
    );
  }

  const phase = snap.view?.phase ?? null;
  const ownRemaining = remaining;
  return (
    <div
      className={`pt ${prefs.reduceMotion ? 'reduce' : ''}`}
      data-ruleset={started.rulesetId}
      data-turn-time={turnTimeLabel(started.turnTime)}
    >
      {runtime === null || snap.view === null || snap.viewer !== viewer ? (
        <div className="page">載入中…</div>
      ) : phase === 'DEPLOYMENT' ? (
        <DeploymentScreen
          key={snap.eventStream}
          nextId={nextId}
          runtime={runtime}
          view={stores.view}
          submit={submit}
          seatName={seatName}
          remainingMs={ownRemaining}
          onHome={goHome}
        />
      ) : (
        <BattleScreen
          key={snap.eventStream}
          nextId={nextId}
          runtime={runtime}
          view={stores.view}
          interaction={stores.interaction}
          presentation={stores.presentation}
          submit={submit}
          seatName={seatName}
          hotSeat={hotSeat}
          remainingMs={ownRemaining}
          onRestart={restart}
          onHome={goHome}
          animationSpeed={prefs.animationSpeed}
          reduceMotion={prefs.reduceMotion}
          onAnimationSpeed={(sp) => {
            savePrefs({ ...prefs, animationSpeed: sp });
          }}
        />
      )}
    </div>
  );
}
