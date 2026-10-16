// Docking results parsing & RMSD calculation
// Spec: P5. Docking. "Pose table: affinity (kcal/mol) and RMSD lower/upper bound"

import type { DockingAtom, DockingPose } from './types';

/**
 * Parse AutoDock Vina multi-model PDBQT output into DockingPose structures.
 */
export function parseVinaOutput(outputPdbqt: string, crystalAtoms?: DockingAtom[]): DockingPose[] {
  const poses: DockingPose[] = [];
  const modelRegex = /^MODEL\s+(\d+)[\s\S]*?^ENDMDL/gm;

  let match: RegExpExecArray | null;
  while ((match = modelRegex.exec(outputPdbqt)) !== null) {
    const block = match[0];
    const mode = parseInt(match[1], 10);

    const scoreMatch = block.match(/REMARK\s+VINA\s+RESULT:\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
    if (!scoreMatch) continue;

    const affinityKcalMol = parseFloat(scoreMatch[1]);
    const rmsdLowerBound = parseFloat(scoreMatch[2]);
    const rmsdUpperBound = parseFloat(scoreMatch[3]);

    const atoms: DockingAtom[] = [];
    const lines = block.split('\n');

    for (const line of lines) {
      if (!line.startsWith('ATOM') && !line.startsWith('HETATM')) continue;

      const serial = parseInt(line.substring(6, 11).trim() || `${atoms.length + 1}`, 10);
      const name = line.substring(12, 16).trim();
      const resName = line.substring(17, 20).trim() || 'LIG';
      const chain = line.substring(21, 22).trim() || 'A';
      const resSeq = parseInt(line.substring(22, 26).trim() || '1', 10);
      const x = parseFloat(line.substring(30, 38));
      const y = parseFloat(line.substring(38, 46));
      const z = parseFloat(line.substring(46, 54));
      const adType = line.length >= 78 ? line.substring(77, 79).trim() : '';
      let el = adType.replace(/[^A-Za-z]/g, '');
      if (!el) el = name.replace(/[^A-Za-z]/g, '').slice(0, 1);

      atoms.push({
        serial,
        name,
        resName,
        chain,
        resSeq,
        x,
        y,
        z,
        el,
        adType,
      });
    }

    let rmsdToCrystal: number | undefined;
    if (crystalAtoms && crystalAtoms.length > 0) {
      rmsdToCrystal = computePoseRmsd(atoms, crystalAtoms);
    }

    poses.push({
      mode,
      affinityKcalMol,
      rmsdLowerBound,
      rmsdUpperBound,
      rmsdToCrystal,
      atoms,
      pdbqtText: block.trim(),
    });
  }

  // Fallback if no MODEL markers (e.g. single-pose output)
  if (poses.length === 0 && (outputPdbqt.includes('ATOM') || outputPdbqt.includes('HETATM'))) {
    const lines = outputPdbqt.split('\n');
    const atoms: DockingAtom[] = [];
    for (const line of lines) {
      if (!line.startsWith('ATOM') && !line.startsWith('HETATM')) continue;
      const serial = parseInt(line.substring(6, 11).trim() || `${atoms.length + 1}`, 10);
      const name = line.substring(12, 16).trim();
      const resName = line.substring(17, 20).trim() || 'LIG';
      const chain = line.substring(21, 22).trim() || 'A';
      const resSeq = parseInt(line.substring(22, 26).trim() || '1', 10);
      const x = parseFloat(line.substring(30, 38));
      const y = parseFloat(line.substring(38, 46));
      const z = parseFloat(line.substring(46, 54));
      const adType = line.length >= 78 ? line.substring(77, 79).trim() : '';
      const el = adType || name.replace(/[^A-Za-z]/g, '').slice(0, 1);
      atoms.push({ serial, name, resName, chain, resSeq, x, y, z, el, adType });
    }
    if (atoms.length > 0) {
      const scoreMatch = outputPdbqt.match(/REMARK\s+VINA\s+RESULT:\s+([-\d.]+)\s+([-\d.]+)\s+([-\d.]+)/);
      const affinityKcalMol = scoreMatch ? parseFloat(scoreMatch[1]) : 0.0;
      const rmsdLowerBound = scoreMatch ? parseFloat(scoreMatch[2]) : 0.0;
      const rmsdUpperBound = scoreMatch ? parseFloat(scoreMatch[3]) : 0.0;
      const rmsdToCrystal = crystalAtoms ? computePoseRmsd(atoms, crystalAtoms) : undefined;
      poses.push({
        mode: 1,
        affinityKcalMol,
        rmsdLowerBound,
        rmsdUpperBound,
        rmsdToCrystal,
        atoms,
        pdbqtText: outputPdbqt.trim(),
      });
    }
  }

  return poses;
}

/**
 * Calculate Root-Mean-Square Deviation (RMSD) between docked pose and reference crystal pose.
 * Uses heavy atoms only.
 * Matches atoms by atom name if available; falls back to array index.
 */
export function computePoseRmsd(
  poseAtoms: DockingAtom[],
  crystalAtoms: DockingAtom[]
): number {
  const poseHeavy = poseAtoms.filter((a) => a.el.toUpperCase() !== 'H' && a.adType !== 'HD');
  const crystHeavy = crystalAtoms.filter((a) => a.el.toUpperCase() !== 'H' && a.adType !== 'HD');

  if (poseHeavy.length === 0 || crystHeavy.length === 0) return 0;

  // Try matching by name
  const crystByName = new Map<string, DockingAtom>();
  for (const ca of crystHeavy) {
    crystByName.set(ca.name.toUpperCase().trim(), ca);
  }

  let namedPairs = 0;
  let sumSq = 0;

  for (const pa of poseHeavy) {
    const key = pa.name.toUpperCase().trim();
    const ca = crystByName.get(key);
    if (ca) {
      namedPairs++;
      const dx = pa.x - ca.x;
      const dy = pa.y - ca.y;
      const dz = pa.z - ca.z;
      sumSq += dx * dx + dy * dy + dz * dz;
    }
  }

  // If at least 80% of atoms matched by name, use named match
  if (namedPairs >= Math.min(poseHeavy.length, crystHeavy.length) * 0.8) {
    return Number(Math.sqrt(sumSq / namedPairs).toFixed(3));
  }

  // Fallback: match by index
  const n = Math.min(poseHeavy.length, crystHeavy.length);
  sumSq = 0;
  for (let i = 0; i < n; i++) {
    const pa = poseHeavy[i];
    const ca = crystHeavy[i];
    const dx = pa.x - ca.x;
    const dy = pa.y - ca.y;
    const dz = pa.z - ca.z;
    sumSq += dx * dx + dy * dy + dz * dz;
  }

  return Number(Math.sqrt(sumSq / n).toFixed(3));
}
