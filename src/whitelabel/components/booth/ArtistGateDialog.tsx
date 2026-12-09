import { useEffect, useRef, useState } from 'react';
import type { SetInfo } from '../../../types';
import { fixArtist, reportTracklist, type ArtistCheck } from '../../lib/wlActions';

interface ArtistGateDialogProps {
  set: SetInfo;
  gate: ArtistCheck;
  onClose: () => void;
  onToast: (message: string) => void;
}

/**
 * Modal dialog shown when POST /api/tracklist/report returns 409 artist_unverified.
 * Confirms the artist override (also updating the library artist) and retries the report.
 */
export function ArtistGateDialog({ set, gate, onClose, onToast }: ArtistGateDialogProps) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef(onClose);

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const busyRef = useRef(false);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  const stored = gate.stored_artist || '';
  const proposed = gate.suggested || gate.candidates[0] || '';

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    dialogRef.current?.querySelector<HTMLButtonElement>('button:not([disabled])')?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        if (!busyRef.current) closeRef.current();
        return;
      }
      if (e.key === 'Tab' && dialogRef.current) {
        const items = [...dialogRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), input:not([disabled]), a[href]')];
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

  const handleConfirm = async () => {
    if (!proposed || busy) return;
    setBusy(true);
    setError(null);
    try {
      await fixArtist(set.id, proposed);
      const retry = await reportTracklist({ ...set, artist: proposed });
      if (retry.ok) {
        onToast('Report sent — the tracklist search runs again');
      } else {
        onToast('Artist updated, but tracklist search still needs review');
      }
      onClose();
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Could not update artist';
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
        aria-labelledby="wl-artist-gate-title"
        data-testid="wl-artist-gate-dialog"
        ref={dialogRef}
      >
        <div className="wl-dialog-k">ARTIST CONFIRMATION</div>
        <h2 id="wl-artist-gate-title">Artist first</h2>
        <p>
          The tracklist search is blocked until the artist is confirmed. The artist in your library is updated as well.
        </p>
        {(stored || proposed) && (
          <dl className="wl-dialog-meta">
            {stored && (
              <div>
                <dt>Now:</dt>
                <dd>{stored}</dd>
              </div>
            )}
            {proposed && (
              <div>
                <dt>Found:</dt>
                <dd>{proposed}</dd>
              </div>
            )}
          </dl>
        )}
        {error && <p className="wl-dialog-err" role="alert">{error}</p>}
        <div className="wl-dialog-actions">
          <button
            type="button"
            className="btn-ink"
            disabled={!proposed || busy}
            onClick={() => void handleConfirm()}
          >
            {busy ? 'Updating…' : proposed ? `Use ${proposed}` : 'Use artist'}
          </button>
          <button
            type="button"
            className="btn-line"
            disabled={busy}
            onClick={onClose}
          >
            Cancel
          </button>
        </div>
      </div>
    </>
  );
}
