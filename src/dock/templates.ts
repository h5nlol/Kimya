// Polar-H residue templates (Decision D6, MIT-licensed, pure TypeScript)
// Generates polar hydrogens for protein structures at physiological pH ≈ 7.4.
// - Backbone N-H (all except Pro)
// - Ser/Thr/Tyr OH
// - Lys NH3+
// - Arg guanidinium
// - Asn/Gln sidechain amides
// - Trp indole NE1-H
// - His as HIE (neutral NE2-H, ND1 as NA acceptor)
// - Free Cys SG-H
// - Asp/Glu left deprotonated (pH ≈ 7.4)

export type Vec3 = [number, number, number];

export function vAdd(a: Vec3, b: Vec3): Vec3 {
  return [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
}

export function vSub(a: Vec3, b: Vec3): Vec3 {
  return [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
}

export function vScale(v: Vec3, s: number): Vec3 {
  return [v[0] * s, v[1] * s, v[2] * s];
}

export function vDot(a: Vec3, b: Vec3): number {
  return a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
}

export function vCross(a: Vec3, b: Vec3): Vec3 {
  return [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
}

export function vLen(v: Vec3): number {
  return Math.hypot(v[0], v[1], v[2]);
}

export function vDist(a: Vec3, b: Vec3): number {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

export function vNorm(v: Vec3): Vec3 {
  const l = vLen(v);
  if (l < 1e-7) return [1, 0, 0];
  return [v[0] / l, v[1] / l, v[2] / l];
}

/** Compute an arbitrary unit vector perpendicular to v. */
export function vOrtho(v: Vec3): Vec3 {
  const n = vNorm(v);
  const a: Vec3 = Math.abs(n[0]) < 0.8 ? [1, 0, 0] : [0, 1, 0];
  return vNorm(vCross(n, a));
}

export type InputAtom = {
  serial: number;
  name: string;
  resName: string;
  chain: string;
  resSeq: number;
  /** PDB insertion code ('' if none) */
  ins?: string;
  x: number;
  y: number;
  z: number;
  el: string;
  isHet?: boolean;
};

export type AddedH = {
  name: string;
  pos: Vec3;
  donorName: string;
};

/** Standard amino acid 3-letter codes */
export const STANDARD_RESIDUES = new Set([
  'ALA', 'ARG', 'ASN', 'ASP', 'CYS',
  'GLN', 'GLU', 'GLY', 'HIS', 'ILE',
  'LEU', 'LYS', 'MET', 'PHE', 'PRO',
  'SER', 'THR', 'TRP', 'TYR', 'VAL',
  'MSE', // Selenomethionine treated as MET
]);

export const METAL_RESIDUES = new Set(['ZN', 'MG', 'MN', 'FE', 'CA']);

/** AutoDock4 metal types are mixed case (Vina matches them case-sensitively). */
const METAL_AD: Record<string, string> = { ZN: 'Zn', MG: 'Mg', MN: 'Mn', FE: 'Fe', CA: 'Ca' };

/**
 * Assign AutoDock 4 atom type for receptor atoms.
 */
export function getReceptorAdType(resName: string, atomName: string, element: string): string {
  const el = element.toUpperCase();
  const name = atomName.toUpperCase().trim();
  const res = resName.toUpperCase().trim();

  // Metal cations
  if (METAL_RESIDUES.has(el) || METAL_RESIDUES.has(res)) {
    return METAL_AD[METAL_RESIDUES.has(el) ? el : res];
  }

  // Polar hydrogen
  if (el === 'H') return 'HD';

  // Backbone atoms
  if (name === 'N') return 'N';
  if (name === 'CA' || name === 'C') return 'C';
  if (name === 'O' || name === 'OXT') return 'OA';

  // Sidechains
  switch (res) {
    case 'ARG':
      if (name === 'NE' || name === 'NH1' || name === 'NH2') return 'N';
      if (name === 'CZ' || name === 'CD' || name === 'CG' || name === 'CB') return 'C';
      break;

    case 'ASN':
      if (name === 'OD1') return 'OA';
      if (name === 'ND2') return 'N';
      if (name === 'CG' || name === 'CB') return 'C';
      break;

    case 'ASP':
      if (name === 'OD1' || name === 'OD2') return 'OA';
      if (name === 'CG' || name === 'CB') return 'C';
      break;

    case 'CYS':
      if (name === 'SG') return 'SA';
      if (name === 'CB') return 'C';
      break;

    case 'GLN':
      if (name === 'OE1') return 'OA';
      if (name === 'NE2') return 'N';
      if (name === 'CD' || name === 'CG' || name === 'CB') return 'C';
      break;

    case 'GLU':
      if (name === 'OE1' || name === 'OE2') return 'OA';
      if (name === 'CD' || name === 'CG' || name === 'CB') return 'C';
      break;

    case 'HIS':
      // HIE tautomer: ND1 is unprotonated (NA acceptor), NE2 has proton (N donor)
      if (name === 'ND1') return 'NA';
      if (name === 'NE2') return 'N';
      if (name === 'CG' || name === 'CD2' || name === 'CE1') return 'A';
      if (name === 'CB') return 'C';
      break;

    case 'LYS':
      if (name === 'NZ') return 'N';
      if (name === 'CE' || name === 'CD' || name === 'CG' || name === 'CB') return 'C';
      break;

    case 'MET':
    case 'MSE':
      if (name === 'SD' || name === 'SE') return 'S';
      if (name === 'CE' || name === 'CG' || name === 'CB') return 'C';
      break;

    case 'PHE':
      if (name === 'CG' || name === 'CD1' || name === 'CD2' || name === 'CE1' || name === 'CE2' || name === 'CZ') return 'A';
      if (name === 'CB') return 'C';
      break;

    case 'SER':
      if (name === 'OG') return 'OA';
      if (name === 'CB') return 'C';
      break;

    case 'THR':
      if (name === 'OG1') return 'OA';
      if (name === 'CG2' || name === 'CB') return 'C';
      break;

    case 'TRP':
      if (name === 'NE1') return 'N';
      if (name === 'CB') return 'C';
      if (['CG', 'CD1', 'CD2', 'CE2', 'CE3', 'CZ2', 'CZ3', 'CH2'].includes(name)) return 'A';
      break;

    case 'TYR':
      if (name === 'OH') return 'OA';
      if (name === 'CB') return 'C';
      if (['CG', 'CD1', 'CD2', 'CE1', 'CE2', 'CZ'].includes(name)) return 'A';
      break;
  }

  // Fallback defaults by element
  if (el === 'O') return 'OA';
  if (el === 'N') return 'N';
  if (el === 'S') return 'SA';
  if (el === 'C') return 'C';
  return el.slice(0, 2);
}

/**
 * Generate polar hydrogens for a single amino acid residue.
 * @param residueAtoms Map of atom name -> InputAtom
 * @param prevCarbonPos Position of carbonyl C from predecessor residue (if available)
 */
export function generateResiduePolarH(
  resName: string,
  residueAtoms: Map<string, InputAtom>,
  prevCarbonPos?: Vec3
): AddedH[] {
  const res = resName.toUpperCase().trim();
  const resH: AddedH[] = [];

  const getPos = (name: string): Vec3 | null => {
    const at = residueAtoms.get(name);
    return at ? [at.x, at.y, at.z] : null;
  };

  // 1. Backbone N-H (all standard residues except PRO)
  if (res !== 'PRO') {
    const n = getPos('N');
    const ca = getPos('CA');
    if (n && ca) {
      let hDir: Vec3;
      if (prevCarbonPos) {
        // Planar trans amide: bisect -(N->Cprev + N->CA)
        const v1 = vNorm(vSub(prevCarbonPos, n));
        const v2 = vNorm(vSub(ca, n));
        const bisect = vAdd(v1, v2);
        hDir = vLen(bisect) > 1e-4 ? vNorm(vScale(bisect, -1)) : vOrtho(v2);
      } else {
        // N-terminus or no predecessor: approximate N-H opposite to CA-N
        const vCAtoN = vNorm(vSub(n, ca));
        const c = getPos('C');
        if (c) {
          const vCAtoC = vNorm(vSub(c, ca));
          const perp = vNorm(vCross(vCAtoN, vCAtoC));
          hDir = vNorm(vAdd(vScale(vCAtoN, 0.7), vScale(perp, 0.7)));
        } else {
          hDir = vCAtoN;
        }
      }
      resH.push({ name: 'H', pos: vAdd(n, vScale(hDir, 1.01)), donorName: 'N' });
    }
  }

  // 2. Sidechain polar H
  switch (res) {
    case 'ARG': {
      // HE on NE
      const cd = getPos('CD');
      const ne = getPos('NE');
      const cz = getPos('CZ');
      if (cd && ne && cz) {
        const v1 = vNorm(vSub(cd, ne));
        const v2 = vNorm(vSub(cz, ne));
        const heDir = vNorm(vScale(vAdd(v1, v2), -1));
        resH.push({ name: 'HE', pos: vAdd(ne, vScale(heDir, 1.01)), donorName: 'NE' });
      }
      // NH1 & NH2 hydrogens
      const addGuanidiniumH = (nName: string, h1Name: string, h2Name: string) => {
        const nPos = getPos(nName);
        if (!cz || !ne || !nPos) return;
        const u = vNorm(vSub(nPos, cz));
        const norm = vNorm(vCross(vSub(ne, cz), u));
        const w = vNorm(vCross(norm, u));
        // sp2 N: C–N–H = 120°, i.e. H at ±60° from the CZ→N axis
        const cos60 = Math.cos(Math.PI / 3); // H at 60° from the C→N axis = 120° C–N–H (sp2)
        const sin60 = Math.sin(Math.PI / 3);
        const d1 = vNorm(vAdd(vScale(u, cos60), vScale(w, sin60)));
        const d2 = vNorm(vSub(vScale(u, cos60), vScale(w, sin60)));
        resH.push({ name: h1Name, pos: vAdd(nPos, vScale(d1, 1.01)), donorName: nName });
        resH.push({ name: h2Name, pos: vAdd(nPos, vScale(d2, 1.01)), donorName: nName });
      };
      addGuanidiniumH('NH1', '1HH1', '2HH1');
      addGuanidiniumH('NH2', '1HH2', '2HH2');
      break;
    }

    case 'ASN': {
      // HD21, HD22 on ND2
      const cg = getPos('CG');
      const od1 = getPos('OD1');
      const nd2 = getPos('ND2');
      if (cg && od1 && nd2) {
        const u = vNorm(vSub(nd2, cg));
        const norm = vNorm(vCross(vSub(od1, cg), u));
        let w = vNorm(vCross(norm, u));
        if (vDot(w, vSub(nd2, od1)) < 0) w = vScale(w, -1);
        const cos60 = Math.cos(Math.PI / 3); // H at 60° from the C→N axis = 120° C–N–H (sp2)
        const sin60 = Math.sin(Math.PI / 3);
        const d1 = vNorm(vAdd(vScale(u, cos60), vScale(w, sin60)));
        const d2 = vNorm(vSub(vScale(u, cos60), vScale(w, sin60)));
        resH.push({ name: '1HD2', pos: vAdd(nd2, vScale(d1, 1.01)), donorName: 'ND2' });
        resH.push({ name: '2HD2', pos: vAdd(nd2, vScale(d2, 1.01)), donorName: 'ND2' });
      }
      break;
    }

    case 'GLN': {
      // HE21, HE22 on NE2
      const cd = getPos('CD');
      const oe1 = getPos('OE1');
      const ne2 = getPos('NE2');
      if (cd && oe1 && ne2) {
        const u = vNorm(vSub(ne2, cd));
        const norm = vNorm(vCross(vSub(oe1, cd), u));
        let w = vNorm(vCross(norm, u));
        if (vDot(w, vSub(ne2, oe1)) < 0) w = vScale(w, -1);
        const cos60 = Math.cos(Math.PI / 3); // H at 60° from the C→N axis = 120° C–N–H (sp2)
        const sin60 = Math.sin(Math.PI / 3);
        const d1 = vNorm(vAdd(vScale(u, cos60), vScale(w, sin60)));
        const d2 = vNorm(vSub(vScale(u, cos60), vScale(w, sin60)));
        resH.push({ name: '1HE2', pos: vAdd(ne2, vScale(d1, 1.01)), donorName: 'NE2' });
        resH.push({ name: '2HE2', pos: vAdd(ne2, vScale(d2, 1.01)), donorName: 'NE2' });
      }
      break;
    }

    case 'SER': {
      // HG on OG
      const ca = getPos('CA');
      const cb = getPos('CB');
      const og = getPos('OG');
      if (cb && og) {
        const u = vNorm(vSub(og, cb));
        const ref = ca ? vNorm(vSub(cb, ca)) : vOrtho(u);
        const ortho = vNorm(vSub(ref, vScale(u, vDot(ref, u))));
        // H–O–C = 109.5° (H leaves O at 70.5° from the C→O axis), anti to CA
        const d = vNorm(vAdd(vScale(u, 0.334), vScale(ortho, 0.943)));
        resH.push({ name: 'HG', pos: vAdd(og, vScale(d, 0.96)), donorName: 'OG' });
      }
      break;
    }

    case 'THR': {
      // HG1 on OG1
      const cb = getPos('CB');
      const og1 = getPos('OG1');
      const ca = getPos('CA');
      if (cb && og1) {
        const u = vNorm(vSub(og1, cb));
        const ref = ca ? vNorm(vSub(cb, ca)) : vOrtho(u);
        const ortho = vNorm(vSub(ref, vScale(u, vDot(ref, u))));
        const d = vNorm(vAdd(vScale(u, 0.334), vScale(ortho, 0.943)));
        resH.push({ name: 'HG1', pos: vAdd(og1, vScale(d, 0.96)), donorName: 'OG1' });
      }
      break;
    }

    case 'TYR': {
      // HH on OH (planar with aromatic ring)
      const ce1 = getPos('CE1');
      const cz = getPos('CZ');
      const ce2 = getPos('CE2');
      const oh = getPos('OH');
      if (cz && oh && (ce1 || ce2)) {
        const u = vNorm(vSub(oh, cz));
        const ref = vNorm(vSub(ce1 ?? ce2!, cz));
        const ortho = vNorm(vSub(ref, vScale(u, vDot(ref, u))));
        // Angle 109.5°
        const d = vNorm(vAdd(vScale(u, 0.334), vScale(ortho, 0.943)));
        resH.push({ name: 'HH', pos: vAdd(oh, vScale(d, 0.96)), donorName: 'OH' });
      }
      break;
    }

    case 'LYS': {
      // 1HZ, 2HZ, 3HZ on NZ (sp3 ammonium)
      const ce = getPos('CE');
      const nz = getPos('NZ');
      if (ce && nz) {
        const u = vNorm(vSub(nz, ce));
        const v1 = vOrtho(u);
        const v2 = vNorm(vCross(u, v1));
        // Staggered tetrahedral angle (cos 70.5° ≈ 0.334, sin 70.5° ≈ 0.943)
        const cosAngle = 0.334;
        const sinAngle = 0.943;
        const angles = [0, (2 * Math.PI) / 3, (4 * Math.PI) / 3];
        angles.forEach((phi, idx) => {
          const radial = vAdd(vScale(v1, Math.cos(phi)), vScale(v2, Math.sin(phi)));
          const d = vNorm(vAdd(vScale(u, cosAngle), vScale(radial, sinAngle)));
          resH.push({ name: `${idx + 1}HZ`, pos: vAdd(nz, vScale(d, 1.01)), donorName: 'NZ' });
        });
      }
      break;
    }

    case 'TRP': {
      // HE1 on NE1 (indole)
      const cd1 = getPos('CD1');
      const ne1 = getPos('NE1');
      const ce2 = getPos('CE2');
      if (cd1 && ne1 && ce2) {
        const v1 = vNorm(vSub(cd1, ne1));
        const v2 = vNorm(vSub(ce2, ne1));
        const d = vNorm(vScale(vAdd(v1, v2), -1));
        resH.push({ name: 'HE1', pos: vAdd(ne1, vScale(d, 1.01)), donorName: 'NE1' });
      }
      break;
    }

    case 'HIS': {
      // HIE tautomer: HE2 on NE2
      const cd2 = getPos('CD2');
      const ne2 = getPos('NE2');
      const ce1 = getPos('CE1');
      if (cd2 && ne2 && ce1) {
        const v1 = vNorm(vSub(cd2, ne2));
        const v2 = vNorm(vSub(ce1, ne2));
        const d = vNorm(vScale(vAdd(v1, v2), -1));
        resH.push({ name: 'HE2', pos: vAdd(ne2, vScale(d, 1.01)), donorName: 'NE2' });
      }
      break;
    }

    case 'CYS': {
      // HG on SG
      const cb = getPos('CB');
      const sg = getPos('SG');
      const ca = getPos('CA');
      if (cb && sg) {
        const u = vNorm(vSub(sg, cb));
        const ref = ca ? vNorm(vSub(cb, ca)) : vOrtho(u);
        const ortho = vNorm(vSub(ref, vScale(u, vDot(ref, u))));
        const d = vNorm(vAdd(vScale(u, 0.105), vScale(ortho, 0.995))); // H–S–C ≈ 96°
        resH.push({ name: 'HG', pos: vAdd(sg, vScale(d, 1.33)), donorName: 'SG' });
      }
      break;
    }

    // ASP and GLU are left deprotonated (D6)
  }

  return resH;
}
