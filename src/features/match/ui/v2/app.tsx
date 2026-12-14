'use client';
import { type Clan, clanFor, clans } from '../model/clans';
import { useCallback, useEffect, useState } from 'react';
import { UNIT_TYPES, type UnitType, type Seat } from '../../../../game/domain/unit';
import { validateCompleteDeployment } from '../../../../game/deployment/army';
import { FORMATION_PRESET_IDS } from '../../../../game/deployment/presets';
import { V2_0 as rules } from '../../../../game/v2/config/v2.0';
import { browserEntropy, browserTimeSource } from '../../browser/browser-time-source';
import { requestBrowserV2Ai } from '../../browser/v2-ai-runner';
import { army, fill, formation, LocalV2Match, type V2Snapshot } from '../../runtime/v2-match';
import type { MatchMode, TurnTimeLimit } from '../../runtime/match-settings';
import type { Preferences } from '../model/preferences';
import { PRESET_NAME, UNIT_GLYPH, UNIT_NAME } from '../model/text';
import { Board } from '../board';
import { Battle } from './battle';
import './style.css';

interface Props {
  clan: Clan;
  mode: MatchMode;
  limit: TurnTimeLimit;
  prefs: Preferences;
  home: () => void;
  setup: () => void;
}
export function V2App(p: Props) {
  const [id, restart] = useState(0);
  return (
    <Session
      key={id}
      {...p}
      again={() => {
        restart(id + 1);
      }}
    />
  );
}
function Session({ clan, mode, limit, prefs, home, setup, again }: Props & { again: () => void }) {
  const [game] = useState(
    () =>
      new LocalV2Match({
        clock: browserTimeSource,
        mode,
        limit,
        seed: browserEntropy(),
        matchId: `local-${browserEntropy()}-${browserEntropy()}`,
      }),
  );
  const [s, set] = useState(() => game.snapshot());
  const [seconds, time] = useState(() => game.remaining());
  const refresh = useCallback(() => {
    set(game.snapshot());
    time(game.remaining());
  }, [game]);
  useEffect(() => {
    const tick = () => {
      if (game.tick()) refresh();
      else time(game.remaining());
    };
    const timer = setInterval(tick, 200);
    document.addEventListener('visibilitychange', tick);
    return () => {
      clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
    };
  }, [game, refresh]);
  useEffect(() => {
    if (!s.ai) return;
    let cancel: (() => void) | undefined;
    const handle = setTimeout(
      () => {
        cancel = game.startAI(s.revision, requestBrowserV2Ai, refresh);
      },
      prefs.animationSpeed === 'NORMAL' ? 720 : 320,
    );
    return () => {
      clearTimeout(handle);
      cancel?.();
    };
  }, [game, s.revision, s.ai, refresh, prefs.animationSpeed]);
  const name = (seat: Seat) => clans[clanFor(clan, seat)];
  const v = s.view;
  const fast = prefs.animationSpeed === 'FAST';
  const simple =
    prefs.reduceMotion || prefs.animationSpeed === 'OFF' || prefs.animationSpeed === 'SIMPLE';
  return (
    <main
      className={`pt landscape vtwo ${simple ? 'reduce' : ''} ${fast ? 'quick' : ''}`}
      data-theme="chibi"
      data-own={clanFor(clan, s.viewer)}
      data-ruleset="v2.0"
      data-stage={s.stage}
    >
      <header>
        <button
          onClick={() => {
            if (s.stage === 'FINISHED' || window.confirm('離開後將失去本局進度，確定離開？'))
              home();
          }}
        >
          ← 主選單
        </button>
        <strong>貓賀與狗賀</strong>
        <a target="_blank" rel="noreferrer" href="/rules/v2">
          規則 ↗
        </a>
      </header>
      <div className="vbar">
        <span>
          {s.stage === 'DEPLOY'
            ? '秘密佈陣'
            : s.stage === 'REVEAL'
              ? '雙方亮陣'
              : s.stage === 'FINISHED'
                ? '對局結束'
                : '第 ' + String(v?.turn.turnNumber ?? '—') + ' / 60 回合'}
        </span>
        <b>
          {s.stage === 'FINISHED' ? '戰報' : name(s.seat)}
          {s.stage === 'REVEAL'
            ? '先手'
            : s.ai
              ? '思考中'
              : s.stage === 'DEPLOY'
                ? '佈陣'
                : s.covered
                  ? '接手'
                  : s.stage === 'FINISHED'
                    ? ''
                    : '行動'}
        </b>
        <time className={seconds !== null && seconds <= 10 ? 'urgent' : ''}>
          {s.stage === 'FINISHED' ? '' : seconds === null ? '∞' : String(seconds) + ' 秒'}
        </time>
      </div>
      {s.covered ? (
        <section className="vmask panel">
          <small>本機雙人 · 換手</small>
          <h1>
            請交給{s.seat === 0 ? '玩家一' : '玩家二'} · {name(s.seat)}
          </h1>
          <p>確認前，雙方手牌與佈陣均不顯示。</p>
          <button
            className="btn btn-own"
            onClick={() => {
              game.confirm(s.revision);
              refresh();
            }}
          >
            我已接手
          </button>
        </section>
      ) : s.stage === 'DEPLOY' ? (
        <Deploy game={game} s={s} refresh={refresh} setup={setup} />
      ) : v ? (
        <Battle
          key={s.revision}
          v={v}
          s={s}
          name={name}
          seconds={seconds}
          again={again}
          setup={setup}
          send={(a) => {
            game.submit(s.revision, a);
            refresh();
          }}
        />
      ) : null}
    </main>
  );
}
function Deploy({
  game,
  s,
  refresh,
  setup,
}: {
  game: LocalV2Match;
  s: V2Snapshot;
  refresh: () => void;
  setup: () => void;
}) {
  const [tool, pick] = useState<UnitType | 'REMOVE'>('REMOVE');
  const [message, hint] = useState('');
  const units = army(s.seat, s.placed);
  const cost = units.reduce((n, u) => n + rules.units[u.type].cost, 0);
  const edit = (items: typeof s.placed) => {
    hint(game.edit(s.revision, items) ? '' : '請確認佈陣區、點數、主帥底排與兵種上限。');
    refresh();
  };
  const zone = rules.deployment.rows[s.seat].flatMap((y) =>
    Array.from({ length: 7 }, (_, x) => ({ x, y })),
  );
  return (
    <div className="vgrid">
      <div className="vmap">
        <Board
          viewer={s.seat}
          units={units}
          zone={zone}
          onCell={(position) => {
            const rest = s.placed.filter(
              (u) => u.position.x !== position.x || u.position.y !== position.y,
            );
            edit(tool === 'REMOVE' ? rest : [...rest, { position, type: tool }]);
          }}
        />
      </div>
      <section className="panel vpanel">
        <small>
          軍備 {cost} / 20 棋子 {units.length} / 7
        </small>
        <h2>選擇陣型</h2>
        <div className="seg">
          {FORMATION_PRESET_IDS.map((id) => (
            <button
              key={id}
              onClick={() => {
                edit(formation(s.seat, id));
              }}
            >
              {PRESET_NAME[id]}
            </button>
          ))}
        </div>
        <h3>自訂佈陣</h3>
        <p>選兵種後點下方兩排放置或替換。主帥須在底排，所在格將成為本陣。</p>
        <div className="seg">
          {UNIT_TYPES.map((k) => (
            <button
              key={k}
              aria-pressed={tool === k}
              onClick={() => {
                pick(k);
              }}
            >
              <span className="tool-token" aria-hidden>
                {UNIT_GLYPH[k]}
              </span>
              <span>
                {UNIT_NAME[k]} · {rules.units[k].cost}
              </span>
            </button>
          ))}
          <button
            aria-pressed={tool === 'REMOVE'}
            onClick={() => {
              pick('REMOVE');
            }}
          >
            移除
          </button>
        </div>
        <div className="vrow">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              edit([]);
            }}
          >
            清空
          </button>
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => {
              edit(fill(s.seat, s.placed));
            }}
          >
            自動補足
          </button>
        </div>
        <p role="status">{message || '時間到會自動補足。鎖定後無法變更。'}</p>
        <div className="vrow">
          <button className="btn" onClick={setup}>
            重選陣營
          </button>
          <button
            data-lock
            className="btn btn-own"
            disabled={validateCompleteDeployment(units, rules, s.seat).length > 0}
            onClick={() => {
              game.lock(s.revision);
              refresh();
            }}
          >
            鎖定佈陣
          </button>
        </div>
      </section>
    </div>
  );
}
