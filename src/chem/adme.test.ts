import { describe, expect, it } from 'vitest';
import { BBB, HIA, alertStats, analyzeAdme, eggTest, ellipseS, largestFragment } from './adme';
import { getRDKit, smilesToDoc } from './rdkit';

const run = async (smiles: string) => {
  const { doc } = await smilesToDoc(smiles);
  await getRDKit();
  return { doc, adme: analyzeAdme(doc)! };
};

describe('BOILED-Egg ellipses', () => {
  it('centres are inside, the top-left corner is outside both', () => {
    expect(eggTest(HIA.cx, HIA.cy).gi).toBe(true);
    expect(eggTest(120, 2)).toEqual({ gi: true, bbb: false }); // white only
    expect(eggTest(BBB.cx, BBB.cy)).toEqual({ gi: true, bbb: true });
    expect(eggTest(-10, 8)).toEqual({ gi: false, bbb: false });
    expect(ellipseS(HIA, HIA.cx, HIA.cy)).toBeCloseTo(0, 12);
  });
  it('agrees with the focal-distance definition (sum of distances to the foci <= 2a)', () => {
    const foci = (e: typeof HIA) => {
      const c = Math.sqrt(e.a ** 2 - e.b ** 2);
      return [[e.cx + c * Math.cos(e.theta), e.cy + c * Math.sin(e.theta)], [e.cx - c * Math.cos(e.theta), e.cy - c * Math.sin(e.theta)]];
    };
    const viaFoci = (e: typeof HIA, x: number, y: number) => foci(e).reduce((s, [fx, fy]) => s + Math.hypot(x - fx, y - fy), 0) <= 2 * e.a;
    expect(foci(HIA)[0][0]).toBeCloseTo(141.945, 1);
    expect(foci(BBB)[1][0]).toBeCloseTo(-2.82, 1);
    for (let x = -10; x <= 200; x += 7.3) for (let y = -4; y <= 8; y += 0.37) {
      expect(ellipseS(HIA, x, y) <= 1).toBe(viaFoci(HIA, x, y));
      expect(ellipseS(BBB, x, y) <= 1).toBe(viaFoci(BBB, x, y));
    }
  });
});

describe('analyzeAdme', () => {
  it('aspirin passes all four rules and is in the egg white', async () => {
    const { adme } = await run('CC(=O)Oc1ccccc1C(=O)O');
    expect(adme.rules.map((r) => r.id)).toEqual(['lipinski', 'ghose', 'veber', 'egan', 'muegge']);
    expect(adme.rules.filter((r) => r.id !== 'muegge').every((r) => r.pass)).toBe(true);
    expect(adme.rules[4].checks.filter((c) => !c.pass).map((c) => c.name)).toEqual(['MW']); // Muegge: MW 180 < 200, as on SwissADME
    expect(adme.tpsa).toBeCloseTo(63.6, 1);
    expect(adme.wlogp).toBeCloseTo(1.31, 2);
    expect(adme.egg.gi).toBe(true);
    expect(adme.egg.bbb).toBe(true); // by the published ellipse (S = 0.84)
    const atoms = adme.rules[1].checks.find((c) => c.name === 'Atoms')!;
    expect(atoms.value).toBe(21); // C9H8O4 incl. hydrogens, as SwissADME counts
    expect(adme.alerts.filter((a) => a.set === 'PAINS')).toEqual([]);
  });

  it('a rhodanine triggers a PAINS alert with real atoms', async () => {
    const { doc, adme } = await run('O=C1NC(=S)SC1=Cc1ccccc1');
    const p = adme.alerts.filter((a) => a.set === 'PAINS');
    expect(p.length).toBeGreaterThan(0);
    expect(p.some((a) => /rhod/i.test(a.name))).toBe(true);
    const ids = new Set(doc.atoms.map((a) => a.id));
    for (const a of adme.alerts) { expect(a.atoms.length).toBeGreaterThan(0); expect(a.atoms.every((i) => ids.has(i))).toBe(true); }
  });

  it('Brenk alerts are found and listed once', async () => {
    const { adme } = await run('CC=O'); // aldehyde
    const b = adme.alerts.filter((a) => a.set === 'Brenk').map((a) => a.name);
    expect(b).toContain('aldehyde');
    expect(new Set(b).size).toBe(b.length);
  });

  it('flags a big greasy molecule', async () => {
    const { adme } = await run('CCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCCC');
    expect(adme.rules.find((r) => r.id === 'lipinski')!.pass).toBe(false);
    expect(adme.rules.find((r) => r.id === 'egan')!.pass).toBe(false);
    expect(adme.egg).toEqual({ gi: false, bbb: false });
  });

  it('caches by structure and every alert pattern parses', async () => {
    const { doc, adme } = await run('c1ccccc1O');
    expect(analyzeAdme(doc)).toBe(adme);
    expect(alertStats.failed).toEqual([]);
    console.log('alerts parsed', alertStats);
  });

  it('analyses only the largest fragment of a mixture, alert atoms map to the original doc', async () => {
    const { doc, adme } = await run('CC(=O)Oc1ccccc1C(=O)O.O=C1NC(=S)SC1=Cc1ccccc1');
    expect(largestFragment(doc).count).toBe(2);
    const rhod = (await run('O=C1NC(=S)SC1=Cc1ccccc1')).adme;
    expect(adme.smiles).toBe(rhod.smiles); // the rhodanine has 15 heavy atoms vs aspirin's 13
    expect(adme.rules.find((r) => r.id === 'lipinski')!.checks[0].value).toBeLessThan(300); // not the ~440 sum
    const ids = new Set(doc.atoms.map((a) => a.id));
    const frag = new Set(largestFragment(doc).doc.atoms.map((a) => a.id));
    expect(adme.alerts.length).toBeGreaterThan(0);
    for (const a of adme.alerts) expect(a.atoms.every((i) => ids.has(i) && frag.has(i))).toBe(true);
  });

  it('a salt is analysed as its organic part', async () => {
    const { doc, adme } = await run('[Na+].[O-]C(=O)c1ccccc1O');
    expect(largestFragment(doc).count).toBe(2);
    const acid = (await run('[O-]C(=O)c1ccccc1O')).adme;
    expect(adme.smiles).toBe(acid.smiles);
    expect(adme.smiles).not.toContain('Na');
  });

  it('a single structure is passed through unchanged', async () => {
    const { doc } = await run('c1ccccc1O');
    expect(largestFragment(doc)).toEqual({ doc, count: 1 });
  });

  it('returns null for an empty doc', async () => {
    await getRDKit();
    expect(analyzeAdme({ atoms: [], bonds: [], nextId: 1 })).toBeNull();
  });
});
