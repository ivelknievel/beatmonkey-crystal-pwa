import { useEffect, useMemo, useRef } from 'react';
import { Outlet, useRouterState } from '@tanstack/react-router';
import { useAuthStore } from '../stores/useAuthStore';
import { usePlayerStore } from '../stores/playerStore';
import { decodeJwt, isTokenValid } from '../services/authService';
import { getTracklist } from '../services/discoveryApi';
import { FullscreenPlayerOverlay } from '../components/Player/FullscreenPlayerOverlay';
import { WL_THEMES, paletteToCssVars } from './theme/themes';
import { useWlUiStore } from './state/wlUiStore';
import { stripBase } from './state/nav';
import { useWlLibraryLoader } from './data/library';
import { TabBar } from './components/TabBar';
import { MiniDeck } from './components/MiniDeck';
import { WlLogin } from './screens/WlLogin';

/** Same session lifecycle as the production RootLayout (focus/visibility re-check, token expiry). */
function useSessionLifecycle() {
  const { checkSession, token, logout } = useAuthStore();
  useEffect(() => {
    void checkSession();
    const recheck = () => { if (document.visibilityState === 'visible') void checkSession(); };
    window.addEventListener('focus', recheck);
    document.addEventListener('visibilitychange', recheck);
    return () => { window.removeEventListener('focus', recheck); document.removeEventListener('visibilitychange', recheck); };
  }, [checkSession]);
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

/** Load the tracklist of whatever is on the deck so the MiniDeck can show the current track. */
function useDeckTracklist() {
  const currentSetId = usePlayerStore(s => s.currentSetId);
  const hasTracklist = usePlayerStore(s => !!s.currentSet?.tracklist);
  useEffect(() => {
    if (!currentSetId || hasTracklist) return;
    let alive = true;
    getTracklist(currentSetId)
      .then(list => { if (alive && list.length) usePlayerStore.getState().setTracklistForSet(currentSetId, list); })
      .catch(() => {});
    return () => { alive = false; };
  }, [currentSetId, hasTracklist]);
}

function DevSidePanel() {
  return (
    <aside className="side" aria-label="About this development slice">
      <h1>BEATMONKEY<br />WHITE LABEL</h1>
      <p className="tag">DEV SLICE · {import.meta.env.BASE_URL}</p>
      <h2>Real in this slice</h2>
      <p>Shell, 4 tabs with remembered stacks, Dig crate on the existing recent-sets feed, festivals & DJs, catalogue filter/sort, record-bag sets (Subsonic stars), set page + tracklist with swipe & menu, mini deck on the existing player store.</p>
      <h2>Placeholder / not wired</h2>
      <p>Spotlight feed, hot cues, offline, catalogue paging, notifications, WL booth player (the existing player is reused).</p>
      <h2>Isolation</h2>
      <p>No service worker, no manifest, own scope. Never touches <code>/app/</code> caches.</p>
    </aside>
  );
}

export function WlShell() {
  useSessionLifecycle();
  const isAuthenticated = useAuthStore(s => s.isAuthenticated);
  const isLoading = useAuthStore(s => s.isLoading);
  const isFullscreen = usePlayerStore(s => s.isFullscreen);
  const hasDeck = usePlayerStore(s => !!s.currentSet);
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
  if (isLoading) body = <div className="wl-status" role="status">Checking session…</div>;
  else if (!isAuthenticated) body = <WlLogin />;
  else body = (
    <>
      <main ref={mainRef} className={`views ${hasDeck ? 'with-deck' : ''}`} id="wl-main">
        <Outlet />
      </main>
      <div className="grain" aria-hidden="true" />
      <MiniDeck />
      <TabBar onReselect={() => mainRef.current?.scrollTo({ top: 0, behavior: 'smooth' })} />
      <div className={`toast ${toast ? 'on' : ''}`} role="status" aria-live="polite">{toast?.message}</div>
    </>
  );

  return (
    <div className="wl-stage">
      <DevSidePanel />
      <div className="wl-app" data-theme={theme} style={vars as React.CSSProperties}>
        {body}
      </div>
      {/* Reused production player, rendered OUTSIDE .wl-app so the WL reset rules
          cannot override its Tailwind styling. Phase 4 replaces it with the WL booth. */}
      {isAuthenticated && isFullscreen && <FullscreenPlayerOverlay />}
    </div>
  );
}
