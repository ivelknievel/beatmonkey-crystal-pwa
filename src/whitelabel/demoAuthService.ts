// No token, cookie-based identity, or live authentication in demo builds.
export function decodeJwt(_token: string): null { return null; }
export function isTokenValid(_token: string): boolean { return false; }
export function authenticatedFetch(input: string, init?: RequestInit): Promise<Response> {
  const url = new URL(input, location.origin);
  if (url.origin !== location.origin) return Promise.reject(new Error('External requests disabled in synthetic demo'));
  return fetch(url, { ...init, credentials: 'omit' });
}
