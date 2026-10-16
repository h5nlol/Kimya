// One-off: fetch RDKit's PAINS + Brenk SMARTS and write src/chem/alerts/{pains,brenk}.json.
// Run: node scripts/fetch-alerts.mjs   (needs network; output is committed, the app never calls GitHub)
import { mkdir, writeFile } from 'node:fs/promises';

const RAW = 'https://raw.githubusercontent.com/rdkit/rdkit/Release_2026_09_1/';
const LICENSE = 'BSD-3-Clause (RDKit, https://github.com/rdkit/rdkit/blob/Release_2026_09_1/license.txt)';
const out = new URL('../src/chem/alerts/', import.meta.url);
const get = async (path) => {
  const r = await fetch(RAW + path);
  if (!r.ok) throw new Error(`${path}: HTTP ${r.status}`);
  return r.text();
};

// PAINS: Data/Pains/wehi_pains.csv, lines like  "SMARTS","<regId=name(14)>"   (Baell & Holloway 2010)
const painsPath = 'Data/Pains/wehi_pains.csv';
const pains = (await get(painsPath)).split(/\r?\n/).filter(Boolean).map((line) => {
  const m = /^"(.*)","<regId=(.*?)(?:\(\d+\))?>"$/.exec(line);
  if (!m) throw new Error(`bad PAINS line: ${line}`);
  return { name: m[2], smarts: m[1] };
});

// Brenk: hard-coded `const FilterData_t BRENK[] = { {"name", "smarts", 0, ""}, ... };`  (Brenk et al. 2008)
const brenkPath = 'Code/GraphMol/FilterCatalog/Filters.cpp';
const cpp = await get(brenkPath);
const start = cpp.indexOf('const FilterData_t BRENK[]');
const body = cpp.slice(start, cpp.indexOf('};', start));
const brenk = [...body.matchAll(/\{"([^"]+)",\s*"([^"]+)",\s*\d+,\s*"[^"]*"\}/g)].map((m) => ({ name: m[1], smarts: m[2] }));

const write = (file, source, patterns) =>
  writeFile(new URL(file, out), JSON.stringify({ source, license: LICENSE, patterns }, null, 0) + '\n');
await mkdir(out, { recursive: true });
await write('pains.json', `${RAW}${painsPath} (Baell & Holloway, J. Med. Chem. 2010, 53, 2719)`, pains);
await write('brenk.json', `${RAW}${brenkPath} (Brenk et al., ChemMedChem 2008, 3, 435)`, brenk);
console.log(`PAINS ${pains.length}, Brenk ${brenk.length}`);
