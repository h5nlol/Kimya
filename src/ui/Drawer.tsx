import { useRef, useState } from 'react';
import { ChevronDown, ChevronRight, X } from 'lucide-react';
import type { Menu } from './menus';
import { MenuList } from './MenuList';
import { useDialog } from './useDialog';

/** Phone navigation drawer: the same menus as the desktop menu bar, as an accordion. */
export function Drawer({ menus, onClose }: { menus: Menu[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<number | null>(1);
  useDialog(ref, onClose);
  return (
    <div className="drawer-overlay phone" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="drawer" role="dialog" aria-modal="true" aria-label="Menu" ref={ref} tabIndex={-1}>
        <div className="drawer-head">
          <span>Kimya</span>
          <button type="button" className="btn-icon" aria-label="Close menu" onClick={onClose}><X size={20} aria-hidden /></button>
        </div>
        <div className="drawer-scroll">
          {menus.map((m, i) => (
            <div key={m.label}>
              <button
                type="button"
                className="acc-head"
                aria-expanded={open === i}
                onClick={() => setOpen(open === i ? null : i)}
              >
                {m.label}
                {open === i ? <ChevronDown size={18} aria-hidden /> : <ChevronRight size={18} aria-hidden />}
              </button>
              {open === i && (
                <div className="acc-panel">
                  <MenuList items={m.items} label={m.label} focusFirst={false} onClose={onClose} />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
