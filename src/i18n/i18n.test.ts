import { describe, expect, it } from 'vitest';
import en from './en.json';
import ar from './ar.json';

const PH = /\{(\w+)\}/g;

describe('tutorial strings', () => {
  it('en and ar have identical keys', () => {
    expect(Object.keys(ar).sort()).toEqual(Object.keys(en).sort());
  });
  it('same placeholders in both languages', () => {
    for (const k of Object.keys(en) as (keyof typeof en)[]) {
      expect([...ar[k].matchAll(PH)].map((m) => m[1]).sort(), k).toEqual([...en[k].matchAll(PH)].map((m) => m[1]).sort());
    }
  });
  it('Arabic has no raw ASCII letters or digits outside placeholders', () => {
    for (const [k, v] of Object.entries(ar)) {
      expect(v.replace(PH, ''), k).not.toMatch(/[A-Za-z0-9]/);
    }
  });
});
