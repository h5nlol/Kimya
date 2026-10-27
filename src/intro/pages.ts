/** Page 0 is the introduction; the rest are the tutorial, one screenshot each (public/intro/{desktop,phone}-{light,dark}/NN.webp, NN = tutorial index + 1). */
export const PAGE_IDS = ['intro', 'draw', 'rings', 'select', 'import', 'props', 'adme', 'targets', 'smell', 'view3d', 'protein', 'dock', 'objects', 'save'] as const;
export type PageId = (typeof PAGE_IDS)[number];

export const shotName = (index: number) => String(index).padStart(2, '0'); // tutorial page 1 -> "01"
export const shotUrl = (index: number, phone: boolean, dark: boolean) => `/intro/${phone ? 'phone' : 'desktop'}-${dark ? 'dark' : 'light'}/${shotName(index)}.webp`;

/** Shot aspect ratios (width / height); the screenshots are cropped to exactly these. */
export const SHOT_AR = { desktop: 2, phone: 0.75 };

/** App names and shortcuts used inside the texts. Placeholders keep them LTR (and highlighted) in Arabic too. */
export const VARS: Record<string, string> = {
  adme: 'ADME', logp: 'logP', draw: 'Draw Normal', benzene: 'Benzene', f5: 'F5', templates: 'Template Window', tplmenu: 'Templates › Template Window',
  select: 'Select/Move', del: 'Del', undo: 'Undo', redo: 'Redo', import: 'File › Import Structure…', smiles: 'SMILES', inchi: 'InChI',
  props: 'Properties', trusted: 'Trusted analysis (server)', targets: 'Targets', ver: '1.1', smell: 'Smell', predict: 'Predict smell', high: 'High', moderate: 'Moderate', ood: 'Out of domain',
  opt3d: '3D Optimization', sc3d: 'Ctrl+Shift+3', protein: 'Protein', pdb: 'PDB', dock: 'Dock', gnina: 'GNINA', startdock: 'Start docking',
  text: 'Text', insertpic: 'Insert › Picture…', pen: 'Pen', eraser: 'Eraser', save: 'Save', open: 'Open…', export: 'File › Export',
  mol: 'MOL', png: 'PNG', svg: 'SVG',
};

