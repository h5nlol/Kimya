// One-off: download the ChEMBL multitask model (q8 ONNX) + its target id list into public/models/,
// then build public/models/targets_37_names.json {CHEMBLxxx: {name, organism, type}} through the ChEMBL REST target endpoint.
// Run: node scripts/fetch-target-names.mjs   (needs network; outputs are committed and shipped, the app never needs GitHub for them)
import { mkdir, writeFile } from 'node:fs/promises';

const MODEL_URL = 'https://chembl.github.io/chembl_multitask_model/chembl_37_multitask_q8.onnx';
const MODEL_BYTES = 3138010; // verified in research/targets.md
const IDS_URL = 'https://raw.githubusercontent.com/chembl/chembl_multitask_model/main/trained_models/chembl_37/targets_37_all.json';
const API = 'https://www.ebi.ac.uk/chembl/api/data/target.json';
const out = new URL('../public/models/', import.meta.url);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const bytes = async (url) => {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url}: HTTP ${r.status}`);
  return Buffer.from(await r.arrayBuffer());
};

await mkdir(out, { recursive: true });

const model = await bytes(MODEL_URL);
if (model.length !== MODEL_BYTES) throw new Error(`model is ${model.length} bytes, expected ${MODEL_BYTES}`);
await writeFile(new URL('chembl_37_multitask_q8.onnx', out), model);

const idsBuf = await bytes(IDS_URL);
await writeFile(new URL('targets_37_all.json', out), idsBuf);
const ids = JSON.parse(idsBuf.toString('utf8'));
console.log(`model ${model.length} B, ${ids.length} targets`);

const names = {};
const BATCH = 100; // the id list goes in the URL, so keep it short; limit=1000 is the API maximum per page
for (let i = 0; i < ids.length; i += BATCH) {
  const batch = ids.slice(i, i + BATCH);
  const url = `${API}?target_chembl_id__in=${batch.join(',')}&limit=1000&only=target_chembl_id,pref_name,organism,target_type`;
  let data;
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url);
    if (r.ok) { data = await r.json(); break; }
    if (attempt >= 3 || (r.status !== 429 && r.status !== 503)) throw new Error(`${url}: HTTP ${r.status}`);
    await sleep(2000 * 2 ** attempt);
  }
  for (const t of data.targets) names[t.target_chembl_id] = { name: t.pref_name ?? t.target_chembl_id, organism: t.organism ?? '', type: t.target_type ?? '' };
  console.log(`names ${Math.min(i + BATCH, ids.length)}/${ids.length}`);
  await sleep(1100); // EBI fair use: at most 1 request per second
}

const missing = ids.filter((id) => !names[id]);
if (missing.length) console.warn(`no name for ${missing.length} targets: ${missing.join(', ')}`);

const file = {
  source: 'ChEMBL REST API, /target endpoint (https://www.ebi.ac.uk/chembl/api/data/target)',
  date: new Date().toISOString().slice(0, 10),
  license: 'MIT (https://github.com/chembl/chembl_multitask_model) for the model; ChEMBL data CC BY-SA 3.0',
  model: 'chembl_37_multitask_q8.onnx',
  targets: names,
};
await writeFile(new URL('targets_37_names.json', out), JSON.stringify(file) + '\n');
console.log(`wrote ${Object.keys(names).length} names`);
