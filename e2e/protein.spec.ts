import { test, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

// Q2: RCSB-style Protein tab. Real network (RCSB search + Data API + BinaryCIF + Mol*). Screenshots -> shots/q2r/.
test.setTimeout(240_000);

const shot = (t: TestInfo, name: string) => `shots/q2r/${t.project.name}-${name}.png`;
const phoneProject = (t: TestInfo) => t.project.name.startsWith('phone');
const RCSB_HOSTS = new Set(['search.rcsb.org', 'data.rcsb.org', 'models.rcsb.org', 'files.rcsb.org']);

/** Every off-origin request must be an RCSB API / file host (all of them are issued by src/net/fetchCached.ts). */
function watchHosts(page: Page) {
  const foreign = new Set<string>();
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.protocol.startsWith('http') && u.hostname !== 'localhost' && !RCSB_HOSTS.has(u.hostname)) foreign.add(u.hostname);
  });
  return foreign;
}

async function openProtein(page: Page) {
  await page.goto('/');
  await page.waitForTimeout(2000);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
  await page.getByRole('button', { name: '3D Optimization' }).first().click();
  await page.getByRole('tab', { name: 'Protein' }).click();
}

async function loadEntry(page: Page, id: string) {
  const box = page.getByLabel('Search the PDB');
  await box.fill(id);
  await box.press('Enter');
  const row = page.locator('.prot-row', { hasText: id }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();
  await expect(page.locator('.protein-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.prot-cur')).toContainText(id, { timeout: 60_000 });
  await expect(page.locator('.msp-sequence')).toBeVisible({ timeout: 30_000 });
  await page.waitForTimeout(3500); // first frames of the cartoon
}

type Stats = { nonBg: number; colored: number; avgSpread: number; bg: string; corner: string; hit: { x: number; y: number } | null };

/** Sample the WebGL canvas: how many pixels are saturated (not grey), the corner pixel vs --canvas-bg, and one saturated pixel to click. */
async function sample(page: Page): Promise<Stats> {
  return page.evaluate(() => {
    const canvas = document.querySelector('.protein-canvas') as HTMLCanvasElement;
    const off = document.createElement('canvas');
    off.width = canvas.width; off.height = canvas.height;
    const ctx = off.getContext('2d', { willReadFrequently: true })!;
    ctx.drawImage(canvas, 0, 0);
    const d = ctx.getImageData(0, 0, off.width, off.height).data;
    const probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;visibility:hidden;background-color:var(--canvas-bg)';
    document.body.appendChild(probe);
    const bg = getComputedStyle(probe).backgroundColor;
    probe.remove();
    const hex = (i: number) => `rgb(${d[i]}, ${d[i + 1]}, ${d[i + 2]})`;
    let nonBg = 0, colored = 0, spreadSum = 0;
    let best = -1;
    const rect = canvas.getBoundingClientRect();
    const cx = off.width / 2, cy = off.height / 2;
    let bestDist = Infinity;
    for (let p = 0; p < d.length; p += 16) {
      const r = d[p]!, g = d[p + 1]!, b = d[p + 2]!;
      if (d[p + 3]! < 50) continue;
      const near = (c: number, t: number) => Math.abs(c - t) < 6;
      const [br, bgG, bb] = (bg.match(/\d+/g) ?? []).map(Number);
      if (near(r, br!) && near(g, bgG!) && near(b, bb!)) continue;
      nonBg++;
      const spread = Math.max(r, g, b) - Math.min(r, g, b);
      if (spread >= 20) {
        colored++; spreadSum += spread;
        const px = (p / 4) % off.width, py = Math.floor(p / 4 / off.width);
        const dist = (px - cx) ** 2 + (py - cy) ** 2;
        if (spread > 60 && dist < bestDist) { bestDist = dist; best = p / 4; }
      }
    }
    const hit = best < 0 ? null : { x: rect.left + ((best % off.width) / off.width) * rect.width, y: rect.top + (Math.floor(best / off.width) / off.height) * rect.height };
    return { nonBg, colored, avgSpread: colored ? spreadSum / colored : 0, bg, corner: hex(0), hit };
  });
}

test('Q2: 4LHF like rcsb.org: chain colour (not grey), sequence + components panels, click -> info line, maximize + Esc', async ({ page }, testInfo) => {
  const phone = phoneProject(testInfo);
  const foreign = watchHosts(page);
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.name}: ${e.message} ${String(e.stack).slice(0, 700)}`));

  await openProtein(page);
  await loadEntry(page, '4LHF');

  // Sequence panel (top) and, on desktop, the components tree (right) with the Polymer row.
  await expect(page.locator('.msp-layout-top')).toBeVisible();
  await expect(page.locator('.msp-sequence')).toContainText('MSKQVT');
  if (!phone) {
    await expect(page.locator('.msp-layout-right')).toContainText('Components');
    await expect(page.locator('.msp-layout-right')).toContainText('Polymer');
  }

  // Cartoon coloured by chain (RCSB: teal 1b9e77 for chain A): saturated, not grey. Corner pixel = our --canvas-bg.
  const st = await sample(page);
  console.log(`[${testInfo.project.name}] 4LHF`, JSON.stringify({ ...st, hit: undefined }));
  expect(st.colored).toBeGreaterThan(300);
  expect(st.avgSpread).toBeGreaterThan(40);
  expect(st.corner).toBe(st.bg);
  await page.screenshot({ path: shot(testInfo, '4lhf-cartoon') });

  // Click a residue: Mol* info line names the entry.
  expect(st.hit).not.toBeNull();
  await page.mouse.click(st.hit!.x, st.hit!.y);
  await expect(page.locator('.msp-highlight-info')).toContainText('4LHF', { timeout: 10_000 });
  await page.screenshot({ path: shot(testInfo, '4lhf-click-residue') });

  // Maximize: default on desktop after the first load; Esc restores (and does not close the pane).
  if (!phone) {
    await expect(page.locator('.pane3d')).toHaveClass(/maximized/);
    await expect(page.locator('svg[data-canvas]')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('.pane3d')).not.toHaveClass(/maximized/);
    await expect(page.locator('.pane3d')).toBeVisible();
    await expect(page.locator('svg[data-canvas]')).toBeVisible();
    await page.getByRole('button', { name: 'Maximize 3D pane' }).click();
    await expect(page.locator('.pane3d')).toHaveClass(/maximized/);
  } else {
    // Phone: sequence collapses, components open as a sheet.
    const seq = page.locator('.prot-bar').getByRole('button', { name: 'Sequence' });
    await seq.click();
    await expect(page.locator('.msp-sequence')).toBeHidden();
    await seq.click();
    await expect(page.locator('.msp-sequence')).toBeVisible();
    const comp = page.locator('.prot-bar').getByRole('button', { name: 'Components' });
    await comp.click();
    await expect(page.locator('.msp-layout-right')).toBeVisible();
    await page.screenshot({ path: shot(testInfo, '4lhf-components-sheet') });
    await comp.click();
  }

  expect([...foreign], 'only RCSB hosts are contacted (via fetchCached)').toEqual([]);
});

test('Q2: 1HSG info card, ligand focus, Draw in 2D, binding site (ligand visible), Dock', async ({ page }, testInfo) => {
  const phone = phoneProject(testInfo);
  const foreign = watchHosts(page);
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.name}: ${e.message} ${String(e.stack).slice(0, 700)}`));

  await openProtein(page);
  const box = page.getByLabel('Search the PDB');
  await box.fill('1HSG');
  await box.press('Enter');
  const row = page.locator('.prot-row', { hasText: '1HSG' }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator('.prot-tag', { hasText: 'MK1' })).toBeVisible();
  await row.click();
  await expect(page.locator('.msp-sequence')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.prot-cur')).toContainText('1HSG');
  await page.waitForTimeout(3500);

  const bar = page.locator('.prot-bar');
  // Phone starts with the sheet closed (structure first); open it.
  if (phone) await bar.getByRole('button', { name: 'Info' }).click();

  const card = page.locator('.prot-info-card');
  await expect(card).toBeVisible({ timeout: 15_000 });
  await expect(card).toContainText('Human immunodeficiency virus 1');
  await expect(card).toContainText('X-ray');
  await expect(card).toContainText('2.00 Å');
  await expect(card).toContainText('1995-03-31');
  await expect(card).toContainText('HIV-1 PROTEASE');
  await expect(card).toContainText('Chains A, B');
  await expect(card.locator('a[href="https://www.rcsb.org/ligand/MK1"]')).toBeVisible();
  await page.screenshot({ path: shot(testInfo, '1hsg-info-card') });

  // Click the ligand in the card -> focused in 3D, its id in Mol*'s info line.
  await card.getByRole('button', { name: /MK1/ }).first().click();
  await expect(page.locator('.msp-highlight-info')).toContainText('MK1', { timeout: 10_000 });
  await page.waitForTimeout(1200);
  await page.screenshot({ path: shot(testInfo, '1hsg-ligand-focus') });

  // 5 Å binding site: ribbon turns translucent, ligand is thick magenta sticks, pocket residues listed and labelled.
  const siteBtn = bar.getByRole('button', { name: /Binding site/ });
  await expect(siteBtn).toBeEnabled({ timeout: 30_000 });
  await siteBtn.click();
  await expect(page.locator('.prot-cur')).toContainText('residues within 5', { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const residues = (await page.locator('.prot-cur').getAttribute('data-site')) ?? '';
  expect(residues).toContain('ASP 25');
  const st = await sample(page);
  // Ligand carbons are the only magenta in the view: count pixels with R>>G and B>G.
  const magenta = await page.evaluate(() => {
    const c = document.querySelector('.protein-canvas') as HTMLCanvasElement;
    const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
    const x = o.getContext('2d', { willReadFrequently: true })!; x.drawImage(c, 0, 0);
    const d = x.getImageData(0, 0, o.width, o.height).data;
    let n = 0;
    for (let i = 0; i < d.length; i += 16) if (d[i]! > 150 && d[i]! - d[i + 1]! > 70 && d[i + 2]! - d[i + 1]! > 25 && d[i + 3]! > 200) n++;
    return n;
  });
  console.log(`[${testInfo.project.name}] site magenta px`, magenta, 'colored', st.colored);
  expect(magenta).toBeGreaterThan(150);
  await page.screenshot({ path: shot(testInfo, '1hsg-site') });

  // Labels toggle, Surface toggle, Whole protein resets.
  await bar.getByRole('button', { name: 'Labels' }).click();
  await bar.getByRole('button', { name: 'Labels' }).click();
  await bar.getByRole('button', { name: 'Surface' }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: shot(testInfo, '1hsg-surface') });
  await bar.getByRole('button', { name: 'Surface' }).click();
  await bar.getByRole('button', { name: 'Whole protein' }).click();
  await expect(page.locator('.prot-cur')).not.toContainText('residues within 5', { timeout: 20_000 });

  // Dock section: only offered because a co-crystal ligand exists; the mmCIF text is fetched (via fetchCached) and the box is derived from MK1.
  await bar.getByRole('button', { name: 'Dock' }).click();
  await expect(page.locator('.dock-panel')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('.dock-panel')).toContainText(/co-crystal ligand MK1/, { timeout: 90_000 });
  await expect(page.locator('.prot-dock')).not.toContainText('Fetching the structure file', { timeout: 60_000 });
  await expect(page.getByRole('button', { name: /Start docking/i })).toBeVisible({ timeout: 30_000 });
  await page.screenshot({ path: shot(testInfo, '1hsg-dock') });

  // Draw in 2D: SMILES from RCSB chem-comp lands in the sketch through insertFromText (desktop: pane un-maximizes so it is visible).
  await card.getByRole('button', { name: 'Draw in 2D' }).first().click();
  await expect(card.getByRole('status')).toContainText('MK1 was added to the 2D canvas', { timeout: 30_000 });
  if (phone) {
    await card.getByRole('button', { name: 'Show in 2D' }).click();
    await expect(page.locator('.pane3d')).toBeHidden();
  } else {
    await expect(page.locator('.pane3d')).not.toHaveClass(/maximized/);
    await expect(page.locator('svg[data-canvas]')).toBeVisible();
  }
  await expect(page.locator('.statusbar, .sheet-line')).toContainText(/C36H47N5O4|C36 ?H47|50 atoms|[0-9]+ atoms/, { timeout: 20_000 });
  await page.screenshot({ path: shot(testInfo, '1hsg-draw-2d') });

  expect([...foreign], 'only RCSB hosts are contacted (via fetchCached)').toEqual([]);
});

// Dockfix: residue labels stay readable (1HSG, 1EQG), additive-only entries (6Y3C) offer no drug site. Screenshots -> shots/dockfix/.
test('dockfix: binding-site labels on 1HSG / 1EQG; 6Y3C has only an additive', async ({ page }, testInfo) => {
  test.skip(phoneProject(testInfo), 'desktop screenshots only');
  const bar = page.locator('.prot-bar');
  const out = (n: string) => `shots/dockfix/${testInfo.project.name}-${n}.png`;
  await openProtein(page);
  for (const id of ['1HSG', '1EQG']) {
    await loadEntry(page, id);
    const siteBtn = bar.getByRole('button', { name: /Binding site/ });
    await expect(siteBtn).toBeEnabled({ timeout: 30_000 });
    await siteBtn.click();
    await expect(page.locator('.prot-cur')).toContainText('residues within 5', { timeout: 30_000 });
    await page.waitForTimeout(3500);
    await page.screenshot({ path: out(`${id}-site`) });
    await bar.getByRole('button', { name: 'Whole protein' }).click();
    await page.getByRole('button', { name: 'Search', exact: true }).first().click();
  }
  // 6Y3C (COX-1) holds only citrate (FLC): no binding site, hint with the two good examples, Dock opens with a guessed box.
  await loadEntry(page, '6Y3C');
  await expect(bar.getByRole('button', { name: /Binding site/ })).toBeDisabled();
  await expect(page.locator('.prot-hint')).toContainText('Only buffer/additive molecules');
  await expect(page.locator('.prot-hint').getByRole('button', { name: '1EQG' })).toBeVisible();
  await page.screenshot({ path: out('6Y3C-hint') });
  await bar.getByRole('button', { name: 'Dock' }).click();
  await expect(page.locator('.dock-panel')).toContainText('Box position is a guess: no drug bound in this entry', { timeout: 90_000 });
  await page.screenshot({ path: out('6Y3C-dock') });
});
