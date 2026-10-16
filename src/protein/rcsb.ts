// RCSB PDB client: Search API v2 (full text) + Data API GraphQL. Every call goes through fetchCached.
import { fetchCached } from '../net/fetchCached';

export const PAGE_SIZE = 10;
const META_TTL = 7;
const STRUCTURE_TTL = 30;
const SEARCH_URL = 'https://search.rcsb.org/rcsbsearch/v2/query';
const GRAPHQL_URL = 'https://data.rcsb.org/graphql';

/**
 * Crystallisation buffer, solvent and spectator-ion components. They are real heteroatoms in the file
 * but never "the drug", so they are not offered as ligands (list tags in rows, binding-site picker).
 */
export const IGNORED_LIGANDS: ReadonlySet<string> = new Set([
  'HOH', 'DOD', 'NA', 'CL', 'K', 'MG', 'CA', 'ZN', 'MN', 'IOD', 'BR',
  'SO4', 'PO4', 'GOL', 'EDO', 'PEG', 'PGE', 'PG4', 'ACT', 'DMS', 'FMT', 'TRS', 'BME', 'MPD', 'NO3',
]);

export type Ligand = { id: string; name: string };
export type EntryRow = {
  id: string;
  title: string;
  organisms: string[];
  resolution: number | null;
  method: string;
  ligands: Ligand[];
};
export type SearchPage = { ids: string[]; total: number };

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

const DETAILS_QUERY = `query($ids:[String!]!){entries(entry_ids:$ids){rcsb_id struct{title} exptl{method} rcsb_entry_info{resolution_combined experimental_method} polymer_entities{rcsb_entity_source_organism{ncbi_scientific_name}} nonpolymer_entities{nonpolymer_comp{chem_comp{id name}}}}}`;

export type GqlEntry = {
  rcsb_id: string;
  struct?: { title?: string | null } | null;
  exptl?: { method?: string | null }[] | null;
  rcsb_entry_info?: { resolution_combined?: number[] | null; experimental_method?: string | null } | null;
  polymer_entities?: { rcsb_entity_source_organism?: { ncbi_scientific_name?: string | null }[] | null }[] | null;
  nonpolymer_entities?: { nonpolymer_comp?: { chem_comp?: { id: string; name?: string | null } | null } | null }[] | null;
} | null;

/** Pure GraphQL-entry to list-row mapping (unit tested with a fixture). */
export function toRow(e: NonNullable<GqlEntry>): EntryRow {
  const organisms: string[] = [];
  for (const p of e.polymer_entities ?? []) {
    for (const o of p.rcsb_entity_source_organism ?? []) {
      const n = o.ncbi_scientific_name?.trim();
      if (n && !organisms.includes(n)) organisms.push(n);
    }
  }
  const ligands: Ligand[] = [];
  for (const n of e.nonpolymer_entities ?? []) {
    const c = n.nonpolymer_comp?.chem_comp;
    if (!c || IGNORED_LIGANDS.has(c.id) || ligands.some((l) => l.id === c.id)) continue;
    ligands.push({ id: c.id, name: c.name ?? c.id });
  }
  const res = e.rcsb_entry_info?.resolution_combined?.[0];
  return {
    id: e.rcsb_id,
    title: e.struct?.title?.trim() || e.rcsb_id,
    organisms,
    resolution: typeof res === 'number' ? res : null,
    method: e.rcsb_entry_info?.experimental_method || e.exptl?.[0]?.method || '',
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

/** BinaryCIF first (≈130 KB on the wire), plain mmCIF as the fallback. */
export function structureUrls(id: string) {
  const u = id.toUpperCase();
  return { bcif: `https://models.rcsb.org/${u}.bcif`, cif: `https://files.rcsb.org/download/${u}.cif` };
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
