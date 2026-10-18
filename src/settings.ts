// App settings, persisted in localStorage['kimya.settings']. A tiny external store read through useSyncExternalStore,
// so any component (including DocView/Viewer3D used outside the app tree) can subscribe without a provider.
import { useSyncExternalStore } from 'react';
import type { ColorScheme, Settings } from './types';

const KEY = 'kimya.settings';
const SCHEMES: ColorScheme[] = ['cpk', 'jmol', 'rasmol', 'mono'];
export const PEN_MIN = 0.5, PEN_MAX = 24;
/** "https://host/" -> "https://host"; a same-origin path ("/api/kimya") is kept; null for anything else. Empty input is the offline setting (''). */
export function normalizeServerUrl(s: string): string | null {
  const t = s.trim();
  if (!t) return '';
  if (/^\/(?!\/)[\w./~-]*$/.test(t)) return t.replace(/\/+$/, '') || null;
  try {
    const u = new URL(t);
    return u.protocol === 'http:' || u.protocol === 'https:' ? (u.origin + u.pathname).replace(/\/+$/, '') : null;
  } catch { return null; }
}
/** Default: the same-origin proxy that holds the Hugging Face token (api/kimya). VITE_KIMYA_SERVER overrides it; set but empty = offline. */
const ENV_URL = import.meta.env.VITE_KIMYA_SERVER;
export const DEFAULT_SERVER_URL = normalizeServerUrl(typeof ENV_URL === 'string' ? ENV_URL : '/api/kimya') ?? '';
const DEFAULTS: Settings = { atomColors: 'cpk', penColor: 'var(--bond)', penWidth: 2, serverUrl: DEFAULT_SERVER_URL };

function load(): Settings {
  try {
    const raw = JSON.parse(localStorage.getItem(KEY) ?? 'null') as Partial<Settings> | null;
    const w = Number(raw?.penWidth);
    return {
      atomColors: SCHEMES.includes(raw?.atomColors as ColorScheme) ? (raw!.atomColors as ColorScheme) : DEFAULTS.atomColors,
      penColor: typeof raw?.penColor === 'string' && /^(#[0-9a-f]{6}|var\(--bond\))$/i.test(raw.penColor) ? raw.penColor : DEFAULTS.penColor,
      penWidth: w >= PEN_MIN && w <= PEN_MAX ? w : DEFAULTS.penWidth,
      serverUrl: (typeof raw?.serverUrl === 'string' ? normalizeServerUrl(raw.serverUrl) : null) ?? DEFAULTS.serverUrl, // '' saved on purpose = offline
    };
  } catch { return DEFAULTS; }
}

let current: Settings | null = null;
const listeners = new Set<() => void>();

export function getSettings(): Settings { return (current ??= load()); }

export function updateSettings(patch: Partial<Settings>): void {
  const prev = getSettings();
  const next = { ...prev, ...patch };
  if (next.atomColors === prev.atomColors && next.penColor === prev.penColor && next.penWidth === prev.penWidth && next.serverUrl === prev.serverUrl) return;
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
