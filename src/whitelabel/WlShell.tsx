import { useEffect, useMemo, useRef } from 'react';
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
import { WlLogin } from './screens/WlLogin';
import { wlGoogleCallbackPath } from './googleAuth';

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
      <p>No service worker, no manifest, own scope. Never touches <code>/app/</code> caches.</p>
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
  const pathname = stripBase(useRouterState({ select: s => s.location.pathname }));
  const mainRef = useRef<HTMLElement>(null);
  const vars = useMemo(() => paletteToCssVars(WL_THEMES[theme]), [theme]);
  useWlLibraryLoader(isAuthenticated);
  useDeckTracklist();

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
      <div className={`toast ${toast ? 'on' : ''}`} role="status" aria-live="polite">{toast?.message}</div>
    </>
  );

  return (
    <div className="wl-stage">
      {import.meta.env.BASE_URL === '/wl-dev/' && <DevSidePanel />}
      <div className="wl-app" data-theme={theme} style={vars as React.CSSProperties}>
        {body}
      </div>
    </div>
  );
}
