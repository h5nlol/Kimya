// One-off evaluation of how to RANK the ChEMBL multitask model's 798 outputs.
//   node scripts/eval-targets.mjs --fetch   needs network: builds the two fixtures in src/targets/eval/ (1 request/s to ChEMBL REST)
//   node scripts/eval-targets.mjs           offline: runs the real model + real RDKit, prints the strategy table,
//                                           writes public/models/targets_37_baseline.json and src/targets/eval/{summary,results}.json
//
// Validation set (validation.json): approved small-molecule drugs; the truth is ChEMBL's own curated drug mechanism table
//   (/mechanism, parent molecule -> target), restricted to human single-protein targets that are among the model's 798 outputs.
// Reference set (reference.json): 500 molecules sampled from ChEMBL (seeded; 250 clinical-phase >= 1, 250 other small molecules with <= 1 Ro5
//   violation and 15-45 heavy atoms), never one that is in the validation set. It is only used to learn each target's typical output.
// Caveat: the model was trained on ChEMBL, so approved drugs are probably in its training data; hit rates are optimistic for novel molecules.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const models = new URL('../public/models/', import.meta.url);
const evalDir = new URL('../src/targets/eval/', import.meta.url);
const API = 'https://www.ebi.ac.uk/chembl/api/data';
const N_REF = 500;
const SEED = 20261016;

const NAMES = [
  'imatinib', 'nilotinib', 'dasatinib', 'gefitinib', 'erlotinib', 'afatinib', 'osimertinib', 'lapatinib', 'vemurafenib', 'dabrafenib',
  'ibrutinib', 'tofacitinib', 'ruxolitinib', 'baricitinib', 'crizotinib', 'palbociclib', 'axitinib', 'olaparib',
  'celecoxib', 'rofecoxib', 'etoricoxib', 'indomethacin', 'diclofenac', 'naproxen', 'ibuprofen',
  'haloperidol', 'risperidone', 'aripiprazole', 'sulpiride', 'metoclopramide', 'domperidone', 'pramipexole', 'ropinirole',
  'sildenafil', 'tadalafil', 'vardenafil', 'roflumilast', 'apremilast',
  'propranolol', 'atenolol', 'metoprolol', 'salbutamol', 'formoterol', 'clonidine', 'tamsulosin', 'prazosin',
  'tamoxifen', 'raloxifene', 'bicalutamide', 'enzalutamide', 'dexamethasone', 'spironolactone', 'anastrozole', 'letrozole', 'exemestane',
  'fluoxetine', 'sertraline', 'citalopram', 'paroxetine', 'methylphenidate', 'atomoxetine', 'reboxetine',
  'donepezil', 'galantamine', 'selegiline', 'moclobemide', 'captopril', 'enalaprilat', 'losartan', 'candesartan',
  'cetirizine', 'loratadine', 'famotidine', 'ranitidine', 'sitagliptin', 'saxagliptin',
  'morphine', 'fentanyl', 'naloxone', 'naltrexone', 'buprenorphine', 'rimonabant', 'ondansetron', 'sumatriptan', 'buspirone',
  'tiotropium', 'ipratropium', 'acetazolamide', 'dorzolamide', 'allopurinol', 'febuxostat', 'methotrexate', 'trimethoprim',
  'ticagrelor', 'rivaroxaban', 'apixaban', 'dabigatran', 'rosiglitazone', 'pioglitazone', 'fenofibrate', 'dapagliflozin', 'empagliflozin',
  'maraviroc', 'plerixafor', 'aprepitant', 'bosentan', 'caffeine', 'theophylline', 'lenalidomide', 'thalidomide', 'sunitinib', 'sorafenib',
  'mifepristone', 'bortezomib', 'vorinostat', 'finasteride', 'simvastatin', 'atorvastatin', 'omeprazole', 'warfarin', 'diazepam',
];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let last = 0;
async function get(path) {
  const url = `${API}/${path}`;
  for (let attempt = 0; ; attempt++) {
    const wait = 1100 - (Date.now() - last);
    if (wait > 0) await sleep(wait);
    last = Date.now();
    const r = await fetch(url);
    if (r.ok) return r.json();
    if (attempt >= 3 || (r.status !== 429 && r.status < 500)) throw new Error(`${url}: HTTP ${r.status}`);
    await sleep(2000 * 2 ** attempt);
  }
}

const rng = (a) => () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

async function rdkit() {
  const init = require('@rdkit/rdkit');
  return (init.default ?? init)();
}

/** Canonical SMILES of the largest fragment (longest SMILES piece), or null when RDKit cannot read it. */
function canon(R, smiles) {
  const big = smiles.split('.').sort((x, y) => y.length - x.length)[0];
  const m = R.get_mol(big);
  if (!m) return null;
  try { return m.get_smiles(); } finally { m.delete(); }
}

async function fetchFixtures() {
  const R = await rdkit();
  const names = JSON.parse(readFileSync(new URL('targets_37_names.json', models), 'utf8')).targets;
  const ids798 = new Set(JSON.parse(readFileSync(new URL('targets_37_all.json', models), 'utf8')));
  const vfile = new URL('validation.json', evalDir);
  mkdirSync(evalDir, { recursive: true });
  const validation = [];
  const skipped = [];
  const reuse = existsSync(vfile) && !process.argv.includes('--refetch-validation');
  if (reuse) validation.push(...JSON.parse(readFileSync(vfile, 'utf8')).drugs);
  for (const name of reuse ? [] : NAMES) {
    const mol = await get(`molecule.json?pref_name__iexact=${encodeURIComponent(name)}&only=molecule_chembl_id,pref_name,max_phase,molecule_structures`);
    const m = mol.molecules.find((x) => x.molecule_structures?.canonical_smiles);
    if (!m) { skipped.push(`${name}: no molecule`); continue; }
    const mech = await get(`mechanism.json?parent_molecule_chembl_id=${m.molecule_chembl_id}&limit=100&only=target_chembl_id,mechanism_of_action,action_type`);
    const targets = [...new Set(mech.mechanisms.map((x) => x.target_chembl_id))]
      .filter((id) => ids798.has(id) && names[id]?.organism === 'Homo sapiens' && names[id]?.type === 'SINGLE PROTEIN');
    if (!targets.length) { skipped.push(`${name} ${m.molecule_chembl_id}: no mechanism target among the 798 outputs`); continue; }
    const smiles = canon(R, m.molecule_structures.canonical_smiles);
    if (!smiles) { skipped.push(`${name}: RDKit cannot read SMILES`); continue; }
    validation.push({
      name: m.pref_name.toLowerCase(), chembl: m.molecule_chembl_id, smiles,
      targets: targets.map((id) => ({ id, name: names[id].name })),
      mechanism: [...new Set(mech.mechanisms.filter((x) => targets.includes(x.target_chembl_id)).map((x) => x.mechanism_of_action))],
    });
    console.log(`${name}: ${targets.join(',')}`);
  }
  if (!reuse) writeFileSync(vfile, JSON.stringify({
    source: 'ChEMBL REST /molecule (pref_name) + /mechanism (parent_molecule_chembl_id); targets filtered to human single proteins among the 798 model outputs',
    date: new Date().toISOString().slice(0, 10), drugs: validation,
  }, null, 1));
  const drugIds = new Set(validation.map((v) => v.chembl));
  const drugSmiles = new Set(validation.map((v) => v.smiles));

  // reference: random pages of ChEMBL, seeded
  const rand = rng(SEED);
  const sets = [
    ['clinical', 'max_phase__gte=1&molecule_type=Small%20molecule', 250],
    ['other', 'molecule_properties__num_ro5_violations__lte=1&molecule_properties__heavy_atoms__gte=15&molecule_properties__heavy_atoms__lte=45&molecule_type=Small%20molecule', N_REF - 250],
  ];
  const reference = [];
  const seen = new Set(drugSmiles);
  for (const [label, filter, want] of sets) {
    const total = (await get(`molecule.json?${filter}&limit=1&only=molecule_chembl_id`)).page_meta.total_count;
    let got = 0;
    while (got < want) {
      const offset = Math.floor(rand() * (total - 20));
      const page = await get(`molecule.json?${filter}&limit=20&offset=${offset}&only=molecule_chembl_id,molecule_structures`).catch((e) => { console.warn(String(e).slice(0, 120)); return { molecules: [] }; }); // a page that keeps failing is skipped
      for (const m of page.molecules.sort(() => rand() - 0.5).slice(0, 5)) { // at most 5 per page: spreads the sample
        if (got >= want || drugIds.has(m.molecule_chembl_id) || !m.molecule_structures?.canonical_smiles) continue;
        const smiles = canon(R, m.molecule_structures.canonical_smiles);
        if (!smiles || seen.has(smiles)) continue;
        seen.add(smiles);
        reference.push({ chembl: m.molecule_chembl_id, smiles, set: label });
        got++;
      }
    }
    console.log(`reference ${label}: ${got} of ${total}`);
  }
  writeFileSync(new URL('reference.json', evalDir), JSON.stringify({
    source: 'ChEMBL REST /molecule, random pages (seeded), minus every validation drug', seed: SEED, date: new Date().toISOString().slice(0, 10), molecules: reference,
  }, null, 1));
  console.log(`validation ${validation.length} drugs, reference ${reference.length} molecules`);
  console.log('skipped:\n' + skipped.join('\n'));
}

// ---------- evaluation ----------
const mean = (a) => a.reduce((s, x) => s + x, 0) / a.length;
const std = (a, m) => Math.sqrt(a.reduce((s, x) => s + (x - m) ** 2, 0) / a.length);
const median = (a) => { const s = [...a].sort((x, y) => x - y); const h = s.length >> 1; return s.length % 2 ? s[h] : (s[h - 1] + s[h]) / 2; };
const logit = (p) => { const q = Math.min(Math.max(p, 1e-6), 1 - 1e-6); return Math.log(q / (1 - q)); };
const EPS = 1e-4; // floor for std / mean so a near-constant target cannot dominate
const QN = 21; // compact quantiles: 0, 5, ..., 100 %

async function evaluate() {
  const ort = await import('onnxruntime-web');
  const R = await rdkit();
  const ids = JSON.parse(readFileSync(new URL('targets_37_all.json', models), 'utf8'));
  const names = JSON.parse(readFileSync(new URL('targets_37_names.json', models), 'utf8')).targets;
  // drugs with more than 4 curated targets (sunitinib, sorafenib) are left out: with that many acceptable answers a hit means little
  const val = JSON.parse(readFileSync(new URL('validation.json', evalDir), 'utf8')).drugs.filter((d) => d.targets.length <= 4);
  const ref = JSON.parse(readFileSync(new URL('reference.json', evalDir), 'utf8')).molecules;
  const session = await ort.InferenceSession.create(new Uint8Array(readFileSync(new URL('chembl_37_multitask_q8.onnx', models))), { executionProviders: ['wasm'] });
  const order = session.outputNames; // the order the app sees
  const col = new Map(order.map((id, i) => [id, i]));

  const score = async (smiles) => {
    const mol = R.get_mol(smiles);
    const bits = mol.get_morgan_fp(JSON.stringify({ radius: 2, nBits: 1024 }));
    mol.delete();
    const fp = Float32Array.from(bits, (c) => (c === '1' ? 1 : 0));
    const out = await session.run({ input: new ort.Tensor('float32', fp, [1024]) });
    return Float32Array.from(order, (n) => out[n].data[0]);
  };
  const V = [];
  for (const d of val) V.push(await score(d.smiles));
  const Rf = [];
  for (const m of ref) Rf.push(await score(m.smiles));
  const T = order.length;

  const base = order.map((_, j) => {
    const xs = Rf.map((r) => r[j]);
    const m = mean(xs);
    const ls = xs.map(logit);
    const lm = mean(ls);
    return { m, s: std(xs, m), lm, ls: std(ls, lm), sorted: [...xs].sort((a, b) => a - b) };
  });
  const pctExact = (j, x) => { // mid-rank percentile in the exact reference distribution
    const s = base[j].sorted;
    let lo = 0, hi = s.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (s[mid] < x) lo = mid + 1; else hi = mid; }
    let up = lo;
    while (up < s.length && s[up] <= x) up++;
    return (lo + up) / 2 / s.length;
  };
  const quant = base.map((b) => Array.from({ length: QN }, (_, k) => b.sorted[Math.round((k / (QN - 1)) * (b.sorted.length - 1))]));
  const pctCompact = (j, x) => { // piecewise-linear through the stored quantiles; above the max -> 1 + overshoot in std units (keeps order)
    const q = quant[j];
    if (x <= q[0]) return 0;
    if (x >= q[QN - 1]) return 1 + (x - q[QN - 1]) / Math.max(base[j].s, EPS);
    let k = 0;
    while (q[k + 1] < x) k++;
    const span = q[k + 1] - q[k];
    return (k + (span > 0 ? (x - q[k]) / span : 0)) / (QN - 1);
  };

  const strategies = {
    'raw probability': (p) => p,
    'lift (p / mean)': (p, j) => p / Math.max(base[j].m, EPS),
    'difference (p - mean)': (p, j) => p - base[j].m,
    'z-score ((p - mean) / std)': (p, j) => (p - base[j].m) / Math.max(base[j].s, EPS),
    'logit z-score': (p, j) => (logit(p) - base[j].lm) / Math.max(base[j].ls, 0.05),
    'percentile (exact reference)': (p, j) => pctExact(j, p) + 1e-6 * ((p - base[j].m) / Math.max(base[j].s, EPS)),
    'percentile (21 stored quantiles)': (p, j) => pctCompact(j, p),
  };

  const results = {};
  const detail = {};
  for (const [label, f] of Object.entries(strategies)) {
    const ranks = val.map((d, i) => {
      const sc = Array.from(V[i], (p, j) => f(p, j));
      const rankOf = (id) => 1 + sc.reduce((n, s, j) => n + (s > sc[col.get(id)] ? 1 : 0), 0);
      return Math.min(...d.targets.map((t) => rankOf(t.id)));
    });
    const hit = (k) => ranks.filter((r) => r <= k).length / ranks.length;
    results[label] = { top1: hit(1), top5: hit(5), top10: hit(10), medianRank: median(ranks) };
    detail[label] = ranks;
  }

  const pc = (x) => `${Math.round(x * 100)}%`;
  console.log(`\nvalidation: ${val.length} approved drugs; reference: ${ref.length} molecules; chance for top-10 = ${(10 / T * 100).toFixed(1)}%`);
  console.log('strategy'.padEnd(36) + 'top-1'.padStart(7) + 'top-5'.padStart(7) + 'top-10'.padStart(8) + 'median rank'.padStart(13));
  for (const [label, r] of Object.entries(results)) console.log(label.padEnd(36) + pc(r.top1).padStart(7) + pc(r.top5).padStart(7) + pc(r.top10).padStart(8) + String(r.medianRank).padStart(13));
  console.log('\nper drug (best acceptable target rank): raw | lift | z | pct');
  val.forEach((d, i) => console.log(`${d.name.padEnd(16)} ${d.targets.map((t) => t.id.replace('CHEMBL', '')).join(',').padEnd(24)} ${[0, 1, 3, 5].map((k) => String(detail[Object.keys(strategies)[k]][i]).padStart(4)).join(' ')}`));

  // best SHIPPABLE strategy by top-10 hit rate, then top-5, then median rank (the exact-reference percentile would need all 500 rows per target)
  const best = Object.entries(results).filter(([l]) => l !== 'percentile (exact reference)')
    .sort(([, a], [, b]) => b.top10 - a.top10 || b.top5 - a.top5 || a.medianRank - b.medianRank)[0][0];
  console.log(`\nbest by top-10: ${best}`);

  const r4 = (x) => Math.round(x * 1e5) / 1e5;
  const r3 = (x) => Math.round(x * 1e3) / 1e3;
  const targets = {};
  order.forEach((id, j) => { targets[id] = { mean: r4(base[j].m), std: r4(base[j].s), lm: r3(base[j].lm), ls: r3(base[j].ls) }; });
  writeFileSync(new URL('targets_37_baseline.json', models), JSON.stringify({
    note: 'Per-target output of the shipped model over a reference set of drug-like ChEMBL molecules (scripts/eval-targets.mjs). mean/std: of the probability; lm/ls: mean/std of logit(p), which is what the app ranks by.',
    n: ref.length, targets,
  }));
  const date = new Date().toISOString().slice(0, 10);
  writeFileSync(new URL('summary.json', evalDir), JSON.stringify({
    date, drugs: val.length, reference: ref.length, chanceTop10: Math.round((10 / T) * 1000) / 1000, strategy: best, ...results[best], table: results,
  }, null, 1));
  writeFileSync(new URL('results.json', evalDir), JSON.stringify({
    date, note: 'rank of the best curated target (1 = top of 798) per drug and strategy',
    perDrug: val.map((d, i) => ({ name: d.name, targets: d.targets.map((t) => t.id), ranks: Object.fromEntries(Object.keys(strategies).map((l) => [l, detail[l][i]])) })),
  }, null, 1));
}

if (process.argv.includes('--fetch')) await fetchFixtures();
else if (existsSync(new URL('validation.json', evalDir))) await evaluate();
else console.error('Fixtures missing: run with --fetch first.');
