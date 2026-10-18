import { useState } from 'react';
import type { FormEvent } from 'react';
import { DEFAULT_SERVER_URL, normalizeServerUrl, updateSettings } from '../settings';
import { WAKING_TEXT, useServerHealth } from '../net/serverHealth';
import { Dialog } from './Dialog';

/** File > Settings: the analysis server address and whether it answers (SPEC B1). Empty = offline, everything runs in the browser. */
export function SettingsDialog({ onClose, phone }: { onClose: () => void; phone?: boolean }) {
  const health = useServerHealth();
  const [text, setText] = useState(health.url);
  const norm = normalizeServerUrl(text);
  const invalid = norm === null;
  const dirty = norm !== null && norm !== health.url;
  const apply = (e?: FormEvent) => { e?.preventDefault(); if (norm !== null) updateSettings({ serverUrl: norm }); };
  const st = health.state;
  const tools = st.health ? Object.entries(st.health.tools).filter(([, v]) => v) : [];

  return (
    <Dialog title="Settings" onClose={onClose} phone={phone}>
      <form className="settings-dlg" onSubmit={apply}>
        <label>
          Analysis server
          <input type="url" inputMode="url" className="field" value={text} placeholder="https://… (empty = offline)" autoCapitalize="off" autoCorrect="off" spellCheck={false}
            aria-invalid={invalid} aria-describedby="srv-hint" onChange={(e) => setText(e.target.value)} />
        </label>
        <p id="srv-hint" className="props-note">
          {invalid ? 'Enter a full address starting with http:// or https://.' : 'Trusted ADME values and docking run there. Leave it empty to work fully in your browser; nothing is sent anywhere.'}
        </p>
        <div className="settings-actions">
          <button type="submit" className="btn btn-primary" disabled={invalid || !dirty}>Save</button>
          <button type="button" className="btn" disabled={health.url === DEFAULT_SERVER_URL && text === DEFAULT_SERVER_URL} onClick={() => { setText(DEFAULT_SERVER_URL); updateSettings({ serverUrl: DEFAULT_SERVER_URL }); }}>Reset to default</button>
          {health.url && <button type="button" className="btn" disabled={st.status === 'checking' || st.status === 'waking'} onClick={health.recheck}>{st.status === 'down' ? 'Retry' : 'Check now'}</button>}
        </div>
        <div className="settings-status" role="status" aria-live="polite" data-state={st.status}>
          {st.status === 'off' && 'Offline: no analysis server set. Everything runs in your browser.'}
          {st.status === 'checking' && 'Contacting the server…'}
          {st.status === 'waking' && WAKING_TEXT}
          {st.status === 'down' && `Not reachable: ${st.error ?? 'no answer'}`}
          {st.status === 'ok' && st.health && `Connected. Server version ${st.health.version || 'unknown'}.`}
          {tools.length > 0 && (
            <dl className="settings-tools">{tools.map(([k, v]) => <><dt key={k + 'k'}>{k}</dt><dd key={k + 'v'}>{String(v)}</dd></>)}</dl>
          )}
        </div>
      </form>
    </Dialog>
  );
}
