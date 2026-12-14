'use client';
/** 設定: defaults for new matches + display. A running match keeps its own settings. */
import Link from 'next/link';
import { LOCAL_RULESET_IDS, TURN_TIME_OPTIONS } from '../runtime/match-settings';
import {
  ANIMATION_SPEED_LABEL,
  ANIMATION_SPEEDS,
  RULESET_LABEL,
  turnTimeLabel,
} from './model/preferences';
import { usePreferences } from './use-preferences';

export function SettingsScreen({ sengoku }: { readonly sengoku: boolean }) {
  const [prefs, save, loaded] = usePreferences();
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  return (
    <div
      data-theme={sengoku ? 'sengoku' : 'ink'}
      className={`pt ${sengoku ? 'landscape field-guide' : ''} ${prefs.reduceMotion ? 'reduce' : ''}`}
    >
      <main className="page">
        <Link href={sengoku ? '/?theme=sengoku' : '/'} className="btn btn-sm btn-ghost">
          ← 首頁
        </Link>
        <h1 className="brand" style={{ fontSize: 30, marginTop: 16 }}>
          設定
        </h1>
        <div className="panel" style={{ marginTop: 16, opacity: loaded ? 1 : 0.6 }}>
          <div className="field" style={{ marginTop: 0 }}>
            <h3>預設規則版本</h3>
            {sengoku && <p>以下版本套用於水墨版。戰國篇預選 v2.0 卡牌戰。</p>}
            <div className="seg">
              {LOCAL_RULESET_IDS.map((id) => (
                <button
                  key={id}
                  type="button"
                  aria-pressed={prefs.rulesetId === id}
                  onClick={() => {
                    save({ ...prefs, rulesetId: id });
                  }}
                >
                  {RULESET_LABEL[id]}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <h3>預設回合時間</h3>
            <div className="seg">
              {TURN_TIME_OPTIONS.map((t) => (
                <button
                  key={turnTimeLabel(t)}
                  type="button"
                  aria-pressed={same(t, prefs.turnTime)}
                  onClick={() => {
                    save({ ...prefs, turnTime: t });
                  }}
                >
                  {t.kind === 'UNLIMITED' ? '∞ 不限時' : `${t.seconds} 秒`}
                </button>
              ))}
            </div>
          </div>
          <div className="field">
            <h3>戰鬥動畫速度</h3>
            <div className="seg" data-anim-speed>
              {ANIMATION_SPEEDS.map((sp) => (
                <button
                  key={sp}
                  type="button"
                  aria-pressed={prefs.animationSpeed === sp}
                  data-speed={sp}
                  onClick={() => {
                    save({ ...prefs, animationSpeed: sp });
                  }}
                >
                  {ANIMATION_SPEED_LABEL[sp]}
                </button>
              ))}
            </div>
            <p className="small muted" style={{ margin: '6px 0 0' }}>
              只影響畫面演出；傷害、AP、計時與勝負不受影響。「減少動態」或系統的減少動態設定會改為簡化。
            </p>
          </div>
          <div className="field">
            <h3>動態效果</h3>
            <div className="seg">
              <button
                type="button"
                aria-pressed={!prefs.reduceMotion}
                onClick={() => {
                  save({ ...prefs, reduceMotion: false });
                }}
              >
                標準
              </button>
              <button
                type="button"
                aria-pressed={prefs.reduceMotion}
                onClick={() => {
                  save({ ...prefs, reduceMotion: true });
                }}
              >
                減少動態
              </button>
            </div>
          </div>
          <p className="small muted" style={{ marginBottom: 0 }}>
            設定只影響之後開始的對局；進行中的對局不會改變。
          </p>
        </div>
      </main>
    </div>
  );
}
