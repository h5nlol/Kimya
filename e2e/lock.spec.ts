// V1.1-A single-molecule lock: two structures -> ADME / Targets locked until one is selected; one structure -> unlocked.
// Desktop uses the mouse, phone uses real taps. Rings come from the ring tool (geometry only), so the test needs no clipboard.
import { expect, test, type Page, type TestInfo } from '@playwright/test';

const CANVAS = 'svg[data-canvas]';
const phoneOf = (ti: TestInfo) => ti.project.name.startsWith('phone');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('kimya.intro.v1', '1'); } catch { /* blocked */ } });
  await page.goto('/');
  await expect(page.locator(CANVAS)).toBeVisible();
});

async function tapAt(page: Page, ti: TestInfo, x: number, y: number) {
  if (phoneOf(ti)) await page.touchscreen.tap(x, y);
  else await page.mouse.click(x, y);
}

/** Draw a ring at fraction fx of the canvas width (upper part, clear of the phone sheet). */
async function ring(page: Page, ti: TestInfo, name: 'Benzene' | 'Cyclohexane', fx: number) {
  await page.getByRole('button', { name, exact: true }).first().click();
  const c = (await page.locator(CANVAS).boundingBox())!;
  await tapAt(page, ti, c.x + c.width * fx, c.y + 120);
}

/** Midpoint of a bond of the left-most (side 'left') or right-most ring, in page coordinates. */
async function bondOf(page: Page, side: 'left' | 'right') {
  return page.evaluate((s) => {
    const mids = [...document.querySelectorAll('[data-bond-id] line')].map((l) => {
      const m = (l as SVGGraphicsElement).getScreenCTM()!;
      const a = new DOMPoint(+l.getAttribute('x1')!, +l.getAttribute('y1')!).matrixTransform(m);
      const b = new DOMPoint(+l.getAttribute('x2')!, +l.getAttribute('y2')!).matrixTransform(m);
      return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    });
    mids.sort((p, q) => p.x - q.x);
    return s === 'left' ? mids[0] : mids[mids.length - 1];
  }, side);
}

async function openAdme(page: Page, ti: TestInfo) {
  if (phoneOf(ti)) {
    const sum = page.locator('.sheet-head');
    await sum.click();
  }
  await page.getByRole('tab', { name: 'ADME' }).first().click();
}

test('two structures: ADME locked, selecting one unlocks it with the right formula', async ({ page }, ti) => {
  const phone = phoneOf(ti);
  await ring(page, ti, 'Benzene', phone ? 0.25 : 0.3);
  await ring(page, ti, 'Cyclohexane', phone ? 0.75 : 0.7);
  await page.getByRole('button', { name: 'Select/Move', exact: true }).first().click();
  const c = (await page.locator(CANVAS).boundingBox())!;
  await tapAt(page, ti, c.x + c.width * 0.5, c.y + c.height * 0.45); // empty canvas: clears the selection
  await expect(page.locator('[data-bond-id]')).toHaveCount(12);

  await openAdme(page, ti);
  await expect(page.locator('#ppanel-adme').getByText('Select a structure to analyze.')).toBeVisible();
  await expect(page.getByRole('button', { name: /^Analyze/ })).toBeHidden();

  // lock message fits at 375px and its controls are tappable
  if (phone) {
    const box = (await page.locator('#ppanel-adme .target-lock').boundingBox())!;
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(376);
  }

  // select the cyclohexane (right ring)
  const r = await bondOf(page, 'right');
  await tapAt(page, ti, r.x, r.y);
  await expect(page.locator('#ppanel-adme').getByText('Select a structure to analyze.')).toBeHidden();
  await expect(page.locator('#ppanel-adme .target-chip')).toHaveText('Analysing: C6H12', { timeout: 15000 });
  await expect(page.locator('[data-target-halo]')).toHaveCount(1);
  if (phone) {
    const chip = (await page.locator('#ppanel-adme .target-chip').boundingBox())!;
    expect(chip.x + chip.width).toBeLessThanOrEqual(376);
    expect(chip.height).toBeGreaterThanOrEqual(44);
  }
  await page.screenshot({ path: `shots/v11a/${ti.project.name}-target.png` });
  await page.getByRole('button', { name: /^Analyze/ }).first().click();
  await expect(page.locator('.adme-results')).toContainText('C6H12', { timeout: 15000 });

  // selection change switches the target
  const l = await bondOf(page, 'left');
  await tapAt(page, ti, l.x, l.y);
  await expect(page.locator('#ppanel-adme .target-chip')).toHaveText('Analysing: C6H6');

  // click on nothing: locked again
  await tapAt(page, ti, c.x + c.width * 0.5, c.y + c.height * 0.45);
  await expect(page.locator('#ppanel-adme').getByText('Select a structure to analyze.')).toBeVisible();
});

test('one structure: ADME is unlocked, no chip', async ({ page }, ti) => {
  await ring(page, ti, 'Benzene', 0.5);
  await expect(page.locator('[data-bond-id]')).toHaveCount(6);
  await openAdme(page, ti);
  await expect(page.locator('#ppanel-adme').getByText('Select a structure to analyze.')).toBeHidden();
  await expect(page.locator('#ppanel-adme .target-chip')).toHaveCount(0);
  await expect(page.locator('[data-target-halo]')).toHaveCount(0);
  await page.getByRole('button', { name: /^Analyze/ }).first().click();
  await expect(page.locator('.adme-results')).toContainText('C6H6', { timeout: 15000 });
});

test('a counter-ion is greyed, not counted: aspirin sodium is one structure', async ({ page }, ti) => {
  await page.waitForTimeout(2500); // RDKit
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, 'CC(=O)Oc1ccccc1C(=O)[O-].[Na+]');
  await expect(page.locator('[data-ion-layer]')).toHaveCount(1, { timeout: 15000 });
  await expect(page.getByText('counter-ion, not analysed')).toBeVisible();
  await openAdme(page, ti);
  await expect(page.locator('#ppanel-adme').getByText('Select a structure to analyze.')).toBeHidden();
  await page.getByRole('button', { name: /^Analyze/ }).first().click();
  await expect(page.locator('.adme-results')).toContainText('C9H7O4', { timeout: 15000 });
});

test('Properties: two molecules locked, tap one -> its formula, rubber-band both -> Mixture without Lipinski', async ({ page }, ti) => {
  const phone = phoneOf(ti);
  await ring(page, ti, 'Benzene', phone ? 0.25 : 0.3);
  await ring(page, ti, 'Cyclohexane', phone ? 0.75 : 0.7);
  await page.getByRole('button', { name: 'Select/Move', exact: true }).first().click();
  const c = (await page.locator(CANVAS).boundingBox())!;
  await tapAt(page, ti, c.x + c.width * 0.5, c.y + c.height * 0.45);
  if (phone) await page.locator('.sheet-head').click();
  const props = page.locator('#ppanel-props');
  await expect(props.getByText('Select a molecule to see its properties.')).toBeVisible({ timeout: 15000 });
  await expect(props.getByText('Lipinski Rule of 5')).toBeHidden();
  if (phone) {
    const box = (await props.locator('.target-lock').boundingBox())!;
    expect(box.x + box.width).toBeLessThanOrEqual(376);
  }
  const r = await bondOf(page, 'right');
  await tapAt(page, ti, r.x, r.y);
  await expect(props.locator('.target-chip')).toHaveText('Analysing: C6H12', { timeout: 15000 });
  await expect(props.locator('.formula-big')).toHaveText('C6H12');
  await expect(props.getByText('Lipinski Rule of 5')).toBeVisible();
  if (phone) {
    const chip = (await props.locator('.target-chip').boundingBox())!;
    expect(chip.x + chip.width).toBeLessThanOrEqual(376);
  }

  // select both: rubber-band on desktop, Select All on the phone (Playwright cannot drag by touch)
  if (phone) { await page.locator(CANVAS).focus(); await page.keyboard.press('Control+a'); }
  else {
    await page.mouse.move(c.x + 8, c.y + 8);
    await page.mouse.down();
    await page.mouse.move(c.x + c.width - 8, c.y + 330, { steps: 8 });
    await page.mouse.up();
  }
  await expect(props.locator('.target-chip')).toHaveText('Mixture (2 molecules)');
  await expect(props.locator('.formula-big')).toHaveText(/^(C6H12·C6H6|C6H6·C6H12)$/);
  await expect(props.getByText('Drug-likeness is shown per molecule — select one.')).toBeVisible();
  await expect(props.getByText('Lipinski Rule of 5')).toBeHidden();
  await expect(props.getByText('Identifiers')).toBeVisible();
  await page.screenshot({ path: `shots/v11a/${ti.project.name}-mixture.png` });
});
