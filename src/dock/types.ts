// Docking types for Kimya (AutoDock Vina 1.2.3 via Webina 1.0.5 WASM)
import type { InputAtom } from './templates';

export type DockingBox = {
  center: [number, number, number];
  size: [number, number, number];
};

export type DockingAtom = {
  serial: number;
  name: string;
  resName: string;
  chain: string;
  resSeq: number;
  x: number;
  y: number;
  z: number;
  el: string;
  adType: string;
};

/** A prepared receptor atom (heavy or added polar H) with its AutoDock type. */
export type ReceptorAtom = InputAtom & { adType: string };

export type ReceptorPrep = {
  pdbqt: string;
  atoms: ReceptorAtom[];
  atomCount: number;
  residueCount: number;
};

/** Vina ligand: `atoms` and `bonds` (0-based indices into atoms) follow the PDBQT order, which is also the order of every output pose. */
export type LigandPrep = {
  pdbqt: string;
  atoms: DockingAtom[];
  bonds: Array<[number, number]>;
  torsdof: number;
};

/** Co-crystal ligand: heavy atoms for RMSD and the docking box derived from them. */
export type RefLigand = {
  resName: string;
  chain: string;
  resSeq: number;
  atoms: Array<{ name: string; el: string; x: number; y: number; z: number }>;
  box: DockingBox;
};

export type DockingPose = {
  mode: number;
  affinityKcalMol: number;
  rmsdLowerBound: number;
  rmsdUpperBound: number;
  /** Heavy-atom RMSD (symmetry-corrected) to the co-crystal ligand when the docked molecule is that ligand; undefined otherwise. */
  rmsdToCrystal?: number;
  atoms: DockingAtom[];
  pdbqtText: string;
};

export type DockProfile = 'quick' | 'standard';

export type DockProgress = {
  percent: number;
  text: string;
};

export type HBond = {
  donorRes: string;
  donorAtom: string;
  acceptorRes: string;
  acceptorAtom: string;
  distance: number;
  angle: number;
  donorPos: [number, number, number];
  acceptorPos: [number, number, number];
  hPos?: [number, number, number];
};

export type InteractingResidue = {
  resName: string;
  resSeq: number;
  chain: string;
  label: string;
  minDistance: number;
};

export type DockResult = {
  poses: DockingPose[];
  /** Residues within 4 Å and H-bonds of the top pose. */
  interactingResidues: InteractingResidue[];
  hBonds: HBond[];
  durationMs: number;
  threads: number;
  box: DockingBox;
  profile: DockProfile;
  /** Set when the run happened on the analysis server (SPEC B1): scoring, CNN scores, PLIP interactions per pose, prep log, citations. */
  server?: {
    engine: string; scoring: string;
    cnn: (number | undefined)[];
    interactions: import('../net/server').Interaction[][];
    prepLog: import('../net/server').PrepLogEntry[];
    citations: import('../net/server').Citation[];
    warnings?: string[];
  };
};

export type VinaWorkerMsgIn =
  | {
      type: 'START_DOCK';
      receptorPdbqt: string;
      ligandPdbqt: string;
      box: DockingBox;
      profile: DockProfile;
      cpu?: number;
      seed?: number;
    }
  | { type: 'CANCEL' };

export type VinaWorkerMsgOut =
  | { type: 'PROGRESS'; percent: number; text: string }
  | { type: 'DONE'; outPdbqt: string; durationMs: number; threads: number }
  | { type: 'ERROR'; error: string };
