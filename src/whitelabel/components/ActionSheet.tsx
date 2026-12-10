import { useEffect, useRef, type ReactNode } from 'react';

export interface SheetAction {
  label: string;
  hint?: string;
  icon?: ReactNode;
  disabled?: boolean;
  onSelect: () => void;
}

/** Minimal accessible bottom sheet: modal dialog, focus moves in, Esc/scrim close, focus returns. */
export function ActionSheet({ title, subtitle, actions, onClose }: { title: string; subtitle?: string; actions: SheetAction[]; onClose: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // A modal sheet must not let the page scroll underneath it (focus alone can do that).
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    ref.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.preventDefault(); closeRef.current(); }
      if (e.key === 'Tab' && ref.current) {
        const items = [...ref.current.querySelectorAll<HTMLButtonElement>('button:not([disabled])')];
        if (!items.length) return;
        const first = items[0], last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
        else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => { document.removeEventListener('keydown', onKey); root.style.overflow = previousOverflow; previous?.focus?.(); };
  }, []);
  return (
    <>
      <div className="scrim on" onClick={onClose} aria-hidden="true" />
      <div className="sheet on" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <div className="grip" aria-hidden="true" />
        <div className="sc">
          <h3>{title}</h3>
          {subtitle && <p>{subtitle}</p>}
          {actions.map(a => (
            <button key={a.label} type="button" className="listbtn" disabled={a.disabled} onClick={() => { onClose(); a.onSelect(); }}>
              {a.icon}
              <span className="tx">{a.label}{a.hint && <small>{a.hint}</small>}</span>
            </button>
          ))}
          <button type="button" className="btn-line sheet-cancel" onClick={onClose}>Cancel</button>
        </div>
      </div>
    </>
  );
}