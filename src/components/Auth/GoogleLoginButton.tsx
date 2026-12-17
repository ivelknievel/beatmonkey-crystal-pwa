import { useCallback, useState } from 'react';
import { beginGoogleRequest } from '../../services/authRequest';

const GOOGLE_CLIENT_ID = import.meta.env.VITE_GOOGLE_CLIENT_ID || '';
const REDIRECT_URI = 'https://music.cyberspeeze.online/app/auth/callback';

export function GoogleLoginButton(
  { redirectUri = REDIRECT_URI, primary = false }: { redirectUri?: string; primary?: boolean } = {},
) {
  const [error, setError] = useState<string | null>(null);
  const handleGoogleLogin = useCallback(() => {
    try {
      const request = beginGoogleRequest(window.location.pathname + window.location.search + window.location.hash);
      const params = new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        redirect_uri: redirectUri,
        response_type: 'code id_token',
        scope: 'openid email profile',
        state: request.state,
        nonce: request.nonce,
      });
      window.location.assign(`https://accounts.google.com/o/oauth2/v2/auth?${params}`);
    } catch {
      setError('Inloggen vereist veilige browseropslag. Sta opslag toe en probeer opnieuw.');
    }
  }, [redirectUri]);

  if (!GOOGLE_CLIENT_ID) return null;

  return (
    <div className={primary ? "w-full flex flex-col items-center gap-3" : "mt-6 flex flex-col items-center gap-3"}>
      {!primary && <div className="w-full flex items-center gap-3">
        <span className="flex-1 h-px bg-[#2a2a3e]" />
        <span className="text-xs text-gray-500 font-medium">of</span>
        <span className="flex-1 h-px bg-[#2a2a3e]" />
      </div>}
      <button
        type="button"
        onClick={handleGoogleLogin}
        className={primary
          ? "btn-ink w-full flex items-center justify-center gap-3"
          : "w-full flex items-center justify-center gap-3 py-3 px-4 rounded-xl border border-[#2a2a3e] bg-[#12121f] hover:bg-[#1a1a2e] text-white font-medium text-sm transition-colors cursor-pointer"}
      >
        <svg width="20" height="20" viewBox="0 0 24 24">
          <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.1z"/>
          <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
          <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
          <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
        </svg>
        <span>{primary ? 'Sign in with Google' : 'Inloggen met Google'}</span>
      </button>
      {error && <p role="alert" className="text-sm text-red-400">{error}</p>}
    </div>
  );
}
