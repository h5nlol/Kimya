// P5 validation gate: redock indinavir (MK1) into 1HSG through the real DockPanel UI in headless Chromium.
// Usage: node scripts/dock-gate.mjs [--base=http://localhost:5179] [--src=pdb|cif] [--profile=quick|standard] [--seed=N] [--smiles=...] [--phone] [--timeout=600]
// --src=cif downloads 1HSG.cif from RCSB (the same path the app uses); pdb uses the bundled fixture.
// Prints one JSON line (top pose RMSD to the crystal pose, scores, timings) and exits 1 when RMSD > 2.5 Å.
import { chromium } from '@playwright/test';

const arg = (k, d) => (process.argv.find((a) => a.startsWith(`--${k}=`)) ?? `--${k}=${d}`).split(/=(.*)/s)[1];
const base = arg('base', 'http://localhost:5179');
const src = arg('src', 'pdb');
const profile = arg('profile', 'standard');
const seed = arg('seed', '');
const smiles = arg('smiles', '');
const phone = process.argv.includes('--phone');
const timeout = Number(arg('timeout', 600)) * 1000;

const browser = await chromium.launch();
const ctx = await browser.newContext(phone ? { viewport: { width: 375, height: 812 }, isMobile: true, hasTouch: true } : { viewport: { width: 1280, height: 900 } });
const page = await ctx.newPage();
page.on('pageerror', (e) => console.error('[pageerror]', e.message));
await page.goto(`${base}/dock-dev?src=${src}${phone ? '&phone=1' : ''}${seed ? `&seed=${seed}` : ''}${smiles ? `&smiles=${encodeURIComponent(smiles)}` : ''}`);
const isolated = await page.evaluate(() => ({ crossOriginIsolated, sab: typeof SharedArrayBuffer, cores: navigator.hardwareConcurrency }));
await page.waitForFunction(() => window.__dock?.ready, null, { timeout: 60000 });
await page.getByRole('button', { name: profile === 'quick' ? 'Quick' : 'Standard', exact: true }).click();

const t0 = Date.now();
await page.getByRole('button', { name: 'Start docking' }).click();
let maxStall = 0;
let last = { pct: -1, t: Date.now() };
const outcome = await Promise.race([
  page.waitForFunction(() => window.__dock?.result, null, { timeout, polling: 500 }).then(() => 'done'),
  page.locator('.dock-alert-error').waitFor({ timeout }).then(() => 'error'),
  (async () => {
    // UI liveness: the main thread must keep answering while Vina runs
    for (;;) {
      await new Promise((r) => setTimeout(r, 1000));
      const probe = await Promise.race([page.evaluate(() => performance.now()).then(() => 'ok'), new Promise((r) => setTimeout(() => r('frozen'), 3000))]);
      if (probe === 'frozen') maxStall = Math.max(maxStall, 3);
      const pct = await page.locator('[role=progressbar]').getAttribute('aria-valuenow').catch(() => null);
      if (pct !== null && Number(pct) !== last.pct) last = { pct: Number(pct), t: Date.now() };
    }
  })(),
]);
const wall = (Date.now() - t0) / 1000;
if (outcome === 'error') {
  console.log(JSON.stringify({ status: 'ERROR', message: await page.locator('.dock-alert-error').innerText(), isolated }));
  await browser.close();
  process.exit(2);
}
const r = await page.evaluate(() => {
  const res = window.__dock.result;
  return { poses: res.poses.map((p) => ({ mode: p.mode, kcal: p.affinityKcalMol, rmsd: p.rmsdToCrystal })), engineMs: res.durationMs, threads: res.threads, hbonds: res.hBonds.length, contacts: res.interactingResidues.length, box: res.box };
});
const top = r.poses[0];
const best = r.poses.reduce((m, p) => (p.rmsd !== undefined && (m === null || p.rmsd < m.rmsd) ? p : m), null);
const pass = top.rmsd !== undefined && top.rmsd <= 2.5;
console.log(JSON.stringify({ status: pass ? 'PASS' : 'FAIL', top, bestOf9: best, wallSeconds: wall, uiStalls: maxStall, engineSeconds: r.engineMs / 1000, threads: r.threads, profile, src, phone, seed, isolated, hbonds: r.hbonds, contacts: r.contacts, box: r.box, poses: r.poses }));
await browser.close();
process.exit(pass ? 0 : 1);
