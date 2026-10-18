// Import Structure: parse one SMILES with RDKit and report RDKit's own error text when it fails.
import type { Doc } from '../types';
import { molblockToDoc } from './molfile';
import { rdkitSync } from './rdkit';

/** RDKit's log line, e.g. "[09:41:02] SMILES Parse Error: syntax error while parsing: C1CC" -> "SMILES Parse Error: syntax error while parsing: C1CC". */
export function cleanRdkitError(log: string): string {
  const line = log.split('\n').map((l) => l.replace(/^\[[^\]]*\]\s*/, '').trim()).find((l) => l && !/^(\^|~)+$/.test(l));
  return line || 'Invalid SMILES';
}

/** SMILES -> Doc (2D coords, centred on the origin) or the error text. Needs RDKit to be loaded. */
export function smilesToDocChecked(smiles: string): { doc: Doc } | { error: string } {
  const R = rdkitSync();
  if (!R) return { error: 'RDKit is still loading' };
  const log = R.set_log_capture('rdApp.error');
  try {
    const mol = R.get_mol(smiles.trim());
    if (!mol) return { error: cleanRdkitError(log?.get_buffer() ?? '') };
    try {
      if (!mol.get_num_atoms()) return { error: 'No atoms' };
      mol.set_new_coords();
      return { doc: molblockToDoc(mol.get_molblock()) };
    } finally {
      mol.delete();
    }
  } catch (e) {
    return { error: (e as Error).message || 'Invalid SMILES' };
  } finally {
    log?.delete();
  }
}
