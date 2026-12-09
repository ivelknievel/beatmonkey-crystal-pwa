import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { SetInfo } from '../../../types';
import { addManualTracklist, isValidHttpUrl } from '../../lib/wlActions';

interface ManualTracklistDialogProps {
  set: SetInfo;
  hasTracklist: boolean;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * Small prompt-style modal dialog for submitting a 1001Tracklists URL
 * (including 1001.tl shortlinks) to map/replace a set's tracklist.
 */
export function ManualTracklistDialog({
  set,
  hasTracklist,
  onClose,
  onToast,
}: ManualTracklistDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const closeRef = useRef(onClose);

  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const title = hasTracklist ? 'Replace tracklist' : 'Add tracklist';

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    inputRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>('input:not([disabled]), button:not([disabled])')];
        if (!items.length) return;
        const first = items[0];
        const last = items[items.length - 1];
        if (e.shiftKey && document.activeElement === first) {
          e.preventDefault();
          last.focus();
        } else if (!e.shiftKey && document.activeElement === last) {
          e.preventDefault();
          first.focus();
        }
      }
    };
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('keydown', onKey);
      previous?.focus?.();
    };
  }, []);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy) return;
    const trimmed = url.trim();
    if (!isValidHttpUrl(trimmed)) {
      setError('Enter a valid http:// or https:// 1001Tracklists URL (1001.tl shortlinks work too).');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await addManualTracklist(set, trimmed);
      onToast(hasTracklist ? 'Tracklist link updated' : 'Tracklist link added');
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not save tracklist link';
      setError(msg);
      onToast(msg);
      setBusy(false);
    }
  };

  return (
    <>
      <div className="scrim on" onClick={() => { if (!busy) onClose(); }} aria-hidden="true" />
      <div
        className="wl-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wl-manual-tl-title"
        data-testid="wl-manual-tracklist-dialog"
        ref={dialogRef}
      >
        <div className="wl-dialog-k">1001TRACKLISTS</div>
        <h2 id="wl-manual-tl-title">{title}</h2>
        <p>Paste a 1001Tracklists link or 1001.tl shortlink for this set.</p>
        <form onSubmit={(e) => void handleSubmit(e)} noValidate>
          <label className="sr-only" htmlFor="wl-manual-tl-input">1001Tracklists URL</label>
          <input
            id="wl-manual-tl-input"
            ref={inputRef}
            type="url"
            className="field"
            value={url}
            onChange={(e) => {
              setUrl(e.target.value);
              if (error) setError(null);
            }}
            placeholder="https://www.1001tracklists.com/... or https://1001.tl/..."
            autoComplete="off"
            spellCheck={false}
            disabled={busy}
          />
          {error && <p className="wl-dialog-err" role="alert">{error}</p>}
          <div className="wl-dialog-actions">
            <button type="submit" className="btn-ink" disabled={busy || !url.trim()}>
              {busy ? 'Saving…' : 'Save link'}
            </button>
            <button type="button" className="btn-line" disabled={busy} onClick={onClose}>
              Cancel
            </button>
          </div>
        </form>
      </div>
    </>
  );
}
