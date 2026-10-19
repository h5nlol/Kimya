// Shared contract between the sketcher (src/chem, src/sketcher, src/state.ts) and the UI shell (src/ui, App.tsx).
// Change only with the lead's OK.

export type Atom = { id: number; el: string; x: number; y: number; charge: number; isotope?: number; hExplicit?: number; color?: string /* per-atom override, #rrggbb; not written to MOL */ };
export type BondStereo = 'none' | 'up' | 'down' | 'either';
export type Bond = { id: number; a: number; b: number; order: 1 | 2 | 3; stereo: BondStereo };
/** Model units: bond length 1.5 (RDKit 2D convention). y grows downward (screen-like). */
/** Free canvas objects (ChemSketch Draw mode). Model units like atoms; x,y = top-left; never sent to RDKit/MOL/SMILES. */
export type TextObject = { id: number; kind: 'text'; x: number; y: number; w: number; text: string; fontSize: number /* px at zoom 1 */; bold?: boolean; align?: 'left' | 'center' | 'right'; color?: string };
export type ImageObject = { id: number; kind: 'image'; x: number; y: number; w: number; h: number; src: string /* data: URL, downscaled ≤2048px */; name?: string };
export type CanvasObject = TextObject | ImageObject;
/** Freehand pen layer (Q3). Model units like atoms; never sent to RDKit/MOL/SMILES. Drawn last, above everything but transient UI. */
export type Stroke = { id: number; pts: number[] /* flat x,y */; color: string; width: number /* model units; px at zoom 1 = width * PX_PER_UNIT */ };
export type Doc = { atoms: Atom[]; bonds: Bond[]; nextId: number; objects?: CanvasObject[] /* drawn above bonds, below selection */; strokes?: Stroke[] /* pen layer, drawn above objects */ };

export const BOND_LEN = 1.5;
/** px per model unit at zoom 1 → a bond is 50px (ACS-style proportions in DocView are fractions of this) */
export const PX_PER_UNIT = 50 / BOND_LEN;

/** ChemSketch tool names in comments. */
export type Tool =
  | 'select'        // Select/Move
  | 'draw'          // Draw Normal (uses AppState.element)
  | 'chargePlus'    // Increment (+) Charge
  | 'chargeMinus'   // Decrement (–) Charge
  | 'stereoUp'      // Up Stereo Bonds
  | 'stereoDown'    // Down Stereo Bonds
  | 'stereoEither'  // Undefined Stereo Bond
  | 'chain'         // Draw Chains
  | 'template'      // ring / radical / template stamp (uses AppState.template)
  | 'text'          // Text (ChemSketch Draw mode): click to add a text box, click a box to edit
  | 'pan'           // Pan (Hand): a drag always moves the view
  | 'pen'           // freehand pen layer
  | 'eraser';       // deletes whole pen strokes it touches

/** What the 'template' tool stamps. Rings are built geometrically; frags come from SMILES via RDKit (src/chem/fragments.ts). */
export type Template =
  | { kind: 'ring'; size: 3 | 4 | 5 | 6 | 7; aromatic: boolean; name: string } // Benzene = size 6 aromatic
  | { kind: 'frag'; name: string; doc: Doc; attach: number | null };
  // frag.doc: 2D coords in model units, y down, centred on origin.
  // frag.attach: atom id in frag.doc that bonds to the clicked canvas atom (Table of Radicals); null = free-standing (Template Window).

export type Selection = { atoms: number[]; bonds: number[]; objects?: number[] };
export type Hover = { kind: 'atom' | 'bond'; id: number } | null;
/** Screen transform: screen = model * PX_PER_UNIT * zoom + (x, y) */
export type View = { x: number; y: number; zoom: number };

export type AppState = {
  doc: Doc;
  selection: Selection;
  tool: Tool;
  element: string; // active element for Draw Normal, default 'C'
  hover: Hover;
  view: View;
  past: Doc[];   // undo stack, capped at 200
  future: Doc[]; // redo stack
  clipboard: Doc | null;
  template: Template | null;  // last chosen template (tool 'template' uses it)
  templateRotation: number;   // degrees, Tab cycles +30 (ChemSketch "flip template shadow")
  showStereo: boolean;        // Generate Stereo Descriptors: show R/S, E/Z on canvas
};

/** RDKit-derived facts about the current Doc (src/chem/analyze.ts). Keys are our atom/bond ids. */
export type AtomInfo = { h: number; error: boolean; cip?: 'R' | 'S' };
export type MolProps = {
  formula: string;                 // Hill order, e.g. "C9H8O4"; fragments joined with "." ; charge suffix e.g. "C2H3O2-"
  mw: number;                      // average MW (RDKit amw)
  exactMw: number;                 // monoisotopic (RDKit exactmw)
  composition: { el: string; pct: number }[]; // mass %, Hill order
  clogp: number;                   // Crippen
  tpsa: number;
  hbd: number; hba: number;        // Lipinski counts (NumLipinskiHBD / NumLipinskiHBA)
  rotb: number;                    // rotatable bonds
  lipinski: { pass: boolean; violations: string[] }; // pass = at most 1 violation (Ro5)
  smiles: string; inchi: string; inchikey: string;
};
export type Analysis = {
  atoms: Map<number, AtomInfo>;
  bondCip: Map<number, 'E' | 'Z'>;
  errors: number;                  // atoms with valence errors
  props: MolProps | null;          // null when doc is empty or has valence errors
};

export type Action =
  | { type: 'setTool'; tool: Tool }
  | { type: 'setElement'; el: string }          // also switches tool to 'draw'
  | { type: 'commit'; doc: Doc; selection?: Selection } // canvas edit → pushes history
  | { type: 'select'; selection: Selection }
  | { type: 'hover'; hover: Hover }
  | { type: 'setView'; view: View }
  | { type: 'undo' }
  | { type: 'redo' }
  | { type: 'selectAll' }
  | { type: 'deleteSelection' }
  | { type: 'clear' }                           // ChemSketch "Clear" (Ctrl+Del)
  | { type: 'copy' }
  | { type: 'cut' }
  | { type: 'paste' }                           // pastes clipboard offset by one bond length, selects it
  | { type: 'setAtomElement'; id: number; el: string }
  | { type: 'changeCharge'; id: number; delta: 1 | -1 }
  | { type: 'setBondOrder'; id: number; order: 1 | 2 | 3 }
  | { type: 'deleteItem'; kind: 'atom' | 'bond'; id: number }
  | { type: 'setTemplate'; template: Template }  // also switches tool to 'template'
  | { type: 'cycleTemplateRotation' }
  | { type: 'flip'; axis: 'leftRight' | 'topBottom' } // selection, or whole doc if none; swaps up/down wedges
  | { type: 'rotate90' }                         // clockwise, selection or whole doc
  | { type: 'toggleStereo' }
  | { type: 'load'; doc: Doc }                  // replace the doc and clear undo/redo + selection (open / restore / New)
  | { type: 'addStroke'; pts: number[]; color: string; width: number } // pen: one undo step
  | { type: 'eraseStrokes'; ids: number[] }     // eraser: one gesture = one undo step
  | { type: 'clearStrokes' };                   // "Clear drawing": one undo step

/** What the canvas reports on right-click / long-press over an atom or bond (empty-canvas right-click toggles select instead). */
export type ContextTarget = { kind: 'atom' | 'bond'; id: number; clientX: number; clientY: number };

/*
CSS custom properties the canvas uses (defined in src/theme.css for light + dark):
  --canvas-bg  --bond  --atom-label  --selection  --selection-alpha  --hover  --grid
  --el-N --el-O --el-S --el-P --el-F --el-Cl --el-Br --el-I --el-other
*/

/** 3D structure from 3D Optimization (src/chem/embed3d.ts). Atom order: the Doc's atoms first (same order), then added H. */
export type Atom3D = { id: number | null; el: string; x: number; y: number; z: number }; // id = Doc atom id, null for added H
export type Mol3D = { atoms: Atom3D[]; bonds: { a: number; b: number; order: 1 | 2 | 3 }[] }; // a/b = indices into atoms
export type View3DMode = 'ballStick' | 'spacefill'; // ChemSketch: "Balls and Sticks", "Spacefill"

/** A document saved in IndexedDB (src/io/store.ts). */
export type SavedDoc = { id: string; name: string; doc: Doc; updatedAt: number };

/** View › Atom Colors (src/chem/colors.ts). Stored in settings (src/settings.ts). */
export type ColorScheme = 'cpk' | 'jmol' | 'rasmol' | 'mono';
export type Settings = { atomColors: ColorScheme; penColor: string /* #rrggbb or 'var(--bond)' (theme ink) */; penWidth: number /* px at 100% zoom */; serverUrl: string /* analysis server base URL; '' = offline (browser only) */ };

/** ADME tab (src/chem/adme.ts, src/chem/adme/*). WLOGP = RDKit CrippenClogP (Wildman–Crippen). Formulas and sources: research/adme-v2.md. */
export type RuleCheck = { name: string; value: number; limit: string; pass: boolean };
export type AdmeRule = { id: 'lipinski' | 'ghose' | 'veber' | 'egan' | 'muegge'; name: string; pass: boolean; checks: RuleCheck[]; why: string; violations: number };
export type AlertHit = { set: 'PAINS' | 'Brenk'; name: string; atoms: number[] /* Doc atom ids */ };
export type SolClass = 'Insoluble' | 'Poorly soluble' | 'Moderately soluble' | 'Soluble' | 'Very soluble' | 'Highly soluble';
export type Solubility = { logS: number; mgml: number; mol: number; cls: SolClass };
/** One axis of the bioavailability radar. r = radius 0..1 of the value; the optimal zone is the ring between rLo and rHi. */
export type RadarAxis = { id: 'LIPO' | 'SIZE' | 'POLAR' | 'INSOLU' | 'INSATU' | 'FLEX'; value: number; text: string; zone: string; ok: boolean; r: number };
export type Adme = {
  smiles: string;
  wlogp: number; tpsa: number; mr: number;
  rules: AdmeRule[];
  alerts: AlertHit[];
  egg: { gi: boolean; bbb: boolean };   // inside HIA white / BBB yolk ellipse
  charged: boolean;                     // the analysed fragment has a charged atom that is not balanced by a neighbour (ion, salt form); solubility equations are for neutral molecules
  formula: string; mw: number; heavy: number; aromHeavy: number; fsp3: number; rotb: number; hba: number; hbd: number;
  mlogp: number; consensus: number;     // Moriguchi; mean of WLOGP and MLOGP (the two methods computed here)
  esol: Solubility; ali: Solubility;    // both use the consensus logP
  logKp: number;                        // Potts–Guy, cm/s
  bioscore: number;                     // Abbott / Martin 2005: 0.11 | 0.17 | 0.55 | 0.56 | 0.85
  leadlike: { pass: boolean; violations: string[] };
  radar: RadarAxis[];
};
