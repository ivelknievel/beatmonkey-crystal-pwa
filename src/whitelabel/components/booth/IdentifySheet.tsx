import { useEffect, useRef, useState } from 'react';
import { identifyAtOffset, type IdentifyResult } from '../../lib/wlActions';
import { formatDeckTime } from '../../lib/wlLogic';
import { IconSpotify, IconX } from '../icons';
import { readPlayhead } from './playhead';

interface IdentifySheetProps {
  setId: string;
  /** Optional explicit offset in seconds; wins over `readPlayhead()` when provided. */
  offsetSec?: number;
  onClose: () => void;
}

type IdentifyState =
  | { status: 'loading' }
  | { status: 'ready'; result: IdentifyResult }
  | { status: 'error'; message: string };

/**
 * Modal sheet that identifies the track playing at the given offset (or current playhead)
 * via POST /api/identify-by-album.
 */
export function IdentifySheet({ setId, offsetSec: explicitOffsetSec, onClose }: IdentifySheetProps) {
  const sheetRef = useRef<HTMLElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const resolveOffset = () => {
    const raw = explicitOffsetSec !== undefined && Number.isFinite(explicitOffsetSec)
      ? explicitOffsetSec
      : readPlayhead();
    return Math.max(0, Math.floor(raw));
  };
  const [offsetSec, setOffsetSec] = useState(resolveOffset);
  const [state, setState] = useState<IdentifyState>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (explicitOffsetSec !== undefined && Number.isFinite(explicitOffsetSec)) {
      setOffsetSec(Math.max(0, Math.floor(explicitOffsetSec)));
    }
  }, [explicitOffsetSec]);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onCloseRef.current();
        return;
      }
      if (e.key === 'Tab' && sheetRef.current) {
        const items = [...sheetRef.current.querySelectorAll<HTMLElement>('button:not([disabled]), a[href]')];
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

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;
    identifyAtOffset(setId, offsetSec, controller.signal)
      .then((res) => {
        if (!alive) return;
        if (res.success && (res.artist || res.title)) {
          setState({ status: 'ready', result: res });
        } else {
          setState({
            status: 'error',
            message: res.error || 'No track match found at this moment.',
          });
        }
      })
      .catch((err) => {
        if (!alive || (err instanceof DOMException && err.name === 'AbortError')) return;
        setState({
          status: 'error',
          message: err instanceof Error ? err.message : 'Track identification failed.',
        });
      });
    return () => {
      alive = false;
      controller.abort();
    };
  }, [setId, offsetSec, attempt]);

  const handleRetry = () => {
    setOffsetSec(resolveOffset());
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  const timeLabel = formatDeckTime(offsetSec);
  const resultLabel = state.status === 'ready'
    ? [state.result.artist, state.result.title].filter(Boolean).join(' – ')
    : '';

  return (
    <>
      <div className="scrim on" onClick={onClose} aria-hidden="true" />
      <section
        className="biosheet identify-sheet"
        role="dialog"
        aria-modal="true"
        aria-label={`Identify at ${timeLabel}`}
        data-testid="wl-identify-sheet"
        data-state={state.status}
        ref={sheetRef}
      >
        <div className="biosheet-hd">
          <div className="biosheet-title">
            <div className="k">TRACK ID</div>
            <h2>Identify at {timeLabel}</h2>
          </div>
          <button
            type="button"
            ref={closeRef}
            className="iconbtn"
            aria-label="Close track identification"
            onClick={onClose}
          >
            <IconX />
          </button>
        </div>

        <div className="biosheet-body">
          {state.status === 'loading' && (
            <div className="loader" role="status" data-testid="wl-identify-loading">
              <span className="bars"><i /><i /><i /></span>
              LISTENING AT {timeLabel}…
            </div>
          )}

          {state.status === 'ready' && (
            <div className="identify-result" data-testid="wl-identify-result">
              <div className="identify-track">{resultLabel}</div>
              {state.result.album && <div className="identify-album">{state.result.album}</div>}
              <div className="identify-actions">
                {state.result.spotify_url && (
                  <a
                    className="btn-ink"
                    href={state.result.spotify_url}
                    target="_blank"
                    rel="noopener noreferrer"
                  >
                    <IconSpotify width={18} height={18} />
                    Open in Spotify
                  </a>
                )}
                <button type="button" className="btn-line" onClick={handleRetry}>
                  Retry
                </button>
              </div>
            </div>
          )}

          {state.status === 'error' && (
            <div className="empty" role="alert" data-testid="wl-identify-error">
              <div className="big">not recognised</div>
              {state.message}
              <div style={{ marginTop: 14 }}>
                <button type="button" className="btn-ink" onClick={handleRetry}>
                  Retry
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
