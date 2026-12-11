/**
 * Player preferences (設定 page): defaults for the setup screen and display options. They are
 * read when a match is SET UP; a running match keeps its own frozen Runtime Match Settings.
 */
import {
  DEFAULT_LOCAL_RULESET_ID,
  DEFAULT_TURN_TIME,
  LOCAL_RULESET_IDS,
  TURN_TIME_OPTIONS,
  type LocalRulesetId,
  type TurnTimeLimit,
} from '../../runtime/match-settings';
import type { AnimationSpeed } from '../../store/presentation-store';

export const ANIMATION_SPEEDS: readonly AnimationSpeed[] = ['NORMAL', 'FAST', 'SIMPLE', 'OFF'];
export const ANIMATION_SPEED_LABEL: Record<AnimationSpeed, string> = {
  NORMAL: '正常（預設）',
  FAST: '快速（約 2 倍速）',
  SIMPLE: '簡化',
  OFF: '關閉',
};

export interface Preferences {
  readonly rulesetId: LocalRulesetId;
  readonly turnTime: TurnTimeLimit;
  /** Reduce motion (lifts / hover enlarge / spinning rings off). */
  readonly reduceMotion: boolean;
  /** Phase 3C: battle animation speed (display only; never affects the game). */
  readonly animationSpeed: AnimationSpeed;
}

export const DEFAULT_PREFERENCES: Preferences = {
  rulesetId: DEFAULT_LOCAL_RULESET_ID,
  turnTime: DEFAULT_TURN_TIME,
  reduceMotion: false,
  animationSpeed: 'NORMAL',
};

export const PREFERENCES_KEY = 'paper-tactics:prefs:v1';

/** Parse stored JSON leniently: anything unknown falls back to the default value. */
export function parsePreferences(raw: string | null): Preferences {
  if (raw === null) return DEFAULT_PREFERENCES;
  let v: unknown;
  try {
    v = JSON.parse(raw);
  } catch {
    return DEFAULT_PREFERENCES;
  }
  if (typeof v !== 'object' || v === null) return DEFAULT_PREFERENCES;
  const o = v as Record<string, unknown>;
  const rulesetId =
    LOCAL_RULESET_IDS.find((r) => r === o['rulesetId']) ?? DEFAULT_PREFERENCES.rulesetId;
  const t = o['turnTime'];
  const turnTime =
    TURN_TIME_OPTIONS.find((opt) => JSON.stringify(opt) === JSON.stringify(t)) ??
    DEFAULT_PREFERENCES.turnTime;
  const animationSpeed =
    ANIMATION_SPEEDS.find((x) => x === o['animationSpeed']) ?? DEFAULT_PREFERENCES.animationSpeed;
  return { rulesetId, turnTime, reduceMotion: o['reduceMotion'] === true, animationSpeed };
}

export const turnTimeLabel = (t: TurnTimeLimit): string =>
  t.kind === 'UNLIMITED' ? '不限時' : `${t.seconds} 秒`;

export const RULESET_LABEL: Record<LocalRulesetId, string> = {
  'v1.4-playtest': 'v1.4 試玩版（預設）',
  'v1.3': 'v1.3 正式版',
};
