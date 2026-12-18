import { useEffect, useMemo, useRef, useState } from 'react';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { useAuthStore } from '../stores/useAuthStore';
import { usePlayerStore } from '../stores/playerStore';
import { decodeJwt, isTokenValid } from '../services/authService';
import { getTracklist } from '../services/discoveryApi';
import { WL_THEMES, paletteToCssVars } from './theme/themes';
import { useWlUiStore } from './state/wlUiStore';
import { stripBase } from './state/nav';
import { useWlLibraryLoader } from './data/library';
import { TabBar } from './components/TabBar';
import { MiniDeck } from './components/MiniDeck';
import { BoothPlayer } from './components/booth/BoothPlayer';
import { WlSplash } from './components/WlSplash';
import { WlLogin } from './screens/WlLogin';
import { wlGoogleCallbackPath } from './googleAuth';
import { startFavouriteSync } from './data/favourites';
import { outboxSummary, retryFavouriteOutbox, useFavouriteOutbox } from './data/favouriteOutbox';
import { applyWlUpdate, dismissWlUpdate, useWlUpdateStore } from './state/wlUpdate';
import { markSetPlayed } from './lib/wlPlayed';
import { pushNotification } from './lib/wlNotifications';
import { resumeImportJobs, stopImportJobPolling } from './state/wlImportJobs';

/** Same session lifecycle as the production RootLayout (focus/visibility re-check, token expiry). */
function useSessionLifecycle(isAuthCallback: boolean) {
  const { checkSession, token, logout } = useAuthStore();
  useEffect(() => {
    if (isAuthCallback) return;
    void checkSession();
    const recheck = () => { if (document.visibilityState === 'visible') void checkSession(); };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => { window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); };
  }, [checkSession, isAuthCallback]);
  useEffect(() => {
    if (!token) return;
    const exp = decodeJwt(token)?.exp;
    let timer: number;
    let cancelled = false;
    const schedule = () => {
      const remaining = typeof exp === 'number' ? exp * 1000 - Date.now() : 0;
      timer = window.setTimeout(() => {
        if (cancelled) return;
        if (isTokenValid(token)) schedule(); else void logout();
      }, Math.min(Math.max(remaining, 0), 2147483647));
    };
    schedule();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [token, logout]);
}

/**
 * Load the tracklist of whatever is on the deck so the MiniDeck and the booth can show the
 * current track. The lookup status is published so the booth can tell "still looking" from
 * "this set genuinely has no tracklist" without a second request.
 */
function useDeckTracklist() {
  const currentSetId = usePlayerStore(s => s.currentSetId);
  const hasTracklist = usePlayerStore(s => !!s.currentSet?.tracklist?.length);
  const setDeckTracklist = useWlUiStore(s => s.setDeckTracklist);
  useEffect(() => {
    if (!currentSetId) { setDeckTracklist(null, 'idle'); return; }
    if (hasTracklist) { setDeckTracklist(currentSetId, 'ready'); return; }
    let alive = true;
    setDeckTracklist(currentSetId, 'loading');
    const deckSet = usePlayerStore.getState().currentSet;
    getTracklist(currentSetId, { album: deckSet?.title, artist: deckSet?.artist })
      .then(list => {
        if (!alive) return;
        if (list.length) usePlayerStore.getState().setTracklistForSet(currentSetId, list);
        setDeckTracklist(currentSetId, list.length ? 'ready' : 'empty');
      })
      .catch(() => { if (alive) setDeckTracklist(currentSetId, 'empty'); });
    return () => { alive = false; };
  }, [currentSetId, hasTracklist, setDeckTracklist]);
}

const PLAYED_THROTTLE_MS = 5000;

/**
 * Cross-device handover: a phone may have stopped somewhere else while this window stayed
 * open. On focus/visibility/pageshow (and once a minute while visible) a *paused* deck
 * follows the account's server play queue, so the set continues at the other device's
 * point instead of this window's stale position. Never interrupts local audio.
 */
function useServerDeckSync(enabled: boolean) {
  useEffect(() => {
    // Only a signed-in session has a play queue to follow.
    if (!enabled) return;
    const sync = () => {
      if (document.visibilityState !== 'visible') return;
      void usePlayerStore.getState().syncDeckFromServer();
    };
    window.addEventListener('focus', sync);
    window.addEventListener('pageshow', sync);
    document.addEventListener('visibilitychange', sync);
    const timer = window.setInterval(sync, 60000);
    return () => {
      window.removeEventListener('focus', sync);
      window.removeEventListener('pageshow', sync);
      document.removeEventListener('visibilitychange', sync);
      window.clearInterval(timer);
    };
  }, [enabled]);
}

/**
 * Record local per-set playback progress for Catalogue's "Unplayed" filter.
 * Throttled to at most once every 5 s while a set is current, plus immediately
 * when playback stops or the shell unmounts / hides.
 */
function usePlayedProgressRecorder() {
  useEffect(() => {
    let lastRecordedAt = 0;

    const record = (setId: string | null, time: number, force = false) => {
      if (!setId || !Number.isFinite(time) || time <= 0) return;
      const now = Date.now();
      if (!force && now - lastRecordedAt < PLAYED_THROTTLE_MS) return;
      markSetPlayed(setId, time, now);
      lastRecordedAt = now;
    };

    const flush = () => {
      const { currentSetId, currentTime } = usePlayerStore.getState();
      record(currentSetId, currentTime, true);
    };

    flush();

    const unsub = usePlayerStore.subscribe((state, prevState) => {
      if (prevState.currentSetId && prevState.currentSetId !== state.currentSetId) {
        record(prevState.currentSetId, prevState.currentTime, true);
        lastRecordedAt = 0;
      }
      if (prevState.isPlaying && !state.isPlaying) {
        record(state.currentSetId, state.currentTime, true);
        return;
      }
      if (state.currentSetId && state.currentTime > 0) {
        record(state.currentSetId, state.currentTime, false);
      }
    });

    window.addEventListener('pagehide', flush);
    return () => {
      flush();
      window.removeEventListener('pagehide', flush);
      unsub();
    };
  }, []);
}

function DevSidePanel() {
  return (
    <aside className="side" aria-label="About this development slice">
      <h1>BEATMONKEY</h1>
      <p className="tag">DEV SLICE · {import.meta.env.BASE_URL}</p>
      <h2>Real in this slice</h2>
      <p>Shell, 4 tabs with remembered stacks, Dig crate on the existing recent-sets feed, festivals & DJs, catalogue paging & Subsonic search3 with filter/sort, record-bag sets (Subsonic stars), set page + tracklist with swipe & menu, mini deck and WL booth (platter jog, synthesised overview waveform, in-set prev/next, undo, tracklist sheet, Butterchurn WebGL2 visualiser on shared AudioEngine graph, read-only artist biography) on the existing player store.</p>
      <h2>Placeholder / not wired</h2>
      <p>Spotlight feed badge, offline audio, notifications; in the booth: cast, identify, add tracklist, synthesised overview waveform.</p>
      <h2>Isolation</h2>
      <p>Dev and <code>/wl-dev/</code> never register a worker. The deployed build owns its own scoped worker and manifest and never touches <code>/app/</code> caches.</p>
    </aside>
  );
}

export function WlShell() {
  const isAuthCallback = window.location.pathname.replace(/\/$/, '') === wlGoogleCallbackPath;
  useSessionLifecycle(isAuthCallback);
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const isLoading = useAuthStore(s => s.isLoading);
  const isFullscreen = usePlayerStore(s => s.isFullscreen);
  const hasDeck = usePlayerStore(s => !!s.currentSet);
  const boothOpen = isFullscreen && hasDeck;
  const theme = useWlUiStore(s => s.theme);
  const rememberPath = useWlUiStore(s => s.rememberPath);
  const toast = useWlUiStore(s => s.toast);
  const showToast = useWlUiStore(s => s.showToast);
  const pathname = stripBase(useRouterState({ select: s => s.location.pathname }));
  const mainRef = useRef<HTMLElement>(null);
  const vars = useMemo(() => paletteToCssVars(WL_THEMES[theme]), [theme]);
  const accountScope = useAuthStore(s => s.accountScope);
  const outbox = useFavouriteOutbox();
  const outboxCounts = outboxSummary(outbox);
  const updateReady = useWlUpdateStore(s => s.ready);
  const updateDeferred = useWlUpdateStore(s => s.deferred);
  const [splashDone, setSplashDone] = useState(false);
  useWlLibraryLoader(isAuthenticated);
  useDeckTracklist();
  usePlayedProgressRecorder();
  useServerDeckSync(isAuthenticated && !isAuthCallback);

  // Durable favourite writes: only for a signed-in session, scoped to that account.
  useEffect(() => {
    if (!isAuthenticated || isAuthCallback) return;
    startFavouriteSync(accountScope);
  }, [isAuthenticated, accountScope, isAuthCallback]);

  // Resume background polling for accepted Shelf import jobs on app start and after login.
  useEffect(() => {
    if (!isAuthenticated || isAuthCallback) {
      stopImportJobPolling();
      return;
    }
    resumeImportJobs();
    return () => {
      stopImportJobPolling();
    };
  }, [isAuthenticated, isAuthCallback]);

  // Notify once when the favourite outbox banner condition turns true (never spam on re-renders).
  const lastOutboxNotifiedCountRef = useRef(0);
  useEffect(() => {
    const failed = outboxCounts.failedCount;
    if (failed <= 0) {
      lastOutboxNotifiedCountRef.current = 0;
      return;
    }
    if (failed === lastOutboxNotifiedCountRef.current) return;
    lastOutboxNotifiedCountRef.current = failed;
    pushNotification({
      id: `outbox:${failed}`,
      kind: 'outbox',
      title: 'Favourites not synced',
      body: `${failed} favourite ${failed === 1 ? 'change' : 'changes'} not synced yet.`,
      href: '/bag',
    });
  }, [outboxCounts.failedCount]);

  useEffect(() => { rememberPath(pathname); mainRef.current?.scrollTo({ top: 0 }); }, [pathname, rememberPath]);
  useEffect(() => { document.querySelector('meta[name="theme-color"]')?.setAttribute('content', WL_THEMES[theme].paper); }, [theme]);

  let body;
  if (isAuthCallback) body = <Outlet />;
  else if (isLoading) body = <div className="wl-status" role="status">Checking session…</div>;
  else if (!isAuthenticated) body = <WlLogin />;
  else body = (
    <>
      {/* While the booth is open everything underneath is inert (no focus/AT access). */}
      <div className="wl-under" inert={boothOpen}>
      <main ref={mainRef} className={`views ${hasDeck ? 'with-deck' : ''}`} id="wl-main">
        <Outlet />
      </main>
      <div className="grain" aria-hidden="true" />
      <MiniDeck />
      <TabBar onReselect={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} />
      </div>
      {boothOpen && <BoothPlayer />}
      {updateReady && (
        <div className="wl-banner update" role="status" data-testid="wl-update-banner">
          <span>{updateDeferred ? 'New version ready — reloads when playback stops' : 'New version ready'}</span>
          <button type="button" className="btn-line" onClick={() => {
            if (applyWlUpdate() === 'deferred') showToast('New version reloads when playback stops');
          }}>Reload</button>
          <button type="button" className="btn-line" onClick={dismissWlUpdate}>Later</button>
        </div>
      )}
      {outboxCounts.failedCount > 0 && (
        <div className="wl-banner alert" role="alert" data-testid="wl-fav-outbox-banner">
          <span>{outboxCounts.failedCount} favourite {outboxCounts.failedCount === 1 ? 'change' : 'changes'} not synced</span>
          <button type="button" className="btn-line" onClick={() => { void retryFavouriteOutbox(); }}>Retry</button>
        </div>
      )}
      <div className={`toast ${toast ? 'on' : ''}`} role="status" aria-live="polite">{toast?.message}</div>
    </>
  );

  return (
    <div className="wl-stage">
      {import.meta.env.BASE_URL === '/wl-dev/' && <DevSidePanel />}
      <div className="wl-app" data-theme={theme} style={vars as React.CSSProperties}>
        {body}
        {/* Same startup splash as the Android app: 4.2s of vinyl, tap to skip. */}
        {!splashDone && <WlSplash onDone={() => setSplashDone(true)} />}
      </div>
    </div>
  );
}