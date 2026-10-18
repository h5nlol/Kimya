import { expect, test, type Page } from '@playwright/test';

// P5 docking, driven through the real DockPanel on the /dock-dev testbench (bundled 1HSG + indinavir).
// The full redock gate (also against mmCIF from RCSB) is scripts/dock-gate.mjs; this spec keeps it in CI-style runs.

const ready = async (page: Page, query = '') => {
  await page.goto(`/dock-dev${query}`);
  await page.waitForFunction(() => window.__dock?.ready, null, { timeout: 60_000 });
};
const engineWorkers = (page: Page) => page.workers().filter((w) => /dock\.worker|vina\.worker/.test(w.url())).length;

test.describe('Docking (P5)', () => {
  test('page is cross-origin isolated (COOP/COEP) and the panel is usable', async ({ page }, info) => {
    await ready(page);
    expect(await page.evaluate(() => crossOriginIsolated)).toBe(true);
    const start = page.getByRole('button', { name: 'Start docking' });
    await expect(start).toBeEnabled();
    const phone = info.project.name.startsWith('phone');
    if (phone) {
      await expect(page.getByText('Docking on a phone can take minutes and use a lot of battery.')).toBeVisible();
      await expect(page.getByRole('button', { name: 'Quick', exact: true })).toHaveAttribute('aria-pressed', 'true');
      for (const b of [start, page.getByRole('button', { name: 'Quick', exact: true }), page.getByRole('button', { name: 'Standard', exact: true }), page.getByRole('button', { name: /Binding box/ })]) {
        expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      }
    } else {
      await expect(page.getByRole('button', { name: 'Standard', exact: true })).toHaveAttribute('aria-pressed', 'true');
    }
    // box derived from the MK1 co-crystal ligand: bounding box + 4.5 Å per side, clamped 16-26 Å
    expect(await page.evaluate(() => window.__dock!.box)).toEqual({ center: [11.634, 22.47, 5.859], size: [23.9, 19.2, 17.6] });
    expect(engineWorkers(page)).toBe(0); // nothing runs (or loads) until the user starts docking
  });

  test('Seed field (Binding box section) defaults to 42 so docking is reproducible', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: /Binding box/ }).click();
    await expect(page.getByLabel('Seed')).toHaveValue('42');
  });

  test('Cancel stops the engine and its threads; the UI stays responsive', async ({ page }) => {
    await ready(page);
    await page.getByRole('button', { name: 'Standard', exact: true }).click();
    await page.getByRole('button', { name: 'Start docking' }).click();
    const bar = page.getByRole('progressbar', { name: 'Docking progress' });
    await expect(bar).toBeVisible();
    await expect.poll(() => engineWorkers(page), { timeout: 30_000 }).toBeGreaterThan(1); // dock worker + engine pthreads
    // the main thread still answers while Vina runs
    expect(await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => r(true))))).toBe(true);
    await page.getByRole('button', { name: 'Cancel' }).click();
    await expect(page.getByRole('button', { name: 'Start docking' })).toBeVisible();
    await expect.poll(() => engineWorkers(page), { timeout: 10_000 }).toBe(0);
    await expect(page.locator('.dock-alert-error')).toHaveCount(0);
  });

  test('redock indinavir into 1HSG: top pose within 2.5 Å of the crystal pose', async ({ page }, info) => {
    test.skip(info.project.name.startsWith('phone'), 'Standard-profile gate runs on desktop; phones use Quick');
    test.setTimeout(300_000);
    await ready(page, '?seed=1');
    await page.getByRole('button', { name: 'Start docking' }).click();
    await expect(page.getByRole('progressbar', { name: 'Docking progress' })).toBeVisible();
    await expect(page.locator('.dock-results')).toBeVisible({ timeout: 240_000 });
    const res = await page.evaluate(() => window.__dock!.result!);
    expect(res.poses).toHaveLength(9);
    expect(res.poses[0].rmsdToCrystal).toBeLessThanOrEqual(2.5);
    expect(res.poses[0].affinityKcalMol).toBeLessThan(-9);
    console.log(`[redock gate] RMSD ${res.poses[0].rmsdToCrystal} A, ${res.poses[0].affinityKcalMol} kcal/mol, ${(res.durationMs / 1000).toFixed(1)} s on ${res.threads} threads`);
    await expect(page.getByText('Vina score: an estimate, not a measured binding constant.')).toBeVisible();
    expect(res.hBonds.length).toBeGreaterThan(0);

    // entry illustration: labelled, never autoplays, ends exactly on the pose
    const label = page.getByText('Illustration, not a simulation of how the drug binds');
    await expect(label).toBeVisible();
    expect(await page.evaluate(() => window.__dock!.shown)).toBe(0);
    await page.getByRole('button', { name: 'Show entry (illustration)' }).click();
    await expect.poll(() => page.evaluate(() => window.__dock!.shown)).toBeGreaterThan(5);
    await expect(label).toBeVisible();
  });
});
