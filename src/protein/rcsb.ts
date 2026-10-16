// RCSB PDB client: Search API v2 (full text) + Data API GraphQL + chem_comp REST. Every call goes through fetchCached.
import { fetchCached } from '../net/fetchCached';

export const PAGE_SIZE = 10;
const META_TTL = 7;
const STRUCTURE_TTL = 30;
const SEARCH_URL = 'https://search.rcsb.org/rcsbsearch/v2/query';
const GRAPHQL_URL = 'https://data.rcsb.org/graphql';
const CHEMCOMP_URL = 'https://data.rcsb.org/rest/v1/core/chemcomp';

/**
 * Crystallisation buffer, solvent and spectator-ion components. They are real heteroatoms in the file
 * but never "the drug", so they are not offered as ligands (list tags in rows, binding-site picker).
 */
export const IGNORED_LIGANDS: ReadonlySet<string> = new Set([
  'HOH', 'DOD', 'NA', 'CL', 'K', 'MG', 'CA', 'ZN', 'MN', 'IOD', 'BR',
  'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'PGE', 'PG4', 'ACT', 'DMS', 'FMT', 'TRS', 'BME', 'MPD', 'NO3',
]);

export type PolymerEntity = {
  description: string;
  chains: string[];
  length: number | null;
};

export type Ligand = {
  id: string;
  name: string;
  formula?: string;
};

export type EntryRow = {
  id: string;
  title: string;
  organisms: string[];
  resolution: number | null;
  method: string;
  depositDate: string | null;
  polymers: PolymerEntity[];
  ligands: Ligand[];
};

export type SearchPage = { ids: string[]; total: number };

/** "2.40 Å" like rcsb.org (always two decimals, so 2.0 reads 2.00 Å). */
export const fmtResolution = (r: number | null) => (r == null ? '—' : `${r.toFixed(2)} Å`);

export const isPdbId = (s: string) => /^[0-9][A-Za-z0-9]{3}$/.test(s.trim());

type SearchResponse = { total_count?: number; result_set?: { identifier: string }[] };

/** Full-text search, 10 entry IDs per page (page is 0-based). */
export async function search(text: string, page: number, signal?: AbortSignal): Promise<SearchPage> {
  const body = JSON.stringify({
    query: { type: 'terminal', service: 'full_text', parameters: { value: text.trim() } },
    return_type: 'entry',
    request_options: { paginate: { start: page * PAGE_SIZE, rows: PAGE_SIZE }, scoring_strategy: 'combined' },
  });
  // RCSB answers 204 with an empty body when nothing matches, so read text and parse by hand.
  const raw = await fetchCached<string>(SEARCH_URL, { method: 'POST', body, ttlDays: META_TTL, as: 'text', signal });
  if (!raw || !raw.trim()) return { ids: [], total: 0 };
  const j = JSON.parse(raw) as SearchResponse;
  return { ids: (j.result_set ?? []).map((r) => r.identifier), total: j.total_count ?? 0 };
}

const DETAILS_QUERY = `query($ids:[String!]!){entries(entry_ids:$ids){rcsb_id struct{title} exptl{method} rcsb_accession_info{deposit_date} rcsb_entry_info{resolution_combined experimental_method} polymer_entities{rcsb_polymer_entity{pdbx_description} entity_poly{pdbx_strand_id rcsb_sample_sequence_length} rcsb_entity_source_organism{ncbi_scientific_name}} nonpolymer_entities{nonpolymer_comp{chem_comp{id name formula}}}}}`;

export type GqlEntry = {
  rcsb_id: string;
  struct?: { title?: string | null } | null;
  exptl?: { method?: string | null }[] | null;
  rcsb_accession_info?: { deposit_date?: string | null } | null;
  rcsb_entry_info?: { resolution_combined?: number[] | null; experimental_method?: string | null } | null;
  polymer_entities?: {
    rcsb_polymer_entity?: { pdbx_description?: string | null } | null;
    entity_poly?: { pdbx_strand_id?: string | null; rcsb_sample_sequence_length?: number | null } | null;
    rcsb_entity_source_organism?: { ncbi_scientific_name?: string | null }[] | null;
  }[] | null;
  nonpolymer_entities?: {
    nonpolymer_comp?: { chem_comp?: { id: string; name?: string | null; formula?: string | null } | null } | null;
  }[] | null;
} | null;

const cleanText = (s?: string | null) => (s ? s.replace(/\s+/g, ' ').trim() : '');

/** Pure GraphQL-entry to list-row/info-card mapping (unit tested with a fixture). */
export function toRow(e: NonNullable<GqlEntry>): EntryRow {
  const organisms: string[] = [];
  const polymers: PolymerEntity[] = [];
  for (const p of e.polymer_entities ?? []) {
    for (const o of p.rcsb_entity_source_organism ?? []) {
      const n = o.ncbi_scientific_name?.trim();
      if (n && !organisms.includes(n)) organisms.push(n);
    }
    const desc = cleanText(p.rcsb_polymer_entity?.pdbx_description);
    const chains = (p.entity_poly?.pdbx_strand_id ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const len = p.entity_poly?.rcsb_sample_sequence_length;
    const length = typeof len === 'number' ? len : null;
    if (desc || chains.length > 0 || length !== null) {
      polymers.push({ description: desc || 'Polymer', chains, length });
    }
  }
  const ligands: Ligand[] = [];
  for (const n of e.nonpolymer_entities ?? []) {
    const c = n.nonpolymer_comp?.chem_comp;
    if (!c || IGNORED_LIGANDS.has(c.id) || ligands.some((l) => l.id === c.id)) continue;
    const name = cleanText(c.name) || c.id;
    const formula = cleanText(c.formula);
    ligands.push(formula ? { id: c.id, name, formula } : { id: c.id, name });
  }
  const res = e.rcsb_entry_info?.resolution_combined?.[0];
  const rawDate = e.rcsb_accession_info?.deposit_date?.trim();
  const depositDate = rawDate ? rawDate.slice(0, 10) : null;
  return {
    id: e.rcsb_id,
    title: cleanText(e.struct?.title) || e.rcsb_id,
    organisms,
    resolution: typeof res === 'number' ? res : null,
    method: e.rcsb_entry_info?.experimental_method || e.exptl?.[0]?.method || '',
    depositDate,
    polymers,
    ligands,
  };
}

/** ONE GraphQL POST for all ids; rows come back in the order of `ids` (obsolete ids are dropped). */
export async function details(ids: string[], signal?: AbortSignal): Promise<EntryRow[]> {
  if (!ids.length) return [];
  const body = JSON.stringify({ query: DETAILS_QUERY, variables: { ids } });
  const j = await fetchCached<{ data?: { entries?: GqlEntry[] | null } | null; errors?: { message: string }[] }>(GRAPHQL_URL, {
    method: 'POST', body, ttlDays: META_TTL, as: 'json', signal,
  });
  if (!j.data?.entries) throw new Error(j.errors?.[0]?.message ?? 'RCSB returned no entry details');
  const byId = new Map(j.data.entries.flatMap((e) => (e ? [[e.rcsb_id.toUpperCase(), toRow(e)] as const] : [])));
  return ids.flatMap((id) => { const r = byId.get(id.toUpperCase()); return r ? [r] : []; });
}

type ChemCompResponse = {
  rcsb_chem_comp_descriptor?: { SMILES?: string | null; SMILES_stereo?: string | null } | null;
  pdbx_chem_comp_descriptor?: { type?: string | null; descriptor?: string | null }[] | null;
};

/** Fetch a ligand's SMILES from RCSB chem-comp data (cached 7 days via fetchCached). */
export async function fetchLigandSmiles(compId: string, signal?: AbortSignal): Promise<string> {
  const id = compId.trim().toUpperCase();
  const url = `${CHEMCOMP_URL}/${encodeURIComponent(id)}`;
  const j = await fetchCached<ChemCompResponse>(url, { ttlDays: META_TTL, as: 'json', signal });
  const desc = j?.rcsb_chem_comp_descriptor;
  // Stereo first: a pharmacy student drawing MK1 or a drug needs its wedges, not the flat graph.
  const fromRcsb = desc?.SMILES_stereo?.trim() || desc?.SMILES?.trim();
  if (fromRcsb) return fromRcsb;
  const fromPdbx = (j?.pdbx_chem_comp_descriptor ?? []).find(
    (d) => d.type && d.type.toUpperCase().startsWith('SMILES') && d.descriptor?.trim(),
  )?.descriptor?.trim();
  if (fromPdbx) return fromPdbx;
  throw new Error(`No SMILES descriptor found for ligand ${id}`);
}

/** BinaryCIF first (≈130 KB on the wire), plain mmCIF as the fallback. */
export function structureUrls(id: string) {
  const u = id.toUpperCase();
  return { bcif: `https://models.rcsb.org/${u}.bcif`, cif: `https://files.rcsb.org/download/${u}.cif` };
}

/** mmCIF text (the docking prep parses it); the Mol* view itself uses the smaller BinaryCIF. Cached 30 days like the model. */
export function fetchStructureText(id: string, signal?: AbortSignal): Promise<string> {
  return fetchCached<string>(structureUrls(id).cif, { ttlDays: STRUCTURE_TTL, as: 'text', signal });
}

export type StructureFile = { binary: true; data: Uint8Array<ArrayBuffer> } | { binary: false; data: string };

export async function fetchStructure(id: string, signal?: AbortSignal): Promise<StructureFile> {
  const urls = structureUrls(id);
  try {
    const buf = await fetchCached<ArrayBuffer>(urls.bcif, { ttlDays: STRUCTURE_TTL, as: 'arrayBuffer', signal });
    return { binary: true, data: new Uint8Array(buf) };
  } catch (err) {
    if (signal?.aborted) throw err;
    const text = await fetchCached<string>(urls.cif, { ttlDays: STRUCTURE_TTL, as: 'text', signal });
    return { binary: false, data: text };
  }
}
