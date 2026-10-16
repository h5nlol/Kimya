import { describe, expect, it } from 'vitest';
import { _resetSettings, getSettings, updateSettings } from './settings';

describe('settings', () => {
  it('defaults to CPK and survives missing localStorage', () => {
    _resetSettings();
    expect(getSettings()).toEqual({ atomColors: 'cpk', penColor: 'var(--bond)', penWidth: 2 });
    updateSettings({ atomColors: 'jmol' }); // storage write fails silently in node
    expect(getSettings().atomColors).toBe('jmol');
  });

  it('reads and writes localStorage["kimya.settings"], ignoring bad values', () => {
    const store = new Map<string, string>([['kimya.settings', '{"atomColors":"rasmol"}']]);
    (globalThis as { localStorage?: unknown }).localStorage = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v) };
    try {
      _resetSettings();
      expect(getSettings().atomColors).toBe('rasmol');
      updateSettings({ atomColors: 'mono' });
      expect(JSON.parse(store.get('kimya.settings')!)).toEqual({ atomColors: 'mono', penColor: 'var(--bond)', penWidth: 2 });
      updateSettings({ penColor: '#2563eb', penWidth: 8 });
      _resetSettings();
      expect(getSettings()).toMatchObject({ penColor: '#2563eb', penWidth: 8 });
      store.set('kimya.settings', '{"penColor":"red","penWidth":99}');
      _resetSettings();
      expect(getSettings()).toMatchObject({ penColor: 'var(--bond)', penWidth: 2 });
      store.set('kimya.settings', '{"atomColors":"neon"}');
      _resetSettings();
      expect(getSettings().atomColors).toBe('cpk');
    } finally { delete (globalThis as { localStorage?: unknown }).localStorage; _resetSettings(); }
  });
});
