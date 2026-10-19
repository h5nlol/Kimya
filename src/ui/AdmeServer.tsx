// "Trusted analysis (server)" results for the ADME tab (SPEC B1): values grouped like the local panel, every value with a source chip
// (tool + version) whose popover holds the citation / DOI, and the local quick estimate beside it where both exist.
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight, ExternalLink } from 'lucide-react';
import type { Adme } from '../types';
import type { AdmeResponse, AdmeValue, ValueKind } from '../net/server';

const neg = (s: string) => s.replace('-', '−');
const num = (n: number) => neg(String(+n.toFixed(3)));
const safeHref = (u?: string) => (u && /^https?:\/\//i.test(u) ? u : undefined);
const doiHref = (d?: string) => { const t = d?.replace(/^(doi:|https?:\/\/(dx\.)?doi\.org\/)/i, '').trim(); return t && /^10\.\S+$/.test(t) ? { text: t, href: `https://doi.org/${t}` } : undefined; };

export function fmtValue(v: AdmeValue['value'], unit?: string): string {
  if (v === null || v === undefined || v === '') return '—';
  if (typeof v === 'boolean') return v ? 'Yes' : 'No';
  const s = typeof v === 'number' ? num(v) : String(v);
  return unit ? `${s} ${unit}` : s;
}

const KIND_TEXT: Record<ValueKind, string> = {
  computed: 'Computed directly from the structure.',
  model: 'Predicted by a trained model: an estimate, not a measurement.',
  experimental: 'A measured value looked up in a database for this compound.',
};

/** Local quick-estimate counterparts, matched on the server's key or label (letters and digits only, lower case). */
const LOCAL: [RegExp, (a: Adme) => string][] = [
  [/^(mw|molecularweight|molwt|molweight)$/, (a) => `${neg(a.mw.toFixed(2))} g/mol`],
  [/^(heavyatoms|numheavyatoms|heavyatomcount|nheavy)$/, (a) => String(a.heavy)],
  [/^(aromaticheavyatoms|aromheavyatoms|numaromaticheavyatoms|naromheavy)$/, (a) => String(a.aromHeavy)],
  [/^(fsp3|fractioncsp3)$/, (a) => neg(a.fsp3.toFixed(2))],
  [/^(rotatablebonds|rotb|numrotatablebonds|nrotb)$/, (a) => String(a.rotb)],
  [/^(hba|hbondacceptors|numhba|hbondacceptor)$/, (a) => String(a.hba)],
  [/^(hbd|hbonddonors|numhbd|hbonddonor)$/, (a) => String(a.hbd)],
  [/^(mr|molarrefractivity|crippenmr)$/, (a) => neg(a.mr.toFixed(2))],
  [/^(tpsa|topologicalpolarsurfacearea)$/, (a) => `${neg(a.tpsa.toFixed(2))} Å²`],
  [/^(logp|crippenlogp|wlogp|wildmancrippenlogp)$/, (a) => neg(a.wlogp.toFixed(2))],
];
const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
export function localCounterpart(v: AdmeValue, adme: Adme | null): string | null {
  if (!adme) return null;
  const hit = LOCAL.find(([re]) => re.test(norm(v.key)) || re.test(norm(v.label)));
  return hit ? hit[1](adme) : null;
}

function Group({ title, children }: { title: string; children: ReactNode }) {
  const [open, setOpen] = useState(true);
  return (
    <section className="agrp">
      <h3><button type="button" className="agrp-head" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />}{title}
      </button></h3>
      {open && <div className="agrp-body">{children}</div>}
    </section>
  );
}

function SourcePopover({ v }: { v: AdmeValue }) {
  const doi = doiHref(v.source.doi), link = safeHref(v.url) ?? safeHref(v.source.url);
  return (
    <div className="apop" role="note">
      <p><strong>{v.source.tool} {v.source.version}</strong>. {KIND_TEXT[v.kind]}</p>
      {v.note && <p>{v.note}</p>}
      {v.source.citation && <p className="cite">{v.source.citation}</p>}
      {doi && <p className="cite"><a href={doi.href} target="_blank" rel="noopener noreferrer">doi:{doi.text}<ExternalLink size={11} aria-hidden /></a></p>}
      {link && <p className="cite"><a href={link} target="_blank" rel="noopener noreferrer">Open the source record<ExternalLink size={11} aria-hidden /></a></p>}
    </div>
  );
}

export function AdmeServerResults({ res, local, stale }: { res: AdmeResponse; local: Adme | null; stale: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!(e.target as Element).closest('.src-chip, .apop')) setOpen(null); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); setOpen(null); } };
    document.addEventListener('pointerdown', away);
    document.addEventListener('keydown', esc, true);
    return () => { document.removeEventListener('pointerdown', away); document.removeEventListener('keydown', esc, true); };
  }, [open]);

  const groups: { name: string; items: AdmeValue[] }[] = [];
  for (const v of res.values) {
    let g = groups.find((x) => x.name === v.group);
    if (!g) groups.push((g = { name: v.group, items: [] }));
    g.items.push(v);
  }
  // Lead with the most accurate value (bench/adme-targets/REPORT.md section 3): a measurement, then PubChem's XLOGP3, then the Crippen estimate, then logD.
  const LIPO_ORDER = ['pubchem_exp_logp', 'pubchem_xlogp3', 'logp'];
  const lipo = groups.find((x) => x.name === 'Lipophilicity');
  if (lipo) {
    const rank = (v: AdmeValue) => { const i = LIPO_ORDER.indexOf(v.key); return i < 0 ? LIPO_ORDER.length : i; };
    lipo.items = lipo.items.map((v, i) => ({ v, i })).sort((a, b) => rank(a.v) - rank(b.v) || a.i - b.i).map((x) => x.v);
  }
  const anyLocal = res.values.some((v) => localCounterpart(v, local));

  return (
    <div className={'adme-server' + (stale ? ' stale' : '')} data-testid="adme-server">
      <h3 className="adme-h">Trusted analysis (server)</h3>
      {res.warnings.length > 0 && <ul className="adme-warn">{res.warnings.map((w, i) => <li key={i} className="props-note">{w}</li>)}</ul>}
      {anyLocal && (
        <div className="srow srow-head" aria-hidden>
          <span /><span>Trusted (server)</span><span>Quick estimate (in browser)</span>
        </div>
      )}
      <div className="adme-cols">
        {groups.map((g) => (
          <Group key={g.name} title={g.name}>
            {g.items.map((v, i) => {
              const id = `${g.name}/${v.key || v.label}/${i}`;
              const isOpen = open === id;
              const loc = localCounterpart(v, local);
              return (
                <div key={id} className={'srow' + (isOpen ? ' open' : '')} data-key={v.key}>
                  <div className="alab"><span>{v.label}</span></div>
                  <div className="aval num sval">
                    <span className="sval-v">{fmtValue(v.value, v.unit)}</span>
                    {v.kind !== 'computed' && <span className="kind-tag">{v.kind === 'model' ? 'predicted' : 'experimental'}</span>}
                    <button type="button" className="src-chip" aria-expanded={isOpen} aria-label={`Source of ${v.label}: ${v.source.tool} ${v.source.version}`} onClick={() => setOpen(isOpen ? null : id)}>
                      {v.source.tool}{v.source.version ? ` ${v.source.version}` : ''}
                    </button>
                  </div>
                  {loc !== null && <div className="aval num sloc"><span className="sloc-l">Quick estimate: </span>{loc}</div>}
                  {isOpen && <SourcePopover v={v} />}
                </div>
              );
            })}
          </Group>
        ))}
        {res.species74.length > 0 && (
          <Group title="Protonation at pH 7.4">
            {res.species74.map((s, i) => (
              <div key={i} className="srow srow-species">
                <div className="alab"><span>{i === 0 ? 'Major species' : `Species ${i + 1}`}</span></div>
                <div className="aval num"><bdi>{s.smiles}</bdi>{s.fraction !== undefined && <> ({Math.round(s.fraction * 100)}%)</>}</div>
              </div>
            ))}
            <p className="props-note">Dimorphite-DL, pH 6.4–8.4.</p>
          </Group>
        )}
      </div>
      <p className="props-note">Computed on the Kimya server with the tools named on each value; tap a source for its citation. Predictions are estimates, not measurements.</p>
    </div>
  );
}
