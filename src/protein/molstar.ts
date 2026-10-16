// Mol* wrapper: canvas only (no Mol* React UI, no layout panels). Loaded as its own chunk via dynamic import
// from ProteinViewer.tsx — never import this file statically.
import { PluginContext } from 'molstar/lib/mol-plugin/context';
import { DefaultPluginSpec } from 'molstar/lib/mol-plugin/spec';
import { PluginCommands } from 'molstar/lib/mol-plugin/commands';
import { StateTransforms } from 'molstar/lib/mol-plugin-state/transforms';
import { MolScriptBuilder as MS } from 'molstar/lib/mol-script/language/builder';
import { Script } from 'molstar/lib/mol-script/script';
import { Color } from 'molstar/lib/mol-util/color';
import { Loci } from 'molstar/lib/mol-model/loci';
import { Structure, StructureProperties, StructureSelection } from 'molstar/lib/mol-model/structure';
import type { StateObjectSelector } from 'molstar/lib/mol-state';
import type { Expression } from 'molstar/lib/mol-script/language/expression';
import { IGNORED_LIGANDS } from './rcsb';
import type { StructureFile } from './rcsb';

export type SiteLigand = { key: string; comp: string; chain: string; seq: number };
export type Rep = 'cartoon' | 'surface' | 'ligand';

/** Canvas background as '#rrggbb' + whether it is a dark theme (picks ligand / label colours). */
export type CanvasTheme = { bg: string; dark: boolean };

export type Scene = {
  ligands: SiteLigand[];
  setVisible(rep: Rep, on: boolean): Promise<void>;
  /** null = whole protein (camera reset). Returns the 5 Å residues; labels go on those within 4 Å. */
  showSite(l: SiteLigand | null): Promise<string[]>;
  setLabels(on: boolean): void;
};

export type Viewer = {
  load(file: StructureFile): Promise<Scene>;
  setTheme(t: CanvasTheme): void;
  resize(): void;
  dispose(): void;
};

/** '#rrggbb' / '#rgb' -> Mol* Color. Never pad a short hex on the right: '#fff' would become 0xfff000 (yellow). */
const hex = (s: string) => {
  let h = s.trim().replace('#', '');
  if (h.length === 3) h = [...h].map((c) => c + c).join('');
  const n = parseInt(h.slice(0, 6), 16);
  return Color(Number.isNaN(n) ? 0xffffff : n);
};
const CARTOON = Color(0x8d8d96); // neutral grey: the ligand and the site sticks carry the detail
const SURFACE = Color(0xb8b8c0);
// Neutral carbons (the accent colour is for UI only): ligand bold, site sticks thinner and lighter. N/O keep element colours.
const PAL = {
  light: { ligand: Color(0x3f3f46), site: Color(0xa8a8b0), label: Color(0x18181b) },
  dark: { ligand: Color(0xd4d4d8), site: Color(0x71717a), label: Color(0xf4f4f5) },
};
const LABEL_SIZE = 0.7;
const CONTACT_A = 4; // Å: residues with any atom this close to the ligand get a label
const FIT = 0.7; // ligand + contacts fill about this fraction of the view

type Sel = StateObjectSelector;

export async function createViewer(canvas: HTMLCanvasElement, container: HTMLDivElement, theme: CanvasTheme): Promise<Viewer> {
  let pal = theme.dark ? PAL.dark : PAL.light;
  let applyPal: (() => Promise<void>) | null = null;
  const plugin = new PluginContext({
    ...DefaultPluginSpec(),
    layout: { initial: { isExpanded: false, showControls: false, regionState: { bottom: 'hidden', left: 'hidden', right: 'hidden', top: 'hidden' } } },
  });
  await plugin.init();
  if (!(await plugin.initViewerAsync(canvas, container))) throw new Error('WebGL is not available in this browser');
  const c3d = plugin.canvas3d;
  if (!c3d) throw new Error('3D canvas failed to start');
  // Subtle defaults: no outline / ambient-occlusion / shadow post-processing.
  c3d.setProps({
    renderer: { ...c3d.props.renderer, backgroundColor: hex(theme.bg) },
    camera: { ...c3d.props.camera, helper: { ...c3d.props.camera.helper, axes: { name: 'off', params: {} } } }, // no axes gizmo
    postprocessing: { ...c3d.props.postprocessing, outline: { name: 'off', params: {} }, occlusion: { name: 'off', params: {} }, shadow: { name: 'off', params: {} } },
  });

  const setTheme = (t: CanvasTheme) => {
    pal = t.dark ? PAL.dark : PAL.light;
    void PluginCommands.Canvas3D.SetSettings(plugin, { settings: { renderer: { ...plugin.canvas3d!.props.renderer, backgroundColor: hex(t.bg) } } });
    void applyPal?.();
  };

  /** Patch the colour-theme params of a representation in place. */
  const recolor = async (rep: Sel | undefined, patch: Record<string, unknown>) => {
    if (!rep) return;
    await plugin.build().to(rep.ref).update(StateTransforms.Representation.StructureRepresentation3D, (old) => ({
      ...old, colorTheme: { ...old.colorTheme, params: { ...old.colorTheme.params, ...patch } },
    } as never)).commit();
  };
  const carbon = (c: Color) => ({ carbonColor: { name: 'uniform', params: { value: c } } });

  async function load(file: StructureFile): Promise<Scene> {
    await plugin.clear();
    const b = plugin.builders;
    const raw = await b.data.rawData({ data: file.data }); // Uint8Array = BinaryCIF, string = mmCIF text
    const traj = await b.structure.parseTrajectory(raw, 'mmcif');
    const model = await b.structure.createModel(traj);
    const structure = await b.structure.createStructure(model);
    const sdata = structure.data!;

    const polymer = await b.structure.tryCreateComponentStatic(structure, 'polymer');
    const ligand = await b.structure.tryCreateComponentStatic(structure, 'ligand');
    const cartoon = polymer ? await b.structure.representation.addRepresentation(polymer, {
      type: 'cartoon', color: 'uniform', colorParams: { value: CARTOON },
    }) : undefined;
    const ligRep = ligand ? await b.structure.representation.addRepresentation(ligand, {
      type: 'ball-and-stick', typeParams: { sizeFactor: 0.25 },
      color: 'element-symbol', colorParams: carbon(pal.ligand) as never,
    }) : undefined;
    let surface: Sel | undefined;
    const reps: Record<Rep, () => Sel | undefined> = { cartoon: () => cartoon, ligand: () => ligRep, surface: () => surface };

    // Ligand instances from the file (waters / buffer ions skipped via the shared ignore list).
    const ligands: SiteLigand[] = [];
    Structure.eachAtomicHierarchyElement(sdata, {
      residue: (l) => {
        if (StructureProperties.entity.type(l) !== 'non-polymer') return;
        const comp = StructureProperties.atom.label_comp_id(l);
        if (IGNORED_LIGANDS.has(comp)) return;
        const chain = StructureProperties.chain.auth_asym_id(l);
        const seq = StructureProperties.residue.auth_seq_id(l);
        const key = `${comp}:${chain}:${seq}`;
        if (!ligands.some((x) => x.key === key)) ligands.push({ key, comp, chain, seq });
      },
    });

    let siteRefs: Sel[] = [];
    let sticks: Sel | undefined;
    let labels: Sel | undefined;
    let labelsOn = true;
    const clearSite = async () => {
      if (!siteRefs.length) return;
      const u = plugin.build();
      for (const s of siteRefs) u.delete(s.ref);
      siteRefs = []; sticks = undefined; labels = undefined;
      await u.commit();
    };
    applyPal = async () => {
      await recolor(ligRep, carbon(pal.ligand));
      await recolor(sticks, carbon(pal.site));
      await recolor(labels, { value: pal.label });
    };

    const ligandExpr = (l: SiteLigand): Expression => MS.struct.generator.atomGroups({
      'chain-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.auth_asym_id(), l.chain]),
      'residue-test': MS.core.logic.and([
        MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_comp_id(), l.comp]),
        MS.core.rel.eq([MS.struct.atomProperty.macromolecular.auth_seq_id(), l.seq]),
      ]),
    });

    return {
      ligands,
      async setVisible(r, on) {
        if (r === 'surface' && on && !surface && polymer) {
          surface = await b.structure.representation.addRepresentation(polymer, {
            type: 'molecular-surface', color: 'uniform', colorParams: { value: SURFACE }, typeParams: { alpha: 0.35 },
          });
        }
        const s = reps[r]();
        if (s) plugin.state.data.updateCellState(s.ref, { isHidden: !on });
      },
      setLabels(on) {
        labelsOn = on;
        if (labels) plugin.state.data.updateCellState(labels.ref, { isHidden: !on });
      },
      async showSite(l) {
        await clearSite();
        if (!l) { plugin.managers.camera.reset(); return []; }
        const polymerOnly = MS.struct.generator.atomGroups({ 'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']) });
        const shell = (radius: number) => MS.struct.modifier.includeSurroundings({ 0: ligandExpr(l), radius, 'as-whole-residues': true });
        const site5 = MS.struct.modifier.intersectBy({ 0: shell(5), by: polymerOnly });
        const site4 = MS.struct.modifier.intersectBy({ 0: shell(CONTACT_A), by: polymerOnly });
        const comp = await b.structure.tryCreateComponentFromExpression(structure, site5, 'binding-site', { label: 'Binding site (5 Å)' });
        if (!comp) return [];
        const near = await b.structure.tryCreateComponentFromExpression(structure, site4, 'binding-site-contacts', { label: 'Contacts (4 Å)' });
        sticks = await b.structure.representation.addRepresentation(comp, {
          type: 'ball-and-stick', typeParams: { sizeFactor: 0.1 },
          color: 'element-symbol', colorParams: carbon(pal.site) as never,
        });
        siteRefs = [comp, sticks];
        if (near) {
          labels = await b.structure.representation.addRepresentation(near, {
            type: 'label', color: 'uniform', colorParams: { value: pal.label },
            typeParams: { level: 'residue', background: false, sizeFactor: LABEL_SIZE } as never,
          });
          siteRefs.push(near, labels);
          if (!labelsOn) plugin.state.data.updateCellState(labels.ref, { isHidden: true });
        }
        // Focus: ligand + its 4 Å neighbours fill ~FIT of the view.
        const sel = Script.getStructureSelection(shell(CONTACT_A), sdata);
        const sphere = Loci.getBoundingSphere(StructureSelection.toLociWithSourceUnits(sel));
        if (sphere) plugin.managers.camera.focusSphere(sphere, { extraRadius: sphere.radius * (1 / FIT - 1), minRadius: 8 });
        const sd = plugin.state.data.select(comp.ref)[0]?.obj?.data as Structure | undefined;
        const names: string[] = [];
        if (sd) {
          Structure.eachAtomicHierarchyElement(sd, {
            residue: (r) => names.push(`${StructureProperties.atom.label_comp_id(r)} ${StructureProperties.residue.auth_seq_id(r)}`),
          });
        }
        return names;
      },
    };
  }

  return {
    load,
    setTheme,
    resize: () => plugin.handleResize(),
    dispose: () => plugin.dispose(),
  };
}
