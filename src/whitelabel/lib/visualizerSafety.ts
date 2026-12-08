/**
 * Pre-attachment safety checks for the White Label Butterchurn WebGL2 visualiser.
 *
 * CRITICAL WEB AUDIO INVARIANT:
 * Calling `AudioContext.createMediaElementSource(audio)` permanently hijacks the
 * HTMLAudioElement for its entire lifetime. Any CORS-ineligible or unverified
 * cross-origin stream loaded into that element outputs permanent silence (zeros).
 *
 * Therefore ALL checks below MUST run and pass BEFORE `createMediaElementSource`
 * is ever called. On any failure or ambiguity, fail closed so HTML `<audio>`
 * playback continues unaffected.
 */

export type VizIneligibleReason =
  | 'reduced-motion'
  | 'no-webaudio'
  | 'no-webgl2'
  | 'no-audio'
  | 'cross-origin'
  | 'cors-blocked'
  | 'redirect-blocked'
  | 'probe-failed';

export interface AudioOriginCheckResult {
  eligible: boolean;
  reason?: VizIneligibleReason;
  finalOrigin?: string;
}

export function prefersReducedMotion(): boolean {
  try {
    return typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
  } catch {
    return false;
  }
}

export function hasWebAudioSupport(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext);
}

/**
 * Matches butterchurn/lib/isSupported.min.js without leaking a WebGL2 context.
 */
export function hasWebGL2Support(): boolean {
  if (typeof document === 'undefined') return false;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return false;
    try {
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    } catch {
      // Optional extension
    }
    return true;
  } catch {
    return false;
  }
}

/**
 * Strict same-origin whitelist check for media URLs and Subsonic server base URLs.
 * Allows http(s) URLs matching `pageOrigin` and same-origin `blob:` URLs only.
 */
export function isSameOriginUrl(rawUrl: string, pageOrigin: string): boolean {
  if (!rawUrl || !pageOrigin) return false;
  let originUrl: URL;
  try {
    originUrl = new URL(pageOrigin);
  } catch {
    return false;
  }
  if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') return false;

  const trimmed = rawUrl.trim();
  if (!trimmed) return false;

  if (trimmed.startsWith('blob:')) {
    const inner = trimmed.slice('blob:'.length);
    try {
      return new URL(inner).origin === originUrl.origin;
    } catch {
      return false;
    }
  }

  try {
    const parsed = new URL(trimmed, originUrl.origin);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    return parsed.origin === originUrl.origin;
  } catch {
    return false;
  }
}

export function isCorsHeaderAllowed(acao: string | null, pageOrigin: string): boolean {
  if (!acao) return false;
  const trimmed = acao.trim();
  return trimmed === '*' || trimmed === pageOrigin;
}

/**
 * Synchronous same-origin whitelist check for both the active media URL and the
 * configured Subsonic server base URL (because future track changes load from it).
 */
export function checkAudioUrlsSameOrigin(
  mediaUrl: string,
  serverBaseUrl: string,
  pageOrigin: string,
): AudioOriginCheckResult {
  if (!mediaUrl || !mediaUrl.trim()) {
    return { eligible: false, reason: 'no-audio' };
  }
  if (!isSameOriginUrl(mediaUrl, pageOrigin)) {
    return { eligible: false, reason: 'cross-origin' };
  }
  if (serverBaseUrl && serverBaseUrl.trim() && !isSameOriginUrl(serverBaseUrl, pageOrigin)) {
    return { eligible: false, reason: 'cross-origin' };
  }
  return { eligible: true, finalOrigin: pageOrigin };
}

export interface VerifyAudioCorsParams {
  mediaUrl: string;
  serverBaseUrl: string;
  pageOrigin: string;
  crossOriginAttr: string | null;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  signal?: AbortSignal;
}

/**
 * Verifies the same-origin whitelist AND live redirect/CORS contract for the
 * audio stream BEFORE `createMediaElementSource` is called.
 *
 * Uses `HEAD` (falling back to `GET` with `Range: bytes=0-0` on 405/501) in
 * `mode: 'cors'` with `credentials: 'same-origin'` to match `<audio crossorigin="anonymous">`.
 * Fails closed on opaque responses, missing CORS headers after redirects, or errors.
 */
export async function verifyAudioCorsContract({
  mediaUrl,
  serverBaseUrl,
  pageOrigin,
  crossOriginAttr,
  fetchImpl = globalThis.fetch,
  timeoutMs = 3500,
  signal,
}: VerifyAudioCorsParams): Promise<AudioOriginCheckResult> {
  if (crossOriginAttr !== 'anonymous') {
    return { eligible: false, reason: 'cors-blocked' };
  }

  const originCheck = checkAudioUrlsSameOrigin(mediaUrl, serverBaseUrl, pageOrigin);
  if (!originCheck.eligible) return originCheck;

  if (mediaUrl.trim().startsWith('blob:')) {
    return { eligible: true, finalOrigin: pageOrigin };
  }

  if (typeof fetchImpl !== 'function') {
    return { eligible: false, reason: 'probe-failed' };
  }

  const controller = new AbortController();
  const onAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) return { eligible: false, reason: 'probe-failed' };
    signal.addEventListener('abort', onAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const baseInit: RequestInit = {
      mode: 'cors',
      credentials: 'same-origin',
      redirect: 'follow',
      cache: 'no-store',
      signal: controller.signal,
    };

    let res = await fetchImpl(mediaUrl, { ...baseInit, method: 'HEAD' });
    if (res.status === 405 || res.status === 501) {
      res = await fetchImpl(mediaUrl, {
        ...baseInit,
        method: 'GET',
        headers: { Range: 'bytes=0-0' },
      });
      try {
        await res.body?.cancel?.();
      } catch {
        // Ignore stream cancellation error
      }
    }

    if (res.type === 'opaque' || res.type === 'opaqueredirect') {
      return { eligible: false, reason: 'cors-blocked' };
    }
    if (!res.ok) {
      return { eligible: false, reason: 'probe-failed' };
    }

    const finalUrl = res.url || mediaUrl;
    let finalOrigin: string;
    try {
      finalOrigin = new URL(finalUrl, pageOrigin).origin;
    } catch {
      return { eligible: false, reason: 'redirect-blocked' };
    }

    if (finalOrigin === pageOrigin) {
      return { eligible: true, finalOrigin };
    }

    // Redirected to another origin: only allow if browser verified CORS AND header permits pageOrigin.
    const acao = res.headers?.get?.('access-control-allow-origin') ?? null;
    if (res.type === 'cors' && isCorsHeaderAllowed(acao, pageOrigin)) {
      return { eligible: true, finalOrigin };
    }
    return { eligible: false, reason: 'redirect-blocked', finalOrigin };
  } catch {
    // CORS failure, network error, or timeout: fail closed so HTML audio is never muted.
    return { eligible: false, reason: 'cors-blocked' };
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onAbort);
  }
}

export function describeIneligibleReason(reason: VizIneligibleReason): string {
  switch (reason) {
    case 'reduced-motion':
      return 'Reduced motion is enabled — live visualiser is paused.';
    case 'no-webaudio':
      return 'Web Audio is unavailable in this browser. Audio playback is unaffected.';
    case 'no-webgl2':
      return 'WebGL2 is unavailable on this browser or device. Audio playback is unaffected.';
    case 'no-audio':
      return 'Start a set first to activate the live visualiser.';
    case 'cross-origin':
      return 'Live visualiser is disabled for cross-origin audio streams to keep audio playback safe.';
    case 'redirect-blocked':
      return 'Audio stream redirected to an unverified origin — visualiser skipped so playback stays audible.';
    case 'cors-blocked':
      return 'Audio stream could not be verified for Web Audio access — visualiser skipped so playback stays audible.';
    case 'probe-failed':
      return 'Could not verify the audio stream for live visualisation. Audio playback is unaffected.';
  }
}
