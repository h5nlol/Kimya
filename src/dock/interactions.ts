// Pose analysis: residues within 4 Å and hydrogen bonds (donor–acceptor ≤ 3.5 Å, D–H…A angle > 120°).
// Donors are heavy atoms carrying a polar H (HD); acceptors are OA / NA / SA atoms (receptor atoms already carry the added polar H).
import type { DockingAtom, HBond, InteractingResidue, ReceptorAtom } from './types';
import { type Vec3, vDist, vDot, vNorm, vSub } from './templates';

type Atom = ReceptorAtom | DockingAtom;
const pos = (a: Atom): Vec3 => [a.x, a.y, a.z];
const isH = (a: Atom) => a.adType === 'HD';
const isAcceptor = (a: Atom) => a.adType === 'OA' || a.adType === 'NA' || a.adType === 'SA';

/** Receptor residues with any heavy atom within `cutoff` Å of a ligand heavy atom, nearest first. */
export function findInteractingResidues(receptor: ReceptorAtom[], ligand: DockingAtom[], cutoff = 4.0): InteractingResidue[] {
  const lig = ligand.filter((a) => !isH(a));
  const byRes = new Map<string, { a: ReceptorAtom; d: number }>();
  for (const r of receptor) {
    if (isH(r)) continue;
    for (const l of lig) {
      const d = vDist(pos(r), pos(l));
      if (d > cutoff) continue;
      const k = `${r.chain}:${r.resSeq}${r.ins ?? ''}:${r.resName}`;
      const cur = byRes.get(k);
      if (!cur || d < cur.d) byRes.set(k, { a: r, d });
    }
  }
  return [...byRes.values()]
    .map(({ a, d }) => ({ resName: a.resName, resSeq: a.resSeq, chain: a.chain, label: `${a.resName} ${a.resSeq}${a.chain ? ` (${a.chain})` : ''}`, minDistance: Math.round(d * 100) / 100 }))
    .sort((p, q) => p.minDistance - q.minDistance);
}

/** D–H…A angle at H, degrees. */
function angleAtH(d: Vec3, h: Vec3, a: Vec3): number {
  const c = Math.max(-1, Math.min(1, vDot(vNorm(vSub(d, h)), vNorm(vSub(a, h)))));
  return (Math.acos(c) * 180) / Math.PI;
}

/** Heavy atom each polar H is bonded to (closest heavy atom within 1.25 Å). */
function donorOf(h: Atom, heavies: Atom[]): Atom | null {
  let best: Atom | null = null;
  let bd = 1.25;
  for (const x of heavies) {
    const d = vDist(pos(h), pos(x));
    if (d < bd) { bd = d; best = x; }
  }
  return best;
}

export function findHBonds(receptor: ReceptorAtom[], ligand: DockingAtom[], maxDist = 3.5, minAngle = 120): HBond[] {
  const out: HBond[] = [];
  const label = (a: Atom) => `${a.resName} ${a.resSeq}`;
  const run = (donorSide: Atom[], acceptorSide: Atom[]) => {
    const heavy = donorSide.filter((a) => !isH(a));
    for (const h of donorSide) {
      if (!isH(h)) continue;
      const d = donorOf(h, heavy);
      if (!d) continue;
      for (const a of acceptorSide) {
        if (!isAcceptor(a)) continue;
        const dist = vDist(pos(d), pos(a));
        if (dist > maxDist) continue;
        const ang = angleAtH(pos(d), pos(h), pos(a));
        if (ang <= minAngle) continue;
        out.push({
          donorRes: label(d), donorAtom: d.name, acceptorRes: label(a), acceptorAtom: a.name,
          distance: Math.round(dist * 100) / 100, angle: Math.round(ang * 10) / 10, donorPos: pos(d), acceptorPos: pos(a), hPos: pos(h),
        });
      }
    }
  };
  // only receptor atoms near the ligand can matter
  const near = receptor.filter((r) => ligand.some((l) => Math.abs(l.x - r.x) < 6 && Math.abs(l.y - r.y) < 6 && Math.abs(l.z - r.z) < 6));
  run(near, ligand);
  run(ligand, near);
  return out.sort((p, q) => p.distance - q.distance);
}
