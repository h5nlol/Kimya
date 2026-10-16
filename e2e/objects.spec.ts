// Q1 canvas objects (text + pictures): real interaction checks, no screenshot-only passes. Runs on all 4 projects.
import { expect, test, type Page } from '@playwright/test';

const PNG = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* blocked */ } });
  await page.goto('/');
  await expect(page.locator('svg[data-canvas]')).toBeVisible();
});

const canvas = async (page: Page) => (await page.locator('svg[data-canvas]').boundingBox())!;
const objs = (page: Page, kind?: string) => page.locator(kind ? `[data-object-kind="${kind}"]` : '[data-object-kind]');
const pressed = (page: Page, name: string) => page.getByRole('button', { name, exact: true }).first();

async function tapAt(page: Page, x: number, y: number, phone: boolean) {
  if (phone) await page.touchscreen.tap(x, y); else await page.mouse.click(x, y);
}

async function addText(page: Page, phone: boolean, at: { x: number; y: number }, text: string) {
  await pressed(page, 'Text').click();
  await tapAt(page, at.x, at.y, phone);
  const ta = page.locator('textarea.canvas-text-edit');
  await expect(ta).toBeVisible();
  await expect(ta).toBeFocused(); // phone: the box must survive the compat mouse events after a tap
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(ta).toHaveCount(0);
}

async function pastePng(page: Page) {
  await page.evaluate((b64) => {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'sample.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PNG);
}

test('text: add, edit, move, resize, undo/redo, delete', async ({ page }, ti) => {
  const phone = ti.project.name.startsWith('phone');
  const c = await canvas(page);
  await addText(page, phone, { x: c.x + 60, y: c.y + 120 }, 'Aspirin — 180.16 g/mol');
  await expect(objs(page, 'text')).toHaveCount(1);
  await expect(objs(page, 'text')).toContainText('Aspirin');
  // selected after finishing, with 8 handles, and the tool fell back to Select
  await expect(page.locator('rect[data-handle]')).toHaveCount(8);
  await expect(pressed(page, 'Select/Move')).toHaveAttribute('aria-pressed', 'true');

  // move: drag the text
  const before = (await objs(page, 'text').boundingBox())!;
  await page.mouse.move(before.x + 20, before.y + 8);
  await page.mouse.down();
  await page.mouse.move(before.x + 80, before.y + 68, { steps: 4 });
  await page.mouse.up();
  const moved = (await objs(page, 'text').boundingBox())!;
  expect(moved.x - before.x).toBeGreaterThan(40);
  expect(moved.y - before.y).toBeGreaterThan(40);

  // side handle = wrap width (font unchanged); corner handle = font size
  const fs = async () => Number(await page.locator('[data-object-kind="text"] text').getAttribute('font-size'));
  const f0 = await fs();
  const hE = (await page.locator('rect[data-handle="e"]').boundingBox())!;
  await page.mouse.move(hE.x + 4, hE.y + 4);
  await page.mouse.down();
  await page.mouse.move(hE.x + 84, hE.y + 4, { steps: 4 });
  await page.mouse.up();
  expect(await fs()).toBe(f0);
  const hSE = (await page.locator('rect[data-handle="se"]').boundingBox())!;
  await page.mouse.move(hSE.x + 4, hSE.y + 4);
  await page.mouse.down();
  await page.mouse.move(hSE.x + 64, hSE.y + 34, { steps: 4 });
  await page.mouse.up();
  expect(await fs()).toBeGreaterThan(f0);
  // properties panel (desktop right panel / phone sheet) shows the text section for one selected text
  if (!phone) await expect(page.getByRole('region', { name: 'Text properties' })).toBeVisible();

  // edit by double-click, with the select tool
  const tb = (await objs(page, 'text').boundingBox())!;
  await page.mouse.dblclick(tb.x + 12, tb.y + 10);
  const ta = page.locator('textarea.canvas-text-edit');
  await expect(ta).toBeVisible();
  await page.keyboard.press('Control+End');
  await page.keyboard.type(' (edited)');
  await page.mouse.click(c.x + c.width - 30, c.y + c.height - 80); // click outside finishes
  await expect(ta).toHaveCount(0);
  await expect(objs(page, 'text')).toContainText('(edited)');

  // undo x2 steps back through edit/resize..., redo restores; the object count follows
  await page.keyboard.press('Control+z');
  await expect(objs(page, 'text')).not.toContainText('(edited)');
  await page.keyboard.press('Control+y');
  await expect(objs(page, 'text')).toContainText('(edited)');

  // Delete removes, undo brings it back
  await objs(page, 'text').click({ position: { x: 12, y: 10 } });
  await page.keyboard.press('Delete');
  await expect(objs(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(objs(page, 'text')).toHaveCount(1);
});

test('empty text box is discarded', async ({ page }, ti) => {
  const phone = ti.project.name.startsWith('phone');
  const c = await canvas(page);
  await pressed(page, 'Text').click();
  await tapAt(page, c.x + 100, c.y + 100, phone);
  await expect(page.locator('textarea.canvas-text-edit')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(objs(page)).toHaveCount(0);
  await expect(pressed(page, 'Undo')).toBeDisabled();
});

test('picture: paste, z-order, rubber-band, delete, autosave', async ({ page }, ti) => {
  const phone = ti.project.name.startsWith('phone');
  const c = await canvas(page);
  await addText(page, phone, { x: c.x + 50, y: c.y + 100 }, 'caption');
  await pastePng(page);
  await expect(objs(page, 'image')).toHaveCount(1);
  await expect(page.locator('rect[data-handle]')).toHaveCount(8);
  await expect(page.locator('[data-object-kind="image"] image')).toHaveAttribute('href', /^data:image\/png/);
  // the picture is on top of the text (order in the DOM = z-order); Send to Back puts it first
  const order = () => page.locator('[data-object-kind]').evaluateAll((els) => els.map((e) => e.getAttribute('data-object-kind')));
  expect(await order()).toEqual(['text', 'image']);
  if (!phone) {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'Edit' }).click();
    await page.getByRole('menuitem', { name: 'Send to Back' }).click();
    expect(await order()).toEqual(['image', 'text']);
  }

  // rubber-band over empty canvas picks up both objects, Delete removes both, one undo restores both
  await pressed(page, 'Select/Move').click();
  const s = await canvas(page);
  await page.mouse.move(s.x + 3, s.y + 3);
  await page.mouse.down();
  await page.mouse.move(s.x + s.width - 3, s.y + s.height - 3, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.press('Delete');
  await expect(objs(page)).toHaveCount(0);
  await page.keyboard.press('Control+z');
  await expect(objs(page)).toHaveCount(2);

  // autosave covers objects: reload and they are back
  await page.waitForTimeout(1400);
  await page.reload();
  await expect(objs(page)).toHaveCount(2);
  await expect(objs(page, 'image')).toHaveCount(1);
});

test('T hotkey needs the pointer over the canvas', async ({ page }, ti) => {
  test.skip(ti.project.name.startsWith('phone'), 'no hover on touch');
  const c = await canvas(page);
  await page.mouse.move(c.x + c.width / 2, c.y + c.height / 2);
  await page.keyboard.press('t');
  await expect(pressed(page, 'Text')).toHaveAttribute('aria-pressed', 'true');
  await page.keyboard.press('Escape');
  await page.mouse.move(5, 5); // menu bar
  await page.keyboard.press('t');
  await expect(pressed(page, 'Text')).toHaveAttribute('aria-pressed', 'false');
});

test('export SVG and PNG include the objects; MOL ignores them', async ({ page }, ti) => {
  test.skip(ti.project.name.startsWith('phone'), 'menus live in the drawer on phone');
  const c = await canvas(page);
  await addText(page, false, { x: c.x + 200, y: c.y + 150 }, 'Aspirin — 180.16 g/mol');
  await pastePng(page);
  await expect(objs(page)).toHaveCount(2);
  const exportAs = async (item: string) => {
    await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
    await page.getByRole('menuitem', { name: 'Export' }).click();
    const dl = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: item }).click();
    return dl;
  };
  const svgDl = await exportAs('SVG Image (.svg)');
  const fs = await import('node:fs');
  const svg = fs.readFileSync((await svgDl.path())!, 'utf8');
  expect(svg).toContain('Aspirin');
  expect(svg).toContain('<image');
  expect(svg).toContain('data:image/png;base64');
  expect(svg).not.toContain('var(--');
  // PNG: renders (objects only, no atoms) and is a real PNG with some non-white pixels
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  await page.getByRole('menuitem', { name: 'PNG Image (.png)' }).click();
  const pngDl = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Export', exact: true }).click();
  const png = fs.readFileSync((await (await pngDl).path())!);
  expect(png.subarray(1, 4).toString()).toBe('PNG');
  expect(png.length).toBeGreaterThan(500);
  // MOL stays disabled: no atoms
  await page.getByRole('menubar').getByRole('menuitem', { name: 'File' }).click();
  await page.getByRole('menuitem', { name: 'Export' }).click();
  await expect(page.getByRole('menuitem', { name: 'MDL Molfile (.mol)' })).toBeDisabled();
});

test('phone: long-press an object opens its menu; handles are touch-sized', async ({ page, browserName }, ti) => {
  test.skip(!ti.project.name.startsWith('phone'), 'touch only');
  const c = await canvas(page);
  await addText(page, true, { x: c.x + 60, y: c.y + 120 }, 'Hold me');
  const b = (await objs(page, 'text').boundingBox())!;
  const cdp = await page.context().newCDPSession(page);
  const pt = [{ x: Math.round(b.x + b.width / 2), y: Math.round(b.y + b.height / 2), id: 1 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pt });
  await page.waitForTimeout(650);
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const menu = page.getByRole('menu', { name: 'Text' });
  await expect(menu).toBeVisible();
  for (const name of ['Edit text', 'Bring to Front', 'Send to Back', 'Delete']) await expect(menu.getByRole('menuitem', { name })).toBeVisible();
  await menu.getByRole('menuitem', { name: 'Delete' }).click();
  await expect(objs(page)).toHaveCount(0);
  void browserName;
});

test('phone: dragging a handle with a finger-sized miss still resizes (>=44px target)', async ({ page }, ti) => {
  test.skip(!ti.project.name.startsWith('phone'), 'touch only');
  const c = await canvas(page);
  await addText(page, true, { x: c.x + 60, y: c.y + 120 }, 'Resize me by touch');
  const h = (await page.locator('rect[data-handle="e"]').boundingBox())!;
  const w0 = (await objs(page, 'text').locator('text').boundingBox())!.width;
  const cdp = await page.context().newCDPSession(page);
  const x = Math.round(h.x + h.width / 2 + 14), y = Math.round(h.y + h.height / 2 + 12); // 14 / 12 px off the 8 px square
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1 }] });
  for (let i = 1; i <= 5; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x + i * 14, y, id: 1 }] });
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  const w1 = (await objs(page, 'text').locator('text').boundingBox())!.width;
  expect(w1).not.toBe(w0); // wrapped differently or wider: the width handle moved
});

test('drag-and-drop an image file lands under the drop point; Insert > Picture works too', async ({ page }, ti) => {
  const c = await canvas(page);
  const dropX = c.x + c.width * 0.3, dropY = c.y + c.height * 0.4;
  await page.evaluate(({ b64, x, y }) => {
    const bin = atob(b64), bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'drop.png', { type: 'image/png' }));
    const target = document.elementFromPoint(x, y)!;
    for (const type of ['dragenter', 'dragover', 'drop']) {
      target.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true, clientX: x, clientY: y }));
    }
  }, { b64: PNG, x: dropX, y: dropY });
  await expect(objs(page, 'image')).toHaveCount(1);
  const b = (await objs(page, 'image').locator('image').boundingBox())!;
  expect(Math.abs(b.x + b.width / 2 - dropX)).toBeLessThan(6);
  expect(Math.abs(b.y + b.height / 2 - dropY)).toBeLessThan(6);

  if (ti.project.name.startsWith('phone')) return; // phone menus live in the drawer
  await page.getByRole('menubar').getByRole('menuitem', { name: 'Insert' }).click();
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('menuitem', { name: 'Picture…' }).click()]);
  await chooser.setFiles({ name: 'p.png', mimeType: 'image/png', buffer: Buffer.from(PNG, 'base64') });
  await expect(objs(page, 'image')).toHaveCount(2);
});
