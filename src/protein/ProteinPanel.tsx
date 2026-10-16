import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight, Info, Loader2, Search, X } from 'lucide-react';
import { PAGE_SIZE, details, fetchLigandSmiles, fetchStructure, search } from './rcsb';
import type { EntryRow, StructureFile } from './rcsb';
import type { SiteLigand } from './molstar';
import type { FocusReq } from './ProteinViewer';
import { ProteinInfoCard } from './ProteinInfoCard';

// Thin wrapper only; the Mol* chunk itself is imported inside ProteinViewer when it first mounts.
const ProteinViewer = lazy(() => import('./ProteinViewer').then((m) => ({ default: m.ProteinViewer })));

type Props = {
  phone: boolean;
  active: boolean;
  onLoaded?: (id: string) => void;
};
type Results = { query: string; page: number; total: number; rows: EntryRow[] };
type Loaded = { id: string; file: StructureFile };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MAX_TAGS = 5;

function Meta({ r }: { r: EntryRow }) {
  const parts = [r.organisms.slice(0, 2).join(', '), r.resolution != null ? `${r.resolution} Å` : '', r.method].filter(Boolean);
  return <span className="prot-meta">{parts.join(' · ')}</span>;
}

/** Inserts a SMILES string into the 2D canvas via the app's paste event pipeline. */
function insertSmilesInto2D(smiles: string): boolean {
  if (typeof window === 'undefined') return false;
  let ev: ClipboardEvent;
  try {
    const dt = new DataTransfer();
    dt.setData('text/plain', smiles);
    ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
  } catch {
    ev = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
  }
  if (!ev.clipboardData) {
    Object.defineProperty(ev, 'clipboardData', {
      value: {
        getData: (t: string) => (t === 'text/plain' ? smiles : ''),
        items: [],
        files: [],
      },
    });
  }
  return window.dispatchEvent(ev);
}

/** Protein tab of the 3D pane: RCSB search list (left column / phone sheet) + Mol* viewer + Info card + our own controls. */
export function ProteinPanel({ phone, active, onLoaded }: Props) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [entryRow, setEntryRow] = useState<EntryRow | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(true);
  const [infoOpen, setInfoOpen] = useState(true);
  const [seqOpen, setSeqOpen] = useState(true);
  const [compOpen, setCompOpen] = useState(!phone);
  const [focusReq, setFocusReq] = useState<FocusReq | null>(null);
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [drawErr, setDrawErr] = useState<string | null>(null);
  const [cartoon, setCartoon] = useState(true);
  const [surface, setSurface] = useState(false);
  const [ligand, setLigand] = useState(true);
  const [labels, setLabels] = useState(true);
  const [site, setSite] = useState(false);
  const [ligands, setLigands] = useState<SiteLigand[]>([]);
  const [ligKey, setLigKey] = useState<string | null>(null);
  const [resetKey, setResetKey] = useState(0);
  const [siteRes, setSiteRes] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => { if (active && !phone && listOpen) input.current?.focus({ preventScroll: true }); }, [active, phone, listOpen]);

  const run = useCallback(async (query: string, page: number) => {
    const q = query.trim();
    if (!q) return;
    abort.current?.abort();
    const ac = new AbortController();
    abort.current = ac;
    setSearching(true); setSearchErr(null);
    try {
      const found = await search(q, page, ac.signal);
      const rows = await details(found.ids, ac.signal);
      if (ac.signal.aborted) return;
      setResults({ query: q, page, total: found.total, rows });
    } catch (e) {
      if (!ac.signal.aborted) setSearchErr(errMsg(e));
    } finally {
      if (!ac.signal.aborted) setSearching(false);
    }
  }, []);

  const submit = (e: FormEvent) => { e.preventDefault(); void run(text, 0); };

  const load = async (id: string) => {
    setLoadingId(id); setLoadErr(null);
    try {
      const file = await fetchStructure(id);
      setLoaded({ id, file });
      setLigands([]); setLigKey(null); setSite(false); setSiteRes([]);
      setListOpen(false); // the viewer gets the whole pane; the Search button brings the list back
      setInfoOpen(true);
      setSeqOpen(true);
      setCompOpen(!phone);
      bar.current?.scrollTo({ left: 0 });

      // Fetch or look up EntryRow details for Info Card
      const found = results?.rows.find((r) => r.id.toUpperCase() === id.toUpperCase());
      if (found) {
        setEntryRow(found);
      } else {
        void details([id]).then((rows) => {
          if (rows[0]) setEntryRow(rows[0]);
        }).catch(() => { /* keep null */ });
      }

      onLoaded?.(id);
    } catch (e) {
      setLoadErr(`Could not load ${id}: ${errMsg(e)}`);
    } finally {
      setLoadingId(null);
    }
  };

  const onLigands = useCallback((l: SiteLigand[]) => { setLigands(l); setLigKey(l[0]?.key ?? null); }, []);

  const onFocusLigand = useCallback((compId: string, name?: string) => {
    setFocusReq({ compId, name });
  }, []);

  const onDraw2D = useCallback(async (compId: string) => {
    setDrawingId(compId);
    setDrawErr(null);
    try {
      const smiles = await fetchLigandSmiles(compId);
      insertSmilesInto2D(smiles);
    } catch (e) {
      setDrawErr(`Failed to draw ligand ${compId}: ${errMsg(e)}`);
    } finally {
      setDrawingId(null);
    }
  }, []);

  const pages = results ? Math.max(1, Math.ceil(results.total / PAGE_SIZE)) : 1;
  const ligLabel = (l: SiteLigand) => (ligands.filter((x) => x.comp === l.comp).length > 1 ? `${l.comp} · chain ${l.chain} ${l.seq}` : l.comp);
  const siteKey = site ? ligKey : null;

  const showList = listOpen;
  const list = (
    <aside className={'prot-list' + (phone ? ' sheet' : '')} aria-label="PDB search">
      {phone && (
        <div className="prot-list-head">
          <span>Search the PDB</span>
          <button type="button" className="btn-icon" aria-label="Close search" onClick={() => setListOpen(false)}><X size={20} aria-hidden /></button>
        </div>
      )}
      <form className="prot-search" onSubmit={submit} role="search">
        <input
          ref={input} className="field" type="search" enterKeyHint="search" autoComplete="off" spellCheck={false}
          value={text} onChange={(e) => setText(e.target.value)}
          placeholder="Search the PDB — e.g. HIV protease, 1HSG" aria-label="Search the PDB"
        />
      </form>
      <div className="prot-results" aria-live="polite">
        {searching && <p className="muted prot-state"><Loader2 size={16} aria-hidden />Searching…</p>}
        {!searching && searchErr && <p className="prot-state prot-err">{searchErr}</p>}
        {!searching && !searchErr && !results && <p className="muted prot-state">Type a protein name or PDB ID and press Enter.</p>}
        {!searching && !searchErr && results && results.rows.length === 0 && <p className="muted prot-state">No structures found for “{results.query}”.</p>}
        {!searching && !searchErr && results && results.rows.length > 0 && (
          <ul className="prot-rows">
            {results.rows.map((r) => (
              <li key={r.id}>
                <button type="button" className="prot-row" aria-current={loaded?.id === r.id ? 'true' : undefined} disabled={loadingId !== null} onClick={() => void load(r.id)}>
                  <span className="prot-id">{r.id}{loadingId === r.id && <Loader2 size={14} aria-hidden />}</span>
                  <span className="prot-title">{r.title}</span>
                  <Meta r={r} />
                  {r.ligands.length > 0 && (
                    <span className="prot-tags">
                      {r.ligands.slice(0, MAX_TAGS).map((l) => <span key={l.id} className="prot-tag" title={l.name}>{l.id}</span>)}
                      {r.ligands.length > MAX_TAGS && <span className="prot-tag">+{r.ligands.length - MAX_TAGS}</span>}
                    </span>
                  )}
                  <span className="prot-load">{loadingId === r.id ? 'Loading…' : 'Load'}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {loadErr && <p className="prot-state prot-err">{loadErr}</p>}
      </div>
      {results && results.total > PAGE_SIZE && (
        <div className="prot-pager">
          <button type="button" className="btn" disabled={searching || results.page === 0} onClick={() => void run(results.query, results.page - 1)}><ChevronLeft size={16} aria-hidden />Prev</button>
          <span className="muted">{results.page + 1} / {pages}</span>
          <button type="button" className="btn" disabled={searching || results.page + 1 >= pages} onClick={() => void run(results.query, results.page + 1)}>Next<ChevronRight size={16} aria-hidden /></button>
        </div>
      )}
      <p className="prot-attr muted">Data: RCSB PDB (rcsb.org)</p>
    </aside>
  );

  return (
    <div className="prot" hidden={!active}>
      <div ref={bar} className="prot-bar" role="toolbar" aria-label="Protein display">
        <button type="button" className="btn" aria-pressed={phone ? undefined : listOpen} onClick={() => setListOpen((v) => !v)}><Search size={16} aria-hidden />Search</button>
        {loaded && (
          <>
            <button type="button" className="btn" aria-pressed={infoOpen} onClick={() => setInfoOpen((v) => !v)} title="Toggle entry info card"><Info size={16} aria-hidden />Info</button>
            <button type="button" className="btn" aria-pressed={seqOpen} onClick={() => setSeqOpen((v) => !v)} title="Toggle sequence panel">Sequence</button>
            <button type="button" className="btn" aria-pressed={compOpen} onClick={() => setCompOpen((v) => !v)} title="Toggle components / structure tree">Components</button>
          </>
        )}
        <button type="button" className="btn" aria-pressed={cartoon} onClick={() => setCartoon((v) => !v)}>Cartoon</button>
        <button type="button" className="btn" aria-pressed={surface} onClick={() => setSurface((v) => !v)}>Surface</button>
        <button type="button" className="btn" aria-pressed={ligand} onClick={() => setLigand((v) => !v)}>Ligand</button>
        <button type="button" className="btn" aria-pressed={site} disabled={!loaded || ligands.length === 0} onClick={() => { setSite((v) => !v); bar.current?.scrollTo({ left: 0 }); }}>Binding site (5 Å)</button>
        {ligands.length > 1 && (
          <select className="field prot-pick" aria-label="Ligand" value={ligKey ?? ''} onChange={(e) => { setLigKey(e.target.value); setSite(true); }}>
            {ligands.map((l) => <option key={l.key} value={l.key}>{ligLabel(l)}</option>)}
          </select>
        )}
        <button type="button" className="btn" aria-pressed={labels} disabled={!site} onClick={() => setLabels((v) => !v)}>Labels</button>
        <button type="button" className="btn" disabled={!loaded} onClick={() => { setSite(false); setResetKey((n) => n + 1); }}>Whole protein</button>
        {loaded && (
          <span className="prot-cur muted" data-site={siteRes.join(', ')}>
            {loaded.id}{ligands.length === 0 ? ' · no ligand' : ''}{siteKey && siteRes.length > 0 ? ` · ${siteRes.length} residues within 5 Å` : ''}
          </span>
        )}
      </div>
      <div className="prot-main">
        {showList && list}
        <div className="prot-stage">
          {loaded ? (
            <Suspense fallback={<div className="pane3d-note"><span className="muted pane3d-wait"><Loader2 size={16} aria-hidden />Loading 3D engine…</span></div>}>
              {active && (
                <ProteinViewer
                  file={loaded.file}
                  cartoon={cartoon}
                  surface={surface}
                  ligand={ligand}
                  labels={labels}
                  siteKey={siteKey}
                  resetKey={resetKey}
                  seqOpen={seqOpen}
                  compOpen={compOpen}
                  focusReq={focusReq}
                  onLigands={onLigands}
                  onSite={setSiteRes}
                />
              )}
            </Suspense>
          ) : (
            <div className="pane3d-note"><span className="muted">{phone ? 'Tap Search to find a protein.' : 'Pick a structure from the list to view it here.'}</span></div>
          )}
          {loaded && infoOpen && entryRow && (
            <ProteinInfoCard
              row={entryRow}
              phone={phone}
              onClose={() => setInfoOpen(false)}
              onFocusLigand={onFocusLigand}
              onDraw2D={onDraw2D}
              drawingId={drawingId}
              drawErr={drawErr}
            />
          )}
        </div>
      </div>
    </div>
  );
}
