import { describe, expect, it } from 'vitest';
import { emptyDoc, addAtom, addBond } from '../chem/model';
import { ringCount, snapshot, stepDone } from './detect';

function ring(n: number) {
  let d = emptyDoc();
  const ids: number[] = [];
  for (let i = 0; i < n; i++) { const r = addAtom(d, 'C', i, 0); d = r.doc; ids.push(r.id); }
  for (let i = 0; i < n; i++) d = addBond(d, ids[i], ids[(i + 1) % n]).doc;
  return d;
}

describe('tutorial detection', () => {
  it('counts rings', () => {
    expect(ringCount(emptyDoc())).toBe(0);
    expect(ringCount(ring(6))).toBe(1);
  });
  it('bond step needs a new bond and a new history entry', () => {
    const base = snapshot(emptyDoc(), 0, false);
    const r = addAtom(addAtom(emptyDoc(), 'C', 0, 0).doc, 'C', 1, 0);
    const two = addBond(r.doc, 1, r.id).doc;
    expect(stepDone(0, base, { ...snapshot(two, 0, false), propsVisible: false })).toBe(false); // loaded, not drawn
    expect(stepDone(0, base, { ...snapshot(two, 1, false), propsVisible: false })).toBe(true);
  });
  it('ring step needs a new ring', () => {
    const base = snapshot(emptyDoc(), 1, false);
    expect(stepDone(1, base, { ...snapshot(ring(6), 2, false), propsVisible: false })).toBe(true);
    expect(stepDone(1, base, { ...base, hist: 2, propsVisible: false })).toBe(false);
  });
});
