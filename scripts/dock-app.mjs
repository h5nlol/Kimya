// End-to-end docking through the real app (no testbench): Protein tab -> 1HSG -> "Draw in 2D" (MK1 from RCSB) -> Dock -> Start docking.
// Use against `vite preview` to prove the production build (lazy chunks, workers, COOP/COEP headers) really docks.
// Usage: node scripts/dock-app.mjs [--base=http://localhost:5181] [--profile=quick|standard] [--phone]
import { chromium } from '@playwright/test';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split('=')[1];
const base = arg('base', 'http://localhost:5181');
const profile = arg('profile', 'standard');
const phone = process.argv.includes('--phone');

const browser = await chromium.launch();
const ctx = await browser.newContext(phone ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } : { viewport: { width: 1440, height: 900 } });
await ctx.addInitScript(() => { try { localStorage.setItem('kimya.tutorial', 'skipped'); } catch { /* ignore */ } });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
await page.goto(base);
console.error('isolated:', await page.evaluate(() => crossOriginIsolated));
await page.getByRole('button', { name: '3D Optimization' }).first().click();
await page.getByRole('tab', { name: 'Protein' }).click();
const box = page.getByLabel('Search the PDB');
await box.fill('1HSG');
await box.press('Enter');
await page.locator('.prot-row', { hasText: '1HSG' }).first().click();
await page.locator('.msp-sequence').waitFor({ timeout: 60000 });
const bar = page.locator('.prot-bar');
if (phone) await bar.getByRole('button', { name: 'Info' }).click();
const card = page.locator('.prot-info-card');
await card.getByRole('button', { name: 'Draw in 2D' }).first().click();
await page.waitForTimeout(8000); // sketch receives MK1 (RCSB chem-comp SMILES)
console.error('atoms in status:', await page.locator('.statusbar, .sheet-line').first().innerText().catch(() => '?'));
if (phone) { await card.getByRole('button', { name: 'Show in 2D' }).click(); await page.getByRole('button', { name: '3D Optimization' }).first().click().catch(() => {}); }
const dockBtn = bar.getByRole('button', { name: 'Dock' });
if (!(await page.locator('.dock-panel').isVisible())) await dockBtn.click();
await page.locator('.dock-panel').waitFor({ timeout: 30000 });
await page.getByRole('button', { name: profile === 'quick' ? 'Quick' : 'Standard', exact: true }).click();
const t0 = Date.now();
await page.getByRole('button', { name: 'Start docking' }).click();
const phases = [];
const poll = setInterval(async () => {
  const t = await page.locator('.dock-progress-text').innerText().catch(() => '');
  const key = t.replace(/[0-9]+%/, 'N%');
  if (t && phases.at(-1)?.[1] !== key) phases.push([((Date.now() - t0) / 1000).toFixed(1), key]);
}, 500);
await Promise.race([
  page.locator('.dock-results').waitFor({ timeout: 600000 }),
  page.locator('.dock-alert-error').waitFor({ timeout: 600000 }).then(async () => { throw new Error(await page.locator('.dock-alert-error').innerText()); }),
]);
const rows = await page.locator('.dock-table tbody tr').allInnerTexts();
clearInterval(poll);
console.log(JSON.stringify({ phases, profile, phone, seconds: (Date.now() - t0) / 1000, header: await page.locator('.dock-duration').innerText(), top: rows[0].replace(/\s+/g, ' '), rows: rows.length, errors: errors.filter((e) => !/Download the React DevTools/.test(e)).slice(0, 5) }));
await browser.close();
