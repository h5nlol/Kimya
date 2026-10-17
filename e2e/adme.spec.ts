import { expect, test, type Page } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// P7: ibuprofen → ADME tab → Analyze → screenshots of the SwissADME-level panel → shots/p7/
const IBU = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';

async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

test('adme v2: ibuprofen', async ({ page }, testInfo) => {
  const phone = testInfo.project.name.startsWith('phone');
  const dir = path.join('shots', 'p7');
  fs.mkdirSync(dir, { recursive: true });
  const shot = (step: string) => page.screenshot({ path: path.join(dir, `${testInfo.project.name}-${step}.png`) });
  await page.addInitScript(() => {
    try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* storage blocked */ }
  });
  await page.goto('/');
  await page.waitForTimeout(2500); // RDKit
  await pasteText(page, IBU);
  await page.waitForTimeout(800);
  if (phone) {
    await page.getByText('g/mol').first().click();
    await page.waitForTimeout(400);
    await page.locator('.sheet-head').focus();
    await page.keyboard.press('ArrowUp'); // 50% → 90%
    await page.waitForTimeout(300);
  }
  await page.getByRole('tab', { name: 'ADME' }).or(page.getByRole('button', { name: 'ADME', exact: true })).first().click();
  await page.getByRole('button', { name: /^Analyze/ }).first().click();
  const results = page.locator('.adme-results');
  await expect(results).toBeVisible({ timeout: 15000 });
  await expect(results).toContainText('C13H18O2');
  await expect(results).toContainText('206.28 g/mol');
  await expect(results).toContainText('37.30 Å²');
  await expect(results.getByText('Soluble').first()).toBeVisible();
  await expect(results).toContainText('MW<250'); // leadlike
  await page.waitForTimeout(300);

  // shoot the panel top to bottom: scroll whichever ancestor actually scrolls (the panel on desktop, the sheet on phone)
  const body = page.locator('.props-body.adme');
  const scroll = (y: number) => body.evaluate((el, top) => {
    let n: HTMLElement | null = el;
    while (n && !(n.scrollHeight > n.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(n).overflowY))) n = n.parentElement;
    if (!n) return { sh: 0, ch: 0 };
    n.scrollTop = top;
    return { sh: n.scrollHeight, ch: n.clientHeight };
  }, y);
  const { sh, ch } = await scroll(0);
  const steps = Math.min(8, Math.max(1, Math.ceil(sh / Math.max(1, ch - 60))));
  for (let i = 0; i < steps; i++) {
    await scroll(i * (ch - 60));
    await page.waitForTimeout(150);
    await shot(`adme-0${i + 1}`);
  }

  // an info popover (tap, not hover)
  await scroll(0);
  const info = page.getByRole('button', { name: 'About ESOL' }).or(page.getByRole('button', { name: 'About Log S (ESOL)' })).first();
  await info.scrollIntoViewIfNeeded();
  await info.click();
  await expect(page.locator('.apop')).toContainText('Delaney');
  await page.waitForTimeout(200);
  await shot('adme-popover');
  await page.keyboard.press('Escape');
  await expect(page.locator('.apop')).toHaveCount(0);
});
