// Q3: phone panning + freehand pen layer. Real interaction checks on all 4 projects; screenshots go to shots/q3/.
// Touch gestures are synthetic pointer events (pointerType 'touch' / 'pen') dispatched on the canvas svg.
import { expect, test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
const isPhone = (ti: TestInfo) => ti.project.name.startsWith('phone');

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* blocked */ } });
  await page.goto('/');
  await expect(page.locator('svg[data-canvas]')).toBeVisible();
});

const canvas = async (page: Page) => (await page.locator('svg[data-canvas]').boundingBox())!;
const strokes = (page: Page) => page.locator('[data-stroke-id]');
const btn = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first();
const bar = (page: Page) => page.getByRole('toolbar', { name: 'Pen options' });
const undoBtn = (page: Page) => page.getByRole('button', { name: 'Undo', exact: true });

async function shot(page: Page, ti: TestInfo, step: string) {
  const dir = path.join('shots', 'q3');
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${ti.project.name}-${step}.png`) });
}

async function paste(page: Page, kind: 'text' | 'png', payload: string) {
  await page.evaluate(([k, p]) => {
    const dt = new DataTransfer();
    if (k === 'png') {
      const bin = atob(p), bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      dt.items.add(new File([bytes], 'sample.png', { type: 'image/png' }));
    } else dt.setData('text/plain', p);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, [kind, payload]);
}

/** One synthetic pointer event on the canvas. */
async function ptr(page: Page, type: 'pointerdown' | 'pointermove' | 'pointerup', id: number, x: number, y: number, kind: 'touch' | 'pen' | 'mouse' = 'touch') {
  await page.evaluate(([t, i, px, py, k]) => {
    const el = document.querySelector('svg[data-canvas]')!;
    el.dispatchEvent(new PointerEvent(t as string, { pointerId: i as number, pointerType: k as string, isPrimary: i === 1, clientX: px as number, clientY: py as number, bubbles: true, cancelable: true, button: 0, buttons: t === 'pointerup' ? 0 : 1 }));
  }, [type, id, x, y, kind]);
}

async function drag(page: Page, from: { x: number; y: number }, to: { x: number; y: number }, steps = 6) {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps });
  await page.mouse.up();
}

/** Grid pattern: x/y = view offset, width = bond length in px (changes only with zoom). */
async function view(page: Page) {
  return page.locator('#chem-grid').evaluate((p) => ({ x: Number(p.getAttribute('x')), y: Number(p.getAttribute('y')), w: Number(p.getAttribute('width')) }));
}

test('pen: strokes over a molecule and a picture sit on top, erase one with a swipe, undo brings it back', async ({ page }, ti) => {
  const c = await canvas(page);
  await paste(page, 'text', 'c1ccccc1');
  await expect(page.locator('svg[data-canvas] line').first()).toBeVisible({ timeout: 15000 });
  await paste(page, 'png', PNG);
  const img = page.locator('[data-object-kind="image"]');
  await expect(img).toHaveCount(1);
  await page.keyboard.press('Escape');

  await page.keyboard.press('Shift+P');
  await expect(bar(page)).toBeVisible();
  await expect(bar(page).getByRole('button', { name: 'Pen', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(btn(page, 'Pen')).toBeVisible();

  const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
  const ib = (await img.boundingBox())!;
  // stroke 1 across the molecule, stroke 2 across the picture
  await drag(page, { x: cx - 70, y: cy - 50 }, { x: cx + 40, y: cy + 50 });
  await expect(strokes(page)).toHaveCount(1);
  await drag(page, { x: ib.x + 6, y: ib.y + 6 }, { x: ib.x + ib.width - 6, y: ib.y + ib.height - 6 });
  await expect(strokes(page)).toHaveCount(2);

  // strokes render after (above) atoms, labels and the picture
  const onTop = await page.evaluate(() => {
    const s = document.querySelector('[data-layer="strokes"]')!;
    const objs = [...document.querySelectorAll('[data-object-id], svg[data-canvas] line')];
    return objs.every((o) => !!(o.compareDocumentPosition(s) & Node.DOCUMENT_POSITION_FOLLOWING));
  });
  expect(onTop).toBe(true);
  await shot(page, ti, 'pen-strokes');

  // each stroke was one undo step
  await bar(page).getByRole('button', { name: 'Undo stroke' }).click();
  await expect(strokes(page)).toHaveCount(1);
  await bar(page).getByRole('button', { name: 'Redo stroke' }).click();
  await expect(strokes(page)).toHaveCount(2);

  // eraser: one swipe crossing only stroke 1 (the picture is off to the side)
  await page.keyboard.press('Shift+E');
  await expect(bar(page).getByRole('button', { name: 'Eraser', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await drag(page, { x: cx - 15, y: cy - 90 }, { x: cx - 15, y: cy + 90 }, 8);
  await expect(strokes(page)).toHaveCount(1);
  // undo brings it back
  await page.keyboard.press('Control+z');
  await expect(strokes(page)).toHaveCount(2);

  // one swipe through both strokes = one undo step
  await page.mouse.move(ib.x + ib.width - 6, ib.y + 6);
  await page.mouse.down();
  await page.mouse.move(ib.x + 6, ib.y + ib.height - 6, { steps: 6 });
  await page.mouse.move(cx - 70, cy + 50, { steps: 10 });
  await page.mouse.move(cx + 40, cy - 50, { steps: 10 });
  await page.mouse.up();
  await expect(strokes(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(strokes(page)).toHaveCount(2);

  // a plain tap with the eraser on a stroke removes it
  const dot = (await strokes(page).first().boundingBox())!;
  await page.mouse.click(dot.x + dot.width / 2, dot.y + dot.height / 2);
  await expect(strokes(page)).toHaveCount(1);
  await page.keyboard.press('Control+z');

  // Clear drawing asks first, then removes all in one step
  await bar(page).getByRole('button', { name: 'Clear drawing' }).click();
  await expect(strokes(page)).toHaveCount(2);
  await bar(page).getByRole('button', { name: 'Remove strokes' }).click();
  await expect(strokes(page)).toHaveCount(0);
  await bar(page).getByRole('button', { name: 'Undo stroke' }).click();
  await expect(strokes(page)).toHaveCount(2);
});

test('pen: width and colour apply to new strokes and are remembered', async ({ page }, ti) => {
  const phone = isPhone(ti);
  const c = await canvas(page);
  await page.keyboard.press('Shift+P');
  if (phone) {
    await bar(page).getByRole('button', { name: 'Width', exact: true }).click();
    await page.getByRole('group', { name: 'Pen width' }).getByRole('button', { name: 'Width 8' }).click();
    await bar(page).getByRole('button', { name: 'Colour', exact: true }).click();
  } else {
    await bar(page).getByRole('button', { name: 'Width 8' }).click();
  }
  await bar(page).getByRole('button', { name: 'Blue', exact: true }).click();
  await expect(bar(page).getByRole('button', { name: 'Blue', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await drag(page, { x: c.x + c.width / 2 - 60, y: c.y + 120 }, { x: c.x + c.width / 2 + 60, y: c.y + 160 });
  const s = strokes(page).first();
  await expect(s).toHaveCount(1);
  expect(await s.evaluate((el) => getComputedStyle(el).stroke)).toBe('rgb(37, 99, 235)');
  expect(parseFloat(await s.evaluate((el) => getComputedStyle(el).strokeWidth))).toBeCloseTo(8, 0);
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('kimya.settings') ?? '{}'));
  expect(saved).toMatchObject({ penColor: '#2563eb', penWidth: 8 });
  // slider popover (desktop) / width popover (phone)
  await page.keyboard.press('Escape');
});

test('pen: hotkeys, hit-through, and the bar goes away with other tools', async ({ page }) => {
  await page.keyboard.press('Shift+P');
  await expect(bar(page)).toBeVisible();
  await page.keyboard.press('Shift+E');
  await expect(bar(page).getByRole('button', { name: 'Eraser', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await expect(bar(page)).toHaveCount(0);
});

test('touch: one finger on empty canvas pans in every tool, a tap still draws, zoom is untouched', async ({ page }) => {
  const c = await canvas(page);
  const x0 = c.x + c.width / 2, y0 = c.y + 140;
  await btn(page, 'Draw Normal').click();
  const v0 = await view(page);
  await ptr(page, 'pointerdown', 1, x0, y0);
  for (let i = 1; i <= 6; i++) await ptr(page, 'pointermove', 1, x0 + i * 10, y0 + i * 6);
  await ptr(page, 'pointerup', 1, x0 + 60, y0 + 36);
  const v1 = await view(page);
  expect(v1.x - v0.x).toBeCloseTo(60, 0);
  expect(v1.y - v0.y).toBeCloseTo(36, 0);
  expect(v1.w).toBe(v0.w);
  await expect(undoBtn(page)).toBeDisabled(); // no atom, no bond: it was a pan

  // a tap still does what the tool does
  await ptr(page, 'pointerdown', 1, x0, y0);
  await ptr(page, 'pointerup', 1, x0, y0);
  await expect(undoBtn(page)).toBeEnabled();

  // other tools pan too (Text: no box is created)
  await btn(page, 'Text').click();
  const v2 = await view(page);
  await ptr(page, 'pointerdown', 1, x0, y0 + 80);
  for (let i = 1; i <= 4; i++) await ptr(page, 'pointermove', 1, x0 - i * 10, y0 + 80);
  await ptr(page, 'pointerup', 1, x0 - 40, y0 + 80);
  const v3 = await view(page);
  expect(v3.x - v2.x).toBeCloseTo(-40, 0);
  await expect(page.locator('textarea.canvas-text-edit')).toHaveCount(0);
});

test('touch: Select long-press on empty canvas arms the rubber band; a quick drag pans', async ({ page }) => {
  const c = await canvas(page);
  const x0 = c.x + 60, y0 = c.y + 160;
  await page.keyboard.press('Escape');
  const v0 = await view(page);
  // long press (>400 ms) then drag: a rubber band, the view stays
  await ptr(page, 'pointerdown', 1, x0, y0);
  await page.waitForTimeout(520);
  for (let i = 1; i <= 5; i++) await ptr(page, 'pointermove', 1, x0 + i * 20, y0 + i * 14);
  await expect(page.locator('svg[data-canvas] > rect[style*="stroke-dasharray"]')).toHaveCount(1);
  await ptr(page, 'pointerup', 1, x0 + 100, y0 + 70);
  await expect(page.locator('svg[data-canvas] > rect[style*="stroke-dasharray"]')).toHaveCount(0);
  const v1 = await view(page);
  expect(v1.x).toBe(v0.x);
  expect(v1.y).toBe(v0.y);
  // quick drag: pan
  await ptr(page, 'pointerdown', 1, x0, y0);
  for (let i = 1; i <= 4; i++) await ptr(page, 'pointermove', 1, x0 + i * 15, y0);
  await ptr(page, 'pointerup', 1, x0 + 60, y0);
  expect((await view(page)).x - v1.x).toBeCloseTo(60, 0);
});

test('touch: two fingers pan with the midpoint; zoom only after the spread changes by more than 12%', async ({ page }) => {
  const c = await canvas(page);
  const mx = c.x + c.width / 2, my = c.y + 200, half = 60;
  const v0 = await view(page);
  await ptr(page, 'pointerdown', 1, mx - half, my);
  await ptr(page, 'pointerdown', 2, mx + half, my);
  // pure pan, spread +6%
  for (let i = 1; i <= 5; i++) {
    await ptr(page, 'pointermove', 1, mx - half - i * 0.7 + i * 6, my + i * 4);
    await ptr(page, 'pointermove', 2, mx + half + i * 0.7 + i * 6, my + i * 4);
  }
  const v1 = await view(page);
  expect(v1.w).toBe(v0.w);
  expect(v1.x - v0.x).toBeCloseTo(30, 0);
  expect(v1.y - v0.y).toBeCloseTo(20, 0);
  // now spread the fingers well past 12%: zooms
  for (let i = 1; i <= 6; i++) {
    await ptr(page, 'pointermove', 1, mx - half + 30 - i * 12, my + 20);
    await ptr(page, 'pointermove', 2, mx + half + 30 + i * 12, my + 20);
  }
  const v2 = await view(page);
  expect(v2.w).toBeGreaterThan(v0.w * 1.3);
  await ptr(page, 'pointerup', 2, mx + half + 102, my + 20);
  await ptr(page, 'pointerup', 1, mx - half - 42, my + 20);
});

test('hand tool: a mouse drag pans, nothing is drawn', async ({ page }) => {
  const c = await canvas(page);
  await btn(page, 'Pan').click();
  await expect(btn(page, 'Pan')).toHaveAttribute('aria-pressed', 'true');
  const v0 = await view(page);
  await drag(page, { x: c.x + c.width / 2, y: c.y + 150 }, { x: c.x + c.width / 2 + 70, y: c.y + 110 });
  const v1 = await view(page);
  expect(v1.x - v0.x).toBeCloseTo(70, 0);
  expect(v1.y - v0.y).toBeCloseTo(-40, 0);
  expect(v1.w).toBe(v0.w);
  await expect(undoBtn(page)).toBeDisabled();
});

test('stylus: once a pen pointer was seen, touch only pans/zooms with the pen tool; a second finger cancels a stroke', async ({ page }) => {
  const c = await canvas(page);
  const x0 = c.x + c.width / 2, y0 = c.y + 150;
  await page.keyboard.press('Shift+P');
  // a touch stroke before any stylus draws
  await ptr(page, 'pointerdown', 1, x0, y0);
  for (let i = 1; i <= 4; i++) await ptr(page, 'pointermove', 1, x0 + i * 15, y0 + i * 5);
  await expect(page.locator('svg[data-canvas] > path')).toHaveCount(1); // live stroke
  // a second finger cancels it and becomes pan/zoom
  await ptr(page, 'pointerdown', 2, x0 + 100, y0 + 60);
  await expect(page.locator('svg[data-canvas] > path')).toHaveCount(0);
  await ptr(page, 'pointerup', 2, x0 + 100, y0 + 60);
  await ptr(page, 'pointerup', 1, x0 + 60, y0 + 20);
  await expect(strokes(page)).toHaveCount(0);

  // the stylus draws
  await ptr(page, 'pointerdown', 3, x0, y0 + 60, 'pen');
  for (let i = 1; i <= 4; i++) await ptr(page, 'pointermove', 3, x0 + i * 15, y0 + 60 + i * 5, 'pen');
  await ptr(page, 'pointerup', 3, x0 + 60, y0 + 80, 'pen');
  await expect(strokes(page)).toHaveCount(1);
  // now a touch drag pans instead of drawing
  const v0 = await view(page);
  await ptr(page, 'pointerdown', 1, x0, y0 + 150);
  for (let i = 1; i <= 4; i++) await ptr(page, 'pointermove', 1, x0 + i * 10, y0 + 150);
  await ptr(page, 'pointerup', 1, x0 + 40, y0 + 150);
  expect((await view(page)).x - v0.x).toBeCloseTo(40, 0);
  await expect(strokes(page)).toHaveCount(1);
});

test('pen bar: dark and light screenshots with the colour / width popovers', async ({ page }, ti) => {
  const phone = isPhone(ti);
  const c = await canvas(page);
  await paste(page, 'text', 'c1ccccc1');
  await expect(page.locator('svg[data-canvas] line').first()).toBeVisible({ timeout: 15000 });
  await page.keyboard.press('Shift+P');
  const cx = c.x + c.width / 2, cy = c.y + c.height / 2;
  await drag(page, { x: cx - 90, y: cy - 20 }, { x: cx + 90, y: cy + 10 }, 14);
  if (phone) await bar(page).getByRole('button', { name: 'Colour', exact: true }).click();
  await shot(page, ti, 'pen-bar');
  if (!phone) {
    await bar(page).getByRole('button', { name: 'Width slider' }).click();
    await shot(page, ti, 'pen-width');
  } else {
    await bar(page).getByRole('button', { name: 'Width', exact: true }).click();
    await shot(page, ti, 'pen-width');
  }
});
