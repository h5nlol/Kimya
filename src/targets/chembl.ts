// ChEMBL REST client for the target finder. Every call goes through fetchCached (1 req/s, retry, IndexedDB cache).
// Response shapes were checked against the live service (2026-10): see the comments next to each call.
import { fetchCached } from '../net/fetchCached';

export const API = 'https://www.ebi.ac.uk/chembl/api/data';
const TTL = 7;
const enc = encodeURIComponent;
const quote = (ids: Iterable<string>) => [...ids].map(enc).join(',');

/** A molecule the search found: its own id, its parent (salt-free, stereo-specific) id, and the Tanimoto similarity to the query (0..1). */
export type Hit = { id: string; parent: string; sim: number };
export type Activity = {
  molecule_chembl_id: string; target_chembl_id: string; target_organism: string | null; pchembl_value: string | null;
  assay_chembl_id?: string; document_chembl_id?: string | null;
  src_id?: number;        // ChEMBL data source: 1 = literature, 7 = PubChem BioAssay (screening deposits)
};
export type TargetInfo = {
  id: string; name: string; organism: string;
  gene: string;       // gene symbol, "" if ChEMBL has none
  uniprot: string;    // accession, "" if none
  classAcc: string;   // same as uniprot; key used for the class lookup
};
export type ClassNode = { id: number; parent: number | null; level: number; name: string };

type Sig = { signal?: AbortSignal };
type MolHier = { molecule_chembl_id: string; molecule_hierarchy: { parent_chembl_id: string } | null };
const parentOf = (m: MolHier) => m.molecule_hierarchy?.parent_chembl_id ?? m.molecule_chembl_id;

/** First block of a standard InChIKey: the connectivity skeleton, shared by stereoisomers, salts and solvates. */
export const skeletonOf = (inchiKey: string) => inchiKey.slice(0, 14);

/**
 * Every ChEMBL molecule with the same skeleton as the query (any stereochemistry, salt form or label). Empty = not in ChEMBL.
 * `molecule?molecule_structures__standard_inchi_key__startswith=` is supported by the service (verified with ibuprofen: 6 forms).
 */
export async function findFamily(inchiKey: string, { signal }: Sig = {}): Promise<Hit[]> {
  const r = await fetchCached<{ molecules: MolHier[] }>(
    `${API}/molecule.json?molecule_structures__standard_inchi_key__startswith=${skeletonOf(inchiKey)}&only=molecule_chembl_id,molecule_hierarchy&limit=100`,
    { ttlDays: TTL, signal });
  return r.molecules.map((m) => ({ id: m.molecule_chembl_id, parent: parentOf(m), sim: 1 }));
}

/** ChEMBL's own similarity search (`similarity/{smiles}/{percent}`), best first. `similarity` comes back as a percentage string. */
export async function similaritySearch(smiles: string, percent: number, { signal, timeoutMs = 40_000 }: Sig & { timeoutMs?: number } = {}): Promise<Hit[]> {
  const r = await fetchCached<{ molecules: (MolHier & { similarity: string })[] }>(
    `${API}/similarity/${enc(smiles)}/${percent}.json?limit=200&only=molecule_chembl_id,similarity,molecule_hierarchy`,
    { ttlDays: TTL, signal, timeoutMs }); // a molecule ChEMBL has not seen before can take 30 s
  return r.molecules.map((m) => ({ id: m.molecule_chembl_id, parent: parentOf(m), sim: parseFloat(m.similarity) / 100 }))
    .filter((h) => Number.isFinite(h.sim)).sort((a, b) => b.sim - a.sim);
}

/** ChEMBL ids (and parents) for molecules known by InChIKey: the fallback path maps PubChem hits through this. */
export async function moleculesByKeys(keys: string[], { signal }: Sig = {}): Promise<{ key: string; id: string; parent: string }[]> {
  if (!keys.length) return [];
  const r = await fetchCached<{ molecules: (MolHier & { molecule_structures: { standard_inchi_key: string } | null })[] }>(
    `${API}/molecule.json?molecule_structures__standard_inchi_key__in=${quote(keys)}&only=molecule_chembl_id,molecule_hierarchy,molecule_structures__standard_inchi_key&limit=1000`,
    { ttlDays: TTL, signal });
  return r.molecules.filter((m) => m.molecule_structures?.standard_inchi_key)
    .map((m) => ({ key: m.molecule_structures!.standard_inchi_key, id: m.molecule_chembl_id, parent: parentOf(m) }));
}

const ACT_PAGE = 1000;

/**
 * Potent (pChEMBL >= 6) measured activities of these molecules; at most `pages` pages of 1000 records. (No `order_by`: it made the service 2-10x slower.)
 * The activity endpoint ignores `target_type`, so non-protein targets are removed later (see fetchTargetInfo).
 * `asOfYear` (validation only): keep only records from documents published up to that year, plus undated records (deposited datasets),
 * i.e. what ChEMBL knew before newer papers appeared. The app never sets it.
 */
export async function fetchActivities(ids: string[], pages: number, { signal, asOfYear }: Sig & { asOfYear?: number } = {}): Promise<Activity[]> {
  const out: Activity[] = [];
  if (!ids.length) return out;
  const filters = asOfYear === undefined ? [''] : [`&document_year__lte=${asOfYear}`, '&document_year__isnull=true'];
  for (const f of filters) {
    let url: string | null = `${API}/activity.json?molecule_chembl_id__in=${quote(ids)}&pchembl_value__gte=6${f}`
      + `&only=molecule_chembl_id,target_chembl_id,target_organism,pchembl_value,assay_chembl_id,document_chembl_id,src_id&limit=${ACT_PAGE}`;
    for (let p = 0; p < pages && url; p++) {
      const r: { activities: Activity[]; page_meta: { next: string | null } } = await fetchCached(url, { ttlDays: TTL, signal });
      out.push(...r.activities);
      url = r.page_meta.next ? `https://www.ebi.ac.uk${r.page_meta.next}` : null;
    }
  }
  return out;
}

/**
 * Validation only (time split): which of these molecules were already in ChEMBL by the end of `year`, i.e. have a compound record in a document
 * published in or before that year, or in a source with no document (deposited datasets). Molecules without any record are not in the result.
 */
export async function existedBy(ids: string[], year: number, { signal }: Sig = {}): Promise<Set<string>> {
  const recs: { molecule_chembl_id: string; document_chembl_id: string | null }[] = [];
  let url: string | null = `${API}/compound_record.json?molecule_chembl_id__in=${quote(ids)}&only=molecule_chembl_id,document_chembl_id&limit=1000`;
  for (let p = 0; p < 5 && url; p++) {
    const r: { compound_records: typeof recs; page_meta: { next: string | null } } = await fetchCached(url, { ttlDays: TTL, signal });
    recs.push(...r.compound_records);
    url = r.page_meta.next ? `https://www.ebi.ac.uk${r.page_meta.next}` : null;
  }
  const docs = [...new Set(recs.map((x) => x.document_chembl_id).filter((d): d is string => !!d))];
  const yearOf = new Map<string, number | null>();
  for (let i = 0; i < docs.length; i += 150) {
    const r = await fetchCached<{ documents: { document_chembl_id: string; year: number | null }[] }>(
      `${API}/document.json?document_chembl_id__in=${quote(docs.slice(i, i + 150))}&only=document_chembl_id,year&limit=1000`, { ttlDays: 30, signal });
    for (const d of r.documents) yearOf.set(d.document_chembl_id, d.year);
  }
  const out = new Set<string>();
  for (const x of recs) {
    const y = x.document_chembl_id ? yearOf.get(x.document_chembl_id) : null;
    if (y == null || y <= year) out.add(x.molecule_chembl_id);
  }
  return out;
}

type RawTarget = {
  target_chembl_id: string; pref_name: string; organism: string | null;
  target_components: { accession: string; target_component_synonyms: { component_synonym: string; syn_type: string }[] }[];
};

/** Details of single-protein targets (non-protein targets, cell lines and complexes are silently dropped). */
export async function fetchTargetInfo(ids: string[], { signal, fresh }: Sig & { fresh?: boolean } = {}): Promise<TargetInfo[]> {
  if (!ids.length) return [];
  const r = await fetchCached<{ targets: RawTarget[] }>(
    `${API}/target.json?target_chembl_id__in=${quote(ids)}&target_type=SINGLE%20PROTEIN&limit=1000`
    + '&only=target_chembl_id,pref_name,organism,target_components', { ttlDays: fresh ? 0 : 30, signal }); // ttl 0 = skip the cached answer
  if (!Array.isArray(r?.targets)) throw new Error('ChEMBL sent an incomplete answer. Try again later.');
  return r.targets.map((t) => {
    const c = t.target_components[0];
    const gene = c?.target_component_synonyms.find((s) => s.syn_type === 'GENE_SYMBOL')?.component_synonym ?? '';
    return { id: t.target_chembl_id, name: t.pref_name, organism: t.organism ?? '', gene, uniprot: c?.accession ?? '', classAcc: c?.accession ?? '' };
  });
}

/** UniProt accession → ChEMBL protein-class id (the leaf class of that protein). */
export async function fetchClassIds(accessions: string[], { signal }: Sig = {}): Promise<Map<string, number>> {
  const out = new Map<string, number>();
  if (!accessions.length) return out;
  const r = await fetchCached<{ target_components: { accession: string; protein_classifications: { protein_classification_id: number }[] }[] }>(
    `${API}/target_component.json?accession__in=${quote(accessions)}&only=accession,protein_classifications&limit=1000`, { ttlDays: 30, signal });
  for (const c of r.target_components) if (c.protein_classifications[0]) out.set(c.accession, c.protein_classifications[0].protein_classification_id);
  return out;
}

/** The whole ChEMBL protein-class tree (905 nodes, ~120 kB, cached for 30 days). */
export async function fetchClassTree({ signal }: Sig = {}): Promise<Map<number, ClassNode>> {
  const r = await fetchCached<{ protein_classifications: { protein_class_id: number; parent_id: number | null; class_level: number; pref_name: string }[] }>(
    `${API}/protein_classification.json?limit=1000&only=protein_class_id,parent_id,class_level,pref_name`, { ttlDays: 30, signal });
  return new Map(r.protein_classifications.map((n) => [n.protein_class_id, { id: n.protein_class_id, parent: n.parent_id, level: n.class_level, name: n.pref_name }]));
}

/** SMILES for the given molecule ids (the "nearest known active" of each target). */
export async function fetchSmiles(ids: string[], { signal }: Sig = {}): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const r = await fetchCached<{ molecules: { molecule_chembl_id: string; molecule_structures: { canonical_smiles: string } | null }[] }>(
    `${API}/molecule.json?molecule_chembl_id__in=${quote(ids)}&only=molecule_chembl_id,molecule_structures&limit=1000`, { ttlDays: 30, signal });
  for (const m of r.molecules) if (m.molecule_structures?.canonical_smiles) out.set(m.molecule_chembl_id, m.molecule_structures.canonical_smiles);
  return out;
}
