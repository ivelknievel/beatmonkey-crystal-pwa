import { useState, type FormEvent } from 'react';
import { useAuthStore } from '../../stores/useAuthStore';
import apeSeal from '../assets/ape-seal.png';

/**
 * WL-styled sign-in on top of the EXISTING auth store (`loginManual`). Google sign-in
 * is intentionally not offered in the dev scope: its redirect URI is the production
 * auth callback (under the app scope), which this slice must never hand control to.
 */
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
  return (
    <main className="login">
      <div className="bigseal" aria-hidden="true"><img src={apeSeal} alt="" /></div>
      <h1>BeatMonkey</h1>
      <p>Sign in to dig through the crate.</p>
      <form onSubmit={submit} className="login-form">
        <label htmlFor="wl-user">Username</label>
        <input id="wl-user" className="field" autoCapitalize="none" spellCheck={false} required autoComplete="username" value={username} onChange={e => setUsername(e.target.value)} />
        <label htmlFor="wl-pass">Password</label>
        <input id="wl-pass" className="field" type="password" required autoComplete="current-password" value={password} onChange={e => setPassword(e.target.value)} />
        <button type="submit" className="btn-ink login-submit" disabled={busy}>{busy ? 'Connecting…' : 'Sign in'}</button>
        {error && <p role="alert" className="login-error">{error}</p>}
      </form>
      {import.meta.env.BASE_URL === '/wl-dev/' && (<>
      <p className="or">DEV SCOPE</p>
      <p className="kicker login-note">Google sign-in is disabled in this development slice (its callback belongs to the production app).</p>
      </>)}
    </main>
  );
}
