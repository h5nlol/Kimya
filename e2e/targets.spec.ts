import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// P3: Targets tab. Pastes a SMILES, runs the in-browser ONNX model, prints what it says (nothing is tuned to pass).
// Set TARGETS_URL to run against `vite preview` (production build) instead of the dev server.
const BASE = process.env.TARGETS_URL ?? '/';
const DRUGS = {
  imatinib: 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1',
  aspirin: 'CC(=O)Oc1ccccc1C(=O)O',
};

async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

for (const [name, smiles] of Object.entries(DRUGS)) {
  test(`targets: ${name}`, async ({ page }, testInfo) => {
    test.setTimeout(180_000); // the ChEMBL step may now take up to ~60 s before the error text shows
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await page.goto(BASE);
    await page.waitForTimeout(2500); // RDKit
    await pasteText(page, smiles);
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    const phone = testInfo.project.name.startsWith('phone');
    if (phone) { await page.getByText('g/mol').first().click(); await page.waitForTimeout(400); }
    await page.getByRole('tab', { name: 'Targets' }).click();
    await expect(page.getByText('Prediction, not fact.')).toBeVisible();

    // Known targets of similar compounds (ChEMBL, real network).
    await page.getByRole('button', { name: 'Find known targets of similar compounds' }).click();
    // Passes with the results heading, or with the readable error when ChEMBL is down (it is flaky: HTTP 500).
    const heading = page.getByRole('heading', { name: 'Known targets of similar compounds' });
    // "Could not reach ChEMBL" is the readable message the browser gets when a ChEMBL error response has no CORS headers.
    const failure = page.getByText(/isn't responding|took too long|Could not reach ChEMBL/);
    await expect(heading.or(failure).first()).toBeVisible({ timeout: 60_000 });
    if (await heading.isVisible()) {
      const simHrefs = await page.locator('.targets-sim .target-list .target-row a').evaluateAll((els) => els.map((a) => (a as HTMLAnchorElement).href));
      for (const h of simHrefs) expect(h).toMatch(/^https:\/\/www\.ebi\.ac\.uk\/chembl\/explore\/target\/CHEMBL\d+$/);
    } else {
      console.log(`${name}: ChEMBL similarity step ended with: ${await failure.first().textContent()}`);
    }

    // Experimental model guesses: expand the <details> before predicting.
    await page.getByText('Experimental: model-based guesses').click();
    await expect(page.locator('details.targets-model')).toHaveJSProperty('open', true);
    await page.getByRole('button', { name: 'Predict targets' }).click();
    const rows = page.locator('details.targets-model .target-list .target-row');
    await expect(rows).toHaveCount(10, { timeout: 90_000 });
    const scores = await rows.locator('.conf-n').allTextContents();
    expect(scores).toHaveLength(10);
    for (const s of scores) expect(s).toMatch(/^[+−]\d+\.\d σ$/);
    const top = await rows.evaluateAll((els) => els.map((e) => `${e.querySelector('.target-name')?.textContent} (${e.querySelector('.target-org')?.textContent}) ${e.querySelector('.conf-n')?.textContent}`));
    const hrefs = await rows.locator('a').evaluateAll((els) => els.map((a) => (a as HTMLAnchorElement).href));
    console.log(`${name} top 10:\n  ${top.join('\n  ')}\n  ABL1 (CHEMBL1862) in top 10: ${hrefs.some((h) => h.endsWith('/CHEMBL1862'))}`);
    expect(hrefs[0]).toMatch(/^https:\/\/www\.ebi\.ac\.uk\/chembl\/explore\/target\/CHEMBL\d+$/);
    await page.screenshot({ path: `shots/p3/${name}-${testInfo.project.name}.png` });
    // A failing ChEMBL call (5xx, or a 5xx without CORS headers, which the browser reports as a blocked request) is logged as a console error; the panel shows it instead.
    expect(errors.filter((e) => !/favicon|Failed to load resource: (the server responded with a status of 5\d\d|net::ERR_FAILED)|Access to fetch at 'https:\/\/www\.ebi\.ac\.uk\/chembl\/.*blocked by CORS/.test(e))).toEqual([]);
  });
}
