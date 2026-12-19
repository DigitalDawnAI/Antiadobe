// Small settings kept in localStorage so they can be read synchronously.
import { useSyncExternalStore } from 'react';

export interface Prefs {
  passphrase: string;
  voice: string;
  playbackRate: number;
  /** null = never delete played items. */
  autoDeletePlayedDays: number | null;
  lastItemId: string | null;
}

const KEY = 'ttm-prefs';
export const RATES = [0.8, 1, 1.15, 1.25, 1.5, 1.75, 2];
const DEFAULTS: Prefs = {
  passphrase: '',
  voice: 'af_heart',
  playbackRate: 1,
  autoDeletePlayedDays: 7,
  lastItemId: null,
};

function load(): Prefs {
  try {
    return { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
  } catch {
    return { ...DEFAULTS };
  }
}

let current: Prefs = load();
const listeners = new Set<() => void>();

export function getPrefs(): Prefs {
  return current;
}

export function setPrefs(patch: Partial<Prefs>): void {
  current = { ...current, ...patch };
  localStorage.setItem(KEY, JSON.stringify(current));
  for (const l of listeners) l();
}

export function subscribePrefs(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function usePrefs(): Prefs {
  return useSyncExternalStore(subscribePrefs, getPrefs, getPrefs);
}
