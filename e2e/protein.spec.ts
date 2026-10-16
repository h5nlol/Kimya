import { test, expect } from '@playwright/test';
import type { Page, TestInfo } from '@playwright/test';

// P4: Protein tab (real network: RCSB search + data API + Mol*). Screenshots → shots/p4r2/.
test.setTimeout(180_000);

const shot = (t: TestInfo, name: string) => `shots/p4r2/${t.project.name}-${name}.png`;
const phoneProject = (t: TestInfo) => t.project.name.startsWith('phone');

async function openProtein(page: Page) {
  await page.goto('/');
  await page.waitForTimeout(2000);
  const skip = page.getByRole('button', { name: 'Skip' });
  if (await skip.isVisible()) await skip.click();
  await page.getByRole('button', { name: '3D Optimization' }).first().click();
  await page.getByRole('tab', { name: 'Protein' }).click();
}

test('protein: search, load 1HSG, binding site', async ({ page }, testInfo) => {
  const phone = phoneProject(testInfo);
  page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(`[console ${m.type()}] ${m.text().slice(0, 300)}`); });
  page.on('pageerror', (e) => console.log(`[pageerror] ${e.stack?.slice(0, 900)}`));
  await openProtein(page);
  const box = page.getByLabel('Search the PDB');
  await box.fill('HIV-1 protease');
  await page.waitForTimeout(500);
  expect(await page.locator('.prot-row').count()).toBe(0); // no search-as-you-type
  await box.press('Enter');
  await expect(page.locator('.prot-row').first()).toBeVisible({ timeout: 30_000 });
  expect(await page.locator('.prot-row').count()).toBe(10);
  await page.screenshot({ path: shot(testInfo, '1-results') });

  await box.fill('1HSG');
  await box.press('Enter');
  const row = page.locator('.prot-row', { hasText: '1HSG' }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  await expect(row.locator('.prot-tag', { hasText: 'MK1' })).toBeVisible();
  await row.click();
  await expect(page.locator('.protein-canvas')).toBeVisible({ timeout: 60_000 });
  await expect(page.locator('.prot-cur')).toContainText('1HSG', { timeout: 60_000 });
  await page.waitForTimeout(4000);
  if (!phone) await expect(page.locator('.prot-list')).toHaveCount(0); // list collapses after Load
  await page.screenshot({ path: shot(testInfo, '2-cartoon') });

  const siteBtn = page.getByRole('button', { name: /Binding site/ });
  await expect(siteBtn).toBeEnabled({ timeout: 30_000 });
  await siteBtn.click();
  await expect(page.locator('.prot-cur')).toContainText('residues within 5', { timeout: 30_000 });
  await page.waitForTimeout(3000);
  const residues = (await page.locator('.prot-cur').getAttribute('data-site')) ?? '';
  console.log(`[${testInfo.project.name}] site residues: ${residues}`);
  expect(residues).toContain('ASP 25');
  await page.screenshot({ path: shot(testInfo, '3-site') });
  await page.locator('.prot-stage').screenshot({ path: shot(testInfo, '3c-site-stage') });
  if (!phone) { await page.getByRole('button', { name: 'Search', exact: true }).click(); await page.waitForTimeout(800); await page.screenshot({ path: shot(testInfo, '3b-site-wide') }); }

  await page.getByRole('button', { name: 'Labels' }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: shot(testInfo, '3d-site-nolabels') });
  await page.getByRole('button', { name: 'Labels' }).click();
  await page.getByRole('button', { name: 'Surface' }).click();
  await page.waitForTimeout(3000);
  await page.screenshot({ path: shot(testInfo, '4-surface') });
  await page.getByRole('button', { name: 'Whole protein' }).click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: shot(testInfo, '5-whole') });
});
