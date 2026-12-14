'use client';
/**
 * Match setup (Phase 3B §6): ruleset and turn time. These become the frozen Runtime Match
 * Settings of the match and cannot change while it runs. Deployment is always 60 s.
 */
import { useEffect, useState } from 'react';
import {
  LOCAL_RULESET_IDS,
  TURN_TIME_OPTIONS,
  type LocalRulesetId,
  type MatchMode,
  type TurnTimeLimit,
} from '../runtime/match-settings';
import { RULESET_LABEL, turnTimeLabel, type Preferences } from './model/preferences';

export interface SetupChoice {
  readonly rulesetId: LocalRulesetId;
  readonly turnTime: TurnTimeLimit;
}

export function SetupScreen(p: {
  readonly preferV2?: boolean;
  readonly mode: MatchMode;
  readonly ready: boolean;
  readonly defaults: Preferences;
  readonly onStart: (c: SetupChoice) => void;
  readonly onV2?: (time: TurnTimeLimit) => void;
  readonly onBack: () => void;
}) {
  const initial = p.preferV2 && p.onV2 ? 'v2.0' : p.defaults.rulesetId;
  const [rulesetId, setRuleset] = useState<LocalRulesetId | 'v2.0'>(initial);
  const [turnTime, setTurnTime] = useState<TurnTimeLimit>(p.defaults.turnTime);
  useEffect(() => {
    setRuleset(initial);
    setTurnTime(p.defaults.turnTime);
  }, [p.defaults, initial]);
  const same = (a: TurnTimeLimit, b: TurnTimeLimit) => JSON.stringify(a) === JSON.stringify(b);
  return (
    <div className="page">
      <h1 className="brand" style={{ fontSize: 30 }}>
        {p.mode === 'PLAYER_VS_AI' ? '單人對戰' : '本機雙人'}
        <small>
          {p.mode === 'PLAYER_VS_AI'
            ? rulesetId === 'v2.0'
              ? '對手：AI（回合內搜尋）'
              : '對手：AI（BASELINE）'
            : '兩位玩家輪流使用同一台裝置'}
        </small>
      </h1>
      <div className="panel" style={{ marginTop: 20 }}>
        <div className="field" style={{ marginTop: 0 }}>
          <h3>規則版本</h3>
          <div className="seg" role="group" aria-label="規則版本">
            {p.onV2 && (
              <button
                type="button"
                data-ruleset="v2.0"
                aria-pressed={rulesetId === 'v2.0'}
                onClick={() => {
                  setRuleset('v2.0');
                }}
              >
                v2.0 卡牌戰
              </button>
            )}
            {LOCAL_RULESET_IDS.map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={rulesetId === id}
                data-ruleset={id}
                onClick={() => {
                  setRuleset(id);
                }}
              >
                {RULESET_LABEL[id]}
              </button>
            ))}
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            {rulesetId === 'v2.0'
              ? '試玩版 · 每回合 AP 成長至 10，所有移動與攻擊都要出牌。'
              : rulesetId === 'v1.4-playtest'
                ? '試玩版：騎兵基本移動直線 1~2 格，其餘同 v1.3（尚未完成平衡驗證）。'
                : '正式版：騎兵基本移動 1 格。'}
          </p>
        </div>
        <div className="field">
          <h3>回合時間</h3>
          <div className="seg" role="group" aria-label="回合時間">
            {TURN_TIME_OPTIONS.map((t) => (
              <button
                key={turnTimeLabel(t)}
                type="button"
                aria-pressed={same(t, turnTime)}
                data-turn-time={t.kind === 'UNLIMITED' ? 'unlimited' : t.seconds}
                onClick={() => {
                  setTurnTime(t);
                }}
              >
                {t.kind === 'UNLIMITED' ? '∞ 不限時' : `${t.seconds} 秒`}
              </button>
            ))}
          </div>
          <p className="small muted" style={{ margin: '6px 0 0' }}>
            佈陣時間固定 60 秒。開始後設定不能更改。
          </p>
        </div>
      </div>
      <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        <button type="button" className="btn btn-ghost" onClick={p.onBack}>
          返回
        </button>
        <a
          className="btn btn-ghost"
          href={
            rulesetId === 'v2.0' ? (p.preferV2 ? '/rules/v2?theme=sengoku' : '/rules/v2') : '/rules'
          }
          target="_blank"
          rel="noreferrer"
          data-act="rules"
        >
          遊戲規則
        </a>
        <button
          type="button"
          className="btn btn-own"
          disabled={!p.ready}
          data-act="start"
          onClick={() => {
            if (rulesetId === 'v2.0') p.onV2?.(turnTime);
            else p.onStart({ rulesetId, turnTime });
          }}
        >
          開始佈陣
        </button>
      </div>
    </div>
  );
}
