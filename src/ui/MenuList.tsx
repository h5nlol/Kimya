import { useEffect, useRef, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { Check, ChevronDown, ChevronRight } from 'lucide-react';
import type { MenuItem } from './menus';

type ItemsProps = { items: MenuItem[]; onClose: () => void };

function Items({ items, onClose }: ItemsProps) {
  const [open, setOpen] = useState<number | null>(null);
  const hasCheck = items.some((i) => i.checked !== undefined);
  return (
    <>
      {items.map((it, i) => {
        if (it.separator) return <div key={i} className="menu-sep" role="separator" />;
        const isChecked = it.checked !== undefined;
        const sub = it.items;
        return (
          <div key={i} style={{ display: 'contents' }}>
            <button
              type="button"
              className="menu-item"
              role={isChecked ? 'menuitemcheckbox' : 'menuitem'}
              aria-checked={isChecked ? it.checked : undefined}
              aria-haspopup={sub ? 'menu' : undefined}
              aria-expanded={sub ? open === i : undefined}
              disabled={it.disabled}
              onClick={() => {
                if (sub) { setOpen(open === i ? null : i); return; }
                it.onSelect?.();
                onClose();
              }}
            >
              {hasCheck && <span className="check">{it.checked && <Check size={14} aria-hidden />}</span>}
              <span className="label">{it.label}</span>
              {sub ? (open === i ? <ChevronDown size={14} aria-hidden /> : <ChevronRight size={14} aria-hidden />)
                : it.shortcut && <span className="shortcut">{it.shortcut}</span>}
            </button>
            {sub && open === i && (
              <div className="menu-sub" role="group" aria-label={it.label}>
                <Items items={sub} onClose={onClose} />
              </div>
            )}
          </div>
        );
      })}
    </>
  );
}

/** A vertical menu. Up/Down/Home/End move focus; selecting an item calls onClose. */
export function MenuList({ items, onClose, focusFirst = true, label }: { items: MenuItem[]; onClose: () => void; focusFirst?: boolean; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (focusFirst) ref.current?.querySelector<HTMLElement>('button:not(:disabled)')?.focus();
  }, [focusFirst]);
  const onKeyDown = (e: KeyboardEvent) => {
    const keys = ['ArrowDown', 'ArrowUp', 'Home', 'End'];
    if (!keys.includes(e.key)) return;
    const btns = Array.from(ref.current?.querySelectorAll<HTMLElement>('button:not(:disabled)') ?? []);
    if (!btns.length) return;
    const cur = btns.indexOf(document.activeElement as HTMLElement);
    let next = cur;
    if (e.key === 'ArrowDown') next = (cur + 1) % btns.length;
    else if (e.key === 'ArrowUp') next = (cur - 1 + btns.length) % btns.length;
    else if (e.key === 'Home') next = 0;
    else next = btns.length - 1;
    e.preventDefault();
    btns[next].focus();
  };
  return (
    <div className="menu-list" role="menu" aria-label={label} ref={ref} onKeyDown={onKeyDown}>
      <Items items={items} onClose={onClose} />
    </div>
  );
}
