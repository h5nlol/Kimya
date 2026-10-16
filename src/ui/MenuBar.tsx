import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { PanelRight } from 'lucide-react';
import type { Menu } from './menus';
import { MenuList } from './MenuList';

type Props = { menus: Menu[]; propsOpen: boolean; toggleProps: () => void };

export function MenuBar({ menus, propsOpen, toggleProps }: Props) {
  const [open, setOpen] = useState<number | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (open === null) return;
    const down = (e: PointerEvent) => {
      if (!ref.current?.contains(e.target as Node)) setOpen(null);
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(null);
        ref.current?.querySelectorAll<HTMLElement>('.menu-top')[open]?.focus();
      }
    };
    document.addEventListener('pointerdown', down);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', down);
      document.removeEventListener('keydown', key);
    };
  }, [open]);

  const onKeyDown = (e: KeyboardEvent) => {
    if (open === null || (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight')) return;
    e.preventDefault();
    const d = e.key === 'ArrowRight' ? 1 : -1;
    setOpen((open + d + menus.length) % menus.length);
  };

  return (
    <div className="menubar" role="menubar" aria-label="Main menu" ref={ref} onKeyDown={onKeyDown}>
      {menus.map((m, i) => (
        <div className="menu-wrap" key={m.label}>
          <button
            type="button"
            className="menu-top"
            role="menuitem"
            aria-haspopup="menu"
            aria-expanded={open === i}
            onClick={() => setOpen(open === i ? null : i)}
            onMouseEnter={() => open !== null && setOpen(i)}
          >
            {m.label}
          </button>
          {open === i && (
            <div className="menu-pop">
              <MenuList items={m.items} label={m.label} onClose={() => setOpen(null)} />
            </div>
          )}
        </div>
      ))}
      <span className="spacer" />
      <button
        type="button"
        className="btn-icon"
        aria-label="Toggle Properties panel"
        aria-pressed={propsOpen}
        title="Properties panel"
        onClick={toggleProps}
      >
        <PanelRight size={16} aria-hidden />
      </button>
    </div>
  );
}
