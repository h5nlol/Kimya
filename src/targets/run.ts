// The target finder pipeline: similar compounds → their measured activities → ranked targets with names and classes.
// Network only through fetchCached (chembl.ts / pubchem.ts). Each stage reports progress; the whole run has a hard time budget.
import { getRDKit } from '../chem/rdkit';
import {
  existedBy, fetchActivities, fetchClassIds, fetchClassTree, fetchSmiles, fetchTargetInfo, findFamily, similaritySearch,
} from './chembl';
import type { Activity, ClassNode, Hit, TargetInfo } from './chembl';
import { FP_BITS, morganBits, pubchemSimilar } from './pubchem';
import { aggregate, classPath } from './rank';
import type { AggregateOpts, Evidence, Row, Species } from './rank';

export const BUDGET_MS = 60_000;
const MAX_NEIGHBOURS = 50;      // distinct similar parent molecules whose activities are read
const SIMILARITY_PERCENT = 40;  // ChEMBL's minimum; it returns the best 200 above this, best first. 40 instead of 50 lifted the top-15 hit rate on new chemistry from 42 % to 60 % (bench report, section 6)
const FALLBACK_AFTER_MS = 12_000; // PubChem starts in parallel when ChEMBL's similarity search has not answered by then
const SIMILARITY_MS = 40_000;
const MAX_ROWS = 100;           // rows that get details
const DETAIL_CANDIDATES = 150;  // ranked targets asked about (non-protein targets drop out)
export const STEPS = 5;

export type Progress = { stage: string; step: number; total: number };
type Opts = { signal?: AbortSignal; onProgress?: (p: Progress) => void };
const say = (o: Opts, step: number, stage: string) => o.onProgress?.({ stage, step, total: STEPS });

export type CollectOpts = Opts & {
  /** Milliseconds before PubChem is tried in parallel (Infinity = never; validation of the ChEMBL path). */
  fallbackAfterMs?: number;
  /** Milliseconds ChEMBL's similarity search may take. */
  similarityMs?: number;
  /** Skip ChEMBL's similarity search and use PubChem (validation of the fallback). */
  pubchemOnly?: boolean;
  /** Validation only: drop the query's own family (stereoisomers, salts) from the neighbours, as if the molecule were new. */
  excludeSelf?: boolean;
  /** Validation only (time split): use only activity records from documents up to this year (and undated ones). */
  asOfYear?: number;
  /** Validation only: ChEMBL's similarity floor in percent (the app uses SIMILARITY_PERCENT; 40 is the service's minimum). */
  similarityPercent?: number;
};

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Keeps the MAX_NEIGHBOURS most similar distinct parents (with every form of them), best first. */
export function selectHits(hits: Hit[]): Hit[] {
  const best = new Map<string, number>();
  for (const h of hits) best.set(h.parent, Math.max(best.get(h.parent) ?? 0, h.sim));
  const keep = new Set([...best].sort((a, b) => b[1] - a[1]).slice(0, MAX_NEIGHBOURS).map(([p]) => p));
  return hits.filter((h) => keep.has(h.parent)).sort((a, b) => b.sim - a.sim);
}

/**
 * ChEMBL's similarity search, with PubChem as the fallback: PubChem starts at once if ChEMBL fails, or after `fallbackAfterMs` if it is slow;
 * the first answer wins and the other request is cancelled.
 */
async function similarHits(smiles: string, fpOf: (s: string) => string | null, queryFp: string, o: CollectOpts): Promise<{ hits: Hit[]; source: Evidence['source']; note?: string }> {
  const ctl = new AbortController();
  let startPub!: () => void;
  const stop = () => { ctl.abort(); startPub(); }; // starting PubChem on abort lets both sides reject, so Promise.any settles
  o.signal?.addEventListener('abort', stop, { once: true });
  const why: Partial<Record<Evidence['source'], string>> = {};
  const pubGo = new Promise<void>((r) => { startPub = r; });
  const after = o.pubchemOnly ? 0 : o.fallbackAfterMs ?? FALLBACK_AFTER_MS;
  const timer = Number.isFinite(after) ? setTimeout(startPub, after) : undefined;
  const chembl = o.pubchemOnly ? Promise.reject(new Error('not asked')) : similaritySearch(smiles, o.similarityPercent ?? SIMILARITY_PERCENT, { signal: ctl.signal, timeoutMs: o.similarityMs ?? SIMILARITY_MS })
    .then((hits) => ({ hits, source: 'ChEMBL' as const }), (e) => {
      if (!ctl.signal.aborted) { why.ChEMBL = messageOf(e); console.warn('[targets] ChEMBL similarity search failed:', e); startPub(); }
      throw e;
    });
  const pub = pubGo.then(() => pubchemSimilar(smiles, fpOf, queryFp, { signal: ctl.signal }))
    .then((hits) => ({ hits, source: 'PubChem' as const }), (e) => {
      if (!ctl.signal.aborted) { why.PubChem = messageOf(e); console.warn('[targets] PubChem similarity search failed:', e); }
      throw e;
    });
  try {
    const won = await Promise.any([chembl, pub]);
    const note = won.source === 'PubChem' && !o.pubchemOnly
      ? `ChEMBL's similarity search ${why.ChEMBL ? `failed (${why.ChEMBL})` : 'was slow'}, so PubChem's was used.` : undefined;
    return { ...won, note };
  } catch (e) {
    if (o.signal?.aborted) throw e instanceof AggregateError ? new DOMException('Request cancelled', 'AbortError') : e;
    throw new Error(`Could not find similar compounds. ChEMBL: ${why.ChEMBL ?? 'no answer'} PubChem: ${why.PubChem ?? 'no answer'}`);
  } finally {
    clearTimeout(timer);
    o.signal?.removeEventListener('abort', stop);
    ctl.abort();
  }
}

/** Stages 1-3. Throws a readable Error; rejects with an AbortError when `signal` aborts. */
export async function collectEvidence(smiles: string, opts: CollectOpts = {}): Promise<{ evidence: Evidence; inchiKey: string }> {
  const { signal } = opts;
  const R = await getRDKit();
  const mol = R.get_mol(smiles);
  if (!mol) throw new Error("This structure can't be analyzed. Check it for valence errors.");
  let inchiKey: string, queryFp: string;
  try {
    inchiKey = R.get_inchikey_for_inchi(mol.get_inchi());
    queryFp = morganBits(mol);
  } finally {
    mol.delete();
  }
  const fpOf = (s: string): string | null => {
    const m = R.get_mol(s);
    if (!m) return null;
    try { return m.get_morgan_fp(JSON.stringify({ radius: 2, nBits: FP_BITS })); } finally { m.delete(); }
  };

  say(opts, 1, 'Looking up the molecule in ChEMBL…');
  const familyHits = await findFamily(inchiKey, { signal });

  say(opts, 2, 'Searching similar compounds…');
  const { hits: found, source, note } = await similarHits(smiles, fpOf, queryFp, opts);

  const own = new Set(familyHits.map((f) => f.parent));
  // time split: a molecule that was not in ChEMBL yet by that year cannot be a neighbour (nor use up one of the 50 slots)
  const seen = opts.asOfYear === undefined ? null : await existedBy([...new Set(found.flatMap((h) => [h.id, h.parent]))], opts.asOfYear, { signal });
  const all = new Map<string, Hit>();
  for (const h of [...found.filter((x) => !seen || seen.has(x.id) || seen.has(x.parent)), ...familyHits]) {
    if (opts.excludeSelf && own.has(h.parent)) continue;
    const old = all.get(h.id);
    if (!old || h.sim > old.sim) all.set(h.id, h);
  }
  const hits = selectHits([...all.values()]);
  const family = opts.excludeSelf ? [] : [...own];

  say(opts, 3, 'Reading measured activities…');
  const idsOf = (hs: Hit[]) => [...new Set(hs.flatMap((h) => [h.id, h.parent]))];
  const ownIds = idsOf(hits.filter((h) => own.has(h.parent)));
  const neighbourIds = idsOf(hits.filter((h) => !own.has(h.parent))).filter((id) => !ownIds.includes(id));
  const acts: Activity[] = [...await fetchActivities(ownIds, 2, { signal, asOfYear: opts.asOfYear }), ...await fetchActivities(neighbourIds, 3, { signal, asOfYear: opts.asOfYear })];
  return { evidence: { family, hits, acts, source, note }, inchiKey };
}

// ---- stage 4-5: names, classes, nearest-active structures ----

export type Details = {
  info: Map<string, TargetInfo>;
  skipped: Set<string>;                 // not single proteins
  classes: Map<string, string[]>;       // UniProt accession → ["Enzyme", "Kinase"]
  smiles: Map<string, string>;          // ChEMBL molecule id → SMILES
  tree: Map<number, ClassNode> | null;
};
export const emptyDetails = (): Details => ({ info: new Map(), skipped: new Set(), classes: new Map(), smiles: new Map(), tree: null });

/** The rows to show: ranked, restricted to single-protein targets whose details are loaded, at most MAX_ROWS. */
export function rankedRows(ev: Evidence, d: Details, species: Species, opts?: AggregateOpts): Row[] {
  return aggregate(ev, species, opts).filter((r) => d.info.has(r.id)).slice(0, MAX_ROWS);
}

/** Names and organisms of the top-ranked targets for `species` that are not loaded yet (non-protein targets are remembered as skipped). */
export async function loadInfo(ev: Evidence, d: Details, species: Species, opts: Opts = {}): Promise<void> {
  const cand = aggregate(ev, species).slice(0, DETAIL_CANDIDATES);
  const need = cand.map((r) => r.id).filter((id) => !d.info.has(id) && !d.skipped.has(id));
  if (!need.length) return;
  let got = await fetchTargetInfo(need, { signal: opts.signal });
  // ChEMBL can answer a busy moment with an empty list (HTTP 200), and that answer would be cached: ask once more, skipping the cache, and never
  // report "nothing found" when the details request itself gave nothing (the targets were ranked, so some of them are single proteins).
  if (!got.length && !d.info.size) got = await fetchTargetInfo(need, { signal: opts.signal, fresh: true });
  if (!got.length && !d.info.size) throw new Error(`ChEMBL returned no details for the ${need.length} candidate targets. Try again later.`);
  for (const t of got) d.info.set(t.id, t);
  for (const id of need) if (!d.info.has(id)) d.skipped.add(id);
}

/** Loads whatever the top-ranked targets for `species` still lack. Cheap when everything is cached or already loaded. */
export async function loadDetails(ev: Evidence, d: Details, species: Species, opts: Opts = {}): Promise<void> {
  const { signal } = opts;
  say(opts, 4, 'Reading target details…');
  await loadInfo(ev, d, species, opts);
  const rows = rankedRows(ev, d, species);
  const accs = [...new Set(rows.map((r) => d.info.get(r.id)!.classAcc).filter((a) => a && !d.classes.has(a)))];
  if (accs.length) {
    d.tree ??= await fetchClassTree({ signal });
    const ids = await fetchClassIds(accs, { signal });
    for (const a of accs) d.classes.set(a, classPath(d.tree, ids.get(a)));
  }
  say(opts, 5, 'Reading the closest known actives…');
  const mols = [...new Set(rows.map((r) => r.nearest.mol).filter((m) => !d.smiles.has(m)))];
  if (mols.length) for (const [k, v] of await fetchSmiles(mols, { signal })) d.smiles.set(k, v);
}

/** Cancelling aborts with an AbortError; going over `BUDGET_MS` rejects with a readable error instead. */
export async function withBudget<T>(userSignal: AbortSignal | undefined, fn: (signal: AbortSignal) => Promise<T>, ms = BUDGET_MS): Promise<T> {
  const c = new AbortController();
  let late = false;
  const timer = setTimeout(() => { late = true; c.abort(); }, ms);
  const onUser = () => c.abort();
  userSignal?.addEventListener('abort', onUser, { once: true });
  try {
    return await fn(c.signal);
  } catch (e) {
    if (late) throw new Error(`This took longer than ${Math.round(ms / 1000)} seconds, so it was stopped. The public databases may be busy; try again.`);
    throw e;
  } finally {
    clearTimeout(timer);
    userSignal?.removeEventListener('abort', onUser);
  }
}
