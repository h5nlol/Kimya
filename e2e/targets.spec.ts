import { expect, test } from '@playwright/test';
import type { Page } from '@playwright/test';

// P6: Targets tab. Two kinds of test:
//  - "mocked": ChEMBL / PubChem answered by canned JSON, so it is fast and checks the UI and the button (regression: the button once looked dead).
//  - "live": the real services (ibuprofen, imatinib); prints what comes back, passes with results or with the readable error when ChEMBL is down.
// Set TARGETS_URL to run against `vite preview` instead of the dev server. Screenshots → shots/p6/.
const BASE = process.env.TARGETS_URL ?? '/';
const IBUPROFEN = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
const IMATINIB = 'Cc1ccc(NC(=O)c2ccc(CN3CCN(C)CC3)cc2)cc1Nc1nccc(-c2cccnc2)n1';

async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

async function openTargets(page: Page, phone: boolean, smiles: string) {
  await page.goto(BASE);
  await page.waitForTimeout(2500); // RDKit
  await pasteText(page, smiles);
  await page.waitForTimeout(800);
  await page.keyboard.press('Escape');
  if (phone) { await page.getByText('g/mol').first().click(); await page.waitForTimeout(400); }
  await page.getByRole('tab', { name: 'Targets' }).click();
  await expect(page.getByText('Prediction from similar known actives (ChEMBL), not fact.')).toBeVisible();
}

const CORS = { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'application/json' };
const mol = (id: string, parent = id) => ({ molecule_chembl_id: id, molecule_hierarchy: { parent_chembl_id: parent } });
const tgt = (id: string, name: string, org: string, acc: string, gene: string) => ({
  target_chembl_id: id, pref_name: name, organism: org,
  target_components: [{ accession: acc, target_component_synonyms: [{ component_synonym: gene, syn_type: 'GENE_SYMBOL' }] }],
});
const act = (m: string, t: string, p: string, org = 'Homo sapiens') => ({ molecule_chembl_id: m, target_chembl_id: t, target_organism: org, pchembl_value: p });

/** Canned answers, matched on the URL. `similarityDelayMs` keeps the run in progress long enough to see the progress line and Cancel. */
async function mockServices(page: Page, hits: string[], similarityDelayMs = 0) {
  await page.route(/ebi\.ac\.uk\/chembl|pubchem\.ncbi/, async (route) => {
    const url = decodeURIComponent(route.request().url());
    hits.push(url);
    const ok = (body: unknown) => route.fulfill({ status: 200, headers: CORS, body: JSON.stringify(body) });
    if (/startswith=/.test(url)) return ok({ molecules: [mol('CHEMBL521')] });
    if (/\/similarity\//.test(url)) {
      if (similarityDelayMs) await new Promise((r) => setTimeout(r, similarityDelayMs));
      return ok({ molecules: [{ ...mol('CHEMBL521'), similarity: '100' }, { ...mol('CHEMBL371421'), similarity: '78.5' }] });
    }
    if (/activity\.json/.test(url)) {
      return ok({ page_meta: { next: null }, activities: [
        act('CHEMBL521', 'CHEMBL230', '6.6'), act('CHEMBL521', 'CHEMBL221', '6.2'), act('CHEMBL371421', 'CHEMBL4730', '7.1'),
        act('CHEMBL371421', 'CHEMBL230', '6.4'), act('CHEMBL371421', 'CHEMBL2095180', '6.9', 'Rattus norvegicus'), act('CHEMBL371421', 'CHEMBL3', '8', 'Homo sapiens'),
      ] });
    }
    if (/target\.json/.test(url)) {
      return ok({ targets: [
        tgt('CHEMBL230', 'Prostaglandin G/H synthase 2', 'Homo sapiens', 'P35354', 'PTGS2'),
        tgt('CHEMBL221', 'Prostaglandin G/H synthase 1', 'Homo sapiens', 'P23219', 'PTGS1'),
        tgt('CHEMBL4730', 'Peroxisome proliferator-activated receptor gamma', 'Homo sapiens', 'P37231', 'PPARG'),
        tgt('CHEMBL2095180', 'Prostaglandin G/H synthase 2', 'Rattus norvegicus', 'Q05769', 'Ptgs2'),
      ] }); // CHEMBL3 is not a single protein: left out
    }
    if (/target_component\.json/.test(url)) {
      return ok({ target_components: [
        { accession: 'P35354', protein_classifications: [{ protein_classification_id: 10 }] },
        { accession: 'P23219', protein_classifications: [{ protein_classification_id: 10 }] },
        { accession: 'P37231', protein_classifications: [{ protein_classification_id: 1033 }] },
        { accession: 'Q05769', protein_classifications: [{ protein_classification_id: 10 }] },
      ] });
    }
    if (/protein_classification\.json/.test(url)) {
      return ok({ protein_classifications: [
        { protein_class_id: 0, parent_id: null, class_level: 0, pref_name: 'Protein class' },
        { protein_class_id: 1, parent_id: 0, class_level: 1, pref_name: 'Enzyme' },
        { protein_class_id: 10, parent_id: 1, class_level: 2, pref_name: 'Oxidoreductase' },
        { protein_class_id: 12, parent_id: 0, class_level: 1, pref_name: 'Transcription factor' },
        { protein_class_id: 1033, parent_id: 12, class_level: 2, pref_name: 'Nuclear receptor' },
      ] });
    }
    if (/molecule\.json/.test(url)) {
      return ok({ molecules: [
        { molecule_chembl_id: 'CHEMBL521', molecule_structures: { canonical_smiles: 'CC(C)Cc1ccc(C(C)C(=O)O)cc1' } },
        { molecule_chembl_id: 'CHEMBL371421', molecule_structures: { canonical_smiles: 'CC(C)Cc1ccc(C(C)C(=O)OC)cc1' } },
      ] });
    }
    return route.fulfill({ status: 404, headers: CORS, body: '{}' });
  });
}

test('targets (mocked): the button sends requests and the results show', async ({ page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('phone');
  const hits: string[] = [];
  await mockServices(page, hits, 1500);
  await openTargets(page, phone, IBUPROFEN);

  const predict = page.getByRole('button', { name: 'Predict targets' });
  await expect(predict).toBeEnabled();
  await predict.click();
  // Regression: the old "Find known targets" button fired nothing. A click must start requests and show progress with a Cancel button.
  await expect(page.getByRole('status').filter({ hasText: /Searching similar compounds… 2\/5/ })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Cancel' })).toBeVisible();
  expect(hits.length).toBeGreaterThan(0);

  const table = page.getByRole('table', { name: /Predicted targets/ });
  await expect(table).toBeVisible({ timeout: 20_000 });
  const rows = table.getByRole('row').filter({ hasNotText: 'Common name' });
  await expect(rows).toHaveCount(3); // PTGS2, PTGS1 (measured), PPARG; the cell line and the rat target are not shown
  // Measured targets first (the query itself is in ChEMBL), most potent first: PTGS2 6.6, PTGS1 6.2.
  await expect(rows.nth(0)).toContainText('Prostaglandin G/H synthase 2');
  await expect(rows.nth(0)).toContainText('Measured');
  await expect(rows.nth(1)).toContainText('Prostaglandin G/H synthase 1');
  await expect(rows.nth(2)).not.toContainText('Measured');
  await expect(rows.nth(0)).toContainText('PTGS2');
  await expect(rows.nth(0)).toContainText('Enzyme › Oxidoreductase');
  await expect(rows.nth(0).getByRole('link', { name: /UniProt/ })).toHaveAttribute('href', 'https://www.uniprot.org/uniprotkb/P35354/entry');
  await expect(rows.nth(0).getByRole('link', { name: /ChEMBL/ })).toHaveAttribute('href', 'https://www.ebi.ac.uk/chembl/explore/target/CHEMBL230');
  await expect(rows.nth(0).getByRole('img', { name: /Similarity evidence/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Target classes' })).toContainText('Oxidoreductase');
  await page.screenshot({ path: `shots/p6/mocked-${testInfo.project.name}.png` });
  if (!phone) {
    // Desktop: widen the 280 px panel and the same rows become a table with every column.
    await page.getByRole('button', { name: 'Widen the panel to show the table' }).click();
    await expect(page.locator('.tg-headrow')).toBeVisible();
    expect((await page.locator('.props').boundingBox())!.width).toBeGreaterThan(560);
    await page.screenshot({ path: `shots/p6/mocked-wide-${testInfo.project.name}.png` });
    await page.getByRole('button', { name: 'Narrow the panel' }).click();
    await expect(page.locator('.tg-headrow')).toBeHidden();
  } else {
    await expect(page.getByRole('button', { name: /Widen the panel/ })).toBeHidden();
    // Phone: cards, and nothing wider than the screen. A tall viewport shows the whole sheet in one picture.
    await page.setViewportSize({ width: 375, height: 1900 });
    await page.waitForTimeout(300);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await expect(page.locator('.tg-headrow')).toBeHidden();
    await page.screenshot({ path: `shots/p6/mocked-cards-${testInfo.project.name}.png` });
    await page.setViewportSize({ width: 375, height: 812 });
  }

  // Filter, and species: Rattus has its own target.
  await page.getByRole('searchbox', { name: 'Filter targets' }).fill('ppar');
  await expect(rows).toHaveCount(1);
  await page.getByRole('searchbox', { name: 'Filter targets' }).fill('');
  await page.getByLabel('Species').selectOption('Rattus norvegicus');
  await expect(rows).toHaveCount(1);
  await expect(rows.nth(0)).toContainText('Ptgs2');
  await page.getByLabel('Species').selectOption('Homo sapiens');
  await expect(rows).toHaveCount(3);

  // Pressing the button again must visibly do something, even though every answer is cached now.
  const before = await page.getByText(/Updated \d/).first().textContent();
  await page.waitForTimeout(1100);
  await predict.click();
  await expect(page.getByText(/Updated \d/).first()).not.toHaveText(before ?? '', { timeout: 15_000 });

  // CSV
  const dl = page.waitForEvent('download');
  await page.getByRole('button', { name: /CSV/ }).click();
  expect((await dl).suggestedFilename()).toBe('targets.csv');

  // The closest active can be drawn on the canvas.
  const draw = page.getByRole('button', { name: /Draw the closest active/ }).first();
  await draw.click();
  await expect(page.getByText("That structure couldn't be drawn.")).toHaveCount(0);
});

test('targets (mocked): cancel, and a clear error with Retry', async ({ page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('phone');
  const hits: string[] = [];
  await mockServices(page, hits, 3000);
  await openTargets(page, phone, IBUPROFEN);
  await page.getByRole('button', { name: 'Predict targets' }).click();
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByText('Cancelled.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Predict targets' })).toBeEnabled();

  // Everything fails: the message names both services, and Retry is offered.
  await page.unroute(/ebi\.ac\.uk\/chembl|pubchem\.ncbi/);
  await page.route(/ebi\.ac\.uk\/chembl|pubchem\.ncbi/, (route) => {
    const url = route.request().url();
    return /startswith=/.test(url) ? route.fulfill({ status: 200, headers: CORS, body: '{"molecules":[]}' }) : route.fulfill({ status: 400, headers: CORS, body: '{}' });
  });
  await page.getByRole('button', { name: 'Predict targets' }).click();
  const alert = page.getByRole('alert');
  await expect(alert).toContainText(/Could not find similar compounds/, { timeout: 30_000 });
  await expect(alert.getByRole('button', { name: 'Retry' })).toBeVisible();
  await page.screenshot({ path: `shots/p6/error-${testInfo.project.name}.png` });
});

for (const [name, smiles, expected, topN] of [
  ['ibuprofen', IBUPROFEN, ['PTGS1', 'PTGS2'], 3],   // screening-only targets (BLM, LMNA...) must not outrank the COX enzymes
  ['imatinib', IMATINIB, ['ABL1'], 5],
] as const) {
  test(`targets (live): ${name}`, async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    const errors: string[] = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(String(e)));
    await openTargets(page, testInfo.project.name.startsWith('phone'), smiles);
    await page.getByRole('button', { name: 'Predict targets' }).click();

    const table = page.getByRole('table', { name: /Predicted targets/ });
    const failure = page.getByRole('alert');
    const none = page.getByText(/No potent activities/);
    await expect(table.or(failure).or(none).first()).toBeVisible({ timeout: 90_000 });
    if (await table.isVisible()) {
      const genes = await page.locator('.tg-table .tg-gene').allTextContents();
      console.log(`${name} top 10: ${genes.slice(0, 10).join(', ')}`);
      expect(genes.slice(0, topN).some((g) => (expected as readonly string[]).includes(g))).toBe(true);
    } else {
      console.log(`${name}: ended with: ${await (await failure.isVisible() ? failure : none).first().textContent()}`);
    }
    await page.screenshot({ path: `shots/p6/${name}-${testInfo.project.name}.png` });
    // A failing ChEMBL call is logged on purpose (and shown in the panel); anything else is a bug.
    expect(errors.filter((e) => !/favicon|\[targets\]|Failed to load resource|net::ERR|blocked by CORS/.test(e))).toEqual([]);
  });
}
