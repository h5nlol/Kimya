// Pure helpers for the target predictor (no DOM, no Worker): fingerprint → model input, scores → top-k.
// Model facts (read from the .onnx itself): one input named "input", float32 shape [1024] (rank 1, not [1,1024]);
// 798 outputs named by ChEMBL target id, each float32 shape [1]. The graph ends in a sigmoid, so outputs already are probabilities.

export const FP_BITS = 1024;
export const INPUT_NAME = 'input';

/** RDKit get_morgan_fp() returns a string of '0'/'1' characters. */
export function fpToFloat32(bits: string): Float32Array {
  if (bits.length !== FP_BITS) throw new Error(`Fingerprint has ${bits.length} bits, expected ${FP_BITS}`);
  const out = new Float32Array(FP_BITS);
  for (let i = 0; i < FP_BITS; i++) out[i] = bits.charCodeAt(i) === 49 ? 1 : 0;
  return out;
}

export const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));

/** True when the values cannot be probabilities (outside [0, 1]) and therefore must be logits. */
export const looksLikeLogits = (values: ArrayLike<number>): boolean => {
  for (let i = 0; i < values.length; i++) if (values[i] < 0 || values[i] > 1) return true;
  return false;
};

/** Highest `k` scores. Applies the logistic function only if the values are logits (never to values that are already probabilities). */
export function topK(ids: readonly string[], scores: ArrayLike<number>, k: number): { id: string; prob: number }[] {
  if (ids.length !== scores.length) throw new Error('Model output count does not match the target list');
  const logits = looksLikeLogits(scores);
  return ids
    .map((id, i) => ({ id, prob: logits ? sigmoid(scores[i]) : scores[i] }))
    .sort((a, b) => b.prob - a.prob || (a.id < b.id ? -1 : 1))
    .slice(0, k);
}

// ---- Ranking by "how unusually high is this score for this target" ----
// Measured in scripts/eval-targets.mjs on 85 approved drugs (see src/targets/eval/summary.json): raw probability finds a known target in the
// top 10 for only 12% of drugs because the outputs are not calibrated across targets. The logit z-score below did best (36%).

export type Baseline = Record<string, { mean: number; std: number; lm: number; ls: number }>;
export type Ranked = { id: string; prob: number; z: number };

const LOGIT_CLAMP = 1e-6;
const MIN_LS = 0.05; // floor on the baseline spread so a near-constant target cannot dominate
export const logit = (p: number) => { const q = Math.min(Math.max(p, LOGIT_CLAMP), 1 - LOGIT_CLAMP); return Math.log(q / (1 - q)); };

/** z = (logit(p) - mean of logit over typical drug-like molecules) / their std. Targets missing from the baseline are skipped. */
export function rankByLogitZ(ids: readonly string[], probs: ArrayLike<number>, baseline: Baseline, k: number): Ranked[] {
  if (ids.length !== probs.length) throw new Error('Model output count does not match the target list');
  const out: Ranked[] = [];
  for (let i = 0; i < ids.length; i++) {
    const b = baseline[ids[i]];
    if (b) out.push({ id: ids[i], prob: probs[i], z: (logit(probs[i]) - b.lm) / Math.max(b.ls, MIN_LS) });
  }
  return out.sort((a, b) => b.z - a.z || (a.id < b.id ? -1 : 1)).slice(0, k);
}

/** Bar fill 0..1 for a z-score: 0 at "typical", full at Z_FULL standard deviations above typical. */
export const Z_FULL = 8;
export const zToFill = (z: number) => Math.min(Math.max(z / Z_FULL, 0), 1);
