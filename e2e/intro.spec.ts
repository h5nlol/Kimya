import { test, expect, type Page, type TestInfo } from '@playwright/test';
import fs from 'node:fs';
import path from 'node:path';

// Intro + tutorial window (src/intro): first-visit auto-open, navigation and labels, EN/AR (RTL), phone vs desktop and light vs dark
// screenshots, reduced motion, reopening from Help. Screenshots of the window -> shots/intro/.
// Starts with an empty localStorage (the other specs start with the intro already seen, see playwright.config.ts).
test.use({ storageState: { cookies: [], origins: [] } });
test.setTimeout(90_000); // the first page load of a cold dev server is slow

const isPhone = (t: TestInfo) => t.project.name.startsWith('phone');
const variant = (t: TestInfo) => t.project.name; // desktop-light | desktop-dark | phone-light | phone-dark = the public/intro/ folder names
const TOTAL = 14;

function shot(page: Page, testInfo: TestInfo, name: string) {
  const dir = path.join('shots', 'intro');
  fs.mkdirSync(dir, { recursive: true });
  return page.screenshot({ path: path.join(dir, `${testInfo.project.name}-${name}.png`) });
}

const win = (page: Page) => page.locator('.intro[role="dialog"]'); // not by name: the name follows the language
const title = (page: Page) => win(page).locator('.intro-title');
const left = (page: Page) => win(page).locator('.intro-prev');
const right = (page: Page) => win(page).locator('.intro-next');
const count = (page: Page) => win(page).locator('.intro-count');

async function open(page: Page) {
  await page.goto('/');
  await expect(win(page)).toBeVisible();
}

/** Help > Introduction & tutorial: menu bar on desktop, drawer on phone. */
async function reopen(page: Page, phone: boolean) {
  if (phone) {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await page.locator('.drawer .acc-head', { hasText: /^Help$/ }).click();
  } else {
    await page.getByRole('menuitem', { name: 'Help', exact: true }).click();
  }
  await page.getByRole('menuitem', { name: 'Introduction & tutorial' }).click();
}

test('opens on the first visit and remembers that it was closed', async ({ page }) => {
  await open(page);
  await expect(title(page)).toHaveText('Welcome to Kimya 1.1');
  await expect(win(page)).toContainText('A free chemistry workspace for pharmacy students');
  await expect(win(page)).toContainText('Made by Al-Hassan, third-year pharmacy student.');
  await expect(win(page)).not.toContainText(/universit|college/i);
  await expect(win(page).locator('.intro-new')).toHaveText('New in 1.1 Kimya can now guess how a molecule smells.'); // only the smell feature is announced
  await expect(count(page)).toHaveText(`1 / ${TOTAL}`);
  expect(await page.evaluate(() => localStorage.getItem('kimya.intro.v1'))).toBeNull(); // stored when it is closed
  await left(page).click();
  await expect(win(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('kimya.intro.v1'))).toBe('1');
  await page.reload();
  await page.waitForSelector('svg[data-canvas]');
  await expect(win(page)).toHaveCount(0);
});

test('Close / Previous / Next / Start drawing: labels switch and the buttons navigate', async ({ page }) => {
  await open(page);
  await expect(left(page)).toHaveText('Close');
  await expect(right(page)).toHaveText('Next');
  await right(page).click();
  await expect(count(page)).toHaveText(`2 / ${TOTAL}`);
  await expect(title(page)).toHaveText('Draw atoms and bonds');
  await expect(left(page)).toHaveText('Previous');
  await right(page).click();
  await expect(title(page)).toHaveText('Rings and templates');
  await left(page).click();
  await expect(title(page)).toHaveText('Draw atoms and bonds');
  await left(page).click();
  await expect(left(page)).toHaveText('Close'); // back on page 1
  await expect(title(page)).toHaveText('Welcome to Kimya 1.1');
  for (let i = 1; i < TOTAL; i++) await right(page).click();
  await expect(count(page)).toHaveText(`${TOTAL} / ${TOTAL}`);
  await expect(right(page)).toHaveText('Start drawing');
  await expect(left(page)).toHaveText('Previous');
  await right(page).click();
  await expect(win(page)).toHaveCount(0);
});

test('every page has a title, a subtitle and a screenshot (device + theme variant) that loads', async ({ page }, testInfo) => {
  await open(page);
  const seen = new Set<string>();
  for (let n = 2; n <= TOTAL; n++) {
    await right(page).click();
    const t = await title(page).innerText();
    expect(seen.has(t), t).toBe(false);
    seen.add(t);
    expect((await win(page).locator('.intro-sub').innerText()).length).toBeGreaterThan(30);
    const img = win(page).locator('.intro-frame img');
    expect(await img.getAttribute('src')).toBe(`/intro/${variant(testInfo)}/${String(n - 1).padStart(2, '0')}.webp`);
    await expect.poll(() => img.evaluate((i: HTMLImageElement) => i.complete && i.naturalWidth > 0)).toBe(true);
  }
});

test('the Smell tutorial page follows Targets and names the tab and the button', async ({ page }) => {
  await open(page);
  for (let n = 2; n <= 9; n++) await right(page).click();
  await expect(title(page)).toHaveText('Predict smell');
  await expect(count(page)).toHaveText(`9 / ${TOTAL}`);
  await expect(win(page).locator('.intro-sub')).toContainText('Smell tab');
  await expect(win(page).locator('.intro-sub')).toContainText('vanillin');
  await left(page).click();
  await expect(title(page)).toHaveText('Predict targets');
  await right(page).click();
  await right(page).click();
  await expect(title(page)).toHaveText('3D view');
});

test('Esc closes; arrow keys turn the pages', async ({ page }) => {
  await open(page);
  await page.keyboard.press('ArrowRight');
  await expect(count(page)).toHaveText(`2 / ${TOTAL}`);
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('ArrowLeft');
  await expect(count(page)).toHaveText(`2 / ${TOTAL}`);
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('ArrowLeft'); // stays on page 1
  await expect(count(page)).toHaveText(`1 / ${TOTAL}`);
  await page.keyboard.press('Escape');
  await expect(win(page)).toHaveCount(0);
});

test('English <-> Arabic: RTL window, chemistry text stays LTR', async ({ page }, testInfo) => {
  await open(page);
  await win(page).getByRole('button', { name: 'العربية' }).click();
  await expect(win(page)).toHaveAttribute('dir', 'rtl');
  await expect(win(page)).toHaveAttribute('lang', 'ar');
  await expect(title(page)).toHaveText('أهلاً بك في كيميا 1.1');
  await expect(win(page)).toContainText('الحسن');
  await expect(win(page).locator('.intro-new')).toContainText('جديد في 1.1');
  await expect(left(page)).toHaveText('إغلاق');
  await expect(right(page)).toContainText('التالي');
  await expect(win(page).locator('.intro-sub bdi[dir="ltr"]')).toHaveText('ADME'); // the abbreviation stays Latin and LTR
  await expect(count(page)).toHaveAttribute('dir', 'ltr');
  await page.waitForTimeout(2000);
  await shot(page, testInfo, '1-ar');
  await page.keyboard.press('ArrowLeft'); // in RTL, left = next
  await expect(count(page)).toHaveText(`2 / ${TOTAL}`);
  await expect(left(page)).toHaveText('السابق');
  await expect(win(page).locator('.intro-sub bdi[dir="ltr"]').first()).toHaveText('Draw Normal');
  await page.waitForTimeout(300);
  await shot(page, testInfo, '2-ar');
  await page.keyboard.press('ArrowRight'); // and right = previous
  await expect(count(page)).toHaveText(`1 / ${TOTAL}`);
  await win(page).getByRole('button', { name: 'English' }).click();
  await expect(win(page)).toHaveAttribute('dir', 'ltr');
  await expect(title(page)).toHaveText('Welcome to Kimya 1.1');
});

test('the logo draws itself, and shows its final state at once for reduced motion', async ({ page }, testInfo) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await open(page);
  await expect(win(page).locator('.wordmark path')).toHaveCount(5);
  expect(await win(page).locator('.wordmark path').first().evaluate((p) => getComputedStyle(p).animationName)).toContain('wm-trace');
  await page.keyboard.press('Escape');

  await page.emulateMedia({ reducedMotion: 'reduce' });
  await reopen(page, isPhone(testInfo));
  const p = win(page).locator('.wordmark path').first();
  expect(await p.evaluate((e) => getComputedStyle(e).animationName)).toBe('none');
  expect(await p.evaluate((e) => getComputedStyle(e).fillOpacity)).toBe('1');
});

test('reopen from Help > Introduction & tutorial, always at page 1', async ({ page }, testInfo) => {
  await open(page);
  await right(page).click();
  await page.keyboard.press('Escape');
  await expect(win(page)).toHaveCount(0);
  await reopen(page, isPhone(testInfo));
  await expect(win(page)).toBeVisible();
  await expect(title(page)).toHaveText('Welcome to Kimya 1.1');
});

test('layout: centred modal on desktop, full-screen sheet with 44 px targets on phone', async ({ page }, testInfo) => {
  await open(page);
  await page.waitForTimeout(2200); // the logo finishes drawing
  await shot(page, testInfo, '1');
  const box = (await win(page).boundingBox())!;
  const vp = page.viewportSize()!;
  if (isPhone(testInfo)) {
    expect(Math.round(box.width)).toBe(vp.width);
    expect(Math.round(box.height)).toBe(vp.height);
    const targets = [left(page), right(page), win(page).getByRole('button', { name: 'English' }), win(page).getByRole('button', { name: 'العربية' }), win(page).getByRole('button', { name: 'Close window' })];
    for (const b of targets) {
      const bb = (await b.boundingBox())!;
      expect(bb.height).toBeGreaterThanOrEqual(43.5);
      expect(bb.width).toBeGreaterThanOrEqual(43.5);
    }
  } else {
    expect(box.width).toBeLessThanOrEqual(880.5);
    expect(box.height).toBeLessThanOrEqual(640.5);
    expect(Math.abs(box.x + box.width / 2 - vp.width / 2)).toBeLessThan(1.5);
    expect(Math.abs(box.y + box.height / 2 - vp.height / 2)).toBeLessThan(1.5);
    expect(await win(page).evaluate((e) => getComputedStyle(e).boxShadow)).toBe('none');
  }
  // the wordmark takes the theme ink, never white on light
  const fill = await win(page).locator('.wordmark path').first().evaluate((e) => getComputedStyle(e).fill);
  const red = Number(fill.match(/\d+/)![0]);
  expect(testInfo.project.name.endsWith('dark') ? red > 180 : red < 80).toBe(true);
  for (let n = 2; n <= TOTAL; n++) {
    await right(page).click();
    if ([2, 9, 12, 14].includes(n)) { await page.waitForTimeout(300); await shot(page, testInfo, String(n)); }
  }
});

test('phone: swipe turns the pages', async ({ page, context }, testInfo) => {
  test.skip(!isPhone(testInfo), 'touch swipe');
  await open(page);
  const cdp = await context.newCDPSession(page);
  const swipe = async (x0: number, x1: number, y: number) => {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let i = 1; i <= 6; i++) await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + ((x1 - x0) * i) / 6, y }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  };
  await swipe(300, 60, 400); // swipe left = next
  await expect(count(page)).toHaveText(`2 / ${TOTAL}`);
  await swipe(60, 300, 400); // swipe right = previous
  await expect(count(page)).toHaveText(`1 / ${TOTAL}`);
  await swipe(200, 205, 400); // a tap-sized move does nothing
  await expect(count(page)).toHaveText(`1 / ${TOTAL}`);
});
