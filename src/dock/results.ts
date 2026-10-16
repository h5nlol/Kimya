// Vina output (multi-model PDBQT) → poses, with symmetry-aware RMSD to a co-crystal ligand when there is one.
import type { DockingAtom, DockingPose, LigandPrep, RefLigand } from './types';
import { ligandHeavyGraph, refHeavyGraph } from './prep';
import { symmetryRmsd } from './rmsd';

const AD_ELEMENT: Record<string, string> = { HD: 'H', A: 'C', NA: 'N', OA: 'O', SA: 'S', Cl: 'CL', Br: 'BR' };

function parseAtomLine(line: string): DockingAtom {
  const name = line.substring(12, 16).trim();
  const adType = line.substring(77, 79).trim();
  return {
    serial: parseInt(line.substring(6, 11), 10),
    name,
    resName: line.substring(17, 20).trim() || 'LIG',
    chain: line.substring(21, 22).trim() || 'A',
    resSeq: parseInt(line.substring(22, 26), 10) || 1,
    x: parseFloat(line.substring(30, 38)),
    y: parseFloat(line.substring(38, 46)),
    z: parseFloat(line.substring(46, 54)),
    el: AD_ELEMENT[adType] ?? adType.toUpperCase(),
    adType,
  };
}

/** Parse Vina's `MODEL … ENDMDL` blocks. `ligand` supplies the bond graph; `ref` (optional) the crystal pose for RMSD. */
export function parseVinaOutput(outputPdbqt: string, ligand?: LigandPrep, ref?: RefLigand | null): DockingPose[] {
  const poses: DockingPose[] = [];
  const refGraph = ref ? refHeavyGraph(ref) : null;
  for (const m of outputPdbqt.matchAll(/^MODEL\s+(\d+)\s*$([\s\S]*?)^ENDMDL/gm)) {
    const block = m[2];
    const score = block.match(/REMARK\s+VINA\s+RESULT:\s+(-?[\d.]+)\s+(-?[\d.]+)\s+(-?[\d.]+)/);
    if (!score) continue;
    const atoms = block.split('\n').filter((l) => l.startsWith('ATOM') || l.startsWith('HETATM')).map(parseAtomLine);
    let rmsdToCrystal: number | undefined;
    if (refGraph && ligand && atoms.length === ligand.atoms.length) {
      const r = symmetryRmsd(ligandHeavyGraph(atoms, ligand.bonds), refGraph);
      if (r !== null) rmsdToCrystal = Math.round(r * 100) / 100;
    }
    poses.push({
      mode: parseInt(m[1], 10),
      affinityKcalMol: parseFloat(score[1]),
      rmsdLowerBound: parseFloat(score[2]),
      rmsdUpperBound: parseFloat(score[3]),
      rmsdToCrystal,
      atoms,
      pdbqtText: m[0].trim(),
    });
  }
  return poses;
}
