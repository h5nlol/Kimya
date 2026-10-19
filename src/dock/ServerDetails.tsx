// Server-run extras for the Dock results (SPEC B1): PLIP interactions of the selected pose, the preparation log, citations.
import { useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import type { Citation, PrepLogEntry } from '../net/server';
import type { DockResult } from './types';

const label = (t: string) => t.replace(/_/g, ' ');
const safeHref = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : undefined);
const doiOf = (d?: string) => { const t = d?.replace(/^(doi:|https?:\/\/(dx\.)?doi\.org\/)/i, '').trim(); return t && /^10\.\S+$/.test(t) ? t : undefined; };

export function logLine(e: PrepLogEntry): { tool?: string; text: string } {
  if (typeof e === 'string') return { text: e };
  const tool = [e.tool, e.version].filter(Boolean).join(' ') || undefined;
  return { tool, text: [e.step, e.message, e.detail].filter(Boolean).join(': ') };
}

function Accordion({ title, children, defaultOpen = false }: { title: string; children: React.ReactNode; defaultOpen?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  return (
    <div className="dock-subblock">
      <button type="button" className="dock-accordion-header" aria-expanded={open} onClick={() => setOpen((v) => !v)}>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}
        <span>{title}</span>
      </button>
      {open && children}
    </div>
  );
}

function Cite({ c }: { c: Citation }) {
  if (typeof c === 'string') return <li>{c}</li>;
  const doi = doiOf(c.doi), href = safeHref(c.url);
  return (
    <li>
      {c.tool && <strong>{c.tool}. </strong>}{c.citation}
      {doi && <> <a href={`https://doi.org/${doi}`} target="_blank" rel="noopener noreferrer">doi:{doi}<ExternalLink size={10} aria-hidden /></a></>}
      {href && <> <a href={href} target="_blank" rel="noopener noreferrer">link<ExternalLink size={10} aria-hidden /></a></>}
    </li>
  );
}

export function ServerDetails({ server, sel }: { server: NonNullable<DockResult['server']>; sel: number }) {
  const list = server.interactions[sel];
  return (
    <>
      {!!server.warnings?.length && (
        <div className="dock-alert" role="note">
          <AlertTriangle size={16} aria-hidden />
          <span>{server.warnings.join(' ')}</span>
        </div>
      )}
      <Accordion title={`Interactions, pose #${sel + 1} (PLIP)${list ? ` (${list.length})` : ''}`} defaultOpen>
        {!list ? (
          <div className="dock-muted">PLIP was run on the top {server.interactions.length || 3} poses only.</div>
        ) : list.length === 0 ? (
          <div className="dock-muted">No interactions found.</div>
        ) : (
          <div className="dock-plip" data-testid="plip-list">
            {list.map((it, i) => (
              <div key={i} className="dock-plip-item">
                <span className="dock-plip-type">{label(it.type)}</span>
                <span>{it.residue}{it.chain ? `:${it.chain}` : ''}</span>
                {it.distance !== undefined && <span className="dock-plip-d">{it.distance.toFixed(2)} Å</span>}
              </div>
            ))}
          </div>
        )}
      </Accordion>
      {server.prepLog.length > 0 && (
        <Accordion title={`Preparation log (${server.prepLog.length})`}>
          <ol className="dock-log">
            {server.prepLog.map((e, i) => { const l = logLine(e); return <li key={i}>{l.tool && <span className="tool">{l.tool} </span>}{l.text}</li>; })}
          </ol>
        </Accordion>
      )}
      {server.citations.length > 0 && (
        <Accordion title="Citations">
          <ul className="dock-cites">{server.citations.map((c, i) => <Cite key={i} c={c} />)}</ul>
        </Accordion>
      )}
    </>
  );
}
