import { describe, expect, it } from 'vitest';
import * as M from './model';
import { initialState, reducer } from '../state';
import { toSVG } from '../io/export';
import { pasteAction } from '../ui/structure';

// A valid 1x1 transparent PNG data URL (68 bytes)
const TINY_PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';

describe('canvas objects (model ops)', () => {
  it('adds text and image objects sharing doc.nextId with atoms', () => {
    let doc = M.emptyDoc();
    const a = M.addAtom(doc, 'C', 0, 0);
    doc = a.doc;
    expect(a.id).toBe(1);
    expect(doc.nextId).toBe(2);

    const t = M.addText(doc, 2, 3, 'Aspirin — 180.16 g/mol', { fontSize: 16 });
    doc = t.doc;
    expect(t.id).toBe(2);
    expect(doc.nextId).toBe(3);
    expect(doc.objects).toHaveLength(1);
    expect(doc.objects![0]).toMatchObject({ id: 2, kind: 'text', x: 2, y: 3, text: 'Aspirin — 180.16 g/mol', fontSize: 16 });

    const img = M.addImage(doc, 5, 5, 4, 3, TINY_PNG, 'test.png');
    doc = img.doc;
    expect(img.id).toBe(3);
    expect(doc.nextId).toBe(4);
    expect(doc.objects).toHaveLength(2);
    expect(doc.objects![1]).toMatchObject({ id: 3, kind: 'image', x: 5, y: 5, w: 4, h: 3, src: TINY_PNG });
  });

  it('translates and deletes objects', () => {
    let doc = M.emptyDoc();
    const t = M.addText(doc, 1, 1, 'Hello');
    doc = t.doc;
    const img = M.addImage(doc, 2, 2, 2, 2, TINY_PNG);
    doc = img.doc;

    const moved = M.translateObjects(doc, [t.id], 3, 4);
    expect(moved.objects![0]).toMatchObject({ x: 4, y: 5 });
    expect(moved.objects![1]).toMatchObject({ x: 2, y: 2 }); // unmoved

    const deleted = M.deleteObjects(moved, [t.id]);
    expect(deleted.objects).toHaveLength(1);
    expect(deleted.objects![0].id).toBe(img.id);
  });

  it('resizes text: side handles change width, corner handles scale font size proportionally', () => {
    let doc = M.emptyDoc();
    const t = M.addText(doc, 1, 1, 'Sample text label', { w: 4.0, fontSize: 16 });
    doc = t.doc;

    // Drag east handle right (+1.5)
    const sideResized = M.resizeObject(doc, t.id, 'e', 1.5, 0);
    const sideObj = sideResized.objects![0];
    expect(sideObj.kind === 'text' && sideObj.w).toBeCloseTo(5.5);
    expect(sideObj.kind === 'text' && sideObj.fontSize).toBe(16);

    // Drag south-east corner handle outward to scale font
    const cornerResized = M.resizeObject(doc, t.id, 'se', 2.0, 2.0);
    const cornerObj = cornerResized.objects![0];
    expect(cornerObj.kind === 'text' && cornerObj.fontSize).toBeGreaterThan(16);
    expect(cornerObj.kind === 'text' && cornerObj.w).toBeGreaterThan(4.0);
  });

  it('resizes image maintaining aspect ratio on corner handles', () => {
    let doc = M.emptyDoc();
    const img = M.addImage(doc, 0, 0, 4, 2, TINY_PNG); // aspect ratio 2:1
    doc = img.doc;

    const cornerResized = M.resizeObject(doc, img.id, 'se', 2, 1);
    const o = cornerResized.objects![0];
    if (o.kind === 'image') {
      expect(o.w / o.h).toBeCloseTo(2, 1);
    }
  });

  it('changes z-order with bringToFront and sendToBack', () => {
    let doc = M.emptyDoc();
    const o1 = M.addText(doc, 0, 0, 'First');
    doc = o1.doc;
    const o2 = M.addText(doc, 0, 0, 'Second');
    doc = o2.doc;
    const o3 = M.addText(doc, 0, 0, 'Third');
    doc = o3.doc;

    expect(doc.objects!.map((o) => o.id)).toEqual([o1.id, o2.id, o3.id]);

    // Send Third to back
    const b1 = M.sendToBack(doc, [o3.id]);
    expect(b1.objects!.map((o) => o.id)).toEqual([o3.id, o1.id, o2.id]);

    // Bring Third to front
    const f1 = M.bringToFront(b1, [o3.id]);
    expect(f1.objects!.map((o) => o.id)).toEqual([o1.id, o2.id, o3.id]);
  });
});

describe('canvas objects in state (selection, delete, undo/redo, copy/paste)', () => {
  it('covers objects in selection, deletion, and undo/redo', () => {
    let s = initialState;
    const a = M.addAtom(s.doc, 'C', 0, 0);
    const t = M.addText(a.doc, 2, 2, 'Note');
    s = reducer(s, { type: 'commit', doc: t.doc });

    expect(s.doc.atoms).toHaveLength(1);
    expect(s.doc.objects).toHaveLength(1);

    // Select both atom and text object
    s = reducer(s, { type: 'select', selection: { atoms: [a.id], bonds: [], objects: [t.id] } });
    expect(s.selection.atoms).toEqual([a.id]);
    expect(s.selection.objects).toEqual([t.id]);

    // Delete selection
    s = reducer(s, { type: 'deleteSelection' });
    expect(s.doc.atoms).toHaveLength(0);
    expect(s.doc.objects).toHaveLength(0);

    // Undo restores both
    s = reducer(s, { type: 'undo' });
    expect(s.doc.atoms).toHaveLength(1);
    expect(s.doc.objects).toHaveLength(1);

    // Redo deletes both again
    s = reducer(s, { type: 'redo' });
    expect(s.doc.atoms).toHaveLength(0);
    expect(s.doc.objects).toHaveLength(0);
  });

  it('copies and pastes objects along with atoms', () => {
    let s = initialState;
    const a = M.addAtom(s.doc, 'O', 0, 0);
    const t = M.addText(a.doc, 1, 1, 'Oxygen');
    s = reducer(s, { type: 'commit', doc: t.doc });
    s = reducer(s, { type: 'selectAll' });

    expect(s.selection.atoms).toContain(a.id);
    expect(s.selection.objects).toContain(t.id);

    s = reducer(s, { type: 'copy' });
    expect(s.clipboard?.atoms).toHaveLength(1);
    expect(s.clipboard?.objects).toHaveLength(1);

    s = reducer(s, { type: 'paste' });
    expect(s.doc.atoms).toHaveLength(2);
    expect(s.doc.objects).toHaveLength(2);
    expect(s.selection.objects).toHaveLength(1);
    expect(s.selection.objects![0]).not.toBe(t.id); // fresh id
  });
});

describe('export and paste integration with objects', () => {
  it('SVG export includes <image and text tspans', () => {
    let doc = M.emptyDoc();
    const t = M.addText(doc, 0, 0, 'Aspirin — 180.16 g/mol');
    doc = t.doc;
    const img = M.addImage(doc, 5, 0, 3, 2, TINY_PNG);
    doc = img.doc;

    const svg = toSVG(doc);
    expect(svg).toContain('Aspirin —');
    expect(svg).toContain('180.16 g/mol');
    expect(svg).toContain('<image');
    expect(svg).toContain(TINY_PNG);
  });

  it('pastes image data URL via pasteAction', async () => {
    let state = initialState;
    const getState = () => state;
    const dispatch = (action: any) => {
      state = reducer(state, action);
    };

    const handled = await pasteAction(getState, dispatch, TINY_PNG);
    expect(handled).toBe(true);
    expect(state.doc.objects).toHaveLength(1);
    expect(state.doc.objects![0].kind).toBe('image');
    expect((state.doc.objects![0] as any).src).toBe(TINY_PNG);
  });
});
