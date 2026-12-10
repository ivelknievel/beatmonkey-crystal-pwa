import { useEffect, useRef, useState } from 'react';
import { consumeGoogleCallback } from '../../services/authRequest';
import { useAuthStore } from '../../stores/useAuthStore';
import { wlAfterGoogleLogin, wlGoogleEnabled } from '../googleAuth';

export function WlGoogleCallback() {
  const started = useRef(false);
  const login = useAuthStore(s => s.login);
  const [error, setError] = useState<string>();

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const fragment = window.location.hash;
    // Remove credentials from browser history before processing the response.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    async function finish() {
      try {
        if (!wlGoogleEnabled()) throw new Error('Google-inloggen is hier niet beschikbaar.');
        const { idToken, expectedNonce, returnUrl } = consumeGoogleCallback(fragment);
        if (!await login(idToken, expectedNonce)) throw new Error('Inloggen met Google is niet gelukt.');
        window.location.replace(wlAfterGoogleLogin(returnUrl));
      } catch {
        setError('Inloggen met Google is niet gelukt. Probeer het opnieuw.');
      }
    }
    void finish();
  }, [login]);

  return <main className="wl-status">
    {error ? <><p role="alert">{error}</p><a className="btn-ink" href={`${import.meta.env.BASE_URL}dig`}>Terug naar inloggen</a></>
      : <p role="status">Bezig met inloggen…</p>}
  </main>;
}
