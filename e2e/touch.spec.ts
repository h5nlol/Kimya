// Phone touch: no iOS selection loupe / callout on the canvas, and bonds are tappable (order cycle, select, long-press menu).
// Real touch input: page.touchscreen.tap, CDP Input.dispatchTouchEvent on Chromium, synthetic touch pointer events on WebKit (no CDP there).
import { expect, test, type Page, type TestInfo } from '@playwright/test';

const isPhone = (ti: TestInfo) => ti.project.name.startsWith('phone');
const CANVAS = 'svg[data-canvas]';

test.beforeEach(async ({ page }, ti) => {
  test.skip(!isPhone(ti), 'touch gestures run on the phone projects');
  await page.addInitScript(() => { try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* blocked */ } });
  await page.goto('/');
  await expect(page.locator(CANVAS)).toBeVisible();
  // benzene from the ring tool (pure geometry: no RDKit, and clipboard events are not constructible on WebKit)
  await page.getByRole('button', { name: 'Benzene', exact: true }).first().click();
  const c = (await page.locator(CANVAS).boundingBox())!;
  await page.touchscreen.tap(c.x + c.width / 2, c.y + c.height / 2);
  await expect(page.locator('[data-bond-id]')).toHaveCount(6, { timeout: 15000 });
});

type Pt = { x: number; y: number };
const tool = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first().click();
const bond = (page: Page, id: number) => page.locator(`[data-bond-id="${id}"]`);
const view = (page: Page) => page.locator('#chem-grid').evaluate((p) => `${p.getAttribute('x')},${p.getAttribute('y')},${p.getAttribute('width')}`);

/** Screen endpoints of a single (order 1) bond: its one <line>. */
async function singleBond(page: Page): Promise<{ id: number; a: Pt; b: Pt; mid: Pt }> {
  return page.evaluate(() => {
    const g = [...document.querySelectorAll('[data-bond-id]')].find((e) => e.getAttribute('data-order') === '1')!;
    const l = g.querySelector('line')!;
    const m = l.getScreenCTM()!;
    const pt = (x: string, y: string) => { const p = new DOMPoint(+l.getAttribute(x)!, +l.getAttribute(y)!).matrixTransform(m); return { x: p.x, y: p.y }; };
    const a = pt('x1', 'y1'), b = pt('x2', 'y2');
    return { id: +g.getAttribute('data-bond-id')!, a, b, mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 } };
  });
}

/** A touch held down for `ms` (optionally dragging to `to` afterwards). Chromium: CDP touch events; WebKit: synthetic touch pointer events. */
async function hold(page: Page, from: Pt, ms: number, to?: Pt) {
  let cdp = null;
  try { cdp = await page.context().newCDPSession(page); } catch { /* WebKit */ }
  if (cdp) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [from] });
    await page.waitForTimeout(ms);
    if (to) {
      for (let i = 1; i <= 8; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
    return;
  }
  const fire = (type: string, p: Pt) => page.evaluate(([t, x, y]) => {
    document.querySelector('svg[data-canvas]')!.dispatchEvent(new PointerEvent(t as string, { pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x as number, clientY: y as number, bubbles: true, cancelable: true, button: 0, buttons: t === 'pointerup' ? 0 : 1 }));
  }, [type, p.x, p.y] as const);
  await fire('pointerdown', from);
  await page.waitForTimeout(ms);
  if (to) for (let i = 1; i <= 8; i++) await fire('pointermove', { x: from.x + ((to.x - from.x) * i) / 8, y: from.y + ((to.y - from.y) * i) / 8 });
  await fire('pointerup', to ?? from);
}

test('canvas: no text selection, callout or contextmenu; text editor stays selectable', async ({ page }) => {
  const r = await page.locator(CANVAS).evaluate((el) => {
    const cs = getComputedStyle(el);
    const ev = (t: string) => !el.dispatchEvent(new Event(t, { bubbles: true, cancelable: true }));
    return {
      select: cs.userSelect, webkitSelect: cs.getPropertyValue('-webkit-user-select'), touchAction: cs.touchAction,
      callout: cs.getPropertyValue('-webkit-touch-callout'), calloutKnown: CSS.supports('-webkit-touch-callout', 'none'),
      wrapSelect: getComputedStyle(el.parentElement!).userSelect,
      prevented: { selectstart: ev('selectstart'), contextmenu: ev('contextmenu'), dragstart: ev('dragstart') },
    };
  });
  expect(r.select === 'none' || r.webkitSelect === 'none').toBe(true);
  if (r.calloutKnown) expect(r.callout).toBe('none');
  expect(r.touchAction).toBe('none');
  expect(r.wrapSelect === 'none' || r.wrapSelect === '').toBe(true);
  expect(r.prevented).toEqual({ selectstart: true, contextmenu: true, dragstart: true });

  // a long press on the molecule leaves no DOM selection behind
  const b = await singleBond(page);
  await hold(page, b.mid, 700);
  await expect(page.getByRole('menu', { name: 'Bond' })).toBeVisible();
  expect(await page.evaluate(() => window.getSelection()?.toString() ?? '')).toBe('');

  // the inline text editor is a real input: selectable
  await page.keyboard.press('Escape');
  const sel = await page.evaluate(() => {
    const ta = document.createElement('textarea');
    ta.className = 'canvas-text-edit';
    document.querySelector('.canvas-wrap')!.appendChild(ta);
    const cs = getComputedStyle(ta);
    const v = { u: cs.userSelect, w: cs.getPropertyValue('-webkit-user-select') };
    ta.remove();
    return v;
  });
  expect(sel.u === 'text' || sel.w === 'text').toBe(true);
});

test('Draw tool: tapping a bond cycles its order, taps off the bond line still count, no pan', async ({ page }) => {
  await tool(page, 'Draw Normal');
  const b = await singleBond(page), v0 = await view(page);
  expect(await bond(page, b.id).getAttribute('data-order')).toBe('1');
  await page.touchscreen.tap(b.mid.x, b.mid.y);
  await expect(bond(page, b.id)).toHaveAttribute('data-order', '2');
  // 15 px sideways from the line (a fingertip) and 8 px toward an end still hit the bond
  const len = Math.hypot(b.b.x - b.a.x, b.b.y - b.a.y), ux = (b.b.x - b.a.x) / len, uy = (b.b.y - b.a.y) / len;
  await page.touchscreen.tap(b.mid.x - uy * 15 + ux * 10, b.mid.y + ux * 15 + uy * 10);
  await expect(bond(page, b.id)).toHaveAttribute('data-order', '3');
  await page.touchscreen.tap(b.mid.x + ux * 8, b.mid.y + uy * 8);
  await expect(bond(page, b.id)).toHaveAttribute('data-order', '1');
  expect(await view(page)).toBe(v0);
  await expect(page.locator('[data-bond-id]')).toHaveCount(6);
});

test('Select tool: tapping a bond selects exactly that bond', async ({ page }) => {
  await tool(page, 'Select/Move');
  const b = await singleBond(page);
  const v0 = await view(page);
  await page.touchscreen.tap(b.mid.x, b.mid.y);
  await expect(bond(page, b.id)).toHaveAttribute('data-sel', '1');
  await expect(page.locator('[data-bond-id][data-sel]')).toHaveCount(1);
  expect(await view(page)).toBe(v0);
  // tap empty canvas clears it
  const c = (await page.locator(CANVAS).boundingBox())!;
  await page.touchscreen.tap(c.x + 20, c.y + 20);
  await expect(page.locator('[data-bond-id][data-sel]')).toHaveCount(0);
});

test('long-press a bond: menu with orders and wedge/hash; picking Double applies', async ({ page }) => {
  await tool(page, 'Select/Move');
  const b = await singleBond(page);
  await hold(page, b.mid, 700);
  const menu = page.getByRole('menu', { name: 'Bond' });
  await expect(menu).toBeVisible();
  for (const n of ['Single', 'Double', 'Triple', 'Wedge', 'Hash']) await expect(menu.getByRole('menuitemradio', { name: n, exact: true })).toBeVisible();
  await menu.getByRole('menuitemradio', { name: 'Double', exact: true }).click();
  await expect(bond(page, b.id)).toHaveAttribute('data-order', '2');
  await expect(menu).toHaveCount(0);

  await hold(page, b.mid, 700);
  await page.getByRole('menu', { name: 'Bond' }).getByRole('menuitemradio', { name: 'Wedge', exact: true }).click();
  await expect(bond(page, b.id)).toHaveAttribute('data-stereo', 'up');
});

test('long-press on empty canvas (Select) arms the rubber band; a plain drag pans', async ({ page }) => {
  await tool(page, 'Select/Move');
  const c = (await page.locator(CANVAS).boundingBox())!;
  const mol = await page.evaluate(() => {
    const r = [...document.querySelectorAll('[data-bond-id]')].map((e) => e.getBoundingClientRect());
    return { x0: Math.min(...r.map((q) => q.left)), y0: Math.min(...r.map((q) => q.top)), x1: Math.max(...r.map((q) => q.right)), y1: Math.max(...r.map((q) => q.bottom)) };
  });
  // quick drag from empty space pans the view and selects nothing
  const v0 = await view(page);
  await hold(page, { x: c.x + 15, y: c.y + 15 }, 0, { x: c.x + 15, y: c.y + 90 });
  expect(await view(page)).not.toBe(v0);
  await expect(page.locator('[data-bond-id][data-sel]')).toHaveCount(0);
  // long-press then drag around the whole (now moved) molecule: rubber band, view unchanged, every bond selected
  const m2 = await page.evaluate(() => {
    const r = [...document.querySelectorAll('[data-bond-id]')].map((e) => e.getBoundingClientRect());
    return { x0: Math.min(...r.map((q) => q.left)), y0: Math.min(...r.map((q) => q.top)), x1: Math.max(...r.map((q) => q.right)), y1: Math.max(...r.map((q) => q.bottom)) };
  });
  expect(m2.y0).toBeGreaterThan(mol.y0);
  const v1 = await view(page);
  await hold(page, { x: Math.max(c.x + 2, m2.x0 - 25), y: Math.max(c.y + 2, m2.y0 - 25) }, 650, { x: m2.x1 + 25, y: m2.y1 + 25 });
  expect(await view(page)).toBe(v1);
  await expect(page.locator('[data-bond-id][data-sel]')).toHaveCount(6);
});
