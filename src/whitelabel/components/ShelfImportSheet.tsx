import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import apeSeal from '../assets/ape-seal-hi.png';
import {
  buildImportRequest,
  IMPORT_URL_MAX_LENGTH,
  parseJobResponse,
} from '../lib/wlImport';
import { notifyImportSuccess, trackImportJob } from '../state/wlImportJobs';
import { IconBell, IconX } from './icons';

interface Props {
  onClose: () => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function readErrorDetail(body: unknown, fallback: string): string {
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    const obj = body as Record<string, unknown>;
    if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  }
  return fallback;
}

/** Dark "club" bottom sheet for importing a YouTube or SoundCloud set from Shelf. */
export function ShelfImportSheet({ onClose, returnFocusTo }: Props) {
  const [url, setUrl] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [step, setStep] = useState<'form' | 'done'>('form');

  const sheetRef = useRef<HTMLElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const doneBtnRef = useRef<HTMLButtonElement>(null);
  const closeRef = useRef(onClose);
  closeRef.current = onClose;
  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inFlightRef.current = false;
      if (abortRef.current) {
        abortRef.current.abort();
        abortRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const previous = returnFocusTo?.current ?? (document.activeElement as HTMLElement | null);
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    inputRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key === 'Tab' && sheetRef.current) {
        const focusable = [
          ...sheetRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])',
          ),
        ];
        if (!focusable.length) return;
        const first = focusable[0];
        const last = focusable[focusable.length - 1];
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
      root.style.overflow = previousOverflow;
      previous?.focus?.();
    };
  }, [returnFocusTo]);

  useEffect(() => {
    if (step === 'done') {
      doneBtnRef.current?.focus();
    }
  }, [step]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;

    const req = buildImportRequest(url, API_BASE);
    if (!req) {
      setError('Paste a valid YouTube or SoundCloud link.');
      return;
    }

    inFlightRef.current = true;
    setBusy(true);
    setError('');

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const res = await authenticatedFetch(req.endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
        signal: controller.signal,
      });
      if (!mountedRef.current) return;
      const body = await readJsonSafe(res);
      if (!res.ok) {
        setError(readErrorDetail(body, `Import failed (HTTP ${res.status}).`));
        return;
      }

      const parsed = parseJobResponse(body);
      if (parsed.outcome === 'error') {
        setError(parsed.error || 'Import failed.');
        return;
      }

      if (parsed.outcome === 'success') {
        notifyImportSuccess(req.provider, parsed.jobId ?? req.body.url, req.body.url, body);
      } else if (parsed.jobId) {
        trackImportJob({
          provider: req.provider,
          jobId: parsed.jobId,
          url: req.body.url,
        });
      }

      setStep('done');
    } catch (err) {
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      setError('Could not reach the server. Please try again.');
    } finally {
      inFlightRef.current = false;
      abortRef.current = null;
      if (mountedRef.current) setBusy(false);
    }
  };

  return (
    <>
      <div className="scrim on" onClick={onClose} aria-hidden="true" />
      <section
        ref={sheetRef}
        className="sheet import-sheet on"
        role="dialog"
        aria-modal="true"
        aria-labelledby="wl-import-sheet-title"
        data-testid="wl-import-sheet"
      >
        <div className="grip" aria-hidden="true" />
        <button
          type="button"
          className="import-sheet-close"
          aria-label="Close"
          data-testid="wl-import-close"
          onClick={onClose}
        >
          <IconX />
        </button>

        <div className="sc import-sheet-sc">
          <div className="import-seal" aria-hidden="true">
            <img src={apeSeal} alt="" />
          </div>

          {step === 'form' ? (
            <form className="import-form" noValidate onSubmit={e => void handleSubmit(e)}>
              <h2 id="wl-import-sheet-title">Import a set</h2>
              <p className="import-tagline">No bananas. Just bangers.</p>
              <label className="import-label" htmlFor="wl-shelf-import-url">
                YouTube or SoundCloud link
              </label>
              <input
                id="wl-shelf-import-url"
                ref={inputRef}
                className="import-input"
                type="url"
                inputMode="url"
                autoComplete="off"
                spellCheck={false}
                maxLength={IMPORT_URL_MAX_LENGTH}
                placeholder="Paste a link here"
                value={url}
                onChange={e => {
                  setUrl(e.target.value);
                  if (error) setError('');
                }}
                disabled={busy}
              />
              {error && (
                <p className="import-error" role="alert" data-testid="wl-import-error">
                  {error}
                </p>
              )}
              <button type="submit" className="import-submit" disabled={busy}>
                {busy ? 'Importing…' : 'Import set'}
              </button>
            </form>
          ) : (
            <div className="import-done" data-testid="wl-import-done">
              <h2 id="wl-import-sheet-title">The big ape&apos;s on it.</h2>
              <p className="import-copy">Your set is being processed. You can keep listening.</p>
              <p className="import-copy">
                Check the bell <IconBell className="import-inline-bell" /> at the top right of{' '}
                <strong>Dig</strong> for updates.
              </p>
              <button
                ref={doneBtnRef}
                type="button"
                className="import-submit"
                onClick={onClose}
              >
                Back to the shelf
              </button>
            </div>
          )}
        </div>
      </section>
    </>
  );
}
