// Docking types for Kimya (AutoDock Vina WASM / Webina 1.0.5)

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

export type DockingPose = {
  mode: number;
  affinityKcalMol: number;
  rmsdLowerBound: number;
  rmsdUpperBound: number;
  rmsdToCrystal?: number;
  atoms: DockingAtom[];
  pdbqtText: string;
};

export type DockProfile = 'quick' | 'standard';

export type DockProgress = {
  percent: number;
  stars: number;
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
  interactingResidues: InteractingResidue[];
  hBonds: HBond[];
  stdout: string;
  stderr: string;
  durationMs: number;
  box: DockingBox;
  profile: DockProfile;
};

export type ProteinStructureInput = {
  text: string;
  format?: 'pdb' | 'cif' | 'mmcif';
  pdbId?: string;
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
  | {
      type: 'CANCEL';
    };

export type VinaWorkerMsgOut =
  | {
      type: 'PROGRESS';
      percent: number;
      stars: number;
      text: string;
    }
  | {
      type: 'DONE';
      outPdbqt: string;
      stdout: string;
      stderr: string;
      durationMs: number;
    }
  | {
      type: 'ERROR';
      error: string;
    };
