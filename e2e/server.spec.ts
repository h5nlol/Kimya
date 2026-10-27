// B1 frontend: Settings, trusted ADME values with sources, docking on the server (queue -> stage -> poses + PLIP), failure states, offline.
// A mock server (route interception + fixtures in e2e/fixtures/server/) stands in for the Hugging Face Space.
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import { MOCK_URL, mockServer, useServer } from './serverMock';

const IBU = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
const isPhone = (t: TestInfo) => t.project.name.startsWith('phone');

async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

async function openAdme(page: Page, phone: boolean) {
  await page.goto('/');
  await page.waitForTimeout(2500); // RDKit
  await pasteText(page, IBU);
  await page.waitForTimeout(800);
  if (phone) {
    await page.getByText('g/mol').first().click();
    await page.waitForTimeout(400);
    await page.locator('.sheet-head').focus();
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
  }
  await page.getByRole('tab', { name: 'ADME' }).or(page.getByRole('button', { name: 'ADME', exact: true })).first().click();
}

const dockReady = async (page: Page) => {
  await page.goto('/dock-dev');
  await page.waitForFunction(() => window.__dock?.ready, null, { timeout: 60_000 });
};

test.describe('ADME: trusted analysis (server)', () => {
  test('server values render with source chips, citation popover and the local estimate beside them', async ({ page }, info) => {
    test.setTimeout(90_000); // the first load of the app in a fresh dev server is slow
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    await openAdme(page, isPhone(info));
    const btn = page.getByRole('button', { name: 'Trusted analysis (server)' });
    await expect(btn).toBeEnabled({ timeout: 20_000 });
    if (isPhone(info)) expect((await btn.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await btn.click();

    const srv = page.getByTestId('adme-server');
    await expect(srv).toBeVisible({ timeout: 20_000 });
    await expect(srv).toContainText('Molecular weight');
    await expect(srv).toContainText('206.285 g/mol');
    await expect(srv).toContainText('Physicochemical (RDKit)');
    await expect(srv).toContainText('predicted'); // the model value is marked
    await expect(srv).toContainText('experimental');
    // the local quick estimate sits beside the server value, labelled
    await expect(srv.locator('.srow[data-key="mw"] .sloc')).toContainText('206.28 g/mol');
    await expect(page.getByRole('heading', { name: 'Quick estimate (in browser)' })).toBeVisible();
    // the request used the canonical SMILES of the local analysis
    const post = mock.requests.find((r) => r.path === '/adme');
    expect(post?.body).toEqual({ smiles: expect.stringMatching(/^CC\(C\)Cc1ccc/) });

    // source chip -> popover with citation + DOI link
    const chip = srv.getByRole('button', { name: /Source of Molecular weight: RDKit 2024\.09\.1/ });
    await chip.scrollIntoViewIfNeeded();
    if (isPhone(info)) expect((await chip.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    await chip.click();
    const pop = srv.locator('.apop');
    await expect(pop).toContainText('RDKit 2024.09.1');
    await expect(pop).toContainText('Open-source cheminformatics');
    await expect(pop.getByRole('link', { name: /doi:10\.5281\/zenodo\.591637/ })).toHaveAttribute('href', 'https://doi.org/10.5281/zenodo.591637');
    await page.keyboard.press('Escape');
    await expect(pop).toHaveCount(0);
    // experimental value links to its record
    const xchip = srv.getByRole('button', { name: /Source of XLogP3/ });
    await xchip.scrollIntoViewIfNeeded();
    await xchip.click();
    await expect(srv.locator('.apop').getByRole('link', { name: /source record/ })).toHaveAttribute('href', 'https://pubchem.ncbi.nlm.nih.gov/compound/3672');
  });

  test('a server error is shown with Retry, and Retry works', async ({ page }, info) => {
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    mock.failAdme(1);
    await openAdme(page, isPhone(info));
    await expect(page.getByRole('button', { name: 'Trusted analysis (server)' })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole('button', { name: 'Trusted analysis (server)' }).click();
    const err = page.getByRole('alert').filter({ hasText: 'HTTP 422' });
    await expect(err).toBeVisible({ timeout: 20_000 });
    await expect(err).not.toContainText('kimya.test'); // "the analysis server", not the host name
    await err.getByRole('button', { name: 'Retry' }).click();
    await expect(page.getByTestId('adme-server')).toBeVisible({ timeout: 20_000 });
    await expect(err).toHaveCount(0);
  });

  test('server down: clear message with Retry; the quick local analysis still works', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    await page.addInitScript(() => { (window as unknown as { __KIMYA_WAKE_MS__: number }).__KIMYA_WAKE_MS__ = 4000; }); // wake budget 3.5 min -> 4 s
    const mock = await mockServer(page, { down: true });
    await openAdme(page, isPhone(info));
    const down = page.getByRole('tabpanel', { name: 'ADME' }).locator('.adme-srvstate .props-error');
    await expect(down).toContainText('not reachable', { timeout: 60_000 });
    await page.getByRole('button', { name: /^Analyze/ }).first().click();
    await expect(page.locator('.adme-results')).toContainText('C13H18O2', { timeout: 15_000 });
    mock.setDown(false);
    await down.getByRole('button', { name: 'Retry' }).click();
    await expect(down).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: 'Trusted analysis (server)' })).toBeEnabled();
  });

  test('offline (no server URL): no server button, no requests, panel unchanged', async ({ page }, info) => {
    await useServer(page, '');
    const mock = await mockServer(page);
    await openAdme(page, isPhone(info));
    await expect(page.getByRole('button', { name: /^Analyze/ })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Trusted analysis (server)' })).toHaveCount(0);
    await page.getByRole('button', { name: /^Analyze/ }).first().click();
    await expect(page.locator('.adme-results')).toContainText('206.28 g/mol', { timeout: 15_000 });
    expect(mock.requests).toHaveLength(0);
  });
});

test.describe('Dock panel: server engine', () => {
  test('server default: queue position -> stage -> poses, PLIP interactions, prep log, pose in the viewer', async ({ page }, info) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page);
    await dockReady(page);
    const vina = page.getByRole('button', { name: /Server: AutoDock Vina 1\.2\.7 \+ Meeko \(AutoDock4Zn for zinc\)/ });
    await expect(vina).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await expect(vina).toContainText('Connected');
    await expect(page.getByRole('button', { name: /In browser \(offline\)/ })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: /GNINA/ })).toHaveCount(0); // not in /health tools
    const start = page.getByRole('button', { name: 'Start docking' });
    if (isPhone(info)) {
      for (const b of [start, vina, page.getByRole('button', { name: /In browser/ })]) expect((await b.boundingBox())!.height).toBeGreaterThanOrEqual(44);
      await expect(page.getByText('Docking on a phone can take minutes')).toHaveCount(0); // battery warning is for the browser engine
    }
    await start.click();

    const stage = page.locator('.dock-stage');
    await expect(stage).toContainText('Queued: position 2');
    await expect(stage).toContainText('Running: Docking with Vina 1.2.7', { timeout: 15_000 });
    await expect(page.locator('.dock-results')).toBeVisible({ timeout: 20_000 });

    const post = mock.requests.find((r) => r.path === '/dock')!.body as Record<string, unknown>;
    expect(post).toMatchObject({ receptor: { pdb_id: '1HSG' }, cocrystal_ligand: 'MK1', seed: 42, exhaustiveness: 8, engine: 'vina' });
    expect(post.ligand_smiles).toEqual(expect.stringContaining('C'));
    expect(post.box).toBeUndefined(); // the server derives it from the co-crystal ligand
    expect(mock.requests.filter((r) => r.path === '/dock/job-fixture-1').length).toBe(3);

    await expect(page.locator('.dock-results')).toContainText('Poses (3)');
    await expect(page.locator('.dock-table tbody tr')).toHaveCount(3);
    await expect(page.locator('.dock-table')).toContainText('-9.1');
    await expect(page.locator('.dock-table th', { hasText: 'RMSD' })).toHaveCount(0);
    await expect(page.getByText('Vina score: an estimate, not a measured binding constant.')).toBeVisible();
    const plip = page.getByTestId('plip-list');
    await expect(plip).toContainText('hydrogen bond');
    await expect(plip).toContainText('ASP25:A');
    await expect(plip).toContainText('2.91 Å');
    // choosing another pose shows its own interactions and feeds the viewer
    await page.locator('.dock-table tbody tr').nth(1).getByRole('button').click();
    await expect(plip).toContainText('GLY27:A');
    expect(await page.evaluate(() => window.__dock!.pose!.atoms.length)).toBe(3); // 3 heavy atoms in the fixture SDF (the H is dropped)
    expect(await page.evaluate(() => window.__dock!.pose!.affinityKcalMol)).toBe(-8.7);
    // prep log (collapsed) and citations
    await page.getByRole('button', { name: /Preparation log \(4\)/ }).click();
    await expect(page.locator('.dock-log')).toContainText('PDBFixer 1.10');
    await expect(page.locator('.dock-log')).toContainText('Dimorphite-DL 2.0.1');
    await page.getByRole('button', { name: 'Citations' }).click();
    await expect(page.getByRole('link', { name: /doi:10\.1021\/acs\.jcim\.1c00203/ })).toBeVisible();
  });

  test('server with GNINA: GNINA is the recommended default and the request lets the server choose (engine auto)', async ({ page }) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    const mock = await mockServer(page, { gnina: true });
    await dockReady(page);
    const gnina = page.getByRole('button', { name: /Server: GNINA 1\.3 .*recommended/ });
    await expect(gnina).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await expect(page.getByRole('button', { name: /Server: AutoDock Vina/ })).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('.dock-engine').first()).toContainText('GNINA'); // listed first
    await page.getByRole('button', { name: 'Start docking' }).click();
    await expect(page.locator('.dock-results')).toBeVisible({ timeout: 30_000 });
    expect((mock.requests.find((r) => r.path === '/dock')!.body as Record<string, unknown>).engine).toBe('auto');
  });

  test('server down: clear error with Retry, in-browser engine takes over', async ({ page }) => {
    test.setTimeout(90_000);
    await useServer(page, MOCK_URL);
    await page.addInitScript(() => { (window as unknown as { __KIMYA_WAKE_MS__: number }).__KIMYA_WAKE_MS__ = 4000; }); // wake budget 3.5 min -> 4 s
    const mock = await mockServer(page, { down: true });
    await dockReady(page);
    const alert = page.getByRole('alert').filter({ hasText: 'not reachable' });
    await expect(alert).toBeVisible({ timeout: 60_000 });
    await expect(page.getByRole('button', { name: /In browser \(offline\)/ })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: /Server: AutoDock Vina/ })).toBeDisabled();
    await expect(page.getByRole('button', { name: 'Standard', exact: true })).toBeVisible(); // browser profile controls are back
    mock.setDown(false);
    await alert.getByRole('button', { name: 'Retry' }).click();
    await expect(alert).toHaveCount(0, { timeout: 20_000 });
    await expect(page.getByRole('button', { name: /Server: AutoDock Vina/ })).toHaveAttribute('aria-pressed', 'true');
  });

  test('a failed job shows the server message with Retry that submits again', async ({ page }) => {
    test.setTimeout(60_000);
    await useServer(page, MOCK_URL);
    await mockServer(page);
    let first = true;
    await page.route(`${MOCK_URL}/dock/job-fixture-1`, (route) => {
      const bad = first;
      first = false;
      if (!bad) return route.fallback();
      return route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"status":"error","error":"Receptor has too many atoms (20000 > 15000)"}' });
    });
    await dockReady(page);
    await expect(page.getByRole('button', { name: /Server: AutoDock Vina/ })).toHaveAttribute('aria-pressed', 'true', { timeout: 30_000 });
    await page.getByRole('button', { name: 'Start docking' }).click();
    const err = page.locator('.dock-alert-error');
    await expect(err).toContainText('Receptor has too many atoms', { timeout: 20_000 });
    await err.getByRole('button', { name: 'Retry' }).click();
    await expect(page.locator('.dock-results')).toBeVisible({ timeout: 30_000 });
  });

  test('offline (no server URL): no engine selector, the panel is the in-browser one and nothing is requested', async ({ page }, info) => {
    await useServer(page, '');
    const mock = await mockServer(page);
    await dockReady(page);
    await expect(page.getByText('Engine', { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Server:/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Start docking' })).toBeEnabled();
    await expect(page.locator('.dock-badge')).toHaveText('AutoDock Vina 1.2.3');
    if (isPhone(info)) await expect(page.getByText('Docking on a phone can take minutes and use a lot of battery.')).toBeVisible();
    expect(mock.requests).toHaveLength(0);
  });
});

test('Settings: set the server address, see it connect', async ({ page }, info) => {
  test.skip(isPhone(info), 'menu path differs on phones; the dialog itself is covered by the dock/adme specs');
  await useServer(page, '');
  await mockServer(page);
  await page.goto('/');
  await expect(page.locator('svg[data-canvas]')).toBeVisible();
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Settings…' }).click();
  const dlg = page.getByRole('dialog', { name: 'Settings' });
  await expect(dlg.getByRole('status')).toContainText('Offline');
  const field = dlg.getByLabel('Analysis server');
  await field.fill('nonsense');
  await expect(field).toHaveAttribute('aria-invalid', 'true');
  await expect(dlg.getByRole('button', { name: 'Save' })).toBeDisabled();
  await field.fill(`${MOCK_URL}/`);
  await dlg.getByRole('button', { name: 'Save' }).click();
  await expect(dlg.getByRole('status')).toContainText('Connected. Server version 1.0.0-fixture', { timeout: 20_000 });
  await expect(dlg.getByRole('status')).toContainText('1.2.7'); // tool versions from /health
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('kimya.settings')!).serverUrl)).toBe(MOCK_URL);
});
