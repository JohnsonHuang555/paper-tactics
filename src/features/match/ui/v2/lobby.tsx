'use client';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  TURN_TIME_OPTIONS,
  type TurnTimeLimit,
  type MatchMode,
} from '../../runtime/match-settings';
import { usePreferences } from '../use-preferences';
import { turnTimeLabel } from '../model/preferences';
import { savedClan, restore, persist } from './progress';
import type { LocalV2Match } from '../../runtime/v2-match';
import { V2App } from './app';
import { clans, opponent, type Clan } from '../model/clans';

export function Lobby({ mode }: { readonly mode: MatchMode }) {
  const [prefs, , loaded] = usePreferences();
  const router = useRouter();
  const [selected, select] = useState<Clan>('cat');
  const [limit, setLimit] = useState<TurnTimeLimit | null>(null);
  const [playing, start] = useState(false);
  const [saved, showSaved] = useState<Clan | null>(null);
  const [resumed, resume] = useState<LocalV2Match | null>(null);
  useEffect(() => {
    showSaved(savedClan(mode));
  }, [mode]);
  const time = limit ?? prefs.turnTime;
  if (playing)
    return (
      <V2App
        mode={mode}
        prefs={prefs}
        resumed={resumed}
        limit={time}
        clan={selected}
        home={() => {
          router.push('/');
        }}
        setup={() => {
          persist(mode, selected, null);
          showSaved(null);
          resume(null);
          start(false);
        }}
      />
    );
  if (saved)
    return (
      <main className="pt landscape" data-theme="chibi">
        <div className="vcurtain">
          <section className="panel vpanel resume-game" role="dialog" aria-label="繼續對局">
            <h1>對局尚未結束</h1>
            <p>
              {clans[saved]} · {mode === 'HOT_SEAT' ? '本機雙人' : '單人對戰'}
            </p>
            <p>進度保留在此分頁，限時局離開期間仍會倒數。</p>
            <button
              className="btn btn-own"
              data-resume
              disabled={!loaded}
              onClick={() => {
                const game = restore(mode);
                if (game) {
                  select(saved);
                  resume(game);
                  start(true);
                } else {
                  window.alert('這份進度無法讀取，請重新開局。');
                  persist(mode, saved, null);
                  showSaved(null);
                }
              }}
            >
              繼續對局
            </button>
            <button
              className="btn"
              onClick={() => {
                if (window.confirm('確定放棄原本的進度並重新選擇陣營？')) {
                  persist(mode, saved, null);
                  showSaved(null);
                }
              }}
            >
              放棄進度，重新開局
            </button>
            <Link href="/">回主選單</Link>
          </section>
        </div>
      </main>
    );
  return (
    <main className="pt landscape clan-lobby" data-theme="chibi">
      <div className="clan-top">
        <Link href="/">← 首頁</Link>
        <span>{mode === 'HOT_SEAT' ? '本機雙人 · 玩家一' : '單人對戰'}</span>
        <Link href="/rules/v2" target="_blank">
          規則 ↗
        </Link>
      </div>
      <h1>選擇陣營</h1>
      <section className="choose" aria-label="陣營">
        {(['cat', 'dog'] as const).map((id) => (
          <button
            key={id}
            data-clan={id}
            aria-pressed={selected === id}
            onClick={() => {
              select(id);
            }}
          >
            <span aria-hidden="true" />
            <b>{clans[id]}</b>
          </button>
        ))}
      </section>
      <div className="confirm-clan">
        <p>
          {mode === 'HOT_SEAT' ? '玩家二' : '電腦'}將加入{clans[opponent(selected)]} · 雙方能力相同
        </p>
        <div className="seg" role="group" aria-label="回合時間">
          {TURN_TIME_OPTIONS.map((t) => (
            <button
              key={turnTimeLabel(t)}
              disabled={!loaded}
              aria-pressed={turnTimeLabel(t) === turnTimeLabel(time)}
              onClick={() => {
                setLimit(t);
              }}
            >
              {t.kind === 'UNLIMITED' ? '不限時' : String(t.seconds) + ' 秒'}
            </button>
          ))}
        </div>
        <button
          className="btn btn-own"
          disabled={!loaded}
          data-act="start"
          onClick={() => {
            start(true);
          }}
        >
          確認陣營
        </button>
        <small>確認後開始 60 秒秘密佈陣</small>
      </div>
    </main>
  );
}
