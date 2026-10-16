import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// M6: walk the 4 tutorial steps in English, screenshotting each in English and Arabic → shots/m6/.
function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = path.join('shots', 'm6');
  fs.mkdirSync(dir, { recursive: true });
  return page.screenshot({ path: path.join(dir, `${testInfo.project.name}-${name}.png`) });
}

async function both(page: Page, testInfo: TestInfo, n: string) {
  await page.waitForTimeout(250);
  await shot(page, testInfo, `${n}-en`);
  await page.getByRole('button', { name: 'العربية' }).click();
  await page.waitForTimeout(250);
  await shot(page, testInfo, `${n}-ar`);
  await page.getByRole('button', { name: 'English' }).click();
}

test('tutorial walk', async ({ page }, testInfo) => {
  await page.addInitScript(() => { try { localStorage.clear(); } catch { /* ignore */ } });
  await page.goto('/');
  const tut = page.locator('.tutorial');
  const progress = page.locator('.tutorial-progress');
  await expect(tut).toBeVisible();
  await expect(progress).toContainText('Step 1 of 4');
  await both(page, testInfo, '1-bond');

  const box = (await page.locator('svg[data-canvas]').first().boundingBox())!;
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.move(cx, cy);
  await page.mouse.down();
  await page.mouse.move(cx + 40, cy, { steps: 5 });
  await page.mouse.up();
  await expect(progress).toContainText('Step 2 of 4');
  await both(page, testInfo, '2-ring');

  await page.getByRole('button', { name: 'Benzene' }).first().click();
  await page.mouse.click(cx, cy - 120);
  await expect(progress).toContainText('Step 3 of 4');
  await page.waitForTimeout(600); // RDKit analysis
  await both(page, testInfo, '3-properties');

  await expect(progress).toContainText('Step 4 of 4', { timeout: 6000 });
  await both(page, testInfo, '4-3d');

  await page.getByRole('button', { name: '3D Optimization' }).first().click();
  await expect(tut.locator('.tutorial-title')).toHaveText('You are all set');
  await both(page, testInfo, '5-end');
  await page.getByRole('button', { name: 'Finish' }).click();
  await expect(tut).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('kimya.tutorial'))).toBe('done');
});
