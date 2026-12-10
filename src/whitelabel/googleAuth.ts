const base = import.meta.env.BASE_URL.replace(/\/$/, '');
export const wlGoogleCallbackPath = `${base}/auth/callback`;

export function wlGoogleEnabled(): boolean {
  return base === '/app' && window.location.origin === 'https://go.beatmonkey.online'
    && Boolean(import.meta.env.VITE_GOOGLE_CLIENT_ID);
}

export function wlAfterGoogleLogin(returnUrl: string): string {
  return `${base}${['/', '/discover'].includes(returnUrl) ? '/dig' : returnUrl}`;
}
