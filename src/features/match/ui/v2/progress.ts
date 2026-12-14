import { browserTimeSource } from '../../browser/browser-time-source';
import type { MatchMode } from '../../runtime/match-settings';
import { LocalV2Match } from '../../runtime/v2-match';
import type { Clan } from '../model/clans';

function key(mode: MatchMode) {
  return 'paper-tactics:session:v2.0:1:' + mode;
}
export function savedClan(mode: MatchMode): Clan | null {
  try {
    const clan = sessionStorage.getItem(key(mode))?.split('|', 1)[0];
    return clan === 'cat' || clan === 'dog' ? clan : null;
  } catch {
    return null;
  }
}
export function persist(mode: MatchMode, clan: Clan, game: LocalV2Match | null) {
  try {
    const data = game?.save(Date.now());
    if (data) sessionStorage.setItem(key(mode), clan + '|' + data);
    else sessionStorage.removeItem(key(mode));
    return true;
  } catch {
    return false;
  }
}
export function restore(mode: MatchMode) {
  try {
    const data = sessionStorage.getItem(key(mode));
    return data ? LocalV2Match.resume(data.slice(4), mode, browserTimeSource, Date.now()) : null;
  } catch {
    return null;
  }
}
