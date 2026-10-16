import { test, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

const milestone = process.env.MILESTONE || 'm1';

function shotPath(testInfo: TestInfo, step: string): string {
  const dir = path.join('shots', milestone);
  fs.mkdirSync(dir, { recursive: true });
  return path.join(dir, `${testInfo.project.name}-${step}.png`);
}

type Box = { x: number; y: number; width: number; height: number };

async function findCanvasBox(page: Page): Promise<Box | null> {
  const canvas = page.locator('svg[data-canvas]');
  if ((await canvas.count()) > 0) {
    const box = await canvas.first().boundingBox();
    if (box) return box;
  }
  // Fallback: largest <svg> on the page by bounding box area.
  const svgs = page.locator('svg');
  const n = await svgs.count();
  let best: Box | null = null;
  let bestArea = -1;
  for (let i = 0; i < n; i++) {
    const b = await svgs.nth(i).boundingBox();
    if (b && b.width * b.height > bestArea) {
      bestArea = b.width * b.height;
      best = b;
    }
  }
  return best;
}

test('shell', async ({ page }, testInfo) => {
  try {
    await page.goto('/');
    await page.waitForTimeout(1500);
  } catch {
    // Missing UI or server issue: still take the screenshot.
  }
  await page.screenshot({ path: shotPath(testInfo, '01-empty'), fullPage: false });
});

test('draw', async ({ page }, testInfo) => {
  try {
    await page.goto('/');
    await page.waitForTimeout(1500);

    const box = await findCanvasBox(page);
    if (box) {
      const cx = box.x + box.width / 2;
      const cy = box.y + box.height / 2;

      // Zigzag chain of 6 carbons: 5 bonds of 40px, alternating +30 / -30 degrees.
      const bond = 40;
      const angle = (30 * Math.PI) / 180;
      const points: { x: number; y: number }[] = [{ x: cx, y: cy }];
      for (let i = 1; i <= 5; i++) {
        const prev = points[i - 1];
        const dir = i % 2 === 1 ? 1 : -1;
        points.push({
          x: prev.x + bond * Math.cos(angle),
          y: prev.y + dir * bond * Math.sin(angle),
        });
      }

      // First atom: click at centre.
      await page.mouse.click(points[0].x, points[0].y);

      // Bonds: drag from previous atom to next atom.
      for (let i = 1; i < points.length; i++) {
        const from = points[i - 1];
        const to = points[i];
        await page.mouse.move(from.x, from.y);
        await page.mouse.down();
        await page.mouse.move(to.x, to.y, { steps: 5 });
        await page.mouse.up();
      }
    }
  } catch {
    // Missing UI: keep going so the screenshot is still taken.
  }
  await page.screenshot({ path: shotPath(testInfo, '02-chain'), fullPage: false });
});

// M2+: benzene → fused naphthalene, a radical attached, then the Template Window open.
test('rings', async ({ page }, testInfo) => {
  try {
    await page.goto('/');
    await page.waitForTimeout(1500);
    const box = await findCanvasBox(page);
    if (box) {
      const cx = box.x + box.width / 2 - 40, cy = box.y + box.height / 2;
      await page.getByRole('button', { name: 'Benzene' }).first().click();
      await page.mouse.click(cx, cy);                         // free benzene, pointy-top, centred here
      await page.mouse.click(cx + 40 * Math.cos(Math.PI / 6), cy); // right bond → fuse
      await page.waitForTimeout(300);
      await page.screenshot({ path: shotPath(testInfo, '03-naphthalene') });
      await page.keyboard.press('F5');
      await page.waitForTimeout(3000); // RDKit WASM + thumbnails
      await page.screenshot({ path: shotPath(testInfo, '04-template-window') });
    }
  } catch {
    await page.screenshot({ path: shotPath(testInfo, '03-naphthalene') });
  }
});

// M3+: aspirin pasted as SMILES text → properties panel (phone: sheet expanded); stereo labels on L-alanine.
async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

test('properties', async ({ page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('phone');
  try {
    await page.goto('/');
    await page.waitForTimeout(2500); // RDKit
    await pasteText(page, 'CC(=O)Oc1ccccc1C(=O)O');
    await page.waitForTimeout(800);
    await page.keyboard.press('Escape');
    if (phone) {
      await page.getByText('g/mol').first().click();
      await page.waitForTimeout(400);
    }
    await page.screenshot({ path: shotPath(testInfo, '05-aspirin-properties') });
    if (phone) await page.keyboard.press('Escape');
  } catch {
    await page.screenshot({ path: shotPath(testInfo, '05-aspirin-properties') });
  }
});

// M4+: aspirin → 3D Optimization (Balls and Sticks, then Spacefill).
test('3d', async ({ page }, testInfo) => {
  try {
    await page.goto('/');
    await page.waitForTimeout(2500);
    await pasteText(page, 'CC(=O)Oc1ccccc1C(=O)O');
    await page.waitForTimeout(500);
    await page.getByRole('button', { name: '3D Optimization' }).first().click();
    await page.waitForTimeout(5000); // OCL + MMFF
    await page.screenshot({ path: shotPath(testInfo, '06-3d-ballstick') });
    await page.getByText('Spacefill', { exact: true }).first().click();
    await page.waitForTimeout(800);
    await page.screenshot({ path: shotPath(testInfo, '07-3d-spacefill') });
  } catch {
    await page.screenshot({ path: shotPath(testInfo, '06-3d-ballstick') });
  }
});

// M5+: Save As dialog, then File › Open list.
test('files', async ({ page }, testInfo) => {
  try {
    await page.goto('/');
    await page.waitForTimeout(2500);
    await pasteText(page, 'CC(=O)Oc1ccccc1C(=O)O');
    await page.waitForTimeout(500);
    await page.keyboard.press('Control+s');
    await page.waitForTimeout(400);
    await page.keyboard.type('Aspirin');
    await page.screenshot({ path: shotPath(testInfo, '08-save-as') });
    await page.keyboard.press('Enter');
    await page.waitForTimeout(400);
    await page.keyboard.press('Control+o');
    await page.waitForTimeout(800);
    await page.screenshot({ path: shotPath(testInfo, '09-open') });
  } catch {
    await page.screenshot({ path: shotPath(testInfo, '08-save-as') });
  }
});

// M6+: aspirin → ADME tab → Analyze → expand the Lipinski rule (phone: sheet expanded first).
test('adme', async ({ page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('phone');
  await page.addInitScript(() => {
    try {
      localStorage.setItem('kimya.tutorial', 'skipped');
    } catch {
      // Storage blocked: the tutorial may show, screenshots still run.
    }
  });
  try {
    await page.goto('/');
    await page.waitForTimeout(2500); // RDKit
    await pasteText(page, 'CC(=O)Oc1ccccc1C(=O)O');
    await page.waitForTimeout(800);
    if (phone) {
      await page.getByText('g/mol').first().click();
      await page.waitForTimeout(400);
    }
    await page.getByRole('tab', { name: 'ADME' }).or(page.getByRole('button', { name: 'ADME', exact: true })).first().click({ timeout: 5000 });
    await page.getByRole('button', { name: /^Analyze/ }).first().click({ timeout: 5000 });
    await page.waitForTimeout(1500);
    await page.getByRole('button', { name: /Lipinski/ }).first().click({ timeout: 5000 });
    await page.waitForTimeout(400);
  } catch {
    // Missing UI or server issue: still take the screenshot.
  }
  await page.screenshot({ path: shotPath(testInfo, '10-adme'), fullPage: false });
});

// M6+: caffeine with the Jmol atom palette, 2D then 3D Optimization.
test('colors', async ({ page }, testInfo) => {
  await page.addInitScript((settings) => {
    try {
      localStorage.setItem('kimya.tutorial', 'skipped');
      localStorage.setItem('kimya.settings', settings);
    } catch {
      // Storage blocked: default colours are used.
    }
  }, JSON.stringify({ atomColors: 'jmol' }));
  try {
    await page.goto('/');
    await page.waitForTimeout(2500); // RDKit
    await pasteText(page, 'Cn1cnc2c1c(=O)n(C)c(=O)n2C');
    await page.waitForTimeout(800);
  } catch {
    // Missing UI or server issue: still take the screenshot.
  }
  await page.screenshot({ path: shotPath(testInfo, '11-jmol-2d'), fullPage: false });
  try {
    await page.getByRole('button', { name: '3D Optimization' }).first().click();
    await page.waitForTimeout(5000); // OCL + MMFF
  } catch {
    // Missing UI: still take the screenshot.
  }
  await page.screenshot({ path: shotPath(testInfo, '12-jmol-3d'), fullPage: false });
});

// Q1: canvas objects — add text box, resize it, paste a tiny PNG, screenshot step '13-objects'
test('canvas-objects', async ({ page }, testInfo) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('kimya.tutorial', 'skipped');
    } catch {
      // Storage blocked: the tutorial may show, screenshots still run.
    }
  });
  try {
    await page.goto('/');
    await page.waitForTimeout(2000);

    // Paste aspirin first so the canvas has structure + caption
    await pasteText(page, 'CC(=O)Oc1ccccc1C(=O)O');
    await page.waitForTimeout(600);

    const box = await findCanvasBox(page);
    if (box) {
      // 1. Select Text tool
      const textBtn = page.getByRole('button', { name: 'Text', exact: true }).first();
      if ((await textBtn.count()) > 0) {
        await textBtn.click();
      } else {
        await page.keyboard.press('t');
      }
      await page.waitForTimeout(200);

      // Click above the molecule to add text box
      const tx = box.x + box.width / 2 - 80;
      const ty = box.y + 70;
      await page.mouse.click(tx, ty);
      await page.waitForTimeout(200);

      // Type text into the textarea
      await page.keyboard.type('Aspirin — 180.16 g/mol');
      await page.waitForTimeout(200);

      // Finish editing (press Escape or click outside)
      await page.keyboard.press('Escape');
      await page.waitForTimeout(300);

      // 2. Resize it via handle
      const handle = page.locator('rect[data-handle="se"]').or(page.locator('rect[data-handle="e"]')).first();
      if ((await handle.count()) > 0) {
        const hb = await handle.boundingBox();
        if (hb) {
          const hx = hb.x + hb.width / 2;
          const hy = hb.y + hb.height / 2;
          await page.mouse.move(hx, hy);
          await page.mouse.down();
          await page.mouse.move(hx + 40, hy + 20, { steps: 5 });
          await page.mouse.up();
          await page.waitForTimeout(300);
        }
      }

      // 3. Paste a tiny PNG via a synthetic paste event with a File in DataTransfer
      await page.evaluate(() => {
        const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
        const bin = atob(pngBase64);
        const bytes = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
        const file = new File([bytes], 'sample.png', { type: 'image/png' });
        const dt = new DataTransfer();
        dt.items.add(file);
        window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
      });
      await page.waitForTimeout(800);
    }
  } catch {
    // Missing UI: still take the screenshot.
  }
  await page.screenshot({ path: shotPath(testInfo, '13-objects'), fullPage: false });
});

