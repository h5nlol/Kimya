// Screenshots of the Smell tab for review -> shots/v11/{project}-{name}.png (vanillin, ibuprofen, locked, error). Mocked server.
import fs from 'node:fs';
import path from 'node:path';
import { test, expect, type Page, type TestInfo } from '@playwright/test';
import { MOCK_URL, mockServer, useServer } from './serverMock';
import { IBU, VANILLIN, openSmell } from './smellHelpers';

const isPhone = (t: TestInfo) => t.project.name.startsWith('phone');
async function shot(page: Page, info: TestInfo, name: string) {
  const dir = path.join('shots', 'v11');
  fs.mkdirSync(dir, { recursive: true });
  await page.waitForTimeout(300);
  await page.screenshot({ path: path.join(dir, `${info.project.name}-${name}.png`) });
}

test.describe('Smell shots', () => {
  test.setTimeout(120_000);
  for (const [name, smiles] of [['vanillin', VANILLIN], ['ibuprofen', IBU]] as const) {
    test(`${name} result`, async ({ page }, info) => {
      await useServer(page, MOCK_URL);
      await mockServer(page);
      await openSmell(page, isPhone(info), smiles);
      await page.getByRole('button', { name: 'Predict smell' }).click();
      await expect(page.getByTestId('smell-result')).toBeVisible({ timeout: 20_000 });
      await shot(page, info, name);
      if (name === 'vanillin') {
        await page.getByRole('button', { name: /Show all/ }).click();
        await shot(page, info, 'vanillin-all');
      }
    });
  }
  test('two structures: locked', async ({ page }, info) => {
    await useServer(page, MOCK_URL);
    await mockServer(page);
    await openSmell(page, isPhone(info), 'c1ccccc1.C1CCCCC1');
    await expect(page.locator('#ppanel-smell').getByText('Select a structure to analyze.')).toBeVisible();
    await shot(page, info, 'locked');
  });
  test('error with Retry', async ({ page }, info) => {
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    mock.failSmell(1);
    await openSmell(page, isPhone(info), VANILLIN);
    await expect(page.getByRole('button', { name: 'Predict smell' })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Predict smell' }).click();
    await expect(page.getByRole('alert').filter({ hasText: 'HTTP 422' })).toBeVisible({ timeout: 20_000 });
    await shot(page, info, 'error');
  });
  test('offline (no server)', async ({ page }, info) => {
    await useServer(page, '');
    await mockServer(page);
    await openSmell(page, isPhone(info), VANILLIN);
    await shot(page, info, 'offline');
  });
});
