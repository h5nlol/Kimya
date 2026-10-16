import { test, expect, type Page } from '@playwright/test';

// Inserted structures land centred in the visible canvas; a second one goes beside the first; Fit to Window.
const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O';
const CAFFEINE = 'Cn1cnc2c1c(=O)n(C)c(=O)n2C';

async function fresh(page: Page) {
  await page.addInitScript(() => {
    try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* ignore */ }
    indexedDB.deleteDatabase('kimya');
  });
  await page.goto('/');
  await expect(page.locator('svg[data-canvas]')).toBeVisible();
  await page.waitForTimeout(400);
}

async function paste(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, text);
  await page.waitForTimeout(1500);
}

/** Pixel size of one bond, from the grid pattern (zoom-independent measure). */
const bondPx = (page: Page) => page.evaluate(() => Number(document.querySelector('#chem-grid')?.getAttribute('width')));

type Box = { x0: number; y0: number; x1: number; y1: number; cw: number; ch: number };
/** Bounding box of drawn atom/bond marks in canvas-local pixels (element rects of all non-grid content). */
async function drawn(page: Page): Promise<Box> {
  return page.evaluate(() => {
    const svg = document.querySelector('svg[data-canvas]')!;
    const r = svg.getBoundingClientRect();
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    svg.querySelectorAll('g[transform] line, g[transform] path, g[transform] text, g[transform] circle').forEach((el) => {
      const b = (el as SVGGraphicsElement).getBoundingClientRect();
      if (!b.width && !b.height) return;
      x0 = Math.min(x0, b.left - r.left); y0 = Math.min(y0, b.top - r.top); x1 = Math.max(x1, b.right - r.left); y1 = Math.max(y1, b.bottom - r.top);
    });
    return { x0, y0, x1, y1, cw: r.width, ch: r.height };
  });
}

test('paste lands centred, second goes beside, fit works', async ({ page }) => {
  await fresh(page);
  await paste(page, ASPIRIN);
  const a = await drawn(page);
  const aBond = await bondPx(page);
  const cx = (a.x0 + a.x1) / 2, cy = (a.y0 + a.y1) / 2;
  expect(Math.abs(cx - a.cw / 2)).toBeLessThan(a.cw * 0.15);
  expect(Math.abs(cy - a.ch / 2)).toBeLessThan(a.ch * 0.15);

  await paste(page, CAFFEINE);
  const b = await drawn(page);
  const zr = (await bondPx(page)) / aBond; // zoom change caused by the second insert
  expect(b.x0).toBeGreaterThanOrEqual(0); expect(b.y0).toBeGreaterThanOrEqual(0);
  expect(b.x1).toBeLessThanOrEqual(b.cw); expect(b.y1).toBeLessThanOrEqual(b.ch);
  expect(b.x1 - b.x0).toBeGreaterThan((a.x1 - a.x0) * zr * 1.5); // both drawn, side by side
  await page.screenshot({ path: 'test-results/insert-two.png' });

  // Fit to Window keeps everything visible
  await page.keyboard.press('Control+Alt+0');
  await page.waitForTimeout(200);
  const f = await drawn(page);
  expect(f.x0).toBeGreaterThanOrEqual(0); expect(f.x1).toBeLessThanOrEqual(f.cw);
  expect(f.y0).toBeGreaterThanOrEqual(0); expect(f.y1).toBeLessThanOrEqual(f.ch);
});
