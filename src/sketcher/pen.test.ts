// Q3: pen layer. Maths (RDP, segment distance, eraser hit), reducer (one undo step per stroke / eraser gesture), export order.
import { describe, expect, it } from 'vitest';
import type { Action, AppState, Stroke } from '../types';
import * as M from '../chem/model';
import { initialState, reducer } from '../state';
import { toSVG } from '../io/export';
import { segDist, segSegDist, simplify, strokeHit, strokePath, strokesHit } from './pen';

const run = (s: AppState, ...as: Action[]) => as.reduce(reducer, s);
const stroke = (id: number, pts: number[], width = 0.1): Stroke => ({ id, pts, color: '#2563eb', width });

describe('pen maths', () => {
  it('segDist: point to segment, clamped at the ends', () => {
    expect(segDist({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 2, y: 0 })).toBeCloseTo(1);
    expect(segDist({ x: 5, y: 0 }, { x: 0, y: 0 }, { x: 2, y: 0 })).toBeCloseTo(3);
    expect(segDist({ x: 1, y: 1 }, { x: 0, y: 0 }, { x: 0, y: 0 })).toBeCloseTo(Math.SQRT2);
  });

  it('segSegDist: 0 when crossing, gap otherwise', () => {
    expect(segSegDist({ x: 0, y: 0 }, { x: 2, y: 2 }, { x: 0, y: 2 }, { x: 2, y: 0 })).toBe(0);
    expect(segSegDist({ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 0, y: 1 }, { x: 2, y: 1 })).toBeCloseTo(1);
    expect(segSegDist({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 3, y: 0 }, { x: 4, y: 0 })).toBeCloseTo(2);
  });

  it('RDP drops collinear points, keeps corners and both ends', () => {
    const line = simplify([0, 0, 1, 0.01, 2, 0, 3, -0.01, 4, 0], 0.1);
    expect(line).toEqual([0, 0, 4, 0]);
    const corner = simplify([0, 0, 1, 0, 2, 0, 2, 1, 2, 2], 0.1);
    expect(corner).toEqual([0, 0, 2, 0, 2, 2]);
    expect(simplify([1, 2], 0.1)).toEqual([1, 2]);
    expect(simplify([0, 0, 5, 5], 0.1)).toEqual([0, 0, 5, 5]);
  });

  it('eraser hit: within width/2 + radius of any stroke segment, as a swipe segment', () => {
    const s = stroke(1, [0, 0, 4, 0], 0.2);
    // swipe crossing the middle
    expect(strokeHit(s, { x: 2, y: -1 }, { x: 2, y: 1 }, 0.1)).toBe(true);
    // parallel swipe 0.5 away: out of reach (0.1 + 0.1), then in reach with a bigger radius
    expect(strokeHit(s, { x: 1, y: 0.5 }, { x: 3, y: 0.5 }, 0.1)).toBe(false);
    expect(strokeHit(s, { x: 1, y: 0.5 }, { x: 3, y: 0.5 }, 0.45)).toBe(true);
    // a dot, and a tap (zero-length eraser segment)
    const dot = stroke(2, [10, 10], 0.2);
    expect(strokeHit(dot, { x: 10.15, y: 10 }, { x: 10.15, y: 10 }, 0.1)).toBe(true);
    expect(strokeHit(dot, { x: 11, y: 10 }, { x: 11, y: 10 }, 0.1)).toBe(false);
    expect(strokesHit([s, dot], { x: 2, y: -1 }, { x: 2, y: 1 }, 0.1)).toEqual([1]);
  });

  it('strokePath: smoothed quadratic through the points; a dot still has a segment', () => {
    expect(strokePath([0, 0, 10, 0], 1)).toBe('M0,0L10,0');
    expect(strokePath([0, 0, 10, 0, 10, 10], 2)).toBe('M0,0Q20,0 20,10L20,20');
    expect(strokePath([3, 4], 1)).toBe('M3,4l0.01,0');
    expect(strokePath([3, 4, 3, 4], 1)).toBe('M3,4l0.01,0');
  });
});

describe('pen reducer', () => {
  it('addStroke is one undo step; ids share doc.nextId; strokes never touch atoms', () => {
    const s0 = run(initialState, { type: 'addStroke', pts: [0, 0, 1, 1], color: '#dc2626', width: 0.06 });
    expect(s0.doc.strokes).toEqual([{ id: 1, pts: [0, 0, 1, 1], color: '#dc2626', width: 0.06 }]);
    expect(s0.doc.nextId).toBe(2);
    expect(s0.doc.atoms).toHaveLength(0);
    expect(s0.past).toHaveLength(1);
    const back = run(s0, { type: 'undo' });
    expect(back.doc.strokes).toBeUndefined();
    expect(run(back, { type: 'redo' }).doc.strokes).toHaveLength(1);
  });

  it('a tap leaves a dot (single point); empty input does nothing', () => {
    expect(run(initialState, { type: 'addStroke', pts: [3, 4], color: '#000000', width: 0.1 }).doc.strokes).toHaveLength(1);
    expect(run(initialState, { type: 'addStroke', pts: [], color: '#000000', width: 0.1 })).toBe(initialState);
  });

  it('one eraser gesture is one undo step and undo restores every stroke it removed', () => {
    let s = initialState;
    for (const x of [0, 2, 4]) s = run(s, { type: 'addStroke', pts: [x, 0, x, 1], color: '#16a34a', width: 0.1 });
    const ids = s.doc.strokes!.map((x) => x.id);
    const before = s.past.length;
    const e = run(s, { type: 'eraseStrokes', ids: [ids[0], ids[2]] });
    expect(e.doc.strokes!.map((x) => x.id)).toEqual([ids[1]]);
    expect(e.past).toHaveLength(before + 1);
    const u = run(e, { type: 'undo' });
    expect(u.doc.strokes!.map((x) => x.id)).toEqual(ids);
    expect(run(s, { type: 'eraseStrokes', ids: [999] })).toBe(s); // nothing touched: no history entry
  });

  it('clearStrokes removes them all as one step; Edit > Clear clears them too; Select All does not select them', () => {
    let s = run(initialState, { type: 'commit', doc: M.addAtom(initialState.doc, 'C', 0, 0).doc });
    s = run(s, { type: 'addStroke', pts: [0, 0, 1, 1], color: '#2563eb', width: 0.1 }, { type: 'addStroke', pts: [2, 2, 3, 3], color: '#2563eb', width: 0.1 });
    expect(run(s, { type: 'selectAll' }).selection).toEqual({ atoms: [1], bonds: [], objects: [] });
    const c = run(s, { type: 'clearStrokes' });
    expect(c.doc.strokes).toBeUndefined();
    expect(c.doc.atoms).toHaveLength(1);
    expect(run(c, { type: 'undo' }).doc.strokes).toHaveLength(2);
    expect(run(s, { type: 'clear' }).doc.strokes).toBeUndefined();
    expect(run(initialState, { type: 'clearStrokes' })).toBe(initialState);
  });

  it('chemistry edits keep the strokes (merge / translate / flip)', () => {
    let s = run(initialState, { type: 'addStroke', pts: [0, 0, 1, 1], color: '#2563eb', width: 0.1 });
    s = run(s, { type: 'commit', doc: M.addAtom(s.doc, 'C', 0, 0).doc }, { type: 'commit', doc: M.addAtom(s.doc, 'O', 1.5, 0).doc });
    s = run(s, { type: 'selectAll' }, { type: 'copy' }, { type: 'paste' }, { type: 'flip', axis: 'leftRight' }, { type: 'rotate90' });
    expect(s.doc.strokes).toHaveLength(1);
  });
});

describe('pen export', () => {
  it('SVG: the stroke path comes after (above) the atom labels, objects and text', () => {
    let doc = M.addAtom(M.emptyDoc(), 'O', 0, 0).doc;
    doc = M.addText(doc, 1, 1, 'note').doc;
    doc = M.addStroke(doc, [-1, -1, 2, 2, 3, 0], '#2563eb', 0.08).doc;
    const svg = toSVG(doc);
    const iStroke = svg.indexOf('data-stroke-id'), iLabel = svg.lastIndexOf('>O<'), iText = svg.indexOf('note');
    expect(iStroke).toBeGreaterThan(-1);
    expect(iStroke).toBeGreaterThan(iLabel);
    expect(iStroke).toBeGreaterThan(iText);
    expect(svg).toContain('stroke:#2563eb');
    expect(svg).toContain('stroke-linecap:round');
    // theme ink resolves to a literal colour in exports
    const ink = toSVG(M.addStroke(M.emptyDoc(), [0, 0, 1, 1], 'var(--bond)', 0.08).doc);
    expect(ink).not.toContain('var(');
    // strokes alone still export (bounds include them)
    expect(ink).toMatch(/viewBox="[-\d. ]+"/);
  });
});
