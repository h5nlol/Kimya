import { useRef } from 'react';
import type { ReactNode } from 'react';
import { X } from 'lucide-react';
import { useDialog } from './useDialog';

type Props = { title: string; onClose: () => void; phone?: boolean; grid?: boolean; className?: string; children: ReactNode };

export function Dialog({ title, onClose, phone, grid, className, children }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  useDialog(ref, onClose);
  return (
    <div className={'overlay' + (phone ? ' phone phone-dialog' : '') + (grid ? ' overlay-grid' : '')} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={'dialog' + (grid ? ' dialog-grid' : '') + (className ? ' ' + className : '')} role="dialog" aria-modal="true" aria-label={title} ref={ref} tabIndex={-1}>
        <div className="dialog-head">
          <h2>{title}</h2>
          <button type="button" className="btn-icon" aria-label="Close" onClick={onClose}><X size={16} aria-hidden /></button>
        </div>
        <div className="dialog-body">{children}</div>
      </div>
    </div>
  );
}
