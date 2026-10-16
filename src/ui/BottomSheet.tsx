import { useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent, ReactNode } from 'react';

type Snap = 'peek' | 'half' | 'full';
const PEEK = 44; // 14px grip area + 30px summary line (one 13px line)
const FRACTION: Record<Snap, number> = { peek: 0, half: 0.5, full: 0.9 };
const ORDER: Snap[] = ['peek', 'half', 'full'];

type Drag = { y: number; h: number; box: number; moved: boolean };

/** Properties sheet above the phone toolbar. Drag/swipe the head, or tap it, to move between peek / 50% / 90%. */
export function BottomSheet({ summary, children }: { summary: ReactNode; children: ReactNode }) {
  const [snap, setSnap] = useState<Snap>('peek');
  const [dragH, setDragH] = useState<number | null>(null);
  const el = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);

  const px = (s: Snap, box: number) => (s === 'peek' ? PEEK : box * FRACTION[s]);

  const onDown = (e: PointerEvent) => {
    const sheet = el.current;
    if (!sheet || !sheet.parentElement) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, h: sheet.offsetHeight, box: sheet.parentElement.clientHeight, moved: false };
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const dy = d.y - e.clientY;
    if (Math.abs(dy) > 6) d.moved = true;
    if (d.moved) setDragH(Math.max(PEEK, Math.min(d.box * FRACTION.full, d.h + dy)));
  };
  const onUp = (e: PointerEvent) => {
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    if (!d.moved) {
      setSnap(snap === 'peek' ? 'half' : 'peek');
    } else {
      const target = Math.max(PEEK, Math.min(d.box * FRACTION.full, d.h + (d.y - e.clientY)));
      let best: Snap = 'peek';
      for (const s of ORDER) if (Math.abs(px(s, d.box) - target) < Math.abs(px(best, d.box) - target)) best = s;
      setSnap(best);
    }
    setDragH(null);
  };
  const onKey = (e: KeyboardEvent) => {
    const i = ORDER.indexOf(snap);
    if (e.key === 'ArrowUp' && i < 2) { e.preventDefault(); setSnap(ORDER[i + 1]); }
    else if (e.key === 'ArrowDown' && i > 0) { e.preventDefault(); setSnap(ORDER[i - 1]); }
    else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); setSnap(snap === 'peek' ? 'half' : 'peek'); }
  };

  const height = dragH !== null ? `${dragH}px` : snap === 'peek' ? `${PEEK}px` : `${FRACTION[snap] * 100}%`;
  return (
    <div className={'sheet' + (dragH !== null ? ' dragging' : '')} ref={el} style={{ height }} role="region" aria-label="Properties">
      <button
        type="button"
        className="sheet-head"
        aria-expanded={snap !== 'peek'}
        aria-label="Properties, drag or tap to expand"
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerCancel={() => { drag.current = null; setDragH(null); }}
        onKeyDown={onKey}
      >
        <span className="sheet-grip" aria-hidden />
        <span className="sheet-line">{snap === 'peek' && dragH === null ? summary : 'Properties'}</span>
      </button>
      <div className="sheet-body" hidden={snap === 'peek' && dragH === null}>{children}</div>
    </div>
  );
}
