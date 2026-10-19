// Server docking glue for DockPanel (SPEC B1): build the /dock request, turn the server result into the panel's DockResult.
import type { Doc } from '../types';
import { docToSmiles } from '../chem/ops';
import { largestFragment } from '../chem/adme';
import { getRDKit } from '../chem/rdkit';
import type { DockEngine, DockRequest, DockServerResult } from '../net/server';
import { sdfToAtoms } from '../net/server';
import type { DockingBox, DockResult } from './types';

export const SERVER_EXHAUSTIVENESS = 8;
const PDB_ID = /^[0-9][A-Za-z0-9]{3}$/;

/** SMILES of the drawn molecule's largest fragment (the server protonates it at pH 7.4 itself). */
export async function ligandSmiles(doc: Doc): Promise<string> {
  await getRDKit();
  const smiles = docToSmiles(largestFragment(doc).doc);
  if (!smiles) throw new Error("This structure can't be docked. Check it for valence errors.");
  return smiles;
}

export function buildDockRequest(o: {
  smiles: string; pdbId?: string; pdbText?: string; box: DockingBox; sendBox: boolean; cocrystal?: string; seed: number; engine: DockEngine;
}): DockRequest {
  const req: DockRequest = {
    receptor: o.pdbId && PDB_ID.test(o.pdbId) ? { pdb_id: o.pdbId.toUpperCase() } : { pdb_text: o.pdbText ?? '' },
    ligand_smiles: o.smiles, seed: o.seed, exhaustiveness: SERVER_EXHAUSTIVENESS, engine: o.engine,
  };
  if (o.cocrystal) req.cocrystal_ligand = o.cocrystal;
  if (o.sendBox) req.box = { center: [...o.box.center], size: [...o.box.size] };
  return req;
}

export const SCORING_LABEL: Record<string, string> = { vina: 'Vina', ad4zn: 'AutoDock4Zn', gnina: 'GNINA CNN' };
export const scoringLabel = (s: string) => SCORING_LABEL[s] ?? (s || 'Docking');

/** Server poses (SDF) to the panel's result shape; Mol* shows `poses[i].atoms` exactly like the in-browser poses. */
export function toDockResult(r: DockServerResult, box: DockingBox, durationMs: number): DockResult {
  return {
    poses: r.poses.map((p) => ({ mode: p.rank, affinityKcalMol: p.score_kcal, rmsdLowerBound: 0, rmsdUpperBound: 0, atoms: sdfToAtoms(p.sdf), pdbqtText: '' })),
    interactingResidues: [], hBonds: [], durationMs, threads: 0, box, profile: 'standard',
    server: { engine: r.engine, scoring: r.scoring, cnn: r.poses.map((p) => p.cnn_score), interactions: r.interactions, prepLog: r.prep_log, citations: r.citations, warnings: r.warnings },
  };
}
