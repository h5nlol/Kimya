// Secondary, button-only lookup: ChEMBL REST similarity (70%) → top 5 compounds → their potent activities → targets.
// Everything goes through fetchCached (rate limit, retry, 7-day cache). Never runs automatically.
import { fetchCached } from '../net/fetchCached';

const API = 'https://www.ebi.ac.uk/chembl/api/data';
const TTL = 7;

export type Activity = { molecule_chembl_id: string; target_chembl_id: string; target_pref_name: string | null; target_organism: string | null; pchembl_value: string | null };
export type SimilarTarget = { id: string; name: string; organism: string; compounds: number; best: number };

/** Group activity records by target: distinct compounds with evidence, best pChEMBL. Sorted by compounds, then best pChEMBL, then name. */
export function groupActivities(acts: Activity[], keep?: ReadonlySet<string>): SimilarTarget[] {
  const by = new Map<string, { name: string; organism: string; mols: Set<string>; best: number }>();
  for (const a of acts) {
    if (keep && !keep.has(a.target_chembl_id)) continue;
    const p = a.pchembl_value == null ? NaN : parseFloat(a.pchembl_value);
    if (!Number.isFinite(p)) continue;
    let t = by.get(a.target_chembl_id);
    if (!t) by.set(a.target_chembl_id, (t = { name: a.target_pref_name ?? a.target_chembl_id, organism: a.target_organism ?? '', mols: new Set(), best: p }));
    t.mols.add(a.molecule_chembl_id);
    if (p > t.best) t.best = p;
  }
  return [...by].map(([id, t]) => ({ id, name: t.name, organism: t.organism, compounds: t.mols.size, best: t.best }))
    .sort((a, b) => b.compounds - a.compounds || b.best - a.best || a.name.localeCompare(b.name));
}

export type SimilarResult = { compounds: string[]; targets: SimilarTarget[] };

export async function findSimilarTargets(smiles: string, signal?: AbortSignal): Promise<SimilarResult> {
  const sim = await fetchCached<{ molecules: { molecule_chembl_id: string }[] }>(
    `${API}/similarity/${encodeURIComponent(smiles)}/70.json?limit=5`, { ttlDays: TTL, signal });
  const compounds = sim.molecules.slice(0, 5).map((m) => m.molecule_chembl_id);
  if (!compounds.length) return { compounds, targets: [] };

  const act = await fetchCached<{ activities: Activity[] }>(
    `${API}/activity.json?molecule_chembl_id__in=${compounds.join(',')}&pchembl_value__gte=6&target_type=SINGLE%20PROTEIN`
    + '&only=target_chembl_id,target_pref_name,target_organism,pchembl_value,molecule_chembl_id&limit=200', { ttlDays: TTL, signal });

  // The activity endpoint silently ignores target_type (cell lines and "NON-PROTEIN TARGET" come back), so ask the target endpoint which ids are single proteins.
  const ids = [...new Set(act.activities.map((a) => a.target_chembl_id))];
  if (!ids.length) return { compounds, targets: [] };
  const tg = await fetchCached<{ targets: { target_chembl_id: string }[] }>(
    `${API}/target.json?target_chembl_id__in=${ids.join(',')}&target_type=SINGLE%20PROTEIN&only=target_chembl_id&limit=1000`, { ttlDays: TTL, signal });
  const keep = new Set(tg.targets.map((t) => t.target_chembl_id));
  return { compounds, targets: groupActivities(act.activities, keep) };
}
