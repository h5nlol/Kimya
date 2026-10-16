import { test, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

// P4 / Phase 3 Q2: Protein tab (real network: RCSB search + Data API + Mol* + Info Card + Draw in 2D).
// Screenshots saved to shots/q2/.
test.setTimeout(180_000);

const shot = (t: TestInfo, name: string) => `shots/q2/${t.project.name}-${name}.png`;
const phoneProject = (t: TestInfo) => t.project.name.startsWith('phone');

async function openProtein(page: Page) {
  await page.goto('/');
  await page.waitForTimeout(2000);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
  await page.getByRole('button', { name: '3D Optimization' }).first().click();
  await page.getByRole('tab', { name: 'Protein' }).click();
}

test('protein Q2: load 4LHF, non-grey cartoon hue variance, sequence panel visible', async ({ page }, testInfo) => {
  const phone = phoneProject(testInfo);
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[console ${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack?.slice(0, 900)}`));

  await openProtein(page);
  const box = page.getByLabel('Search the PDB');
  await box.fill('4LHF');
  await box.press('Enter');

  const row = page.locator('.prot-row', { hasText: '4LHF' }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await row.click();

  await expect(page.locator('.protein-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.prot-cur')).toContainText('4LHF', { timeout: 60_000 });
  await page.waitForTimeout(4000);

  // 1. Verify sequence panel is visible (contains 4LHF sequence letters)
  const seqPanel = page.locator('.msp-sequence, .msp-sequence-wrapper, .msp-layout-region-top').first();
  await expect(seqPanel).toBeVisible({ timeout: 20_000 });
  await page.screenshot({ path: shot(testInfo, '4lhf-sequence') });

  // 2. Sample canvas pixels and assert the cartoon is NOT grey (hue variance / channel spread)
  const pixelStats = await page.evaluate(() => {
    const canvas = document.querySelector('.protein-canvas') as HTMLCanvasElement;
    if (!canvas) throw new Error('Protein canvas not found');
    const off = document.createElement('canvas');
    off.width = canvas.width;
    off.height = canvas.height;
    const ctx = off.getContext('2d');
    if (!ctx) throw new Error('Could not get 2d canvas context');
    ctx.drawImage(canvas, 0, 0);
    const data = ctx.getImageData(0, 0, off.width, off.height).data;

    let nonBgCount = 0;
    let coloredPixels = 0;
    let totalSpread = 0;

    for (let i = 0; i < data.length; i += 16) {
      const r = data[i], g = data[i + 1], b = data[i + 2], a = data[i + 3];
      if (a < 50) continue;
      // Skip background pixels (near white or near black)
      if ((r > 240 && g > 240 && b > 240) || (r < 25 && g < 25 && b < 25)) continue;
      nonBgCount++;
      const max = Math.max(r, g, b);
      const min = Math.min(r, g, b);
      const spread = max - min; // Grey has spread ~ 0; teal / qualitative palette has high spread
      if (spread >= 20) {
        coloredPixels++;
        totalSpread += spread;
      }
    }

    return {
      nonBgCount,
      coloredPixels,
      avgSpread: coloredPixels > 0 ? totalSpread / coloredPixels : 0,
    };
  });

  console.log(`[${testInfo.project.name}] 4LHF pixel stats:`, pixelStats);
  expect(pixelStats.coloredPixels).toBeGreaterThan(50);
  expect(pixelStats.avgSpread).toBeGreaterThan(25);

  // 3. Verify maximized on desktop by default
  if (!phone) {
    await expect(page.locator('.pane3d')).toHaveClass(/maximized/);
  }

  await page.screenshot({ path: shot(testInfo, '4lhf-cartoon') });
});

test('protein Q2: load 1HSG, info card, ligand click, Draw in 2D inserts molecule, binding site', async ({ page }, testInfo) => {
  const phone = phoneProject(testInfo);
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[console ${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack?.slice(0, 900)}`));

  await openProtein(page);
  const box = page.getByLabel('Search the PDB');
  await box.fill('1HSG');
  await box.press('Enter');

  const row = page.locator('.prot-row', { hasText: '1HSG' }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator('.prot-tag', { hasText: 'MK1' })).toBeVisible();
  await row.click();

  await expect(page.locator('.protein-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.prot-cur')).toContainText('1HSG', { timeout: 60_000 });
  await page.waitForTimeout(4000);

  // 1. Verify Info Card is visible with facts and ligands
  const infoCard = page.locator('.prot-info-card');
  await expect(infoCard).toBeVisible({ timeout: 15_000 });
  await expect(infoCard).toContainText('1HSG');
  await expect(infoCard).toContainText('MK1');
  await page.screenshot({ path: shot(testInfo, '1hsg-info-card') });

  // 2. Click ligand (Focus in 3D) -> its ID appears in Mol*'s info line
  const focusBtn = infoCard.getByRole('button', { name: /Focus in 3D/i }).first();
  await expect(focusBtn).toBeVisible();
  await focusBtn.click();
  await page.waitForTimeout(1500);

  const infoLine = page.locator('.msp-highlight-info');
  await expect(infoLine).toBeVisible({ timeout: 10_000 });
  await expect(infoLine).toContainText('MK1');
  await page.screenshot({ path: shot(testInfo, '1hsg-ligand-info-line') });

  // 3. Click "Draw in 2D" -> fetches SMILES and inserts molecule into 2D canvas
  const drawBtn = infoCard.getByRole('button', { name: /Draw in 2D/i }).first();
  await expect(drawBtn).toBeVisible();
  await drawBtn.click();
  await page.waitForTimeout(2500);

  // Verify molecule was inserted: status bar / bottom sheet now shows molecule formula or atom count
  await expect(page.locator('.statusbar, .sheet-line')).toContainText(/atom|C36H47N5O4|MK1/i, { timeout: 20_000 });
  await page.screenshot({ path: shot(testInfo, '1hsg-draw-2d') });

  // 4. Test 5 Å binding site toggle
  const siteBtn = page.locator('.prot-bar').getByRole('button', { name: /Binding site/ });
  await expect(siteBtn).toBeEnabled({ timeout: 30_000 });
  await siteBtn.click();
  await expect(page.locator('.prot-cur')).toContainText('residues within 5', { timeout: 30_000 });
  await page.waitForTimeout(2500);
  const residues = (await page.locator('.prot-cur').getAttribute('data-site')) ?? '';
  console.log(`[${testInfo.project.name}] site residues: ${residues}`);
  expect(residues).toContain('ASP 25');
  await page.screenshot({ path: shot(testInfo, '1hsg-site') });

  // 5. Test labels toggle
  await page.locator('.prot-bar').getByRole('button', { name: 'Labels' }).click();
  await page.waitForTimeout(500);
  await page.locator('.prot-bar').getByRole('button', { name: 'Labels' }).click();

  // 6. Test Surface toggle
  await page.locator('.prot-bar').getByRole('button', { name: 'Surface' }).click();
  await page.waitForTimeout(2500);
  await page.screenshot({ path: shot(testInfo, '1hsg-surface') });

  // 7. Whole protein camera reset
  await page.locator('.prot-bar').getByRole('button', { name: 'Whole protein' }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot(testInfo, '1hsg-whole') });
});
