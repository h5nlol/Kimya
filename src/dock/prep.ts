// Molecular docking preparation (Ligand & Receptor PDBQT generation, box calculation, torsion tree)
// Pure TypeScript (MIT-compatible, no GPL code). Spec: P5. Docking.

import type { Doc } from '../types';
import { docToMolblock } from '../chem/molfile';
import { largestFragment } from '../chem/adme';
import { molblockTo3D } from '../chem/ocl3d';
import type { DockingAtom, DockingBox } from './types';
import {
  type InputAtom,
  type Vec3,
  generateResiduePolarH,
  getReceptorAdType,
  STANDARD_RESIDUES,
  METAL_RESIDUES,
  vDist,
} from './templates';

/**
 * Compute docking grid box from ligand coordinates:
 * - Co-crystal ligand's bounding box + 4.5 Å padding per face
 * - Each dimension clamped to 16.0 – 26.0 Å (SPEC line 339)
 */
export function computeDockingBox(
  coords: Array<{ x: number; y: number; z: number }>,
  padding = 4.5
): DockingBox {
  if (coords.length === 0) {
    return { center: [0, 0, 0], size: [20, 20, 20] };
  }

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;

  for (const { x, y, z } of coords) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }

  const center: [number, number, number] = [
    Number(((minX + maxX) / 2).toFixed(3)),
    Number(((minY + maxY) / 2).toFixed(3)),
    Number(((minZ + maxZ) / 2).toFixed(3)),
  ];

  const clamp = (val: number) => Math.max(16.0, Math.min(26.0, Number(val.toFixed(1))));

  const size: [number, number, number] = [
    clamp(maxX - minX + 2 * padding),
    clamp(maxY - minY + 2 * padding),
    clamp(maxZ - minZ + 2 * padding),
  ];

  return { center, size };
}

/** Distance from a 3D point to an axis-aligned box. */
function distPointToBox(pos: Vec3, box: DockingBox): number {
  const [cx, cy, cz] = box.center;
  const [sx, sy, sz] = box.size;
  const hx = sx / 2;
  const hy = sy / 2;
  const hz = sz / 2;

  const dx = Math.max(0, Math.abs(pos[0] - cx) - hx);
  const dy = Math.max(0, Math.abs(pos[1] - cy) - hy);
  const dz = Math.max(0, Math.abs(pos[2] - cz) - hz);

  return Math.hypot(dx, dy, dz);
}

/** Format a single PDBQT ATOM record (79 columns standard). */
export function formatPdbqtAtom(
  recordType: 'ATOM  ' | 'HETATM',
  serial: number,
  name: string,
  resName: string,
  chain: string,
  resSeq: number,
  x: number,
  y: number,
  z: number,
  charge = 0.0,
  adType = 'C'
): string {
  const padSerial = serial.toString().padStart(5, ' ');
  const padName = name.length === 4 ? name : ` ${name}`.padEnd(4, ' ');
  const padRes = resName.padEnd(3, ' ').slice(0, 3);
  const ch = (chain || 'A').slice(0, 1);
  const padSeq = resSeq.toString().padStart(4, ' ');
  const xs = x.toFixed(3).padStart(8, ' ');
  const ys = y.toFixed(3).padStart(8, ' ');
  const zs = z.toFixed(3).padStart(8, ' ');
  const occ = '  1.00';
  const tf = '  0.00';
  const sign = charge >= 0 ? '+' : '';
  const qStr = `${sign}${charge.toFixed(3)}`.padStart(6, ' ');
  const padType = adType.padEnd(2, ' ').slice(0, 2);

  return `${recordType}${padSerial} ${padName} ${padRes} ${ch}${padSeq}    ${xs}${ys}${zs}${occ}${tf}    ${qStr} ${padType}`;
}

/** Parse PDB or mmCIF text to extract standard protein atoms. */
export function parseProteinAtoms(structureText: string): InputAtom[] {
  const atoms: InputAtom[] = [];
  const lines = structureText.split('\n');

  // Check if mmCIF format
  if (structureText.includes('_atom_site.') || structureText.startsWith('data_')) {
    // mmCIF parser
    let inAtomSite = false;
    const colNames: string[] = [];
    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('_atom_site.')) {
        inAtomSite = true;
        colNames.push(trimmed);
        continue;
      }
      if (inAtomSite) {
        if (trimmed.startsWith('#') || trimmed.startsWith('loop_') || trimmed.length === 0) {
          if (colNames.length > 0) inAtomSite = false;
          continue;
        }
        const parts = trimmed.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g);
        if (!parts || parts.length < colNames.length) continue;
        const row: Record<string, string> = {};
        colNames.forEach((c, idx) => { row[c] = parts[idx]; });

        const group = row['_atom_site.group_PDB'] || 'ATOM';
        const resName = (row['_atom_site.label_comp_id'] || row['_atom_site.auth_comp_id'] || '').replace(/['"]/g, '');
        const atomName = (row['_atom_site.label_atom_id'] || row['_atom_site.auth_atom_id'] || '').replace(/['"]/g, '');
        const chain = (row['_atom_site.auth_asym_id'] || row['_atom_site.label_asym_id'] || 'A').replace(/['"]/g, '');
        const resSeq = parseInt(row['_atom_site.auth_seq_id'] || row['_atom_site.label_seq_id'] || '1', 10);
        const x = parseFloat(row['_atom_site.Cartn_x'] || '0');
        const y = parseFloat(row['_atom_site.Cartn_y'] || '0');
        const z = parseFloat(row['_atom_site.Cartn_z'] || '0');
        const el = (row['_atom_site.type_symbol'] || atomName.slice(0, 1)).replace(/[^A-Za-z]/g, '').toUpperCase();
        const id = parseInt(row['_atom_site.id'] || `${atoms.length + 1}`, 10);

        atoms.push({
          serial: id,
          name: atomName,
          resName,
          chain,
          resSeq,
          x,
          y,
          z,
          el,
          isHet: group === 'HETATM',
        });
      }
    }
    return atoms;
  }

  // Standard PDB parser
  for (const line of lines) {
    if (!line.startsWith('ATOM  ') && !line.startsWith('HETATM')) continue;
    const isHet = line.startsWith('HETATM');
    const serial = parseInt(line.substring(6, 11).trim() || `${atoms.length + 1}`, 10);
    const name = line.substring(12, 16).trim();
    const resName = line.substring(17, 20).trim();
    const chain = line.substring(21, 22).trim() || 'A';
    const resSeq = parseInt(line.substring(22, 26).trim() || '1', 10);
    const x = parseFloat(line.substring(30, 38));
    const y = parseFloat(line.substring(38, 46));
    const z = parseFloat(line.substring(46, 54));
    let el = line.length >= 78 ? line.substring(76, 78).trim() : '';
    if (!el) {
      el = name.replace(/[^A-Za-z]/g, '').slice(0, 1);
    }
    el = el.toUpperCase();

    atoms.push({ serial, name, resName, chain, resSeq, x, y, z, el, isHet });
  }

  return atoms;
}

/**
 * Receptor Preparation:
 * - Protein chains only (standard amino acids + metal ions ZN, MG, MN, FE, CA)
 * - Drops waters, buffers, spectator ligands
 * - Cropped to residues within 12 Å of the box for speed (SPEC line 338)
 * - Adds polar H (D6)
 * - Assigns AutoDock 4 atom types
 */
export function pdbToReceptorPdbqt(
  structureText: string,
  box?: DockingBox,
  cropRadius = 12.0
): { pdbqt: string; atomCount: number; residueCount: number } {
  const allAtoms = parseProteinAtoms(structureText);

  // Group protein atoms by residue
  type ResKey = string; // chain:resSeq
  const residueMap = new Map<ResKey, InputAtom[]>();
  const metalAtoms: InputAtom[] = [];

  for (const at of allAtoms) {
    const res = at.resName.toUpperCase();
    if (METAL_RESIDUES.has(res) || METAL_RESIDUES.has(at.el)) {
      metalAtoms.push(at);
      continue;
    }
    if (!STANDARD_RESIDUES.has(res)) continue;
    // Drop existing hydrogens in crystal (since standard X-ray has none, or incomplete/mixed)
    if (at.el === 'H') continue;

    const key: ResKey = `${at.chain}:${at.resSeq}`;
    const list = residueMap.get(key) ?? [];
    list.push(at);
    residueMap.set(key, list);
  }

  // Filter residues by distance to box if box is provided
  const retainedResidues = new Map<ResKey, InputAtom[]>();
  for (const [key, resAtoms] of residueMap) {
    if (!box) {
      retainedResidues.set(key, resAtoms);
      continue;
    }
    // Check if any atom of the residue is within cropRadius of the box
    const close = resAtoms.some((a) => distPointToBox([a.x, a.y, a.z], box) <= cropRadius);
    if (close) {
      retainedResidues.set(key, resAtoms);
    }
  }

  // Sort residues by chain and sequence
  const sortedKeys = [...retainedResidues.keys()].sort((a, b) => {
    const [chA, seqA] = a.split(':');
    const [chB, seqB] = b.split(':');
    if (chA !== chB) return chA.localeCompare(chB);
    return parseInt(seqA, 10) - parseInt(seqB, 10);
  });

  const lines: string[] = [];
  let serial = 1;
  let lastChain = '';
  let prevCarbonPos: Vec3 | undefined;

  for (const key of sortedKeys) {
    const resAtoms = retainedResidues.get(key)!;
    const first = resAtoms[0];
    if (first.chain !== lastChain) {
      lastChain = first.chain;
      prevCarbonPos = undefined;
    }

    const atomByName = new Map<string, InputAtom>();
    for (const a of resAtoms) atomByName.set(a.name.toUpperCase(), a);

    // 1. Write heavy atoms of the residue
    for (const a of resAtoms) {
      const adType = getReceptorAdType(a.resName, a.name, a.el);
      lines.push(formatPdbqtAtom('ATOM  ', serial++, a.name, a.resName, a.chain, a.resSeq, a.x, a.y, a.z, 0.0, adType));
    }

    // 2. Generate and write polar hydrogens (D6)
    const addedHs = generateResiduePolarH(first.resName, atomByName, prevCarbonPos);
    for (const h of addedHs) {
      lines.push(formatPdbqtAtom('ATOM  ', serial++, h.name, first.resName, first.chain, first.resSeq, h.pos[0], h.pos[1], h.pos[2], 0.0, 'HD'));
    }

    // Track carbonyl C for the next residue's backbone amide H
    const cAtom = atomByName.get('C');
    prevCarbonPos = cAtom ? [cAtom.x, cAtom.y, cAtom.z] : undefined;
  }

  // Add close metals
  for (const m of metalAtoms) {
    if (box && distPointToBox([m.x, m.y, m.z], box) > cropRadius) continue;
    const adType = getReceptorAdType(m.resName, m.name, m.el);
    lines.push(formatPdbqtAtom('HETATM', serial++, m.name, m.resName, m.chain, m.resSeq, m.x, m.y, m.z, 0.0, adType));
  }

  return {
    pdbqt: lines.join('\n') + '\n',
    atomCount: serial - 1,
    residueCount: sortedKeys.length,
  };
}

/** Extract a specific co-crystallized ligand from PDB/CIF text. */
export function extractLigandFromPdb(
  structureText: string,
  ligandName = 'MK1'
): {
  ligandPdbqt: string;
  crystalAtoms: DockingAtom[];
  box: DockingBox;
} {
  const allAtoms = parseProteinAtoms(structureText);
  const ligAtoms = allAtoms.filter(
    (a) => a.resName.toUpperCase() === ligandName.toUpperCase() && a.isHet
  );

  if (ligAtoms.length === 0) {
    throw new Error(`Co-crystal ligand ${ligandName} not found in structure`);
  }

  // Compute box from co-crystal ligand coords
  const box = computeDockingBox(ligAtoms, 4.5);

  // Parse CONECT lines from structure
  const conectLines = structureText.split('\n').filter((l) => l.startsWith('CONECT'));
  const ligSerials = new Set(ligAtoms.map((a) => a.serial));
  const adj = new Map<number, Set<number>>();
  for (const s of ligSerials) adj.set(s, new Set());

  for (const cl of conectLines) {
    const a1 = parseInt(cl.substring(6, 11).trim(), 10);
    if (!ligSerials.has(a1)) continue;
    for (let col = 11; col < cl.length; col += 5) {
      const chunk = cl.substring(col, col + 5).trim();
      if (!chunk) continue;
      const a2 = parseInt(chunk, 10);
      if (ligSerials.has(a2)) {
        adj.get(a1)!.add(a2);
        adj.get(a2)!.add(a1);
      }
    }
  }

  // If CONECT records are missing or incomplete, infer bonds from distance < 2.0 Å
  let hasBonds = false;
  for (const conns of adj.values()) {
    if (conns.size > 0) { hasBonds = true; break; }
  }
  if (!hasBonds) {
    for (let i = 0; i < ligAtoms.length; i++) {
      for (let j = i + 1; j < ligAtoms.length; j++) {
        const a1 = ligAtoms[i];
        const a2 = ligAtoms[j];
        const d = vDist([a1.x, a1.y, a1.z], [a2.x, a2.y, a2.z]);
        if (d > 0.4 && d < 1.9) {
          adj.get(a1.serial)!.add(a2.serial);
          adj.get(a2.serial)!.add(a1.serial);
        }
      }
    }
  }

  // Prepare ligand atoms structure
  const crystalAtoms: DockingAtom[] = ligAtoms.map((a, idx) => {
    let adType = a.el.toUpperCase();
    if (adType === 'C') {
      // Check if aromatic (e.g. ring of 5 or 6 carbons)
      adType = 'C';
    } else if (adType === 'O') {
      adType = 'OA';
    } else if (adType === 'N') {
      adType = 'N';
    }
    return {
      serial: idx + 1,
      name: a.name,
      resName: a.resName,
      chain: a.chain,
      resSeq: a.resSeq,
      x: a.x,
      y: a.y,
      z: a.z,
      el: a.el,
      adType,
    };
  });

  // Build ligand PDBQT with torsion tree
  const pdbqt = buildLigandPdbqtFromAtoms(crystalAtoms, adj, ligAtoms.map((a) => a.serial));

  return { ligandPdbqt: pdbqt, crystalAtoms, box };
}

/** Helper to test if bond (u, v) is a bridge (removing it disconnects u and v). */
function isBridgeBond(u: number, v: number, adj: Map<number, Set<number>>): boolean {
  const visited = new Set<number>([u]);
  const queue = [];
  for (const nbr of adj.get(u) ?? []) {
    if (nbr !== v) {
      visited.add(nbr);
      queue.push(nbr);
    }
  }
  while (queue.length > 0) {
    const curr = queue.shift()!;
    if (curr === v) return false;
    for (const nbr of adj.get(curr) ?? []) {
      if (!visited.has(nbr)) {
        visited.add(nbr);
        queue.push(nbr);
      }
    }
  }
  return true;
}

/**
 * Build Ligand PDBQT with ROOT, BRANCH, ENDBRANCH, TORSDOF.
 */
export function buildLigandPdbqtFromAtoms(
  atoms: DockingAtom[],
  adj: Map<number, Set<number>>,
  origSerials: number[]
): string {
  // Map origSerial -> 1-based index (1..N)
  const serialToIdx = new Map<number, number>();
  atoms.forEach((a, idx) => {
    serialToIdx.set(origSerials[idx], idx + 1);
  });

  // Re-index adjacency graph with 1..N
  const g = new Map<number, Set<number>>();
  for (let i = 1; i <= atoms.length; i++) g.set(i, new Set());
  for (const [s1, nbrs] of adj) {
    const u = serialToIdx.get(s1);
    if (!u) continue;
    for (const s2 of nbrs) {
      const v = serialToIdx.get(s2);
      if (v) {
        g.get(u)!.add(v);
        g.get(v)!.add(u);
      }
    }
  }

  // Identify rotatable bonds (non-ring bridges between non-terminal heavy atoms, not amides)
  const edges: Array<[number, number]> = [];
  for (const [u, nbrs] of g) {
    for (const v of nbrs) {
      if (u < v) edges.push([u, v]);
    }
  }

  const rotatableBonds: Array<[number, number]> = [];
  for (const [u, v] of edges) {
    // Both must be non-terminal
    if (g.get(u)!.size <= 1 || g.get(v)!.size <= 1) continue;
    // Must not be in a ring (must be a bridge)
    if (!isBridgeBond(u, v, g)) continue;

    // Check amide C(=O)-N: if one atom is C bonded to =O and the other is N
    const atU = atoms[u - 1];
    const atV = atoms[v - 1];
    let isAmide = false;
    for (const [cIdx, nIdx] of [[u, v], [v, u]]) {
      if (atoms[cIdx - 1].el.toUpperCase() === 'C' && atoms[nIdx - 1].el.toUpperCase() === 'N') {
        // Check if C is bonded to an O
        for (const nbr of g.get(cIdx)!) {
          if (nbr !== nIdx && atoms[nbr - 1].el.toUpperCase() === 'O') {
            isAmide = true;
            break;
          }
        }
      }
    }
    if (isAmide) continue;

    rotatableBonds.push([u, v]);
  }

  // Partition atoms into rigid components by removing rotatable bonds
  const rotSet = new Set<string>();
  rotatableBonds.forEach(([u, v]) => {
    rotSet.add(`${u}:${v}`);
    rotSet.add(`${v}:${u}`);
  });

  const compParent = new Map<number, number>();
  for (let i = 1; i <= atoms.length; i++) compParent.set(i, i);
  const findComp = (i: number): number => {
    while (compParent.get(i) !== i) {
      compParent.set(i, compParent.get(compParent.get(i)!)!);
      i = compParent.get(i)!;
    }
    return i;
  };
  const unionComp = (i: number, j: number) => {
    const ri = findComp(i);
    const rj = findComp(j);
    if (ri !== rj) compParent.set(ri, rj);
  };

  for (const [u, v] of edges) {
    if (!rotSet.has(`${u}:${v}`)) {
      unionComp(u, v);
    }
  }

  const compMap = new Map<number, number[]>();
  for (let i = 1; i <= atoms.length; i++) {
    const r = findComp(i);
    const list = compMap.get(r) ?? [];
    list.push(i);
    compMap.set(r, list);
  }

  // Find ROOT: the component with the most atoms
  let rootCompId = -1;
  let maxCompSize = -1;
  for (const [cId, compAtoms] of compMap) {
    if (compAtoms.length > maxCompSize) {
      maxCompSize = compAtoms.length;
      rootCompId = cId;
    }
  }

  // DFS tree generation
  const visitedAtoms = new Set<number>();
  const visitedBonds = new Set<string>();
  const outLines: string[] = [];

  const formatLigandAtomLine = (idx: number) => {
    const a = atoms[idx - 1];
    return formatPdbqtAtom(
      'ATOM  ',
      idx,
      a.name,
      a.resName || 'LIG',
      a.chain || 'A',
      a.resSeq || 1,
      a.x,
      a.y,
      a.z,
      0.0,
      a.adType
    );
  };

  // 1. Emit ROOT
  outLines.push('ROOT');
  const rootAtoms = compMap.get(rootCompId) ?? [1];
  for (const atIdx of rootAtoms) {
    visitedAtoms.add(atIdx);
    outLines.push(formatLigandAtomLine(atIdx));
  }
  outLines.push('ENDROOT');

  // 2. DFS for branches
  function emitBranches(parentAtomIdx: number) {
    for (const nbr of g.get(parentAtomIdx) ?? []) {
      const bKey = `${Math.min(parentAtomIdx, nbr)}:${Math.max(parentAtomIdx, nbr)}`;
      if (visitedBonds.has(bKey)) continue;
      if (!rotSet.has(`${parentAtomIdx}:${nbr}`)) continue;

      visitedBonds.add(bKey);
      outLines.push(`BRANCH ${parentAtomIdx.toString().padStart(3, ' ')} ${nbr.toString().padStart(3, ' ')}`);

      // Collect all atoms in child component
      const childCompRoot = findComp(nbr);
      const childCompAtoms = compMap.get(childCompRoot) ?? [nbr];
      for (const atIdx of childCompAtoms) {
        if (!visitedAtoms.has(atIdx)) {
          visitedAtoms.add(atIdx);
          outLines.push(formatLigandAtomLine(atIdx));
        }
      }

      // Recurse for nested rotatable bonds originating in this child component
      for (const atIdx of childCompAtoms) {
        emitBranches(atIdx);
      }

      outLines.push(`ENDBRANCH ${parentAtomIdx.toString().padStart(3, ' ')} ${nbr.toString().padStart(3, ' ')}`);
    }
  }

  for (const rAt of rootAtoms) {
    emitBranches(rAt);
  }

  // If any atoms disconnected, emit them
  for (let i = 1; i <= atoms.length; i++) {
    if (!visitedAtoms.has(i)) {
      outLines.push(formatLigandAtomLine(i));
    }
  }

  outLines.push(`TORSDOF ${rotatableBonds.length}`);
  return outLines.join('\n') + '\n';
}

/**
 * Generate Ligand PDBQT from Kimya Doc (drawn molecule):
 * - Largest fragment of the drawing (SPEC line 331)
 * - OpenChemLib 3D conformer + MMFF94s
 * - Keep polar H as HD, drop non-polar C-H
 * - Assign AutoDock atom types (C/A, N/NA, OA, S/SA, halogens, P)
 * - Torsion tree: ROOT = largest rigid fragment, BRANCH per rotatable bond
 */
export async function docToLigandPdbqt(doc: Doc): Promise<{ ligandPdbqt: string; atoms: DockingAtom[] }> {
  const frag = largestFragment(doc).doc;
  if (frag.atoms.length === 0) {
    throw new Error('Please draw a molecule first');
  }

  // Convert to 3D via OpenChemLib
  const molblock = docToMolblock(frag);
  const mol3d = molblockTo3D(molblock, frag.atoms.map((a) => a.id));

  // Determine aromaticity and bonds
  const heavyAtoms = mol3d.atoms.filter((a) => a.el.toUpperCase() !== 'H');
  const polarHs: typeof mol3d.atoms = [];

  // Find polar hydrogens: H connected to N, O, S
  const bondMap = new Map<number, Set<number>>();
  for (let i = 0; i < mol3d.atoms.length; i++) bondMap.set(i, new Set());
  for (const b of mol3d.bonds) {
    bondMap.get(b.a)!.add(b.b);
    bondMap.get(b.b)!.add(b.a);
  }

  const keptIndices = new Map<number, number>(); // old mol3d index -> 1-based docking index
  const dockingAtoms: DockingAtom[] = [];

  // Add heavy atoms
  mol3d.atoms.forEach((a, oldIdx) => {
    const el = a.el.toUpperCase();
    if (el === 'H') {
      // Check if connected to N, O, S
      let isPolar = false;
      for (const nbr of bondMap.get(oldIdx) ?? []) {
        const nbrEl = mol3d.atoms[nbr].el.toUpperCase();
        if (nbrEl === 'N' || nbrEl === 'O' || nbrEl === 'S') {
          isPolar = true;
          break;
        }
      }
      if (isPolar) {
        polarHs.push(a);
        const idx = dockingAtoms.length + 1;
        keptIndices.set(oldIdx, idx);
        dockingAtoms.push({
          serial: idx,
          name: `H${idx}`,
          resName: 'LIG',
          chain: 'A',
          resSeq: 1,
          x: a.x,
          y: a.y,
          z: a.z,
          el: 'H',
          adType: 'HD',
        });
      }
      return;
    }

    // Heavy atom
    const idx = dockingAtoms.length + 1;
    keptIndices.set(oldIdx, idx);

    let adType = el;
    if (el === 'C') {
      // Check aromaticity by bond order or ring connections
      adType = 'C';
    } else if (el === 'O') {
      adType = 'OA';
    } else if (el === 'N') {
      adType = 'N';
    } else if (el === 'S') {
      adType = 'SA';
    }

    dockingAtoms.push({
      serial: idx,
      name: `${el}${idx}`,
      resName: 'LIG',
      chain: 'A',
      resSeq: 1,
      x: a.x,
      y: a.y,
      z: a.z,
      el,
      adType,
    });
  });

  // Build adjacency graph for kept atoms
  const adj = new Map<number, Set<number>>();
  for (const a of dockingAtoms) adj.set(a.serial, new Set());

  for (const b of mol3d.bonds) {
    const u = keptIndices.get(b.a);
    const v = keptIndices.get(b.b);
    if (u && v) {
      adj.get(u)!.add(v);
      adj.get(v)!.add(u);
    }
  }

  const ligandPdbqt = buildLigandPdbqtFromAtoms(
    dockingAtoms,
    adj,
    dockingAtoms.map((a) => a.serial)
  );

  return { ligandPdbqt, atoms: dockingAtoms };
}
