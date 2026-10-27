import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import type { FormEvent } from 'react';
import { ChevronLeft, ChevronRight, FlaskConical, Info, Loader2, Search, X } from 'lucide-react';
import type { Doc } from '../types';
import { PAGE_SIZE, details, fetchLigandSmiles, fetchStructure, fetchStructureText, fmtResolution, search } from './rcsb';
import type { EntryRow, StructureFile } from './rcsb';
import type { BoxSpec, HBondSeg, PoseAtom, SiteLigand } from './molstar';
import type { DockResult } from '../dock/types';
import type { FocusReq } from './ProteinViewer';
import { ProteinInfoCard } from './ProteinInfoCard';
import { TargetGate } from '../ui/AnalysisTarget';
import type { DrawMsg } from './ProteinInfoCard';

// Thin wrappers only; the Mol* chunk is imported inside ProteinViewer, the docking engine inside DockPanel, each when first shown.
const ProteinViewer = lazy(() => import('./ProteinViewer').then((m) => ({ default: m.ProteinViewer })));
const DockPanel = lazy(() => import('../dock/DockPanel').then((m) => ({ default: m.DockPanel })));

type Props = {
  phone: boolean;
  active: boolean;
  /** The 2D drawing: DockPanel docks it ("Drawn molecule"). */
  doc: Doc;
  onLoaded?: (id: string) => void;
  /** Inserts a SMILES into the 2D canvas via src/ui/structure.ts; resolves false when it could not be read. */
  onInsertSmiles: (smiles: string) => Promise<boolean>;
  /** Show the 2D canvas again (restore the maximized pane on desktop, close the sheet on phone). */
  onShow2D: () => void;
};
type Results = { query: string; page: number; total: number; rows: EntryRow[] };
type Loaded = { id: string; file: StructureFile };
type DockText = { id: string; text: string } | { id: string; error: string };

const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));
const MAX_TAGS = 5;
const NARROW_PX = 860;

function Meta({ r }: { r: EntryRow }) {
  const parts = [r.organisms.slice(0, 2).join(', '), r.resolution != null ? fmtResolution(r.resolution) : '', r.method].filter(Boolean);
  return <span className="prot-meta">{parts.join(' · ')}</span>;
}

/** Protein tab of the 3D pane: RCSB search list (left column / phone sheet) + Mol* viewer + Info card + our own controls. */
export function ProteinPanel({ phone, active, doc, onLoaded, onInsertSmiles, onShow2D }: Props) {
  const [text, setText] = useState('');
  const [results, setResults] = useState<Results | null>(null);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [entryRow, setEntryRow] = useState<EntryRow | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [listOpen, setListOpen] = useState(true);
  // Narrow = phone, or a desktop pane too slim for side column + Mol*'s own right panel (un-maximized split): both become bottom sheets over the view.
  const [narrow, setNarrow] = useState(phone);
  // Side column (wide) / bottom sheet (narrow): entry info and docking. In sheet layout they start closed so the structure comes first.
  const [infoOpen, setInfoOpen] = useState(!phone);
  const [dockOpen, setDockOpen] = useState(false);
  const [seqOpen, setSeqOpen] = useState(true);
  const [compOpen, setCompOpen] = useState(!phone);
  const [focusReq, setFocusReq] = useState<FocusReq | null>(null);
  const [drawingId, setDrawingId] = useState<string | null>(null);
  const [drawMsg, setDrawMsg] = useState<DrawMsg | null>(null);
  const [dockText, setDockText] = useState<DockText | null>(null);
  const [pose, setPose] = useState<PoseAtom[] | null>(null);
  const [dockBox, setDockBox] = useState<BoxSpec | null>(null);
  const [hbonds, setHbonds] = useState<HBondSeg[] | null>(null);
  const dockRes = useRef<DockResult | null>(null); // H-bonds belong to pose #1 only
  const [cartoon, setCartoon] = useState(true);
  const [surface, setSurface] = useState(false);
  const [ligand, setLigand] = useState(true);
  const [labels, setLabels] = useState(true);
  const [site, setSite] = useState(false);
  const [ligands, setLigands] = useState<SiteLigand[]>([]);
  const [ligKey, setLigKey] = useState<string | null>(null);
  const [additives, setAdditives] = useState<string[]>([]);
  const [resetKey, setResetKey] = useState(0);
  const [siteRes, setSiteRes] = useState<string[]>([]);
  const abort = useRef<AbortController | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const bar = useRef<HTMLDivElement>(null);
  const root = useRef<HTMLDivElement>(null);
  const loadedId = useRef<string | null>(null);

  useEffect(() => () => abort.current?.abort(), []);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const ro = new ResizeObserver(() => { if (el.clientWidth > 0) setNarrow(phone || el.clientWidth < NARROW_PX); });
    ro.observe(el);
    return () => ro.disconnect();
  }, [phone]);
  const infoWhenWide = useRef(false); // a structure was just loaded into a slim pane: show the info column as soon as the pane widens (first-load maximize)
  useEffect(() => {
    setCompOpen(!narrow);
    if (!narrow && infoWhenWide.current) { infoWhenWide.current = false; setInfoOpen(true); }
  }, [narrow]);
  useEffect(() => { if (active && !narrow && listOpen) input.current?.focus({ preventScroll: true }); }, [active, narrow, listOpen]);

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
      loadedId.current = id;
      setLoaded({ id, file });
      setLigands([]); setAdditives([]); setLigKey(null); setSite(false); setSiteRes([]);
      setPose(null); setDockBox(null); setHbonds(null); setDockText(null); setDockOpen(false); setDrawMsg(null); setEntryRow(null);
      setListOpen(false); // the viewer gets the whole pane; the Search button brings the list back
      setInfoOpen(!narrow);
      infoWhenWide.current = narrow && !phone;
      setSeqOpen(true);
      setCompOpen(!narrow);
      bar.current?.scrollTo({ left: 0 });

      // The search row already has everything the info card needs; a direct id load asks the Data API (one cached GraphQL call).
      const found = results?.rows.find((r) => r.id.toUpperCase() === id.toUpperCase());
      if (found) setEntryRow(found);
      else void details([id]).then((rows) => { if (rows[0] && loadedId.current === id) setEntryRow(rows[0]); }).catch(() => { /* card stays hidden */ });

      onLoaded?.(id);
    } catch (e) {
      setLoadErr(`Could not load ${id}: ${errMsg(e)}`);
    } finally {
      setLoadingId(null);
    }
  };

  const onLigands = useCallback((l: SiteLigand[], add: string[]) => { setLigands(l); setAdditives(add); setLigKey(l[0]?.key ?? null); }, []);

  const onFocusLigand = useCallback((compId: string, name?: string) => {
    setFocusReq({ compId, name });
  }, []);

  const onDraw2D = useCallback(async (compId: string) => {
    setDrawingId(compId);
    setDrawMsg(null);
    try {
      const ok = await onInsertSmiles(await fetchLigandSmiles(compId));
      if (!ok) throw new Error('the structure could not be read');
      setDrawMsg({ ok: true, text: `${compId} was added to the 2D canvas.` });
      if (!phone) onShow2D(); // the maximized protein view hides the canvas: bring it back so the molecule is seen
    } catch (e) {
      setDrawMsg({ ok: false, text: `Could not draw ${compId}: ${errMsg(e)}` });
    } finally {
      setDrawingId(null);
    }
  }, [onInsertSmiles, onShow2D, phone]);

  // Docking needs the mmCIF text (the viewer loads the smaller BinaryCIF), fetched once, the first time the Dock section opens.
  const dockId = loaded?.id;
  useEffect(() => {
    if (!dockOpen || !dockId || dockText?.id === dockId) return;
    let dead = false;
    fetchStructureText(dockId).then(
      (text) => { if (!dead) setDockText({ id: dockId, text }); },
      (e) => { if (!dead) setDockText({ id: dockId, error: errMsg(e) }); },
    );
    return () => { dead = true; };
  }, [dockOpen, dockId, dockText?.id]);

  const pages = results ? Math.max(1, Math.ceil(results.total / PAGE_SIZE)) : 1;
  const ligLabel = (l: SiteLigand) => (ligands.filter((x) => x.comp === l.comp).length > 1 ? `${l.comp} · chain ${l.chain} ${l.seq}` : l.comp);
  const siteKey = site ? ligKey : null;

  const showList = listOpen;
  const list = (
    <aside className={'prot-list' + (narrow ? ' sheet' : '')} aria-label="PDB search">
      {narrow && (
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

  const coComp = ligands.find((l) => l.key === ligKey)?.comp ?? ligands[0]?.comp;
  const dockReady = dockText && dockText.id === loaded?.id && 'text' in dockText ? dockText.text : null;
  const side = loaded && ((infoOpen && entryRow) || dockOpen);

  const sidebar = side && (
    <div className="prot-side" aria-label="Entry information and docking">
      {narrow && (
        <div className="prot-side-head">
          <span>{loaded.id}</span>
          <button type="button" className="btn-icon" aria-label="Close panel" onClick={() => { setInfoOpen(false); setDockOpen(false); }}><X size={20} aria-hidden /></button>
        </div>
      )}
      {dockOpen && (
        <section className="prot-dock" aria-label="Docking">
          {!dockText || dockText.id !== loaded.id ? (
            <p className="prot-state muted"><Loader2 size={16} aria-hidden />Fetching the structure file…</p>
          ) : 'error' in dockText ? (
            <p className="prot-state prot-err">Could not fetch the structure for docking: {dockText.error}</p>
          ) : (
            <Suspense fallback={<p className="prot-state muted"><Loader2 size={16} aria-hidden />Loading docking engine…</p>}>
              <TargetGate doc={doc}>{(target) => (
              <DockPanel
                doc={target}
                structure={dockReady ? { text: dockReady, format: 'cif' } : null}
                {...(coComp ? { coCrystalLigand: coComp } : {})}
                phone={phone}
                pdbId={loaded.id}
                onSelectPose={(p) => { setPose(p ? p.atoms : null); const r = dockRes.current; setHbonds(p && r && p === r.poses[0] ? r.hBonds.map((h) => ({ a: h.donorPos, b: h.acceptorPos })) : null); }}
                onResult={(r) => { dockRes.current = r; }}
                onShowEntry={setPose}
                onBoxChange={setDockBox}
              />
              )}</TargetGate>
            </Suspense>
          )}
        </section>
      )}
      {infoOpen && entryRow && (
        <ProteinInfoCard
          row={entryRow}
          phone={phone}
          onClose={() => setInfoOpen(false)}
          onFocusLigand={onFocusLigand}
          onDraw2D={onDraw2D}
          onShow2D={onShow2D}
          drawingId={drawingId}
          drawMsg={drawMsg}
        />
      )}
    </div>
  );

  return (
    <div ref={root} className={'prot' + (narrow ? ' sheets' : '')} hidden={!active}>
      <div ref={bar} className="prot-bar" role="toolbar" aria-label="Protein display">
        <div className="prot-grp">
          <button type="button" className="btn" aria-pressed={narrow ? undefined : listOpen} onClick={() => setListOpen((v) => !v)}><Search size={16} aria-hidden />Search</button>
          {loaded && (
            <>
              <button type="button" className="btn" aria-pressed={infoOpen} onClick={() => setInfoOpen((v) => !v)} title="Entry information"><Info size={16} aria-hidden />Info</button>
              <button type="button" className="btn" aria-pressed={seqOpen} onClick={() => setSeqOpen((v) => !v)} title="Sequence panel">Sequence</button>
              <button type="button" className="btn" aria-pressed={compOpen} onClick={() => setCompOpen((v) => !v)} title="Components / structure tree">Components</button>
            </>
          )}
        </div>
        <div className="prot-grp">
          <button type="button" className="btn" aria-pressed={cartoon} onClick={() => setCartoon((v) => !v)}>Cartoon</button>
          <button type="button" className="btn" aria-pressed={surface} onClick={() => setSurface((v) => !v)}>Surface</button>
          <button type="button" className="btn" aria-pressed={ligand} onClick={() => setLigand((v) => !v)}>Ligand</button>
        </div>
        <div className="prot-grp">
          <button type="button" className="btn" aria-pressed={site} disabled={!loaded || ligands.length === 0} onClick={() => { setSite((v) => !v); bar.current?.scrollTo({ left: 0 }); }}>Binding site (5 Å)</button>
          {ligands.length > 1 && (
            <select className="field prot-pick" aria-label="Ligand" value={ligKey ?? ''} onChange={(e) => { setLigKey(e.target.value); setSite(true); }}>
              {ligands.map((l) => <option key={l.key} value={l.key}>{ligLabel(l)}</option>)}
            </select>
          )}
          <button type="button" className="btn" aria-pressed={labels} disabled={!site} onClick={() => setLabels((v) => !v)}>Labels</button>
          <button type="button" className="btn" disabled={!loaded} onClick={() => { setSite(false); setResetKey((n) => n + 1); }}>Whole protein</button>
        </div>
        {loaded && (
          <div className="prot-grp">
            <button type="button" className="btn" aria-pressed={dockOpen} onClick={() => setDockOpen((v) => !v)} title="Dock your drawn molecule into this structure"><FlaskConical size={16} aria-hidden />Dock</button>
          </div>
        )}
      </div>
      {loaded && ligands.length === 0 && (
        <p className="prot-hint muted">
          {additives.length > 0
            ? 'Only buffer/additive molecules (e.g. citrate) in this entry — no drug site to show or dock into. Try '
            : 'No bound ligand in this entry, so there is no binding site to show or dock into. Try '}
          <button type="button" className="prot-hint-btn" disabled={loadingId !== null} onClick={() => void load('1EQG')}>1EQG</button>
          {' '}(COX-1 with ibuprofen) or{' '}
          <button type="button" className="prot-hint-btn" disabled={loadingId !== null} onClick={() => void load('1HSG')}>1HSG</button>
          {' '}(HIV protease with indinavir).
        </p>
      )}
      {loaded && ligands.length > 0 && (
        <p className="prot-hint muted">Dock: places the molecule you drew into this binding site.</p>
      )}
      {loaded && (
        <div className="prot-cur" data-site={siteRes.join(', ')} aria-live="polite">
          <b>{loaded.id}</b>{ligands.length === 0 ? ' · no ligand' : ''}{siteKey && siteRes.length > 0 ? ` · ${siteRes.length} residues within 5 Å` : ''}
        </div>
      )}
      <div className="prot-main">
        {showList && list}
        {sidebar}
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
                  pose={dockOpen ? pose : null}
                  box={dockOpen ? dockBox : null}
                  hbonds={dockOpen ? hbonds : null}
                  onLigands={onLigands}
                  onSite={setSiteRes}
                />
              )}
            </Suspense>
          ) : (
            <div className="pane3d-note"><span className="muted">{phone ? 'Tap Search to find a protein.' : 'Pick a structure from the list to view it here.'}</span></div>
          )}
        </div>
      </div>
    </div>
  );
}
