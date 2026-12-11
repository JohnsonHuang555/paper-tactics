'use client';
/** Preferences in localStorage (per browser). Wrapped: storage may be unavailable. */
import { useCallback, useEffect, useState } from 'react';
import {
  DEFAULT_PREFERENCES,
  parsePreferences,
  PREFERENCES_KEY,
  type Preferences,
} from './model/preferences';

function read(): Preferences {
  try {
    return parsePreferences(window.localStorage.getItem(PREFERENCES_KEY));
  } catch {
    return DEFAULT_PREFERENCES;
  }
}

export function usePreferences(): [Preferences, (p: Preferences) => void, boolean] {
  const [prefs, setPrefs] = useState<Preferences>(DEFAULT_PREFERENCES);
  const [loaded, setLoaded] = useState(false);
  useEffect(() => {
    setPrefs(read());
    setLoaded(true);
  }, []);
  const save = useCallback((p: Preferences) => {
    setPrefs(p);
    try {
      window.localStorage.setItem(PREFERENCES_KEY, JSON.stringify(p));
    } catch {
      /* storage unavailable: keep for this page only */
    }
  }, []);
  return [prefs, save, loaded];
}
