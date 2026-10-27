// Shared by e2e/smell.spec.ts and e2e/smell-shots.spec.ts: draw a SMILES and open the Smell tab.
import { expect, type Page } from '@playwright/test';

export const VANILLIN = 'COc1cc(C=O)ccc1O';
export const IBU = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
export async function pasteText(page: Page, text: string) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

/** Open the app with `smiles` drawn and the Smell tab showing. */
export async function openSmell(page: Page, phone: boolean, smiles: string) {
  await page.goto('/');
  await page.waitForTimeout(2500); // RDKit
  // a cold dev server can load RDKit late and drop the first paste: paste again until something is drawn
  await expect(async () => {
    await pasteText(page, smiles);
    await expect(page.locator('[data-bond-id]')).not.toHaveCount(0, { timeout: 4000 });
  }).toPass({ timeout: 40_000, intervals: [500] });
  await page.waitForTimeout(500);
  if (phone) {
    await page.getByText('g/mol').first().click();
    await page.waitForTimeout(400);
    await page.locator('.sheet-head').focus();
    await page.keyboard.press('ArrowUp');
    await page.waitForTimeout(300);
  }
  await page.getByRole('tab', { name: 'Smell' }).first().click();
}
