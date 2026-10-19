// Pure ranking: measured activities of similar molecules → one row per target. No network, no RDKit; unit-tested.
import type { Activity, ClassNode, Hit } from './chembl';

export const SPECIES = ['Homo sapiens', 'Rattus norvegicus', 'Mus musculus', 'Bos taurus', 'Sus scrofa'] as const;
export type Species = (typeof SPECIES)[number];

/** What the search collected, before any species choice. */
export type Evidence = {
  family: string[];       // parent ids of the query itself (same skeleton: any stereochemistry, salt or label); [] = not in ChEMBL
  hits: Hit[];            // the similar molecules used (top 50 parents with all their forms), best first, family included
  acts: Activity[];       // potent measured activities of all of them, all organisms
  source: 'ChEMBL' | 'PubChem';
  note?: string;          // why the PubChem fallback was used, if it was
};

export type Support = { mol: string; sim: number; p: number };
export type Row = {
  id: string;             // ChEMBL target id
  score: number;          // 0..1 similarity evidence
  maxSim: number;         // Tanimoto of the closest known active
  actives: number;        // distinct similar molecules with a potent measurement on this target
  measured: boolean;      // the query itself (same structure) has been measured on this target
  nearest: Support;       // the closest known active and its pChEMBL
  docs: number;           // distinct documents (papers / deposits) behind the evidence
  screening: boolean;     // evidence is only PubChem-BioAssay screening data, or a single assay: score is down-weighted
};

/** Noisy-OR of the cubed Tanimoto of every supporting molecule: one near-identical active is strong, many weaker ones add up, never above 1. */
export const EVIDENCE_POWER = 3;
export const evidenceScore = (sims: number[], power = EVIDENCE_POWER): number => 1 - sims.reduce((acc, s) => acc * (1 - Math.pow(s, power)), 1);

/** Screening-only evidence (every record from PubChem BioAssay, ChEMBL src_id 7) or a single assay is weak: HTS deposits hit many unrelated proteins. */
export const SCREENING_SRC = 7;
export const SCREENING_WEIGHT = 0.5;
export const isScreening = (acts: { assay?: string; src?: number }[]): boolean =>
  acts.every((a) => a.src === SCREENING_SRC) || (acts.every((a) => a.assay) && new Set(acts.map((a) => a.assay)).size < 2);

/** `minSim` ignores neighbours below that Tanimoto and `power` is the exponent of the evidence score (both for validation experiments; the app uses the defaults). */
// ---- applicability domain ----

/** Tier thresholds on Tmax (largest Tanimoto to a neighbour that has a potent measurement). Chosen on the dev half of the time-split benchmark:
 *  bench/adme-targets/REPORT.md section 6. 0.40 is also ChEMBL's minimum similarity, so nothing exists below it. */
export const TIER_HIGH = 0.45;
export const TIER_MODERATE = 0.4;
export type Tier = 'high' | 'moderate' | 'out';
export type Domain = { tmax: number; tier: Tier };

/** How close the nearest known active is, from the evidence alone (any species; the query's own family does not count). */
export function applicability(ev: Evidence): Domain {
  const family = new Set(ev.family);
  const bearing = new Set(ev.acts.filter((a) => a.pchembl_value != null && parseFloat(a.pchembl_value) >= 6).map((a) => a.molecule_chembl_id));
  const tmax = ev.hits.filter((h) => !family.has(h.parent) && (bearing.has(h.id) || bearing.has(h.parent))).reduce((m, h) => Math.max(m, h.sim), 0);
  return { tmax, tier: tmax >= TIER_HIGH ? 'high' : tmax >= TIER_MODERATE ? 'moderate' : 'out' };
}

export type AggregateOpts = { excludeSelf?: boolean; strategy?: Strategy; minSim?: number; power?: number };
export type Strategy = 'noisy-or' | 'max-sim';

export function aggregate(ev: Evidence, species: Species, { excludeSelf = false, strategy = 'noisy-or', minSim = 0, power = EVIDENCE_POWER }: AggregateOpts = {}): Row[] {
  const family = new Set(ev.family);
  const parentOf = new Map<string, string>();
  const simOf = new Map<string, number>(); // parent → best similarity
  for (const h of ev.hits) {
    if (h.sim < minSim) continue;
    parentOf.set(h.id, h.parent);
    simOf.set(h.parent, Math.max(simOf.get(h.parent) ?? 0, h.sim));
  }
  for (const f of family) simOf.set(f, 1);

  const per = new Map<string, Map<string, number>>(); // target → parent → best pChEMBL
  const prov = new Map<string, { assay?: string; src?: number; doc?: string | null }[]>(); // target → provenance of the counted records
  for (const a of ev.acts) {
    if (a.target_organism !== species || a.pchembl_value == null) continue;
    const p = parseFloat(a.pchembl_value);
    if (!(p >= 6)) continue;
    const parent = parentOf.get(a.molecule_chembl_id) ?? a.molecule_chembl_id;
    if (!simOf.has(parent) || (excludeSelf && family.has(parent))) continue;
    let m = per.get(a.target_chembl_id);
    if (!m) per.set(a.target_chembl_id, (m = new Map()));
    if (p > (m.get(parent) ?? 0)) m.set(parent, p);
    let pv = prov.get(a.target_chembl_id);
    if (!pv) prov.set(a.target_chembl_id, (pv = []));
    pv.push({ assay: a.assay_chembl_id, src: a.src_id, doc: a.document_chembl_id });
  }

  const rows: (Row & { bestMeasured: number })[] = [];
  for (const [id, byMol] of per) {
    const sup: Support[] = [...byMol].map(([mol, p]) => ({ mol, p, sim: simOf.get(mol) ?? 0 }));
    const nearest = sup.reduce((a, b) => (b.sim > a.sim || (b.sim === a.sim && b.p > a.p) ? b : a));
    const own = sup.filter((s) => family.has(s.mol));
    const maxSim = nearest.sim;
    const pv = prov.get(id)!;
    const screening = isScreening(pv);
    const docs = new Set(pv.map((x) => x.doc ?? x.assay)).size;
    rows.push({
      id, maxSim, nearest, actives: sup.length, measured: own.length > 0, docs, screening,
      score: (strategy === 'max-sim' ? maxSim : evidenceScore(sup.map((s) => s.sim), power)) * (screening ? SCREENING_WEIGHT : 1),
      bestMeasured: own.reduce((m, s) => Math.max(m, s.p), 0),
    });
  }
  // Measured first (most potent first), then by evidence.
  const first = (r: Row) => r.measured && !r.screening;
  rows.sort((a, b) => Number(first(b)) - Number(first(a)) || (first(a) ? b.bestMeasured - a.bestMeasured : 0)
    || b.score - a.score || b.docs - a.docs || b.actives - a.actives || a.id.localeCompare(b.id));
  return rows.map(({ bestMeasured, ...r }) => r);
}

// ---- protein classes ----

const ABBREV: [RegExp, string][] = [
  [/^Family ([ABC]) G protein-coupled receptor$/, 'GPCR family $1'],
  [/^(Frizzled|Taste) family G protein-coupled receptor$/, '$1 GPCR'],
];
const shorten = (s: string) => ABBREV.reduce((t, [re, to]) => t.replace(re, to), s);

/** ["Enzyme", "Kinase"] for a leaf class id: the level-1 and level-2 ancestors (one or none of them if the tree is that shallow). */
export function classPath(tree: ReadonlyMap<number, ClassNode>, leaf: number | undefined): string[] {
  const chain: ClassNode[] = [];
  for (let n = leaf === undefined ? undefined : tree.get(leaf), guard = 0; n && guard < 20; n = n.parent == null ? undefined : tree.get(n.parent), guard++) chain.unshift(n);
  return chain.filter((n) => n.level === 1 || n.level === 2).map((n) => shorten(n.name));
}

/** "Enzyme › Kinase" */
export const classLabel = (path: string[]): string => path.join(' › ') || 'Unclassified';
/** The category used in the breakdown: the most specific of levels 1-2. */
export const classCategory = (path: string[]): string => path[path.length - 1] ?? 'Unclassified';

export type Slice = { label: string; n: number; pct: number };
/** Class breakdown of the given categories (one per target): biggest first, ties by name. */
export function breakdown(categories: string[]): Slice[] {
  const counts = new Map<string, number>();
  for (const c of categories) counts.set(c, (counts.get(c) ?? 0) + 1);
  return [...counts].map(([label, n]) => ({ label, n, pct: (100 * n) / categories.length }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
}

// ---- CSV ----

const cell = (v: string | number) => {
  const s = String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
export const toCsv = (header: string[], rows: (string | number)[][]): string => [header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n';
