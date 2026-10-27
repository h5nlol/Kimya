// V1.1 Smell tab: POST /smell through the (mocked) analysis server, top-5 bars, Show all, caveat + credit, errors with Retry,
// offline state, and the single-molecule lock. Mock server + fixtures: e2e/serverMock.ts, e2e/fixtures/server/smell-*.json.
import { expect, test, type TestInfo } from '@playwright/test';
import { MOCK_URL, mockServer, useServer } from './serverMock';
import { IBU, VANILLIN, openSmell } from './smellHelpers';

const isPhone = (t: TestInfo) => t.project.name.startsWith('phone');

test.describe('Smell tab', () => {
  test('vanillin: top 5 bars (vanilla among them, accent on the first only), Show all (138), caveat and credit', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    await openSmell(page, isPhone(info), VANILLIN);
    const btn = page.getByRole('button', { name: 'Predict smell' });
    await expect(btn).toBeEnabled({ timeout: 20_000 });
    if (isPhone(info)) expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await btn.click();

    const res = page.getByTestId('smell-result');
    await expect(res).toBeVisible({ timeout: 20_000 });
    const rows = res.locator('.sm-bars li');
    await expect(rows).toHaveCount(5);
    await expect(rows.filter({ hasText: 'vanilla' })).toHaveCount(1);
    await expect(rows.first()).toHaveClass(/top/);
    await expect(res.locator('.sm-bars li.top')).toHaveCount(1);
    await expect(rows.first().locator('.sm-pct')).toHaveText(/^\d+%$/);
    await expect(page.getByTestId('smell-recorded')).toContainText('Recorded in Good Scents / Leffingwell: chocolate, creamy, sweet, vanilla');
    await expect(res).toContainText('Descriptors come from perfumery databases');
    await expect(res).toContainText('Predicted. Trained on fragrance molecules, may be inaccurate for drugs.');
    await expect(page.getByTestId('smell-panel')).toContainText('Model: OpenPOM (Lee et al., Science 2023; MIT). Data: Leffingwell (CC BY-NC) and The Good Scents Company.');
    expect(mock.requests.find((r) => r.path === '/smell')?.body).toEqual({ smiles: 'COc1cc(C=O)ccc1O' });

    const more = res.getByRole('button', { name: 'Show all (138)' });
    await more.scrollIntoViewIfNeeded();
    if (isPhone(info)) expect((await more.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await more.click();
    await expect(rows).toHaveCount(138);
    await expect(res.locator('.sm-bars li.top')).toHaveCount(1); // still only the first word is accented
    await res.getByRole('button', { name: 'Show top 5' }).click();
    await expect(rows).toHaveCount(5);
  });

  test('ibuprofen: the same panel with the drug caveat', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    await mockServer(page);
    await openSmell(page, isPhone(info), IBU);
    await page.getByRole('button', { name: 'Predict smell' }).click();
    const res = page.getByTestId('smell-result');
    await expect(res).toContainText('may be inaccurate for drugs', { timeout: 20_000 });
    await expect(res.locator('.sm-bars li')).toHaveCount(5);
  });

  test('a server error is shown with Retry, and Retry works', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    mock.failSmell(1);
    await openSmell(page, isPhone(info), VANILLIN);
    await expect(page.getByRole('button', { name: 'Predict smell' })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Predict smell' }).click();
    const err = page.getByRole('alert').filter({ hasText: 'HTTP 422' });
    await expect(err).toBeVisible({ timeout: 20_000 });
    await expect(err).not.toContainText('kimya.test');
    const retry = err.getByRole('button', { name: 'Retry' });
    if (isPhone(info)) expect((await retry.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await retry.click();
    await expect(page.getByTestId('smell-result')).toBeVisible({ timeout: 20_000 });
    await expect(err).toHaveCount(0);
  });

  test('a waking server (503) shows the waking note, retries by itself and then answers; no error', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    mock.wakeSmell(2);
    await openSmell(page, isPhone(info), VANILLIN);
    await expect(page.getByRole('button', { name: 'Predict smell' })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Predict smell' }).click();
    await expect(page.getByTestId('smell-panel')).toContainText('Waking the server', { timeout: 10_000 });
    await expect(page.getByTestId('smell-result')).toBeVisible({ timeout: 30_000 });
    await expect(page.getByRole('alert')).toHaveCount(0);
    expect(mock.requests.filter((r) => r.path === '/smell')).toHaveLength(3);
  });

  test('server down: clear message with Retry', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    await page.addInitScript(() => { (window as unknown as { __KIMYA_WAKE_MS__: number }).__KIMYA_WAKE_MS__ = 4000; }); // wake budget 3.5 min -> 4 s
    const mock = await mockServer(page, { down: true });
    await openSmell(page, isPhone(info), VANILLIN);
    const down = page.locator('.smell .adme-srvstate .props-error');
    await expect(down).toContainText('not reachable', { timeout: 60_000 });
    mock.setDown(false);
    await down.getByRole('button', { name: 'Retry' }).click();
    await expect(down).toHaveCount(0, { timeout: 20_000 });
    await page.getByRole('button', { name: 'Predict smell' }).click();
    await expect(page.getByTestId('smell-result')).toBeVisible({ timeout: 20_000 });
  });

  test('offline (no server URL): says so, no button, no requests', async ({ page }, info) => {
    await useServer(page, '');
    const mock = await mockServer(page);
    await openSmell(page, isPhone(info), VANILLIN);
    await expect(page.getByTestId('smell-panel')).toContainText('Smell prediction runs on the Kimya analysis server');
    await expect(page.getByRole('button', { name: 'Predict smell' })).toHaveCount(0);
    expect(mock.requests).toHaveLength(0);
  });

  test('two structures drawn and none selected: the Smell tab is locked', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    await mockServer(page);
    await openSmell(page, isPhone(info), 'c1ccccc1.C1CCCCC1');
    await expect(page.locator('#ppanel-smell').getByText('Select a structure to analyze.')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Predict smell' })).toBeHidden();
  });
});
