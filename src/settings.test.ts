import { describe, expect, it } from 'vitest';
import { DEFAULT_SERVER_URL, _resetSettings, getSettings, normalizeServerUrl, updateSettings } from './settings';

describe('settings', () => {
  it('defaults to CPK and survives missing localStorage', () => {
    _resetSettings();
    expect(getSettings()).toEqual({ atomColors: 'cpk', penColor: 'var(--bond)', penWidth: 2, serverUrl: DEFAULT_SERVER_URL });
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
      expect(JSON.parse(store.get('kimya.settings')!)).toEqual({ atomColors: 'mono', penColor: 'var(--bond)', penWidth: 2, serverUrl: DEFAULT_SERVER_URL });
      updateSettings({ penColor: '#2563eb', penWidth: 8 });
      _resetSettings();
      expect(getSettings()).toMatchObject({ penColor: '#2563eb', penWidth: 8 });
      store.set('kimya.settings', '{"penColor":"red","penWidth":99}');
      _resetSettings();
      expect(getSettings()).toMatchObject({ penColor: 'var(--bond)', penWidth: 2 });
      updateSettings({ serverUrl: 'https://kimya.example.org/' });
      expect(JSON.parse(store.get('kimya.settings')!).serverUrl).toBe('https://kimya.example.org/');
      _resetSettings();
      expect(getSettings().serverUrl).toBe('https://kimya.example.org'); // normalised on load
      store.set('kimya.settings', '{"serverUrl":"javascript:alert(1)"}');
      _resetSettings();
      expect(getSettings().serverUrl).toBe(DEFAULT_SERVER_URL); // not http(s): back to the default
      store.set('kimya.settings', '{"atomColors":"neon"}');
      _resetSettings();
      expect(getSettings().atomColors).toBe('cpk');
    } finally { delete (globalThis as { localStorage?: unknown }).localStorage; _resetSettings(); }
  });
});

describe('normalizeServerUrl', () => {
  it('accepts http(s), trims trailing slashes, keeps a path, empty = offline', () => {
    expect(normalizeServerUrl(' https://a.hf.space/ ')).toBe('https://a.hf.space');
    expect(normalizeServerUrl('http://localhost:7860')).toBe('http://localhost:7860');
    expect(normalizeServerUrl('https://x.org/kimya/')).toBe('https://x.org/kimya');
    expect(normalizeServerUrl('')).toBe('');
    expect(normalizeServerUrl('/api/kimya/')).toBe('/api/kimya');
    expect(normalizeServerUrl('//evil.example')).toBeNull();
    expect(normalizeServerUrl('ftp://x')).toBeNull();
    expect(normalizeServerUrl('not a url')).toBeNull();
  });
});
