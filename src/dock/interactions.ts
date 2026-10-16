// Non-covalent interaction perception (Interacting residues within 4 Å, H-bonds ≤ 3.5 Å and > 120°)
// Spec: P5. Docking. "Interacting residues: those with any atom within 4 Å. H-bonds: donor–acceptor ≤ 3.5 Å and D–H…A angle > 120°"

import type { DockingAtom, HBond, InteractingResidue } from './types';
import { type InputAtom, type Vec3, vDist, vDot, vNorm, vSub } from './templates';

/**
 * Identify receptor residues with any heavy atom within cutoff (default 4.0 Å) of the ligand.
 */
export function findInteractingResidues(
  receptorAtoms: Array<InputAtom | DockingAtom>,
  ligandAtoms: DockingAtom[],
  cutoff = 4.0
): InteractingResidue[] {
  const ligHeavy = ligandAtoms.filter((a) => a.el.toUpperCase() !== 'H' && a.adType !== 'HD');
  if (ligHeavy.length === 0) return [];

  // Group receptor heavy atoms by residue
  type ResKey = string;
  const resMap = new Map<ResKey, { atoms: Array<InputAtom | DockingAtom>; resName: string; resSeq: number; chain: string }>();

  for (const at of receptorAtoms) {
    if (at.el.toUpperCase() === 'H' || ('adType' in at && at.adType === 'HD')) continue;
    const key: ResKey = `${at.chain}:${at.resSeq}:${at.resName}`;
    const group = resMap.get(key) ?? { atoms: [], resName: at.resName, resSeq: at.resSeq, chain: at.chain };
    group.atoms.push(at);
    resMap.set(key, group);
  }

  const results: InteractingResidue[] = [];

  for (const group of resMap.values()) {
    let minD = Infinity;
    for (const rAt of group.atoms) {
      for (const lAt of ligHeavy) {
        const d = vDist([rAt.x, rAt.y, rAt.z], [lAt.x, lAt.y, lAt.z]);
        if (d < minD) minD = d;
      }
    }

    if (minD <= cutoff) {
      const label = `${group.resName} ${group.resSeq}${group.chain ? ` (${group.chain})` : ''}`;
      results.push({
        resName: group.resName,
        resSeq: group.resSeq,
        chain: group.chain,
        label,
        minDistance: Number(minD.toFixed(2)),
      });
    }
  }

  return results.sort((a, b) => a.minDistance - b.minDistance);
}

/** Check if atom is a hydrogen bond donor heavy atom (N, O, S). */
function isDonorHeavy(el: string): boolean {
  const u = el.toUpperCase();
  return u === 'N' || u === 'O' || u === 'S';
}

/** Check if atom is a hydrogen bond acceptor (O, N, S). */
function isAcceptor(el: string, adType?: string): boolean {
  const u = el.toUpperCase();
  if (adType) {
    const t = adType.toUpperCase().trim();
    if (t === 'OA' || t === 'NA' || t === 'SA') return true;
  }
  return u === 'O' || u === 'N';
}

/** Compute angle D-H...A in degrees. */
function calculateAngle(dPos: Vec3, hPos: Vec3, aPos: Vec3): number {
  const vDH = vNorm(vSub(dPos, hPos));
  const vAH = vNorm(vSub(aPos, hPos));
  const cosTheta = Math.max(-1, Math.min(1, vDot(vDH, vAH)));
  return (Math.acos(cosTheta) * 180) / Math.PI;
}

/**
 * Identify hydrogen bonds between receptor and docked ligand pose:
 * - donor–acceptor heavy-atom distance ≤ 3.5 Å
 * - D–H…A angle > 120°
 */
export function findHBonds(
  receptorAtoms: Array<InputAtom | DockingAtom>,
  ligandAtoms: DockingAtom[],
  maxDist = 3.5,
  minAngle = 120.0
): HBond[] {
  const hbonds: HBond[] = [];

  // Separate receptor heavy atoms, polar H, acceptors, and donors
  const recHeavy = receptorAtoms.filter((a) => a.el.toUpperCase() !== 'H' && (!('adType' in a) || a.adType !== 'HD'));
  const recPolarH = receptorAtoms.filter((a) => a.el.toUpperCase() === 'H' || ('adType' in a && a.adType === 'HD'));

  const ligHeavy = ligandAtoms.filter((a) => a.el.toUpperCase() !== 'H' && a.adType !== 'HD');
  const ligPolarH = ligandAtoms.filter((a) => a.el.toUpperCase() === 'H' || a.adType === 'HD');

  // Map each polar H to its closest donor heavy atom within 1.2 Å
  const findDonorHeavy = (h: InputAtom | DockingAtom, heavies: Array<InputAtom | DockingAtom>) => {
    let bestDist = 1.3;
    let bestHeavy: InputAtom | DockingAtom | null = null;
    const hPos: Vec3 = [h.x, h.y, h.z];
    for (const hv of heavies) {
      if (!isDonorHeavy(hv.el)) continue;
      const d = vDist(hPos, [hv.x, hv.y, hv.z]);
      if (d < bestDist) {
        bestDist = d;
        bestHeavy = hv;
      }
    }
    return bestHeavy;
  };

  // Case 1: Receptor is Donor, Ligand is Acceptor
  for (const h of recPolarH) {
    const donor = findDonorHeavy(h, recHeavy);
    if (!donor) continue;
    const dPos: Vec3 = [donor.x, donor.y, donor.z];
    const hPos: Vec3 = [h.x, h.y, h.z];

    for (const acc of ligHeavy) {
      if (!isAcceptor(acc.el, acc.adType)) continue;
      const aPos: Vec3 = [acc.x, acc.y, acc.z];
      const dist = vDist(dPos, aPos);
      if (dist > maxDist) continue;

      const angle = calculateAngle(dPos, hPos, aPos);
      if (angle >= minAngle) {
        hbonds.push({
          donorRes: `${donor.resName} ${donor.resSeq}`,
          donorAtom: donor.name,
          acceptorRes: `${acc.resName} ${acc.resSeq}`,
          acceptorAtom: acc.name,
          distance: Number(dist.toFixed(2)),
          angle: Number(angle.toFixed(1)),
          donorPos: dPos,
          acceptorPos: aPos,
          hPos,
        });
      }
    }
  }

  // Case 2: Ligand is Donor, Receptor is Acceptor
  for (const h of ligPolarH) {
    const donor = findDonorHeavy(h, ligHeavy);
    if (!donor) continue;
    const dPos: Vec3 = [donor.x, donor.y, donor.z];
    const hPos: Vec3 = [h.x, h.y, h.z];

    for (const acc of recHeavy) {
      const adType = 'adType' in acc ? acc.adType : undefined;
      if (!isAcceptor(acc.el, adType)) continue;
      const aPos: Vec3 = [acc.x, acc.y, acc.z];
      const dist = vDist(dPos, aPos);
      if (dist > maxDist) continue;

      const angle = calculateAngle(dPos, hPos, aPos);
      if (angle >= minAngle) {
        hbonds.push({
          donorRes: `${donor.resName} ${donor.resSeq}`,
          donorAtom: donor.name,
          acceptorRes: `${acc.resName} ${acc.resSeq}`,
          acceptorAtom: acc.name,
          distance: Number(dist.toFixed(2)),
          angle: Number(angle.toFixed(1)),
          donorPos: dPos,
          acceptorPos: aPos,
          hPos,
        });
      }
    }
  }

  return hbonds;
}
