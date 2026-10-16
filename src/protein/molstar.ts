// Mol* wrapper: full Mol* PluginUI (sequence panel, components tree, highlight/focus info line) with RCSB defaults.
// Loaded as its own lazy chunk via dynamic import from ProteinViewer.tsx — never import this file statically.
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { createPluginUI } from 'molstar/lib/mol-plugin-ui';
import { DefaultPluginUISpec } from 'molstar/lib/mol-plugin-ui/spec';
import type { PluginUISpec } from 'molstar/lib/mol-plugin-ui/spec';
import { PluginCommands } from 'molstar/lib/mol-plugin/commands';
import { PluginConfig } from 'molstar/lib/mol-plugin/config';
import { setSubtreeVisibility } from 'molstar/lib/mol-plugin/behavior/static/state';
import { PresetStructureRepresentations } from 'molstar/lib/mol-plugin-state/builder/structure/representation-preset';
import { StateTransforms } from 'molstar/lib/mol-plugin-state/transforms';
import { MolScriptBuilder as MS } from 'molstar/lib/mol-script/language/builder';
import { Script } from 'molstar/lib/mol-script/script';
import { Color } from 'molstar/lib/mol-util/color';
import { Loci } from 'molstar/lib/mol-model/loci';
import { Structure, StructureProperties, StructureSelection } from 'molstar/lib/mol-model/structure';
import { lociLabel } from 'molstar/lib/mol-theme/label';
import type { StateObjectSelector } from 'molstar/lib/mol-state';
import type { Expression } from 'molstar/lib/mol-script/language/expression';
import lightSkinCss from 'molstar/build/viewer/theme/light.css?raw';
import darkSkinCss from 'molstar/build/viewer/theme/dark.css?raw';
import { IGNORED_LIGANDS } from './rcsb';
import type { StructureFile } from './rcsb';

export type SiteLigand = { key: string; comp: string; chain: string; seq: number };
export type Rep = 'cartoon' | 'surface' | 'ligand';

/** Canvas background as '#rrggbb' + whether it is a dark theme (picks Mol* skin + label colours). */
export type CanvasTheme = { bg: string; dark: boolean };

export type Scene = {
  ligands: SiteLigand[];
  setVisible(rep: Rep, on: boolean): Promise<void>;
  /** null = whole protein (camera reset). Returns the 5 Å residues; labels go on those within 4 Å. */
  showSite(l: SiteLigand | null): Promise<string[]>;
  setLabels(on: boolean): void;
  /** Focus a ligand by chemical component ID (e.g. "MK1") in 3D and show its label in the info line. */
  focusLigand(compId: string, name?: string): void;
};

export type Viewer = {
  load(file: StructureFile): Promise<Scene>;
  setTheme(t: CanvasTheme): void;
  setRegions(top: boolean, right: boolean): void;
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

const PAL = {
  light: { label: Color(0x18181b) },
  dark: { label: Color(0xf4f4f5) },
};
const LABEL_SIZE = 0.7;
const CONTACT_A = 4; // Å: residues with any atom this close to the ligand get a label
const FIT = 0.7; // ligand + contacts fill about this fraction of the view
const SKIN_STYLE_ID = 'kimya-molstar-skin';

type Sel = StateObjectSelector;

function applyMolstarSkin(dark: boolean) {
  if (typeof document === 'undefined') return;
  let el = document.getElementById(SKIN_STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement('style');
    el.id = SKIN_STYLE_ID;
    document.head.appendChild(el);
  }
  const next = dark ? darkSkinCss : lightSkinCss;
  if (el.textContent !== next) el.textContent = next;
}

export async function createViewer(container: HTMLDivElement, theme: CanvasTheme): Promise<Viewer> {
  let pal = theme.dark ? PAL.dark : PAL.light;
  let applyPal: (() => Promise<void>) | null = null;
  let stickyLabels: string[] = [];
  let root: Root | null = null;

  applyMolstarSkin(theme.dark);

  const baseSpec = DefaultPluginUISpec();
  const spec: PluginUISpec = {
    ...baseSpec,
    layout: {
      initial: {
        isExpanded: false,
        showControls: true,
        controlsDisplay: 'reactive',
        regionState: {
          top: 'full',
          right: 'full',
          left: 'hidden',
          bottom: 'hidden',
        },
      },
    },
    components: {
      ...baseSpec.components,
      controls: {
        left: 'none',
        bottom: 'none',
      },
      disableDragOverlay: true,
    },
    config: [
      ...(baseSpec.config ?? []),
      [PluginConfig.VolumeStreaming.Enabled, false],
      [PluginConfig.Viewport.ShowExpand, false],
      [PluginConfig.Viewport.ShowToggleFullscreen, false],
      [PluginConfig.Viewport.ShowXR, 'never'],
      [PluginConfig.Viewport.ShowAnimation, false],
      [PluginConfig.Viewport.ShowTrajectoryControls, false],
      [PluginConfig.Structure.DefaultRepresentationPreset, PresetStructureRepresentations['polymer-and-ligand'].id],
    ],
  };

  const plugin = await createPluginUI({
    target: container,
    render: (component, target) => {
      root = createRoot(target);
      root.render(component);
    },
    spec,
  });

  const c3d = plugin.canvas3d;
  if (!c3d) {
    plugin.dispose();
    (root as Root | null)?.unmount();
    throw new Error('WebGL is not available in this browser');
  }
  container.querySelector('canvas')?.classList.add('protein-canvas');

  // Subtle defaults matching our 3D viewer: --canvas-bg background, no axes gizmo or heavy post-processing.
  c3d.setProps({
    renderer: { ...c3d.props.renderer, backgroundColor: hex(theme.bg) },
    camera: { ...c3d.props.camera, helper: { ...c3d.props.camera.helper, axes: { name: 'off', params: {} } } },
    postprocessing: { ...c3d.props.postprocessing, outline: { name: 'off', params: {} }, occlusion: { name: 'off', params: {} }, shadow: { name: 'off', params: {} } },
  });

  // Keep clicked / focused residue or ligand info visible in the bottom highlight info line until empty space is clicked.
  const subFocus = plugin.managers.structure.focus.behaviors.current.subscribe((entry) => {
    if (entry && !Loci.isEmpty(entry.loci)) {
      const lbl = lociLabel(entry.loci);
      stickyLabels = [entry.label && !lbl.includes(entry.label) ? `${entry.label} · ${lbl}` : lbl];
      plugin.behaviors.labels.highlight.next({ labels: stickyLabels });
    }
  });
  const subClick = plugin.behaviors.interaction.click.subscribe((e) => {
    if (Loci.isEmpty(e.current.loci)) {
      stickyLabels = [];
      plugin.managers.structure.focus.clear();
      plugin.managers.camera.reset();
      plugin.behaviors.labels.highlight.next({ labels: [] });
    } else {
      stickyLabels = [lociLabel(e.current.loci)];
      plugin.behaviors.labels.highlight.next({ labels: stickyLabels });
    }
  });
  const subHighlight = plugin.behaviors.labels.highlight.subscribe((e) => {
    if (e.labels.length === 0 && stickyLabels.length > 0) {
      plugin.behaviors.labels.highlight.next({ labels: stickyLabels });
    }
  });

  const setTheme = (t: CanvasTheme) => {
    pal = t.dark ? PAL.dark : PAL.light;
    applyMolstarSkin(t.dark);
    if (plugin.canvas3d) {
      void PluginCommands.Canvas3D.SetSettings(plugin, {
        settings: { renderer: { ...plugin.canvas3d.props.renderer, backgroundColor: hex(t.bg) } },
      });
    }
    void applyPal?.();
  };

  const setRegions = (top: boolean, right: boolean) => {
    void PluginCommands.Layout.Update(plugin, {
      state: {
        isExpanded: false,
        showControls: true,
        controlsDisplay: 'reactive',
        regionState: {
          top: top ? 'full' : 'hidden',
          right: right ? 'full' : 'hidden',
          left: 'hidden',
          bottom: 'hidden',
        },
      },
    });
  };

  const recolor = async (rep: Sel | undefined, patch: Record<string, unknown>) => {
    if (!rep) return;
    await plugin.build().to(rep.ref).update(StateTransforms.Representation.StructureRepresentation3D, (old) => ({
      ...old, colorTheme: { ...old.colorTheme, params: { ...old.colorTheme.params, ...patch } },
    } as never)).commit();
  };

  async function load(file: StructureFile): Promise<Scene> {
    stickyLabels = [];
    plugin.behaviors.labels.highlight.next({ labels: [] });
    await plugin.clear();

    const b = plugin.builders;
    const raw = await b.data.rawData({ data: file.data }); // Uint8Array = BinaryCIF, string = mmCIF text
    const traj = await b.structure.parseTrajectory(raw, 'mmcif');
    const preset = await b.structure.hierarchy.applyPreset(traj, 'default', {
      showUnitcell: true,
      representationPreset: 'polymer-and-ligand',
    });

    const structure = preset?.structureProperties ?? preset?.structure;
    const sdata = structure?.data;
    if (!structure || !sdata) throw new Error('Structure contains no coordinates');

    const comps = preset?.representation?.components as Record<string, Sel | undefined> | undefined;
    const reprs = preset?.representation?.representations as Record<string, Sel | undefined> | undefined;

    // RCSB default: Water component exists in the tree so the user can toggle it on, but starts hidden.
    if (comps?.water) setSubtreeVisibility(plugin.state.data, comps.water.ref, true);

    const polymer = comps?.polymer;
    const cartoon = reprs?.polymer;
    const ligReprs = [
      reprs?.ligand,
      reprs?.nonStandard,
      reprs?.branchedBallAndStick,
      reprs?.branchedSnfg3d,
      reprs?.ion,
    ].filter((x): x is Sel => !!x);
    let surface: Sel | undefined;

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
    let labels: Sel | undefined;
    let labelsOn = true;
    const clearSite = async () => {
      if (!siteRefs.length) return;
      const u = plugin.build();
      for (const s of siteRefs) u.delete(s.ref);
      siteRefs = [];
      labels = undefined;
      await u.commit();
    };
    applyPal = async () => {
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
        if (r === 'surface') {
          if (on && !surface && polymer) {
            surface = await b.structure.representation.addRepresentation(polymer, {
              type: 'molecular-surface',
              color: 'chain-id',
              typeParams: { alpha: 0.35 },
            });
          }
          if (surface) setSubtreeVisibility(plugin.state.data, surface.ref, !on);
          return;
        }
        if (r === 'cartoon') {
          if (cartoon) setSubtreeVisibility(plugin.state.data, cartoon.ref, !on);
          return;
        }
        if (r === 'ligand') {
          for (const rep of ligReprs) setSubtreeVisibility(plugin.state.data, rep.ref, !on);
        }
      },
      setLabels(on) {
        labelsOn = on;
        if (labels) setSubtreeVisibility(plugin.state.data, labels.ref, !on);
      },
      focusLigand(compId, name) {
        const hit = ligands.find((x) => x.comp === compId);
        const expr = hit
          ? ligandExpr(hit)
          : MS.struct.generator.atomGroups({
              'residue-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.label_comp_id(), compId]),
            });
        const sel = Script.getStructureSelection(expr, sdata);
        const loci = StructureSelection.toLociWithSourceUnits(sel);
        if (Loci.isEmpty(loci)) return;
        plugin.managers.structure.focus.setFromLoci(loci);
        plugin.managers.camera.focusLoci(loci);
        plugin.managers.interactivity.lociHighlights.highlightOnly({ loci });
        const base = lociLabel(loci);
        const head = name ? `<b>[${compId}]</b> ${name}` : `<b>[${compId}]</b>`;
        stickyLabels = [base.includes(compId) ? (name && !base.includes(name) ? `${head} · ${base}` : base) : `${head} · ${base}`];
        plugin.behaviors.labels.highlight.next({ labels: stickyLabels });
      },
      async showSite(l) {
        await clearSite();
        if (!l) {
          stickyLabels = [];
          plugin.managers.structure.focus.clear();
          plugin.behaviors.labels.highlight.next({ labels: [] });
          plugin.managers.camera.reset();
          return [];
        }
        const polymerOnly = MS.struct.generator.atomGroups({
          'entity-test': MS.core.rel.eq([MS.struct.atomProperty.macromolecular.entityType(), 'polymer']),
        });
        const shell = (radius: number) => MS.struct.modifier.includeSurroundings({ 0: ligandExpr(l), radius, 'as-whole-residues': true });
        const site5 = MS.struct.modifier.intersectBy({ 0: shell(5), by: polymerOnly });
        const site4 = MS.struct.modifier.intersectBy({ 0: shell(CONTACT_A), by: polymerOnly });
        const comp = await b.structure.tryCreateComponentFromExpression(structure, site5, 'binding-site', { label: 'Binding site (5 Å)' });
        if (!comp) return [];
        const near = await b.structure.tryCreateComponentFromExpression(structure, site4, 'binding-site-contacts', { label: 'Contacts (4 Å)' });
        const sticks = await b.structure.representation.addRepresentation(comp, {
          type: 'ball-and-stick',
          typeParams: { sizeFactor: 0.14 },
          color: 'element-symbol',
          colorParams: { carbonColor: { name: 'chain-id', params: {} } } as never,
        });
        siteRefs = [comp, sticks];
        if (near) {
          labels = await b.structure.representation.addRepresentation(near, {
            type: 'label',
            color: 'uniform',
            colorParams: { value: pal.label },
            typeParams: { level: 'residue', background: false, sizeFactor: LABEL_SIZE } as never,
          });
          siteRefs.push(near, labels);
          if (!labelsOn) setSubtreeVisibility(plugin.state.data, labels.ref, true);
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
    setRegions,
    resize: () => plugin.handleResize(),
    dispose: () => {
      subFocus.unsubscribe();
      subClick.unsubscribe();
      subHighlight.unsubscribe();
      plugin.dispose();
      (root as Root | null)?.unmount();
    },
  };
}
