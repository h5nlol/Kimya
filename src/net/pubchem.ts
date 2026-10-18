// Import Structure: classify one input line and resolve names / InChI / CIDs to SMILES through PubChem PUG-REST (via fetchCached only).
import { fetchCached } from './fetchCached';

const PUG = 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound';
const PROPS = 'IsomericSMILES,Title';

export type LineType = 'smiles' | 'inchi' | 'name' | 'cid';
export type PubchemHit = { cid: number; smiles: string; title?: string };

/** A line that is built only from SMILES tokens (organic-subset atoms, [bracket atoms], bonds, branches, ring digits). Plain words are not. */
const SMILES_TOKENS = /^(?:\[[^\]\s]+\]|Br|Cl|[BCNOPSFI]|[bcnops]|%\d\d|\d|[()=#$:/\.@+\-*~])+$/;
const CID_LINE = /^CID[\s:]*(\d+)$/i;

/** What an input line is. Empty lines are `null`. Anything that isn't InChI, CID or SMILES-shaped is looked up as a name. */
export function detectLineType(line: string): LineType | null {
  const t = line.trim();
  if (!t) return null;
  if (/^InChI=/i.test(t)) return 'inchi';
  if (CID_LINE.test(t)) return 'cid';
  if (SMILES_TOKENS.test(t)) return 'smiles';
  return 'name';
}

export const cidOf = (line: string): number | null => {
  const m = CID_LINE.exec(line.trim());
  return m ? Number(m[1]) : null;
};

type PropertyTable = { PropertyTable?: { Properties?: { CID?: number; SMILES?: string; IsomericSMILES?: string; ConnectivitySMILES?: string; Title?: string }[] } };

/** First hit of a PUG-REST property table (the SMILES key is called "SMILES" or "IsomericSMILES" depending on the server version), or null. */
export function parseProperties(json: unknown): PubchemHit | null {
  const p = (json as PropertyTable | null)?.PropertyTable?.Properties?.[0];
  const smiles = p?.SMILES ?? p?.IsomericSMILES ?? p?.ConnectivitySMILES;
  if (!p || typeof p.CID !== 'number' || !smiles) return null;
  return { cid: p.CID, smiles, ...(p.Title ? { title: p.Title } : {}) };
}

/** PubChem answers "no such compound" with HTTP 404 (or 400 for an unreadable InChI); fetchCached turns that into a readable Error. */
const isNoHit = (e: unknown) => /no result|HTTP 400/.test((e as Error)?.message ?? '');

async function lookup(url: string, opts: Parameters<typeof fetchCached>[1]): Promise<PubchemHit | null> {
  try {
    return parseProperties(await fetchCached(url, opts));
  } catch (e) {
    if (isNoHit(e)) return null;
    throw e;
  }
}

type Sig = { signal?: AbortSignal };

/** Name -> first PubChem compound, or null when PubChem doesn't know it. */
export const pubchemByName = (name: string, { signal }: Sig = {}) =>
  lookup(`${PUG}/name/${encodeURIComponent(name.trim())}/property/${PROPS}/JSON`, { signal });

export const pubchemByCid = (cid: number, { signal }: Sig = {}) =>
  lookup(`${PUG}/cid/${cid}/property/${PROPS}/JSON`, { signal });

/** InChI -> compound (POST, form-encoded: PUG-REST rejects a JSON body). */
export const pubchemByInchi = (inchi: string, { signal }: Sig = {}) =>
  lookup(`${PUG}/inchi/property/${PROPS}/JSON`, { method: 'POST', body: `inchi=${encodeURIComponent(inchi.trim())}`, contentType: 'application/x-www-form-urlencoded', signal });
