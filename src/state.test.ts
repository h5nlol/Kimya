import { describe, expect, it } from 'vitest';
import { BOND_LEN } from './types';
import type { Action, AppState } from './types';
import * as M from './chem/model';
import { initialState, reducer } from './state';

const run = (s: AppState, ...as: Action[]) => as.reduce(reducer, s);
const withAtom = (s: AppState, x = 0, y = 0) => reducer(s, { type: 'commit', doc: M.addAtom(s.doc, 'C', x, y).doc });

describe('reducer', () => {
  it('undo/redo round-trip', () => {
    const s1 = withAtom(initialState);
    expect(s1.doc.atoms).toHaveLength(1);
    const s2 = run(s1, { type: 'undo' });
    expect(s2.doc.atoms).toHaveLength(0);
    expect(s2.future).toHaveLength(1);
    const s3 = run(s2, { type: 'redo' });
    expect(s3.doc).toBe(s1.doc);
    expect(run(s3, { type: 'undo' }, { type: 'commit', doc: s1.doc }).future).toHaveLength(0);
  });

  it('caps history at 200', () => {
    let s = initialState;
    for (let i = 0; i < 205; i++) s = withAtom(s, i, 0);
    expect(s.past).toHaveLength(200);
  });

  it('setElement switches to draw tool', () => {
    expect(run({ ...initialState, tool: 'select' }, { type: 'setElement', el: 'N' })).toMatchObject({ element: 'N', tool: 'draw' });
  });

  it('delete prunes selection; clear is undoable', () => {
    let s = withAtom(initialState);
    s = run(s, { type: 'selectAll' }, { type: 'deleteSelection' });
    expect(s.doc.atoms).toHaveLength(0);
    expect(s.selection.atoms).toHaveLength(0);
    s = run(s, { type: 'undo' }, { type: 'clear' });
    expect(s.doc.atoms).toHaveLength(0);
    expect(run(s, { type: 'undo' }).doc.atoms).toHaveLength(1);
  });

  it('copy/paste offsets by one bond length and selects the paste', () => {
    let s = withAtom(initialState, 1, 2);
    s = run(s, { type: 'copy' }, { type: 'paste' });
    expect(s.doc.atoms).toHaveLength(2);
    const p = s.doc.atoms[1];
    expect(p).toMatchObject({ x: 1 + BOND_LEN, y: 2 + BOND_LEN });
    expect(s.selection.atoms).toEqual([p.id]);
  });

  it('cut removes selection and fills clipboard', () => {
    let s = withAtom(initialState);
    s = run(s, { type: 'selectAll' }, { type: 'cut' });
    expect(s.doc.atoms).toHaveLength(0);
    expect(s.clipboard?.atoms).toHaveLength(1);
  });

  it('charge / element / bond order actions are undoable edits', () => {
    const a = M.addAtom(M.emptyDoc(), 'C', 0, 0), b = M.addAtom(a.doc, 'C', 1, 0), bd = M.addBond(b.doc, a.id, b.id);
    let s = reducer(initialState, { type: 'commit', doc: bd.doc });
    s = run(s, { type: 'changeCharge', id: a.id, delta: 1 }, { type: 'setAtomElement', id: a.id, el: 'N' }, { type: 'setBondOrder', id: bd.id, order: 2 });
    expect(s.doc.atoms[0]).toMatchObject({ charge: 1, el: 'N' });
    expect(s.doc.bonds[0].order).toBe(2);
    expect(s.past).toHaveLength(4);
  });

  it('template actions', () => {
    expect(initialState.template).toMatchObject({ kind: 'ring', name: 'Benzene' });
    let s = run(initialState, { type: 'setTemplate', template: { kind: 'ring', size: 5, aromatic: false, name: 'Cyclopentane' } });
    expect([s.tool, s.template?.name]).toEqual(['template', 'Cyclopentane']);
    for (let i = 0; i < 12; i++) s = reducer(s, { type: 'cycleTemplateRotation' });
    expect(s.templateRotation).toBe(0);
    expect(reducer(s, { type: 'cycleTemplateRotation' }).templateRotation).toBe(30);
  });

  it('flip / rotate90 are undoable and no-ops on an empty doc', () => {
    expect(reducer(initialState, { type: 'rotate90' })).toBe(initialState);
    const a = M.addAtom(M.emptyDoc(), 'C', 0, 0), b = M.addAtom(a.doc, 'C', 3, 0);
    let s = reducer(initialState, { type: 'commit', doc: b.doc });
    s = run(s, { type: 'flip', axis: 'leftRight' });
    expect(s.doc.atoms.map((x) => x.x)).toEqual([3, 0]);
    s = run(s, { type: 'rotate90' });
    expect(s.doc.atoms[0].y).toBeCloseTo(1.5, 5);
    expect(run(s, { type: 'undo' }, { type: 'undo' }).doc).toBe(b.doc);
  });
});
