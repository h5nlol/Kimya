// Symmetry-aware heavy-atom RMSD between a docked pose and a reference (co-crystal) pose.
// No superposition: docking RMSD compares positions in the receptor frame. Atom correspondence comes from graph matching
// (element + connectivity), so tert-butyl / phenyl / pyridine flips are scored at their best mapping.
import type { Vec3 } from './templates';

export type HeavyGraph = { el: string[]; xyz: Vec3[]; adj: number[][] };

/** Covalent radii (Å) for distance-based bond perception of PDB ligands (PDB HETATM records carry no bond orders). */
const COV: Record<string, number> = { C: 0.76, N: 0.71, O: 0.66, S: 1.05, P: 1.07, F: 0.57, CL: 1.02, BR: 1.2, I: 1.39 };

/** Heavy-atom graph from coordinates alone (bond if d < r1 + r2 + 0.4 Å). */
export function graphFromCoords(el: string[], xyz: Vec3[]): HeavyGraph {
  const adj: number[][] = el.map(() => []);
  for (let i = 0; i < el.length; i++) {
    for (let j = i + 1; j < el.length; j++) {
      const lim = (COV[el[i].toUpperCase()] ?? 0.8) + (COV[el[j].toUpperCase()] ?? 0.8) + 0.4;
      if (Math.hypot(xyz[i][0] - xyz[j][0], xyz[i][1] - xyz[j][1], xyz[i][2] - xyz[j][2]) < lim) {
        adj[i].push(j);
        adj[j].push(i);
      }
    }
  }
  return { el, xyz, adj };
}

const MAX_MAPPINGS = 50000;

/**
 * Minimum RMSD over all graph-isomorphic atom mappings pose → reference.
 * Returns null when the two heavy-atom graphs are not isomorphic (different molecule) or the search is capped.
 */
export function symmetryRmsd(pose: HeavyGraph, ref: HeavyGraph): number | null {
  const n = pose.el.length;
  if (n === 0 || n !== ref.el.length) return null;
  const sortedEls = (g: HeavyGraph) => g.el.map((e) => e.toUpperCase()).sort().join(',');
  if (sortedEls(pose) !== sortedEls(ref)) return null;

  // BFS order so every atom after the first has an already-mapped neighbour
  const order: number[] = [];
  const parent: number[] = new Array(n).fill(-1);
  const seen = new Array(n).fill(false);
  for (let s = 0; s < n; s++) {
    if (seen[s]) continue;
    seen[s] = true;
    order.push(s);
    for (let h = order.length - 1; h < order.length; h++) {
      for (const nb of pose.adj[order[h]]) {
        if (!seen[nb]) { seen[nb] = true; parent[nb] = order[h]; order.push(nb); }
      }
    }
  }

  const map = new Array<number>(n).fill(-1);
  const used = new Array<boolean>(n).fill(false);
  let best = Infinity;
  let visited = 0;

  const rec = (k: number): void => {
    if (visited > MAX_MAPPINGS) return;
    if (k === n) {
      visited++;
      let ss = 0;
      for (let i = 0; i < n; i++) {
        const a = pose.xyz[i], b = ref.xyz[map[i]];
        ss += (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
      }
      best = Math.min(best, Math.sqrt(ss / n));
      return;
    }
    const i = order[k];
    const cands = parent[i] >= 0 ? ref.adj[map[parent[i]]] : ref.el.map((_, j) => j);
    for (const j of cands) {
      if (used[j] || ref.el[j].toUpperCase() !== pose.el[i].toUpperCase() || ref.adj[j].length !== pose.adj[i].length) continue;
      // every already-mapped pose neighbour must be a ref neighbour of j
      let ok = true;
      for (const nb of pose.adj[i]) if (map[nb] >= 0 && !ref.adj[j].includes(map[nb])) { ok = false; break; }
      if (!ok) continue;
      map[i] = j; used[j] = true;
      rec(k + 1);
      map[i] = -1; used[j] = false;
    }
  };
  rec(0);
  return Number.isFinite(best) ? best : null;
}
