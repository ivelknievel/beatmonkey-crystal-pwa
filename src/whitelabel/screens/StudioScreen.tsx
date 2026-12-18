import { useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { useRouterState } from '@tanstack/react-router';
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import { useAuthStore } from '../../stores/useAuthStore';
import { WL_THEMES, WL_THEME_IDS } from '../theme/themes';
import { useWlUiStore } from '../state/wlUiStore';
import { useWlOfflineDownloads } from '../state/wlOfflineDownloads';
import { buildInfoLabel } from '../data/buildInfo';
import {
  deckSyncReadLabel,
  deckSyncWriteLabel,
  getDeckSyncState,
  subscribeDeckSync,
} from '../state/wlDeckSync';
import { lastPublishedSave } from '../../engine/AudioEngine';
import { IconUser } from '../components/icons';
import {
  buildImportPollUrl,
  buildImportRequest,
  detectProvider,
  formatJobStatusMessage,
  formatProviderHint,
  IMPORT_POLL_INTERVAL_MS,
  IMPORT_POLL_MAX_DURATION_MS,
  IMPORT_URL_MAX_LENGTH,
  parseJobResponse,
  providerLabel,
  type ImportProvider,
} from '../lib/wlImport';
import {
  BUG_REPORT_DESCRIPTION_MAX,
  BUG_REPORT_SUCCESS_MESSAGE,
  buildBugReportEndpoint,
  buildBugReportPayload,
  collectBugReportEnv,
} from '../lib/wlBugReport';

function useServiceWorkerStatus(): string {
  const [status, setStatus] = useState('checking…');
  useEffect(() => {
    if (!('serviceWorker' in navigator)) { setStatus('not supported'); return; }
    // The dev slice must never run a worker; the deployed /app/ build must.
    const devSlice = import.meta.env.BASE_URL === '/wl-dev/';
    void navigator.serviceWorker.getRegistrations().then(regs => {
      const mine = regs.filter(r => r.scope.startsWith(`${location.origin}${import.meta.env.BASE_URL}`));
      if (navigator.serviceWorker.controller) {
        setStatus(devSlice ? 'CONTROLLED (unexpected)' : 'active · controlled');
        return;
      }
      if (mine.length) { setStatus(devSlice ? `${mine.length} registration(s) (unexpected)` : `${mine.length} registration(s) · idle`); return; }
      setStatus(devSlice ? 'off · none registered' : 'off · none registered (not installed)');
    }).catch(() => setStatus('unknown'));
  }, []);
  return status;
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

type StatusTone = 'idle' | 'busy' | 'ok' | 'err';

export function StudioScreen() {
  const theme = useWlUiStore(s => s.theme);
  const setTheme = useWlUiStore(s => s.setTheme);
  const allowCellular = useWlOfflineDownloads(s => s.allowCellular);
  const setAllowCellular = useWlOfflineDownloads(s => s.setAllowCellular);
  const user = useAuthStore(s => s.user);
  const subsonicUser = useAuthStore(s => s.subsonic_user);
  const logout = useAuthStore(s => s.logout);
  const sw = useServiceWorkerStatus();
  const routePath = useRouterState({ select: s => s.location.pathname });
  const name = user?.name || subsonicUser || 'Signed in';
  const accountUser = subsonicUser || user?.name || '';
  const accountEmail = user?.email || '';
  // Cross-device evidence: one reactive record from the store, the newest publish polled
  // from the audio engine (it has no subscription of its own).
  const deckSync = useSyncExternalStore(subscribeDeckSync, getDeckSyncState, getDeckSyncState);
  const [published, setPublished] = useState(() => lastPublishedSave());
  useEffect(() => {
    const timer = window.setInterval(() => setPublished(lastPublishedSave()), 2000);
    return () => window.clearInterval(timer);
  }, []);

  // Import state
  const [importUrl, setImportUrl] = useState('');
  const [importBusy, setImportBusy] = useState(false);
  const [importStatus, setImportStatus] = useState('');
  const [importTone, setImportTone] = useState<StatusTone>('idle');

  const mountedRef = useRef(true);
  const inFlightRef = useRef(false);
  const pollTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  // Bug report state
  const [bugText, setBugText] = useState('');
  const [bugBusy, setBugBusy] = useState(false);
  const [bugStatus, setBugStatus] = useState('');
  const [bugTone, setBugTone] = useState<StatusTone>('idle');

  const clearPolling = () => {
    if (pollTimerRef.current !== null) {
      clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (abortRef.current) {
      abortRef.current.abort();
      abortRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      inFlightRef.current = false;
      clearPolling();
    };
  }, []);

  const recognizedProvider = detectProvider(importUrl);
  const providerHint = formatProviderHint(importUrl);

  const finishImport = (message: string, tone: StatusTone) => {
    clearPolling();
    inFlightRef.current = false;
    if (!mountedRef.current) return;
    setImportBusy(false);
    setImportStatus(message);
    setImportTone(tone);
  };

  const schedulePoll = (provider: ImportProvider, jobId: string, deadline: number) => {
    const pollUrl = buildImportPollUrl(provider, jobId, API_BASE);
    if (!pollUrl) {
      finishImport('Import accepted (no job ID returned; cannot track progress)', 'idle');
      return;
    }
    if (Date.now() >= deadline) {
      finishImport('Import is still running after 10 minutes — stopped checking.', 'err');
      return;
    }
    pollTimerRef.current = setTimeout(() => {
      void runPoll(provider, jobId, pollUrl, deadline);
    }, IMPORT_POLL_INTERVAL_MS);
  };

  const runPoll = async (provider: ImportProvider, jobId: string, pollUrl: string, deadline: number) => {
    if (!mountedRef.current || !inFlightRef.current) return;
    if (Date.now() >= deadline) {
      finishImport('Import is still running after 10 minutes — stopped checking.', 'err');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const res = await authenticatedFetch(pollUrl, { method: 'GET', signal: controller.signal });
      if (!mountedRef.current) return;
      const body = await readJsonSafe(res);
      if (!res.ok) {
        const detail = readErrorDetail(body, `HTTP ${res.status}`);
        finishImport(`Import status check failed: ${detail}`, 'err');
        return;
      }
      const parsed = parseJobResponse(body);
      const msg = formatJobStatusMessage(parsed, 'polled');
      if (parsed.terminal) {
        finishImport(msg, parsed.outcome === 'success' ? 'ok' : 'err');
        return;
      }
      setImportStatus(msg);
      setImportTone('busy');
      schedulePoll(provider, jobId, deadline);
    } catch (err) {
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      finishImport('Import status check failed: could not reach the server.', 'err');
    }
  };

  const handleImportSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (inFlightRef.current) return;

    const req = buildImportRequest(importUrl, API_BASE);
    if (!req) {
      setImportStatus('Paste a valid YouTube or SoundCloud link first.');
      setImportTone('err');
      return;
    }

    inFlightRef.current = true;
    setImportBusy(true);
    setImportStatus(`Sending to ${providerLabel(req.provider)}…`);
    setImportTone('busy');

    const controller = new AbortController();
    abortRef.current = controller;
    const deadline = Date.now() + IMPORT_POLL_MAX_DURATION_MS;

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
        const detail = readErrorDetail(body, `HTTP ${res.status}`);
        finishImport(`Import failed: ${detail}`, 'err');
        return;
      }

      const parsed = parseJobResponse(body);
      const msg = formatJobStatusMessage(parsed, 'accepted');
      if (parsed.terminal) {
        finishImport(msg, parsed.outcome === 'success' ? 'ok' : 'err');
        return;
      }
      if (!parsed.jobId) {
        finishImport(msg, 'idle');
        return;
      }

      setImportStatus(msg);
      setImportTone('busy');
      schedulePoll(req.provider, parsed.jobId, deadline);
    } catch (err) {
      if (!mountedRef.current || (err instanceof Error && err.name === 'AbortError')) return;
      finishImport('Import failed: could not reach the server.', 'err');
    }
  };

  const handleBugSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (bugBusy) return;
    const trimmed = bugText.trim();
    if (!trimmed) {
      setBugStatus('Please describe the issue before sending.');
      setBugTone('err');
      return;
    }

    setBugBusy(true);
    setBugStatus('Sending report…');
    setBugTone('busy');

    const env = collectBugReportEnv();
    const payload = buildBugReportPayload({
      description: trimmed,
      route: routePath,
      theme,
      standalone: env.standalone,
      userAgent: env.userAgent,
      screenWidth: env.screenWidth,
      screenHeight: env.screenHeight,
    });

    try {
      const res = await fetch(buildBugReportEndpoint(API_BASE), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!mountedRef.current) return;
      const body = await readJsonSafe(res);
      if (!res.ok) {
        const detail = readErrorDetail(body, `HTTP ${res.status}`);
        setBugStatus(`Could not send report: ${detail}`);
        setBugTone('err');
        return;
      }
      setBugText('');
      setBugStatus(BUG_REPORT_SUCCESS_MESSAGE);
      setBugTone('ok');
    } catch {
      if (!mountedRef.current) return;
      setBugStatus('Could not send report: network error.');
      setBugTone('err');
    } finally {
      if (mountedRef.current) setBugBusy(false);
    }
  };

  return (
    <div className="screen-studio">
      <div className="h-sec page-title"><h1>Studio</h1></div>
      <div className="profile">
        <div className="av" aria-hidden="true">{name.slice(0, 1).toUpperCase() || <IconUser />}</div>
        <div><b>{name}</b><div className="kicker">signed in</div></div>
      </div>

      <fieldset className="group">
        <legend className="gh">Preferences · Theme</legend>
        <div className="swatches" role="radiogroup" aria-label="Theme">
          {WL_THEME_IDS.map(id => {
            const p = WL_THEMES[id];
            return (
              <button key={id} type="button" role="radio" aria-checked={theme === id} className={`swatch ${theme === id ? 'on' : ''}`} onClick={() => setTheme(id)}>
                <span className="sw-prev" aria-hidden="true" style={{ background: p.paper, borderColor: p.ink }}>
                  <i style={{ background: p.ink }} /><i style={{ background: p.pink }} /><i style={{ background: p.blue }} /><i style={{ background: p.yellow }} />
                </span>
                <span className="sw-name">{p.name}</span>
              </button>
            );
          })}
        </div>
      </fieldset>

      <fieldset className="group">
        <legend className="gh">Preferences · Offline</legend>
        <div className="pref-row">
          <div className="tx">
            <b>Download over cellular</b>
            <small>Off = Wi-Fi only when hearting sets. Existing downloads are kept.</small>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={allowCellular}
            aria-label="Download over cellular"
            data-testid="wl-cellular-pref"
            className={`pref-switch ${allowCellular ? 'on' : ''}`}
            onClick={() => setAllowCellular(!allowCellular)}
          >
            {allowCellular ? 'ON' : 'OFF'}
          </button>
        </div>
      </fieldset>

      <fieldset className="group">
        <legend className="gh">Import</legend>
        <form className="studio-form" onSubmit={e => void handleImportSubmit(e)}>
          <label className="studio-label" htmlFor="wl-import-url">Media URL</label>
          <input
            id="wl-import-url"
            className="field"
            type="url"
            inputMode="url"
            autoComplete="off"
            spellCheck={false}
            maxLength={IMPORT_URL_MAX_LENGTH}
            placeholder="https://youtube.com/watch?v=... or https://soundcloud.com/..."
            value={importUrl}
            onChange={e => setImportUrl(e.target.value)}
            disabled={importBusy}
          />
          <p className={`studio-hint ${recognizedProvider ? 'ok' : ''}`} data-testid="wl-import-provider">
            {providerHint}
          </p>
          <div className="studio-actions">
            <button type="submit" className="btn-ink" disabled={importBusy || !recognizedProvider}>
              Import
            </button>
          </div>
          <p
            className={`studio-status ${importTone === 'err' ? 'err' : importTone === 'ok' ? 'ok' : ''}`}
            aria-live="polite"
            data-testid="wl-import-status"
          >
            {importStatus}
          </p>
        </form>
      </fieldset>

      <fieldset className="group">
        <legend className="gh">Report a bug</legend>
        <form className="studio-form" onSubmit={e => void handleBugSubmit(e)}>
          <label className="studio-label" htmlFor="wl-bug-description">What went wrong?</label>
          <textarea
            id="wl-bug-description"
            className="field studio-textarea"
            maxLength={BUG_REPORT_DESCRIPTION_MAX}
            rows={4}
            placeholder="Describe what happened…"
            value={bugText}
            onChange={e => setBugText(e.target.value)}
            disabled={bugBusy}
          />
          <div className="studio-actions">
            <button type="submit" className="btn-line" disabled={bugBusy || !bugText.trim()}>
              Send report
            </button>
          </div>
          <p
            className={`studio-status ${bugTone === 'err' ? 'err' : bugTone === 'ok' ? 'ok' : ''}`}
            aria-live="polite"
            data-testid="wl-bug-status"
          >
            {bugStatus}
          </p>
        </form>
      </fieldset>

      <div className="group">
        <div className="gh">Account</div>
        <dl className="devinfo" data-testid="wl-account-info">
          <dt>Signed in as</dt>
          <dd>{accountUser || 'unknown'}{accountEmail ? ` · ${accountEmail}` : ''}</dd>
        </dl>
        <button type="button" className="listbtn" onClick={() => void logout()}>
          <span className="tx">Sign out<small>Ends the session and stops playback</small></span>
        </button>
      </div>

      {/* Always visible (production too): which build runs here, on which account, and what
          the deck sync actually did — the questions a "it doesn't continue" report needs. */}
      <div className="group" aria-label="App version and deck sync">
        <div className="gh">App</div>
        <dl className="devinfo" data-testid="wl-app-info">
          <dt>Version</dt><dd data-testid="wl-build-info">{buildInfoLabel()}</dd>
          <dt>Scope</dt><dd><code>{import.meta.env.BASE_URL}</code></dd>
          <dt>Service worker</dt><dd data-testid="wl-app-sw">{sw}</dd>
          <dt>Last server read</dt><dd data-testid="wl-deck-sync-read">{deckSyncReadLabel(deckSync.read)}</dd>
          <dt>Last position sent</dt><dd data-testid="wl-deck-sync-write">{deckSyncWriteLabel(published ? { at: published.at, ok: published.ok, songId: published.songId, position: published.position } : deckSync.write)}</dd>
        </dl>
      </div>

      {import.meta.env.BASE_URL === '/wl-dev/' && (
      <div className="group" aria-label="Development scope">
        <div className="gh">Development slice</div>
        <dl className="devinfo">
          <dt>Scope</dt><dd><code>{import.meta.env.BASE_URL}</code> (separate from <code>/app/</code>)</dd>
          <dt>Service worker</dt><dd data-testid="wl-sw-status">{sw}</dd>
          <dt>Manifest</dt><dd>none (not installable by design)</dd>
          <dt>Full player</dt><dd>BeatMonkey booth · shared player engine</dd>
          <dt>Build</dt><dd>{import.meta.env.MODE}</dd>
        </dl>
      </div>
      )}
    </div>
  );
}
