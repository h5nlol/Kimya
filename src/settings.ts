// App settings, persisted in localStorage['kimya.settings']. A tiny external store read through useSyncExternalStore,
// so any component (including DocView/Viewer3D used outside the app tree) can subscribe without a provider.
import { useSyncExternalStore } from 'react';
import type { ColorScheme, Settings } from './types';

const KEY = 'kimya.settings';
const SCHEMES: ColorScheme[] = ['cpk', 'jmol', 'rasmol', 'mono'];
const DEFAULTS: Settings = { atomColors: 'cpk' };

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    return { atomColors: SCHEMES.includes(raw?.atomColors as ColorScheme) ? (raw!.atomColors as ColorScheme) : DEFAULTS.atomColors };
  } catch { return DEFAULTS; }
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings { return (current ??= load()); }

export function updateSettings(patch: Partial<Settings>): void {
  const prev = getSettings();
  const next = { ...prev, ...patch };
  if (next.atomColors === prev.atomColors) return;
  current = next;
  try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode / storage disabled */ }
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => { listeners.add(l); return () => { listeners.delete(l); }; };

/** Current settings + updater; re-renders on change. */
export function useSettings(): { settings: Settings; update: (patch: Partial<Settings>) => void } {
  const settings = useSyncExternalStore(subscribe, getSettings, getSettings);
  return { settings, update: updateSettings };
}

/** Test helper: forget the cached value so the next read re-loads from storage. */
export function _resetSettings(): void { current = null; }
