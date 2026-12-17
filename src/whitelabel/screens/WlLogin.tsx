import { useState, type FormEvent } from 'react';
import { useAuthStore } from '../../stores/useAuthStore';
import apeSeal from '../assets/ape-seal.png';
import { GoogleLoginButton } from '../../components/Auth/GoogleLoginButton';
import { wlGoogleCallbackPath, wlGoogleEnabled } from '../googleAuth';
export function WlLogin() {
  const loginManual = useAuthStore(s => s.loginManual);
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      if (!await loginManual(username, password)) setError(useAuthStore.getState().error || 'Sign in failed');
    } finally { setBusy(false); }
  };
  const googleAvailable = wlGoogleEnabled();
  const manualForm = (
    <form onSubmit={submit} className="login-form">
        <label htmlFor="wl-user">Username</label>
        <input id="wl-user" className="field" autoCapitalize="none" spellCheck={false} required autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} />
        <label htmlFor="wl-pass">Password</label>
        <input id="wl-pass" className="field" type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
        <button type="submit" className="btn-ink login-submit" disabled={busy}>{busy ? 'Connecting…' : 'Sign in'}</button>
        {error && <p role="alert" className="login-error">{error}</p>}
    </form>
  );
  return (
    <main className="login">
      <div className="bigseal" aria-hidden="true"><img src={apeSeal} alt="" /></div>
      <h1>BeatMonkey</h1>
      <p>Sign in to dig through the crate.</p>
      {googleAvailable ? (
        <>
          <GoogleLoginButton redirectUri={new URL(wlGoogleCallbackPath, window.location.origin).href} />
          <details style={{ width: '100%', marginTop: '1rem' }}>
            <summary style={{ cursor: 'pointer', textAlign: 'center', marginBottom: '1rem' }}>Sign in with username and password</summary>
            {manualForm}
          </details>
        </>
      ) : manualForm}
      {import.meta.env.BASE_URL === '/wl-dev/' && (<>
      <p className="or">DEV SCOPE</p>
      <p className="kicker login-note">Google sign-in is disabled in this development slice.</p>
      </>)}
    </main>
  );
}
