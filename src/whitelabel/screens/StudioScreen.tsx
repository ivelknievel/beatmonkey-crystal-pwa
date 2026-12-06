import { useEffect, useState } from 'react';
import { useAuthStore } from '../../stores/useAuthStore';
import { WL_THEMES, WL_THEME_IDS } from '../theme/themes';
import { useWlUiStore } from '../state/wlUiStore';
import { IconUser } from '../components/icons';

function useServiceWorkerStatus(): string {
  const [status, setStatus] = useState('checking…');
  useEffect(() => {
    if (!('serviceWorker' in navigator)) { setStatus('not supported'); return; }
    void navigator.serviceWorker.getRegistrations().then(regs => {
      const mine = regs.filter(r => r.scope.startsWith(`${location.origin}${import.meta.env.BASE_URL}`));
      setStatus(navigator.serviceWorker.controller ? 'CONTROLLED (unexpected)' : mine.length ? `${mine.length} registration(s) (unexpected)` : 'off · none registered');
    }).catch(() => setStatus('unknown'));
  }, []);
  return status;
}

export function StudioScreen() {
  const theme = useWlUiStore(s => s.theme);
  const setTheme = useWlUiStore(s => s.setTheme);
  const user = useAuthStore(s => s.user);
  const subsonicUser = useAuthStore(s => s.subsonic_user);
  const logout = useAuthStore(s => s.logout);
  const sw = useServiceWorkerStatus();
  const name = user?.name || subsonicUser || 'Signed in';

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

      <div className="group">
        <div className="gh">Account</div>
        <button type="button" className="listbtn" onClick={() => void logout()}>
          <span className="tx">Sign out<small>Ends the session and stops playback</small></span>
        </button>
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
