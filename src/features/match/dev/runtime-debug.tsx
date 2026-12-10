'use client';
/**
 * /dev/runtime — DEVELOPMENT ONLY Runtime Debug Page (Phase 3A).
 * Verifies the formal engine runs in the browser through LocalMatchController: settings,
 * secret deployment with presets, PlayerView, legal actions, submit, end turn, timers,
 * AI turns (Web Worker), reset and result. Not the player UI (that is Phase 3B, V2.1).
 * The "開發診斷" panel uses getDevDiagnostics() (contains the seed) — it is separate from
 * the player data contract and must never be shown in a player screen.
 */
import { useMemo, useState } from 'react';
import type { MatchAction } from '../../../game/domain/action';
import type { Seat } from '../../../game/domain/unit';
import type { PlayerView, ViewUnit } from '../../../game/view/player-view';
import { FORMATION_PRESET_IDS } from '../../../game/deployment/presets';
import { useMatchRuntime, useRemainingMs, useRuntimeSnapshot } from '../browser/use-match-runtime';
import {
  LOCAL_RULESET_IDS,
  TURN_TIME_OPTIONS,
  type LocalRulesetId,
  type MatchMode,
  type TurnTimeLimit,
} from '../runtime/match-settings';
import type { SubmitResult } from '../runtime/runtime-types';

const GLYPH = { KING: '王', INFANTRY: '步', ARCHER: '弓', CAVALRY: '馬' } as const;
const timeLabel = (t: TurnTimeLimit) => (t.kind === 'UNLIMITED' ? '∞ 不限時' : `${t.seconds} 秒`);
const fmt = (ms: number) => {
  const s = Math.ceil(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

function unitsOf(v: PlayerView | null): readonly ViewUnit[] {
  if (v === null) return [];
  if (v.phase === 'DEPLOYMENT') return v.own?.units ?? [];
  return v.units;
}

function describe(a: MatchAction, units: readonly ViewUnit[]): string {
  const u = (id: string) => {
    const x = units.find((y) => y.id === id);
    return x === undefined ? id : `${GLYPH[x.type]}(${x.position.x},${x.position.y})`;
  };
  switch (a.type) {
    case 'BASIC_MOVE':
      return `移動 ${u(a.unitId)} → (${a.destination.x},${a.destination.y})`;
    case 'BASIC_ATTACK':
      return `攻擊 ${u(a.unitId)} → ${u(a.targetId)}`;
    case 'PLAY_CARD':
      return `出牌 ${a.cardInstanceId} ${a.mode} ${JSON.stringify(a.params)}`;
    case 'TACTICAL_CONVERSION':
      return `戰術轉換 ${a.cardInstanceId}`;
    case 'SELECT_DISCARDS':
      return `棄牌 ${a.cardInstanceIds.join(', ')}`;
    case 'APPLY_FORMATION_PRESET':
      return `預設陣型 ${a.presetId}`;
    case 'END_TURN':
    case 'SURRENDER':
    case 'PLACE_UNIT':
    case 'MOVE_DEPLOYED_UNIT':
    case 'REMOVE_DEPLOYED_UNIT':
    case 'CLEAR_DEPLOYMENT':
    case 'AUTO_COMPLETE_DEPLOYMENT':
    case 'LOCK_DEPLOYMENT':
      return a.type;
  }
}

export function RuntimeDebug() {
  const [aiKind, setAiKind] = useState<'WORKER' | 'INLINE' | 'WORKER_CRASH'>('WORKER');
  const runtime = useMatchRuntime({ ai: aiKind, devDiagnostics: true });
  const [rulesetId, setRulesetId] = useState<LocalRulesetId>('v1.4-playtest');
  const [mode, setMode] = useState<MatchMode>('PLAYER_VS_AI');
  const [turnTime, setTurnTime] = useState<TurnTimeLimit>(
    TURN_TIME_OPTIONS[2] ?? { kind: 'UNLIMITED' },
  );
  const [viewer, setViewer] = useState<Seat>(0);
  const [last, setLast] = useState<SubmitResult | null>(null);
  const [filter, setFilter] = useState('');
  const snap = useRuntimeSnapshot(runtime, viewer);
  const remaining = useRemainingMs(runtime, snap);
  const view = snap?.view ?? null;
  const legal = useMemo(
    () => (runtime === null || snap === null ? [] : runtime.getLegalActions(viewer)),
    // re-query whenever the snapshot changes
    [runtime, snap, viewer],
  );
  const units = unitsOf(view);
  const events =
    runtime === null || snap === null ? [] : runtime.getEvents(viewer).slice(-40).reverse();
  const diag = runtime !== null && snap !== null ? runtime.getDevDiagnostics() : null;

  const submit = (a: MatchAction) => {
    if (runtime === null || snap === null) return;
    setLast(runtime.submitAction(viewer, a, { expectedViewVersion: snap.viewVersion }));
  };
  const start = () => {
    if (runtime === null) return;
    const r = runtime.startMatch({
      mode,
      rulesetId,
      turnTime,
      ...(mode === 'PLAYER_VS_AI' ? { ai: { seat: 1, profileId: 'BASELINE_1D1B' } } : {}),
    });
    setViewer(0);
    setLast(null);
    if (!r.ok) window.alert(r.issues.join('\n'));
  };

  const shown = legal.filter((a) => describe(a, units).includes(filter));
  const result =
    view !== null && view.phase !== 'DEPLOYMENT' && view.phase !== 'REVEAL' ? view.result : null;
  const H = 7;

  return (
    <main className="mx-auto max-w-7xl p-4 text-sm" data-testid="runtime-debug">
      <header className="mb-3 flex flex-wrap items-baseline gap-3">
        <h1 className="text-xl font-bold">Runtime Debug Page</h1>
        <span className="rounded bg-warn px-2 py-0.5 text-xs text-white">
          DEVELOPMENT ONLY・非正式玩家入口
        </span>
        <span className="text-ink-2">正式 Engine 在瀏覽器中執行（LocalMatchController）</span>
      </header>

      <section
        className="mb-3 flex flex-wrap items-end gap-3 rounded border border-ink/20 bg-white/60 p-3"
        aria-label="對局設定"
      >
        <label className="flex flex-col">
          規則
          <select
            data-testid="ruleset"
            value={rulesetId}
            onChange={(e) => {
              setRulesetId(e.target.value as LocalRulesetId);
            }}
          >
            {LOCAL_RULESET_IDS.map((id) => (
              <option key={id} value={id}>
                {id === 'v1.4-playtest' ? 'v1.4-playtest（真人測試・預設）' : 'v1.3（正式）'}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col">
          模式
          <select
            data-testid="mode"
            value={mode}
            onChange={(e) => {
              setMode(e.target.value as MatchMode);
            }}
          >
            <option value="PLAYER_VS_AI">玩家 vs AI（BASELINE_1D1B）</option>
            <option value="HOT_SEAT">本機雙人</option>
          </select>
        </label>
        <fieldset className="flex flex-col">
          <legend>回合時間</legend>
          <div className="flex gap-1">
            {TURN_TIME_OPTIONS.map((t) => (
              <button
                key={timeLabel(t)}
                type="button"
                data-testid={`time-${t.kind === 'UNLIMITED' ? 'none' : t.seconds}`}
                aria-pressed={JSON.stringify(t) === JSON.stringify(turnTime)}
                className={`rounded border px-2 py-1 ${JSON.stringify(t) === JSON.stringify(turnTime) ? 'bg-ink text-paper' : ''}`}
                onClick={() => {
                  setTurnTime(t);
                }}
              >
                {timeLabel(t)}
              </button>
            ))}
          </div>
        </fieldset>
        <label className="flex flex-col">
          AI Runner
          <select
            data-testid="ai-runner"
            value={aiKind}
            onChange={(e) => {
              setAiKind(e.target.value as 'WORKER' | 'INLINE' | 'WORKER_CRASH');
            }}
          >
            <option value="WORKER">Web Worker</option>
            <option value="INLINE">Inline（主執行緒）</option>
            <option value="WORKER_CRASH">Worker（模擬崩潰・故障注入）</option>
          </select>
        </label>
        <button
          type="button"
          data-testid="start"
          className="rounded bg-own px-3 py-1.5 text-white"
          onClick={start}
        >
          建立對局
        </button>
        <button
          type="button"
          data-testid="reset"
          className="rounded border px-3 py-1.5"
          disabled={snap?.status === 'IDLE'}
          onClick={() => {
            runtime?.resetMatch();
            setLast(null);
          }}
        >
          重置對局
        </button>
      </section>

      {snap !== null && snap.status !== 'IDLE' ? (
        <div className="grid gap-3 lg:grid-cols-[auto_1fr_1fr]">
          <section aria-label="狀態與棋盤">
            <dl className="mb-2 grid grid-cols-[auto_1fr] gap-x-3" data-testid="status">
              <dt>狀態</dt>
              <dd data-testid="status-value">{snap.status}</dd>
              <dt>階段</dt>
              <dd data-testid="phase">{view?.phase}</dd>
              <dt>規則</dt>
              <dd data-testid="ruleset-version">{view?.rulesetVersion}</dd>
              <dt>視角</dt>
              <dd>
                Seat {viewer}
                {snap.humanSeats.length > 1 ? (
                  <button
                    type="button"
                    data-testid="switch-viewer"
                    className="ml-2 underline"
                    onClick={() => {
                      setViewer(viewer === 0 ? 1 : 0);
                    }}
                  >
                    換手（本機雙人）
                  </button>
                ) : null}
              </dd>
              <dt>等待</dt>
              <dd data-testid="awaiting">
                {snap.awaiting.kind === 'AI'
                  ? 'AI 思考中…'
                  : snap.awaiting.kind === 'HUMAN'
                    ? `玩家 ${snap.awaiting.seats.join(', ')}`
                    : snap.awaiting.kind}
              </dd>
              <dt>計時</dt>
              <dd data-testid="timer">
                {snap.timer === null
                  ? view?.phase === 'BATTLE'
                    ? '∞ 不限時'
                    : '—'
                  : `${snap.timer.kind} ${fmt(remaining ?? 0)} / ${fmt(snap.timer.durationMs)}`}
              </dd>
              {view !== null && view.phase !== 'DEPLOYMENT' && view.phase !== 'REVEAL' ? (
                <>
                  <dt>回合</dt>
                  <dd data-testid="turn">
                    {view.turn.turnNumber} / 60・Seat {view.turn.activeSeat}・{view.turn.phase}・AP{' '}
                    {view.turn.actionPoints}
                  </dd>
                  <dt>手牌</dt>
                  <dd data-testid="hand">
                    {view.own?.hand.map((c) => c.definitionId).join('、') ?? '—'}
                  </dd>
                  <dt>對手</dt>
                  <dd>
                    手牌 {view.seats[viewer === 0 ? 1 : 0].handCount}・牌庫{' '}
                    {view.seats[viewer === 0 ? 1 : 0].deckCount}
                  </dd>
                </>
              ) : null}
            </dl>
            {result !== null ? (
              <p data-testid="result" className="mb-2 rounded bg-ink px-2 py-1 text-paper">
                終局：
                {result.kind === 'WIN'
                  ? `Seat ${result.winner} 勝（${result.reason}）`
                  : `和局（${result.reason}）`}
              </p>
            ) : null}
            <div className="inline-grid grid-cols-7 border-2 border-ink" data-testid="board">
              {Array.from({ length: H * 7 }, (_, i) => {
                const x = i % 7;
                const y = viewer === 0 ? H - 1 - Math.floor(i / 7) : Math.floor(i / 7);
                const u = units.find((v) => v.position.x === x && v.position.y === y);
                return (
                  <div
                    key={`${x},${y}`}
                    className={`flex h-11 w-11 flex-col items-center justify-center border border-ink/15 ${(x + y) % 2 === 0 ? 'bg-paper-2' : 'bg-paper'}`}
                    title={`(${x},${y})`}
                  >
                    {u !== undefined ? (
                      <span
                        className={`flex flex-col items-center leading-none font-bold ${u.owner === viewer ? 'text-own' : 'text-enemy'}`}
                      >
                        <span className="text-lg">{GLYPH[u.type]}</span>
                        <span className="text-[10px]">
                          {u.hp}
                          {u.shield > 0 ? `+${u.shield}` : ''}
                        </span>
                      </span>
                    ) : (
                      <span className="text-[9px] text-ink-2/50">
                        {x},{y}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
            {view?.phase === 'DEPLOYMENT' ? (
              <div className="mt-2 flex flex-wrap gap-1" data-testid="deploy-controls">
                {FORMATION_PRESET_IDS.map((p) => {
                  const a = legal.find(
                    (x) => x.type === 'APPLY_FORMATION_PRESET' && x.presetId === p,
                  );
                  return (
                    <button
                      key={p}
                      type="button"
                      data-testid={`preset-${p}`}
                      disabled={a === undefined}
                      className="rounded border px-2 py-1 disabled:opacity-40"
                      onClick={() => {
                        if (a !== undefined) submit(a);
                      }}
                    >
                      {p}
                    </button>
                  );
                })}
                <button
                  type="button"
                  data-testid="lock"
                  className="rounded bg-ink px-2 py-1 text-paper disabled:opacity-40"
                  disabled={!legal.some((x) => x.type === 'LOCK_DEPLOYMENT')}
                  onClick={() => {
                    const a = legal.find((x) => x.type === 'LOCK_DEPLOYMENT');
                    if (a !== undefined) submit(a);
                  }}
                >
                  確認佈陣
                </button>
              </div>
            ) : null}
            {view?.phase === 'BATTLE' ? (
              <button
                type="button"
                data-testid="end-turn"
                className="mt-2 rounded bg-ink px-3 py-1.5 text-paper disabled:opacity-40"
                disabled={!legal.some((x) => x.type === 'END_TURN')}
                onClick={() => {
                  const a = legal.find((x) => x.type === 'END_TURN');
                  if (a !== undefined) submit(a);
                }}
              >
                結束回合
              </button>
            ) : null}
            <p className="mt-2" data-testid="last-submit">
              最後提交：{last === null ? '—' : last.status}
              {last !== null && last.status === 'REJECTED' ? ` ${last.code}` : ''}
            </p>
          </section>

          <section aria-label="合法操作">
            <h2 className="font-bold">
              合法操作（<span data-testid="legal-count">{legal.length}</span>）
            </h2>
            <input
              className="my-1 w-full border px-2 py-1"
              placeholder="篩選"
              value={filter}
              onChange={(e) => {
                setFilter(e.target.value);
              }}
            />
            <ul className="max-h-[32rem] overflow-auto" data-testid="legal-list">
              {shown.slice(0, 200).map((a, i) => (
                <li key={`${i}-${describe(a, units)}`}>
                  <button
                    type="button"
                    className="w-full truncate rounded px-1 text-left hover:bg-paper-2"
                    data-testid="legal-action"
                    data-type={a.type}
                    onClick={() => {
                      submit(a);
                    }}
                  >
                    {describe(a, units)}
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section aria-label="事件與診斷">
            <h2 className="font-bold">投影事件（Seat {viewer}，最新在上）</h2>
            <ol className="max-h-80 overflow-auto font-mono text-xs" data-testid="events">
              {events.map((e) => (
                <li key={e.seq}>
                  #{e.seq} {e.event.type}
                </li>
              ))}
            </ol>
            {snap.settings?.ai !== null && snap.settings?.ai !== undefined ? (
              <>
                <h2 className="mt-3 font-bold">AI 座位查詢（一般玩家 API：應為公開視角）</h2>
                <pre
                  className="overflow-auto rounded border p-2 text-xs"
                  data-testid="ai-seat-view"
                >
                  {JSON.stringify(
                    {
                      viewer: runtime?.getSnapshot(snap.settings.ai.seat).viewer,
                      own:
                        (() => {
                          const v = runtime?.getSnapshot(snap.settings.ai.seat).view;
                          return v === null || v === undefined ? null : 'own' in v ? v.own : null;
                        })() ?? null,
                      privateDraws: runtime
                        ?.getEvents(snap.settings.ai.seat)
                        .filter((e) => e.event.type === 'CARDS_DRAWN').length,
                    },
                    null,
                    1,
                  )}
                </pre>
              </>
            ) : null}
            <h2 className="mt-3 font-bold text-warn">開發診斷（含 Seed，僅限 Debug Page）</h2>
            <pre
              className="overflow-auto rounded bg-ink p-2 text-xs text-paper"
              data-testid="diagnostics"
            >
              {JSON.stringify(diag, null, 1)}
            </pre>
          </section>
        </div>
      ) : (
        <p className="text-ink-2">選擇設定後按「建立對局」。</p>
      )}
    </main>
  );
}
