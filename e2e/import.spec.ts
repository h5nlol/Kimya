// Q5 Import Structure (SMILES / InChI / name / CID). Uses the real PubChem for names. Runs on all 4 projects.
import { expect, test, type Page, type TestInfo } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* blocked */ }
    indexedDB.deleteDatabase('kimya-net');
  });
  await page.goto('/');
  await expect(page.locator('svg[data-canvas]')).toBeVisible();
});

const isPhone = (t: TestInfo) => t.project.name.startsWith('phone');

async function openImport(page: Page, phone: boolean) {
  if (phone) {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.getByRole('dialog', { name: 'Menu' }).getByRole('button', { name: 'File' }).click();
  } else {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  }
  await page.getByRole('menuitem', { name: 'Import Structure…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Import Structure' });
  await expect(dlg).toBeVisible();
  return dlg;
}

const summary = (page: Page) => page.locator('.statusbar, .sheet-line');

test('import ibuprofen by name', async ({ page }, testInfo) => {
  const dlg = await openImport(page, isPhone(testInfo));
  await dlg.getByRole('textbox').fill('ibuprofen');
  const row = dlg.locator('.imp-row');
  await expect(row).toHaveCount(1);
  await expect(row.locator('.imp-type')).toHaveText('Name');
  await expect(row).toHaveAttribute('data-state', 'ok', { timeout: 30_000 });
  await expect(row.locator('.imp-status')).toContainText(/Ibuprofen.*CID 3672/);
  if (isPhone(testInfo)) {
    for (const el of [dlg.getByRole('textbox'), dlg.getByRole('button', { name: 'Insert' })]) expect((await el.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: `test-results/import-dialog-${testInfo.project.name}.png` });
  await dlg.getByRole('button', { name: 'Insert' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(summary(page)).toContainText(/C13 ?H18 ?O2/, { timeout: 20_000 });
});

test('several lines: SMILES + name + bad lines, side by side, fitted', async ({ page }, testInfo) => {
  const dlg = await openImport(page, isPhone(testInfo));
  await dlg.getByRole('textbox').fill('ibuprofen\nCC(=O)Oc1ccccc1C(=O)O\nC1CC\nzzzqqqnotachemical');
  const rows = dlg.locator('.imp-row');
  await expect(rows).toHaveCount(4);
  await expect(rows.nth(0)).toHaveAttribute('data-state', 'ok', { timeout: 30_000 });
  await expect(rows.nth(1).locator('.imp-type')).toHaveText('SMILES');
  await expect(rows.nth(1)).toHaveAttribute('data-state', 'ok');
  await expect(rows.nth(2)).toHaveAttribute('data-state', 'error');
  await expect(rows.nth(2).locator('.imp-status')).toContainText(/SMILES Parse Error/);
  await expect(rows.nth(3)).toHaveAttribute('data-state', 'error', { timeout: 30_000 });
  await expect(rows.nth(3).locator('.imp-status')).toContainText('Not found');
  await page.screenshot({ path: `test-results/import-multi-${testInfo.project.name}.png` });
  await dlg.getByRole('button', { name: 'Insert 2' }).click();
  await expect(dlg).toHaveCount(0);
  await expect(summary(page)).toContainText(/C13 ?H18 ?O2.*C9 ?H8 ?O4/, { timeout: 20_000 });
  // fitted: everything drawn lies inside the canvas, and the two structures sit next to each other (wider than tall)
  const box = await page.evaluate(() => {
    const svg = document.querySelector('svg[data-canvas]')!;
    const r = svg.getBoundingClientRect();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    svg.querySelectorAll('g[transform] line, g[transform] path, g[transform] text').forEach((el) => {
      const b = (el as SVGGraphicsElement).getBoundingClientRect();
      if (!b.width && !b.height) return;
      x0 = Math.min(x0, b.left - r.left); y0 = Math.min(y0, b.top - r.top); x1 = Math.max(x1, b.right - r.left); y1 = Math.max(y1, b.bottom - r.top);
    });
    return { x0, y0, x1, y1, cw: r.width, ch: r.height };
  });
  expect(box.x0).toBeGreaterThanOrEqual(0); expect(box.y0).toBeGreaterThanOrEqual(0);
  expect(box.x1).toBeLessThanOrEqual(box.cw); expect(box.y1).toBeLessThanOrEqual(box.ch);
  expect(box.x1 - box.x0).toBeGreaterThan((box.y1 - box.y0) * 1.3);
  await page.screenshot({ path: `test-results/import-result-${testInfo.project.name}.png` });
});

test('Ctrl+Shift+I opens the dialog', async ({ page }, testInfo) => {
  test.skip(isPhone(testInfo), 'keyboard shortcut');
  await page.locator('svg[data-canvas]').hover();
  await page.keyboard.press('Control+Shift+I');
  await expect(page.getByRole('dialog', { name: 'Import Structure' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog', { name: 'Import Structure' })).toHaveCount(0);
});
