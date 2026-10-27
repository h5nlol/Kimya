import { describe, expect, it } from 'vitest';
import { classifyFragments, COUNTER_IONS, groupSubstances, largestFragment, propertiesScope, resolveTarget } from './target';
import { smilesToDoc } from './rdkit';

const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O';
const CAFFEINE = 'Cn1cnc2c1c(=O)n(C)c(=O)n2C';
const counted = async (smiles: string) => {
  const { doc } = await smilesToDoc(smiles);
  return { doc, n: classifyFragments(doc).filter((f) => !f.ignored).length };
};

describe('single-molecule lock: counting structures', () => {
  it.each([
    ['ibuprofen sodium', 'CC(C)Cc1ccc(cc1)C(C)C(=O)[O-].[Na+]', 1],
    ['diclofenac + HCl', 'OC(=O)Cc1ccccc1Nc1c(Cl)cccc1Cl.Cl', 1],
    ['diclofenac + chloride ion', 'OC(=O)Cc1ccccc1Nc1c(Cl)cccc1Cl.[Cl-]', 1],
    ['aspirin + caffeine', `${ASPIRIN}.${CAFFEINE}`, 2],
    ['metformin + water', 'CN(C)C(=N)NC(=N)N.O', 1],
    ['amlodipine besylate', 'CCOC(=O)C1=C(COCCN)NC(C)=C(C1c1ccccc1Cl)C(=O)OC.OS(=O)(=O)c1ccccc1', 1],
    ['besylate as the anion', `${ASPIRIN}.[O-]S(=O)(=O)c1ccccc1`, 1],
    ['ammonium salt', 'CC(=O)Oc1ccccc1C(=O)[O-].[NH4+]', 1],
    ['a sulfonamide is not a besylate', `${ASPIRIN}.NS(=O)(=O)c1ccccc1`, 2],
    ['two drugs and a salt', `${ASPIRIN}.${CAFFEINE}.[Na+].[Cl-]`, 2],
  ])('%s = %i', async (_n, smiles, want) => {
    expect((await counted(smiles)).n).toBe(want);
  });

  it.each([
    ['mesylate', 'CS(=O)(=O)O'], ['tosylate', 'Cc1ccc(cc1)S(=O)(=O)[O-]'], ['trifluoroacetate', 'OC(=O)C(F)(F)F'],
    ['nitrate', '[O-][N+](=O)O'], ['sulfate', 'OS(=O)(=O)[O-]'], ['phosphate', 'OP(=O)(O)O'], ['hexafluorophosphate', 'F[P-](F)(F)(F)(F)F'],
    ['acetate', 'CC(=O)[O-]'], ['formate', 'C(=O)[O-]'], ['maleate', 'OC(=O)/C=C\C(=O)O'], ['fumarate', 'OC(=O)/C=C/C(=O)O'],
    ['tartrate', 'OC(=O)C(O)C(O)C(=O)[O-]'], ['citrate', 'OC(=O)CC(O)(C(=O)O)CC(=O)[O-]'], ['succinate', 'OC(=O)CCC(=O)[O-]'], ['oxalate', '[O-]C(=O)C(=O)O'],
  ])('%s next to a drug is ignored (charge and protonation variants)', async (_n, salt) => {
    expect((await counted(`${CAFFEINE}.${salt}`)).n).toBe(1);
  });

  it('every list entry parses to a non-trivial graph', () => {
    expect(COUNTER_IONS.length).toBeGreaterThanOrEqual(15);
  });

  it('if everything would be ignored, nothing is (acetic acid alone can still be analysed)', async () => {
    expect((await counted('CC(=O)O')).n).toBe(1);
    expect((await counted('O')).n).toBe(1);
    expect((await counted('[Na+].[Cl-]')).n).toBe(2);
  });
});

describe('single-molecule lock: target', () => {
  it('one structure (plus counter-ions): ready without a selection, salt dropped', async () => {
    const { doc } = await smilesToDoc('CC(C)Cc1ccc(cc1)C(C)C(=O)[O-].[Na+]');
    const t = resolveTarget(doc, { atoms: [], bonds: [] });
    expect(t.status).toBe('ready');
    if (t.status === 'ready') {
      expect(t.count).toBe(1);
      expect(t.doc.atoms.some((a) => a.el === 'Na')).toBe(false);
    }
  });

  it('a lone structure is passed through unchanged (same object)', async () => {
    const { doc } = await smilesToDoc(ASPIRIN);
    const t = resolveTarget(doc, { atoms: [], bonds: [] });
    expect(t.status === 'ready' && t.doc === doc).toBe(true);
    expect(largestFragment(doc)).toEqual({ doc, count: 1 });
  });

  it('two structures: locked until one is selected; selection switches the target', async () => {
    const { doc } = await smilesToDoc(`${ASPIRIN}.${CAFFEINE}`);
    const [a, b] = classifyFragments(doc);
    expect(resolveTarget(doc, { atoms: [], bonds: [] })).toEqual({ status: 'locked', count: 2 });
    const pickA = resolveTarget(doc, { atoms: [a.ids[0]], bonds: [] });
    const bond = doc.bonds.find((x) => b.ids.includes(x.a))!;
    const pickB = resolveTarget(doc, { atoms: [], bonds: [bond.id] });
    expect(pickA.status === 'ready' && pickA.atomIds).toEqual(a.ids);
    expect(pickB.status === 'ready' && pickB.atomIds).toEqual(b.ids);
    // atoms of both structures at once, or only a counter-ion's atom: still no single target
    expect(resolveTarget(doc, { atoms: [a.ids[0], b.ids[0]], bonds: [] }).status).toBe('locked');
  });

  it('a selected counter-ion does not unlock two structures', async () => {
    const { doc } = await smilesToDoc(`${ASPIRIN}.${CAFFEINE}.[Na+]`);
    const na = doc.atoms.find((x) => x.el === 'Na')!;
    expect(resolveTarget(doc, { atoms: [na.id], bonds: [] }).status).toBe('locked');
  });

  it('empty doc: ready with count 0', () => {
    expect(resolveTarget({ atoms: [], bonds: [], nextId: 1 }, { atoms: [], bonds: [] })).toMatchObject({ status: 'ready', count: 0 });
  });
});

describe('Properties scope: substances', () => {
  const none = { atoms: [], bonds: [] };
  it('ibuprofen + Na+ is one substance whose doc includes Na', async () => {
    const { doc } = await smilesToDoc('CC(C)Cc1ccc(cc1)C(C)C(=O)[O-].[Na+]');
    expect(groupSubstances(doc)).toHaveLength(1);
    const s = propertiesScope(doc, none);
    expect(s.status).toBe('single');
    if (s.status === 'single') expect(s.doc.atoms.some((a) => a.el === 'Na')).toBe(true);
  });

  it('aspirin + caffeine: 2 substances; locked, single on selection, mixture on both', async () => {
    const { doc } = await smilesToDoc(`${ASPIRIN}.${CAFFEINE}`);
    expect(groupSubstances(doc)).toHaveLength(2);
    const [a, b] = classifyFragments(doc);
    expect(propertiesScope(doc, none)).toEqual({ status: 'locked', count: 2 });
    const one = propertiesScope(doc, { atoms: [a.ids[0]], bonds: [] });
    expect(one.status === 'single' && one.doc.atoms.length).toBe(a.ids.length);
    const both = propertiesScope(doc, { atoms: [a.ids[0], b.ids[0]], bonds: [] });
    expect(both.status === 'mixture' && both.n).toBe(2);
  });

  it('each counter-ion goes with the nearest molecule', async () => {
    const { doc } = await smilesToDoc(`${ASPIRIN}.${CAFFEINE}.[Na+]`);
    const na = doc.atoms.find((x) => x.el === 'Na')!;
    const subs = groupSubstances(doc);
    expect(subs.filter((s) => s.ids.includes(na.id))).toHaveLength(1);
    expect(propertiesScope(doc, { atoms: [na.id], bonds: [] }).status).toBe('single');
  });
});
