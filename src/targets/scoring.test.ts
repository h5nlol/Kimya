import { describe, expect, it } from 'vitest';
import { fpToFloat32, logit, looksLikeLogits, rankByLogitZ, sigmoid, topK, zToFill } from './scoring';

describe('fpToFloat32', () => {
  it('maps a 1024-char bit string to 0/1 floats', () => {
    const bits = '1' + '0'.repeat(1022) + '1';
    const f = fpToFloat32(bits);
    expect(f).toBeInstanceOf(Float32Array);
    expect(f.length).toBe(1024);
    expect([f[0], f[1], f[1022], f[1023]]).toEqual([1, 0, 0, 1]);
    expect(f.reduce((a, b) => a + b, 0)).toBe(2);
  });
  it('rejects the wrong length', () => {
    expect(() => fpToFloat32('101')).toThrow(/1024/);
  });
});

describe('topK', () => {
  const ids = ['A', 'B', 'C', 'D'];
  it('keeps probabilities untouched (no sigmoid) and sorts descending', () => {
    const top = topK(ids, [0.2, 0.9, 0.5, 0.7], 3);
    expect(top.map((t) => t.id)).toEqual(['B', 'D', 'C']);
    expect(top[0].prob).toBeCloseTo(0.9);
  });
  it('applies sigmoid when the values are logits', () => {
    const top = topK(ids, [-2, 3, 0, 1], 2);
    expect(top.map((t) => t.id)).toEqual(['B', 'D']);
    expect(top[0].prob).toBeCloseTo(sigmoid(3));
    expect(top[0].prob).toBeLessThan(1);
  });
  it('detects logits only outside [0, 1]', () => {
    expect(looksLikeLogits([0, 0.5, 1])).toBe(false);
    expect(looksLikeLogits([0.2, 1.0001])).toBe(true);
    expect(looksLikeLogits([-0.01, 0.4])).toBe(true);
  });
  it('rejects mismatched lengths', () => {
    expect(() => topK(ids, [0.1], 2)).toThrow();
  });
});

describe('rankByLogitZ', () => {
  const baseline = {
    A: { mean: 0.5, std: 0.1, lm: 0, ls: 1 },     // typical output 0.5
    B: { mean: 0.01, std: 0.01, lm: -4.6, ls: 0.5 }, // rarely high
    C: { mean: 0.2, std: 0.1, lm: -1.4, ls: 1 },
  };
  it('ranks by unusualness, not by raw probability', () => {
    const top = rankByLogitZ(['A', 'B', 'C'], [0.9, 0.2, 0.3], baseline, 3);
    expect(top[0].id).toBe('B'); // 0.2 is rare for B, 0.9 is only +2.2 for A
    expect(top.map((t) => t.id)).toEqual(['B', 'A', 'C']);
    expect(top[0].prob).toBeCloseTo(0.2);
    expect(top[0].z).toBeCloseTo((logit(0.2) + 4.6) / 0.5);
  });
  it('skips ids without a baseline, respects k, and rejects mismatched lengths', () => {
    expect(rankByLogitZ(['A', 'X'], [0.5, 0.99], baseline, 5).map((t) => t.id)).toEqual(['A']);
    expect(rankByLogitZ(['A', 'B', 'C'], [0.5, 0.5, 0.5], baseline, 1).length).toBe(1);
    expect(() => rankByLogitZ(['A'], [0.1, 0.2], baseline, 1)).toThrow();
  });
  it('floors a tiny baseline spread and clamps probabilities of exactly 0 and 1', () => {
    const r = rankByLogitZ(['Z'], [1], { Z: { mean: 0.5, std: 0, lm: 0, ls: 0 } }, 1)[0];
    expect(Number.isFinite(r.z)).toBe(true);
  });
  it('maps z to a 0..1 bar fill', () => {
    expect([zToFill(-3), zToFill(0), zToFill(4), zToFill(99)]).toEqual([0, 0, 0.5, 1]);
  });
});
