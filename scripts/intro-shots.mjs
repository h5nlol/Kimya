// Screenshots for the intro + tutorial window (src/intro). Drives the real app with Playwright and writes
//   public/intro/{desktop,phone}-{light,dark}/NN.webp   (NN = 01..13, one per tutorial page, see src/intro/pages.ts)
//   src/intro/rings.json                                  (accent-ring rectangles, % of each image; the window draws them)
//
// Usage (needs a running dev server; for the real ADME / docking server start it with KIMYA_SERVER_URL + KIMYA_API_KEY in the
// environment or in the gitignored server/.env.local, which the Vite proxy reads; the key is never printed):
//   npx vite --port 5188 --strictPort
//   node scripts/intro-shots.mjs                           # all four variants
//   node scripts/intro-shots.mjs desktop-light --pages 6,7 # only some variants / pages
//   BASE=http://localhost:5188 DEBUG_DIR=some/dir node scripts/intro-shots.mjs   # DEBUG_DIR also keeps the uncropped PNGs
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const BASE = process.env.BASE ?? 'http://localhost:5188';
const OUT = 'public/intro';
const RINGS_FILE = 'src/intro/rings.json';
const DEBUG_DIR = process.env.DEBUG_DIR;
const args = process.argv.slice(2);
const pagesArg = args.indexOf('--pages');
const PAGES = pagesArg >= 0 ? new Set(args[pagesArg + 1].split(',').map(Number)) : null;
const ONLY = args.filter((a, i) => !a.startsWith('--') && args[i - 1] !== '--pages');

const SIZE = { desktop: [1000, 500], phone: [600, 800] }; // output pixels (aspect = SHOT_AR in src/intro/pages.ts)
const CROP = { desktop: [960, 480], phone: [375, 500] }; // CSS pixels cut from the viewport (desktop crops may also be 1440x720)
const QUALITY = 0.8;
const VARIANTS = {
  'desktop-light': { kind: 'desktop', scheme: 'light' },
  'desktop-dark': { kind: 'desktop', scheme: 'dark' },
  'phone-light': { kind: 'phone', scheme: 'light' },
  'phone-dark': { kind: 'phone', scheme: 'dark' },
};

const IBUPROFEN = 'CC(C)Cc1ccc(cc1)C(C)C(=O)O';
const ASPIRIN = 'CC(=O)Oc1ccccc1C(=O)O';
const VANILLIN = 'COc1cc(C=O)ccc1O';
const INDINAVIR = 'CC(C)(C)NC(=O)[C@@H]1CN(CCN1C[C@@H](C[C@@H](Cc2ccccc2)C(=O)N[C@H]3[C@@H](Cc4ccccc34)O)O)Cc5cccnc5';

const rings = JSON.parse(fs.readFileSync(RINGS_FILE, 'utf8'));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function paste(page, text) {
  await page.evaluate((t) => {
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true }));
  }, text);
}

/** PNG buffer -> WebP buffer, resized, through a canvas in a scratch page (no image library needed). */
async function toWebp(conv, png, w, h) {
  const b64 = await conv.evaluate(async ([data, W, H, q]) => {
    const img = new Image();
    img.src = 'data:image/png;base64,' + data;
    await img.decode();
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const ctx = c.getContext('2d');
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(img, 0, 0, W, H);
    return c.toDataURL('image/webp', q).split(',')[1];
  }, [png.toString('base64'), w, h, QUALITY]);
  return Buffer.from(b64, 'base64');
}

async function union(locs) {
  let u = null;
  for (const l of locs) {
    const b = await l.first().boundingBox();
    if (!b) continue;
    u = u ? { x: Math.min(u.x, b.x), y: Math.min(u.y, b.y), r: Math.max(u.r, b.x + b.width), b: Math.max(u.b, b.y + b.height) } : { x: b.x, y: b.y, r: b.x + b.width, b: b.y + b.height };
  }
  return u;
}

async function run(name, v, browser, conv) {
  const phone = v.kind === 'phone';
  const ctx = await browser.newContext({
    viewport: phone ? { width: 375, height: 812 } : { width: 1440, height: 900 },
    deviceScaleFactor: 2, isMobile: phone, hasTouch: phone, colorScheme: v.scheme, locale: 'en-US',
  });
  await ctx.addInitScript(() => { try { localStorage.setItem('kimya.intro.v1', '1'); } catch { /* ignore */ } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => console.log(`  [${name}] page error: ${e.message}`));
  const dir = path.join(OUT, name);
  fs.mkdirSync(dir, { recursive: true });
  if (DEBUG_DIR) fs.mkdirSync(DEBUG_DIR, { recursive: true });

  /** clip = [x, y, w, h] in CSS px (w, h default to CROP); ringLocs = elements whose union gets the accent ring in the window. */
  const snap = async (n, clip, ringLocs = []) => {
    if (PAGES && !PAGES.has(n)) return;
    await wait(350);
    const [cw, ch] = CROP[v.kind];
    const [x, y, w = cw, h = ch] = clip;
    const nn = String(n).padStart(2, '0');
    if (DEBUG_DIR) fs.writeFileSync(path.join(DEBUG_DIR, `${name}-${nn}-full.png`), await page.screenshot());
    const png = await page.screenshot({ clip: { x, y, width: w, height: h } });
    const [ow, oh] = SIZE[v.kind];
    const webp = await toWebp(conv, png, ow, oh);
    fs.writeFileSync(path.join(dir, `${nn}.webp`), webp);
    const u = ringLocs.length ? await union(ringLocs) : null;
    const inside = u && u.x >= x - 2 && u.y >= y - 2 && u.r <= x + w + 2 && u.b <= y + h + 2;
    if (u && !inside) console.log(`  [${name}] ${nn}: ring target is outside the crop, ring dropped`);
    if (u && inside) {
      const pad = 3;
      const r = [(u.x - pad - x) / w, (u.y - pad - y) / h, (u.r - u.x + 2 * pad) / w, (u.b - u.y + 2 * pad) / h].map((f) => Math.round(f * 1000) / 10);
      rings[v.kind][nn] = r;
    } else delete rings[v.kind][nn];
    console.log(`  [${name}] ${nn}.webp ${(webp.length / 1024).toFixed(0)} KB${u && inside ? ' +ring' : ''}`);
  };

  try {
    const flow = phone ? (await import('./intro-shots-phone.mjs')).flow : (await import('./intro-shots-desktop.mjs')).flow;
    await flow({ page, snap, paste, wait, BASE, IBUPROFEN, ASPIRIN, INDINAVIR, VANILLIN, only: (n) => !PAGES || PAGES.has(n) });
  } catch (e) {
    if (DEBUG_DIR) fs.writeFileSync(path.join(DEBUG_DIR, `${name}-FAIL.png`), await page.screenshot());
    throw e;
  } finally {
    await ctx.close();
  }
}

const browser = await chromium.launch();
const conv = await (await browser.newContext()).newPage();
await conv.goto('about:blank');
for (const [name, v] of Object.entries(VARIANTS)) {
  if (ONLY.length && !ONLY.includes(name)) continue;
  console.log(name);
  await run(name, v, browser, conv);
  fs.writeFileSync(RINGS_FILE, JSON.stringify(rings, null, 2) + '\n');
}
await browser.close();
