import { authenticatedFetch } from './authService';
import { KNOWN_STATUSES, type JobStatus, type YoutubeJob } from './youtubeDownloads';

export type SoundcloudBackendErrorCode =
  | 'invalid_url'
  | 'shortlink_not_supported'
  | 'private_track_not_supported'
  | 'playlist_not_supported'
  | 'track_not_found'
  | 'track_unavailable'
  | 'geo_restricted'
  | 'rate_limited'
  | 'auth_required'
  | 'backend_not_supported'
  | 'timeout'
  | 'upstream_error'
  | 'download_failed';

export type SoundcloudJob = YoutubeJob & {
  source: 'soundcloud';
  errorCode?: SoundcloudBackendErrorCode | null;
};

export type SoundcloudValidationCode =
  | 'valid'
  | 'empty'
  | 'unsafe'
  | 'shortlink'
  | 'secret_token'
  | 'unsupported_path'
  | 'invalid_host'
  | 'invalid_query'
  | 'invalid_url';

export const SOUNDCLOUD_VALIDATION_MESSAGES = {
  empty: 'Voer een geldige publieke SoundCloud-tracklink in.',
  unsafeChars: 'Onveilige link: ongeldige tekens of witruimte in URL.',
  unsafeFragment: 'Onveilige link: URL-fragmenten (#) zijn niet toegestaan.',
  invalidUrl: 'Ongeldige SoundCloud-URL. Controleer de link en probeer opnieuw.',
  unsafeScheme: 'Onveilige link: alleen beveiligde https-links zijn toegestaan.',
  unsafeCredentials: 'Onveilige link: gebruikersgegevens in URL zijn niet toegestaan.',
  unsafePort: 'Onveilige link: expliciete poorten in URL zijn niet toegestaan.',
  shortlink:
    'SoundCloud-shortlinks (zoals on.soundcloud.com of snd.sc) worden niet ondersteund. Open de link eerst in je browser en plak de volledige publieke soundcloud.com-tracklink.',
  httpsRequired: 'Alleen beveiligde https-links naar SoundCloud zijn toegestaan.',
  invalidHost: 'Ongeldige host. Gebruik een publieke tracklink van soundcloud.com.',
  secretToken:
    'Privé- of geheime SoundCloud-links (met secret token) worden niet ondersteund. Gebruik een publieke tracklink.',
  encodedPath: 'Onveilige link: gecodeerde padtekens zijn niet toegestaan.',
  unsupportedFormat:
    'Geen geldige SoundCloud-tracklink. Gebruik het formaat https://soundcloud.com/artiest/track.',
  unsupportedPlaylist:
    'SoundCloud-playlists of sets worden niet ondersteund; plak een directe publieke tracklink (soundcloud.com/artiest/track).',
  invalidTrackPath:
    'Ongeldig SoundCloud-trackpad. Gebruik een publieke tracklink van soundcloud.com.',
  notTrackLink:
    'Dit is geen publieke SoundCloud-tracklink. Plak een link naar een specifieke track.',
  unsupportedCollection:
    'SoundCloud-overzichten of playlists worden niet ondersteund; plak een directe tracklink.',
  invalidQuery:
    'Onbekende of onveilige queryparameters in SoundCloud-link zijn niet toegestaan.',
} as const;

export const SOUNDCLOUD_BACKEND_ERROR_MESSAGES: Record<SoundcloudBackendErrorCode, string> = {
  invalid_url: 'Ongeldige SoundCloud-tracklink.',
  shortlink_not_supported:
    'SoundCloud-shortlinks worden niet ondersteund. Gebruik een publieke soundcloud.com-tracklink.',
  private_track_not_supported: 'Privé- of geheime SoundCloud-tracks worden niet ondersteund.',
  playlist_not_supported:
    'SoundCloud-playlists of sets worden niet ondersteund; gebruik een directe tracklink.',
  track_not_found: 'SoundCloud-track niet gevonden.',
  track_unavailable: 'Deze SoundCloud-track is niet beschikbaar om te downloaden.',
  geo_restricted: 'Deze SoundCloud-track is niet beschikbaar in deze regio.',
  rate_limited: 'SoundCloud-limiet bereikt. Probeer het later opnieuw.',
  auth_required: 'Sessie verlopen. Log opnieuw in om door te gaan.',
  backend_not_supported:
    'SoundCloud-downloads worden nog niet door de server ondersteund (backend-koppeling nog vereist).',
  timeout: 'Status onzeker, ververs taken voordat opnieuw indienen',
  upstream_error: 'SoundCloud is tijdelijk niet bereikbaar. Probeer het later opnieuw.',
  download_failed: 'SoundCloud-download mislukt. Probeer het later opnieuw.',
};

export const SOUNDCLOUD_FETCH_LIST_ERROR = 'Fout bij ophalen van SoundCloud-downloads.';
export const SOUNDCLOUD_FETCH_JOB_ERROR = 'Fout bij ophalen van SoundCloud-download.';
export const SOUNDCLOUD_SUBMIT_ERROR = 'Fout bij indienen van SoundCloud-download.';
export const SOUNDCLOUD_INVALID_RESPONSE_ERROR = 'Ongeldig serverantwoord voor SoundCloud-download.';

export const SOUNDCLOUD_ALLOWED_UI_MESSAGES: ReadonlySet<string> = new Set([
  ...Object.values(SOUNDCLOUD_VALIDATION_MESSAGES),
  ...Object.values(SOUNDCLOUD_BACKEND_ERROR_MESSAGES),
  SOUNDCLOUD_FETCH_LIST_ERROR,
  SOUNDCLOUD_FETCH_JOB_ERROR,
  SOUNDCLOUD_SUBMIT_ERROR,
  SOUNDCLOUD_INVALID_RESPONSE_ERROR,
  'Ongeldige publieke SoundCloud-tracklink.',
  'Status onzeker, ververs taken voordat opnieuw indienen',
  'Klembord kon niet gelezen worden. Gebruik handmatig plakken.',
  'Klembord niet toegankelijk. Plak de URL handmatig in het veld.',
]);

export function isAllowlistedSoundcloudUiMessage(message: unknown): message is string {
  return typeof message === 'string' && SOUNDCLOUD_ALLOWED_UI_MESSAGES.has(message);
}

export function getAllowlistedSoundcloudErrorMessage(
  message: unknown,
  fallback: string = SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed
): string {
  return isAllowlistedSoundcloudUiMessage(message) ? message : fallback;
}

export interface SoundcloudValidationResult {
  ok: boolean;
  code: SoundcloudValidationCode;
  canonicalUrl: string | null;
  error: string | null;
  strippedTracking: boolean;
}

const VALID_SOUNDCLOUD_HOSTS = new Set([
  'soundcloud.com',
  'www.soundcloud.com',
  'm.soundcloud.com',
]);

const SHORTLINK_HOSTS = new Set([
  'on.soundcloud.com',
  'snd.sc',
  'www.snd.sc',
]);

const RESERVED_USER_SEGMENTS = new Set([
  'discover',
  'stream',
  'search',
  'you',
  'upload',
  'charts',
  'stations',
  'people',
  'pro',
  'pages',
  'terms-of-use',
  'privacy',
  'imprint',
  'settings',
  'notifications',
  'messages',
  'login',
  'signin',
  'signup',
  'logout',
  'oembed',
  'connect',
  'jobs',
  'press',
  'mobile',
  'apps',
  'creators',
  'for-artists',
  'artists',
  'popular',
  'tags',
  'api',
  'api-v2',
  'v2',
  'assets',
  'tracks',
  'playlists',
  'sets',
  'albums',
  'users',
  'genres',
  'genre',
  'explore',
  'player',
  'embed',
  'widget',
  'feed',
  'home',
  'library',
  'history',
  'likes',
  'reposts',
  'followers',
  'following',
  'comments',
  'favorites',
  'go',
  'next',
  'soundcloud-for-artists',
  'account',
  'billing',
  'subscription',
  'subscriptions',
  'checkout',
  'support',
  'help',
  'legal',
  'cookies',
  'copyright',
  'dmca',
  'safety',
  'community-guidelines',
  'terms',
  'about',
  'company',
  'blog',
  'news',
  'events',
  'download',
  'downloads',
  'app',
  'oauth',
  'auth',
  'callback',
  'webhooks',
]);

const RESERVED_TRACK_SEGMENTS = new Set([
  'sets',
  'tracks',
  'playlists',
  'albums',
  'reposts',
  'likes',
  'following',
  'followers',
  'comments',
  'recommended',
  'popular-tracks',
  'spotlight',
  'related',
  'stations',
  'favorites',
  'tags',
  'embed',
  'feed',
]);

// Known non-secret share/screenshot tracking parameters that may be safely stripped.
const SAFE_TRACKING_QUERY_PARAMS = new Set([
  'si',
  'ref',
  'p',
  'c',
  'utm_source',
  'utm_medium',
  'utm_campaign',
  'utm_term',
  'utm_content',
  'utm_id',
  'fbclid',
  'gclid',
  'igshid',
  'mc_cid',
  'mc_eid',
  'in',
  'in_system_playlist',
]);

const SECRET_QUERY_PARAMS = new Set([
  'secret_token',
  'token',
  'access_token',
  'auth_token',
  'oauth_token',
  'client_id',
  'client_secret',
  'authorization',
  'auth',
  'signature',
  'sig',
  'lsig',
  'hmac',
  'policy',
  'key-pair-id',
  'x-amz-signature',
  'x-amz-security-token',
  'x-amz-credential',
  'x-goog-signature',
  'x-goog-credential',
  'secret',
  'password',
  'passwd',
  'pwd',
  'credential',
  'credentials',
  'apikey',
  'api_key',
  's',
]);

const SLUG_REGEX = /^[a-zA-Z0-9_-]{1,200}$/;
const SECRET_PATH_SEGMENT_REGEX = /^s-[a-zA-Z0-9_-]+$/i;
const SECRET_QUERY_ASSIGNMENT_REGEX =
  /(?:^|[?&#])(?:secret_token|access_token|oauth_token|auth_token|token|client_id|client_secret|authorization|auth|signature|sig|lsig|hmac|policy|key-pair-id|x-amz-signature|x-amz-security-token|x-amz-credential|x-goog-signature|x-goog-credential|secret|password|passwd|pwd|credential|credentials|apikey|api_key|s)=/i;
const SECRET_HASH_ASSIGNMENT_REGEX =
  /(?:^|[?&#/])(?:secret_token|access_token|oauth_token|auth_token|token|client_id|client_secret|authorization|auth|signature|sig|lsig|hmac|policy|key-pair-id|x-amz-signature|x-amz-security-token|x-amz-credential|x-goog-signature|x-goog-credential|secret|password|passwd|pwd|credential|credentials|apikey|api_key|s)=/i;
const SECRET_TOKEN_VALUE_REGEX = /(?:^|[/?&#=])s-[a-zA-Z0-9_-]+/i;
const AUTH_HEADER_OR_BEARER_REGEX =
  /\bauthorization(?:[ \t]*[:=]|[ \t]+(?:bearer|basic|token|oauth|digest)\b)|\bbearer(?:[ \t]+|%20|\+)[^\s"'<>]+/i;

function decodeUriComponentBounded(value: string, maxPasses = 3): string {
  let current = value;
  for (let i = 0; i < maxPasses; i += 1) {
    let next = current;
    try {
      next = decodeURIComponent(current);
    } catch {
      next = current.replace(/%[0-9a-fA-F]{2}/g, (match) => {
        try {
          return decodeURIComponent(match);
        } catch {
          return match;
        }
      });
    }
    if (next === current) break;
    current = next;
  }
  return current;
}

function hasSecretPathSegment(pathname: string): boolean {
  const decodedPath = decodeUriComponentBounded(pathname).replace(/\\/g, '/');
  const decodedSegments = decodedPath.split('/').filter(Boolean);
  return (
    decodedSegments.length >= 3 &&
    decodedSegments.slice(2).some((seg) => SECRET_PATH_SEGMENT_REGEX.test(seg))
  );
}

function fail(
  code: SoundcloudValidationCode,
  error: string
): SoundcloudValidationResult {
  return {
    ok: false,
    code,
    canonicalUrl: null,
    error,
    strippedTracking: false,
  };
}

function stripWhitespaceAndControl(value: string): string {
  let out = '';
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) continue;
    out += value[i];
  }
  return out;
}

function isSecretParamKey(decodedKey: string): boolean {
  return (
    SECRET_QUERY_PARAMS.has(decodedKey) ||
    decodedKey.includes('secret') ||
    decodedKey.includes('token') ||
    decodedKey.includes('authorization') ||
    decodedKey.includes('signature') ||
    decodedKey.includes('credential') ||
    decodedKey.includes('password') ||
    SECRET_QUERY_ASSIGNMENT_REGEX.test(decodedKey)
  );
}

function hasSecretTokenParam(searchParams: URLSearchParams, rawSearch = ''): boolean {
  for (const [rawKey, rawValue] of searchParams.entries()) {
    const decodedKey = stripWhitespaceAndControl(decodeUriComponentBounded(rawKey)).toLowerCase();
    const decodedValue = decodeUriComponentBounded(rawValue);
    if (isSecretParamKey(decodedKey)) {
      return true;
    }
    if (
      SECRET_TOKEN_VALUE_REGEX.test(decodedValue) ||
      SECRET_QUERY_ASSIGNMENT_REGEX.test(decodedValue)
    ) {
      return true;
    }
  }
  if (rawSearch) {
    const decodedSearch = decodeUriComponentBounded(rawSearch);
    if (
      SECRET_QUERY_ASSIGNMENT_REGEX.test(decodedSearch) ||
      SECRET_TOKEN_VALUE_REGEX.test(decodedSearch)
    ) {
      return true;
    }
  }
  return false;
}

function hasControlOrUnsafeChars(value: string): boolean {
  if (/[\s\\]/.test(value)) {
    return true;
  }
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) {
      return true;
    }
  }
  return false;
}

/**
 * Validate and canonicalize a public SoundCloud track URL.
 * - Accepts https://(www.|m.)soundcloud.com/<artist>/<track>
 * - Safely strips known share/screenshot tracking query params (without secret tokens)
 * - Explicitly rejects shortlinks (on.soundcloud.com, snd.sc) with a helpful message
 * - Rejects secret tokens, playlists/sets, profiles, and unsafe URLs.
 */
export function parseSoundcloudTrackUrl(url: unknown): SoundcloudValidationResult {
  if (typeof url !== 'string') {
    return fail('empty', SOUNDCLOUD_VALIDATION_MESSAGES.empty);
  }

  const trimmed = url.trim();
  if (!trimmed) {
    return fail('empty', SOUNDCLOUD_VALIDATION_MESSAGES.empty);
  }

  // Reject control chars, internal whitespace, backslashes, or fragments before URL parsing.
  if (hasControlOrUnsafeChars(trimmed)) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafeChars);
  }
  if (trimmed.includes('#')) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafeFragment);
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return fail('invalid_url', SOUNDCLOUD_VALIDATION_MESSAGES.invalidUrl);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafeScheme);
  }

  // Inspect raw authority so explicit :443 or embedded @ cannot slip past URL normalization.
  const schemeEnd = trimmed.indexOf('://');
  const afterScheme = schemeEnd >= 0 ? trimmed.slice(schemeEnd + 3) : trimmed;
  const authorityMatch = afterScheme.match(/^([^/?#]*)/);
  const rawAuthority = authorityMatch ? authorityMatch[1] : '';

  if (parsed.username || parsed.password || rawAuthority.includes('@')) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafeCredentials);
  }
  if (parsed.port !== '' || rawAuthority.includes(':')) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafePort);
  }
  if (parsed.hash) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.unsafeFragment);
  }

  const host = parsed.hostname.toLowerCase();

  if (SHORTLINK_HOSTS.has(host)) {
    return fail('shortlink', SOUNDCLOUD_VALIDATION_MESSAGES.shortlink);
  }

  if (parsed.protocol !== 'https:') {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.httpsRequired);
  }

  if (!VALID_SOUNDCLOUD_HOSTS.has(host)) {
    return fail('invalid_host', SOUNDCLOUD_VALIDATION_MESSAGES.invalidHost);
  }

  // Detect private/secret-token links (including percent-encoded paths or query names/values)
  // before encoded-slash checks so secret links always report secret_token.
  if (
    hasSecretPathSegment(parsed.pathname) ||
    hasSecretTokenParam(parsed.searchParams, parsed.search)
  ) {
    return fail('secret_token', SOUNDCLOUD_VALIDATION_MESSAGES.secretToken);
  }

  for (const [, rawValue] of parsed.searchParams.entries()) {
    const decodedValue = decodeUriComponentBounded(rawValue);
    if (isOpaqueSoundcloudShortlink(decodedValue)) {
      return fail('shortlink', SOUNDCLOUD_VALIDATION_MESSAGES.shortlink);
    }
  }

  if (/%2e|%2f|%5c/i.test(parsed.pathname)) {
    return fail('unsafe', SOUNDCLOUD_VALIDATION_MESSAGES.encodedPath);
  }

  if (parsed.pathname.includes('//')) {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.unsupportedFormat);
  }

  const segments = parsed.pathname.split('/').filter(Boolean);

  if (segments.length === 3 && segments[1].toLowerCase() === 'sets') {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.unsupportedPlaylist);
  }

  if (segments.length !== 2) {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.unsupportedFormat);
  }

  const [artistSlug, trackSlug] = segments;
  if (!SLUG_REGEX.test(artistSlug) || !SLUG_REGEX.test(trackSlug)) {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.invalidTrackPath);
  }

  if (RESERVED_USER_SEGMENTS.has(artistSlug.toLowerCase())) {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.notTrackLink);
  }

  if (RESERVED_TRACK_SEGMENTS.has(trackSlug.toLowerCase())) {
    return fail('unsupported_path', SOUNDCLOUD_VALIDATION_MESSAGES.unsupportedCollection);
  }

  const queryKeys = Array.from(parsed.searchParams.keys());
  for (const rawKey of queryKeys) {
    if (!SAFE_TRACKING_QUERY_PARAMS.has(rawKey.toLowerCase())) {
      return fail('invalid_query', SOUNDCLOUD_VALIDATION_MESSAGES.invalidQuery);
    }
  }

  return {
    ok: true,
    code: 'valid',
    canonicalUrl: `https://soundcloud.com/${artistSlug}/${trackSlug}`,
    error: null,
    strippedTracking: queryKeys.length > 0,
  };
}

export function validateSoundcloudUrl(url: unknown): boolean {
  return parseSoundcloudTrackUrl(url).ok;
}

export function canonicalizeSoundcloudUrl(url: string): string {
  const result = parseSoundcloudTrackUrl(url);
  if (!result.ok || !result.canonicalUrl) {
    throw new Error(result.error || 'Ongeldige SoundCloud-URL');
  }
  return result.canonicalUrl;
}

function isAnySoundcloudHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    normalized === 'soundcloud.com' ||
    normalized.endsWith('.soundcloud.com') ||
    normalized === 'snd.sc' ||
    normalized.endsWith('.snd.sc')
  );
}

function isShortlinkHost(host: string): boolean {
  const normalized = host.toLowerCase();
  return (
    SHORTLINK_HOSTS.has(normalized) ||
    normalized.endsWith('.on.soundcloud.com') ||
    normalized.endsWith('.snd.sc')
  );
}

function parseUrlOrBareDomain(trimmed: string): { parsed: URL; rawAuthority: string } | null {
  try {
    const parsed = new URL(trimmed);
    const schemeEnd = trimmed.indexOf('://');
    const afterScheme = schemeEnd >= 0 ? trimmed.slice(schemeEnd + 3) : trimmed;
    const authorityMatch = afterScheme.match(/^([^/?#]*)/);
    return { parsed, rawAuthority: authorityMatch ? authorityMatch[1] : '' };
  } catch {
    if (
      !trimmed.includes('://') &&
      !hasControlOrUnsafeChars(trimmed) &&
      /^(?:[^:@/?#]+(?::[^@/?#]+)?@)?(?:[a-z0-9-]+\.)+[a-z]{2,}(?:[:/?#]|$)/i.test(trimmed)
    ) {
      try {
        const parsed = new URL(`https://${trimmed}`);
        const authorityMatch = trimmed.match(/^([^/?#]*)/);
        return { parsed, rawAuthority: authorityMatch ? authorityMatch[1] : '' };
      } catch {
        return null;
      }
    }
    return null;
  }
}

function hasSecretInHash(hash: string, includeSoundcloudTokenValue: boolean): boolean {
  if (!hash) return false;
  const decodedHash = decodeUriComponentBounded(hash);
  return (
    SECRET_HASH_ASSIGNMENT_REGEX.test(decodedHash) ||
    (includeSoundcloudTokenValue && SECRET_TOKEN_VALUE_REGEX.test(decodedHash))
  );
}

function hasSensitiveUrlCredentialsOrParams(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  if (AUTH_HEADER_OR_BEARER_REGEX.test(trimmed)) {
    return true;
  }

  const parsedEntry = parseUrlOrBareDomain(trimmed);
  if (parsedEntry) {
    const { parsed, rawAuthority } = parsedEntry;
    if (parsed.username || parsed.password || rawAuthority.includes('@')) {
      return true;
    }
    if (hasSecretTokenParam(parsed.searchParams, parsed.search)) {
      return true;
    }
    for (const [, rawValue] of parsed.searchParams.entries()) {
      if (AUTH_HEADER_OR_BEARER_REGEX.test(decodeUriComponentBounded(rawValue))) {
        return true;
      }
    }
    if (hasSecretInHash(parsed.hash, isAnySoundcloudHost(parsed.hostname))) {
      return true;
    }
  }

  const decodedTrimmed = decodeUriComponentBounded(trimmed).replace(/\\/g, '/');
  if (
    AUTH_HEADER_OR_BEARER_REGEX.test(decodedTrimmed) ||
    SECRET_QUERY_ASSIGNMENT_REGEX.test(decodedTrimmed) ||
    /:\/\/[^/?#]*@/i.test(decodedTrimmed)
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if the input is an opaque SoundCloud shortlink (e.g. on.soundcloud.com or snd.sc),
 * with or without scheme, which could resolve to a private/secret track and must never be persisted.
 */
export function isOpaqueSoundcloudShortlink(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  const parsedEntry = parseUrlOrBareDomain(trimmed);
  if (parsedEntry && isShortlinkHost(parsedEntry.parsed.hostname)) {
    return true;
  }

  const decodedTrimmed = decodeUriComponentBounded(trimmed).replace(/\\/g, '/');
  return /(?:^|[\s/:@])(?:[a-z0-9-]+\.)*(?:on\.soundcloud\.com|snd\.sc)(?:[/?#:\s]|$)/i.test(
    decodedTrimmed
  );
}

/**
 * Returns true if the input contains a private/secret SoundCloud share token or embedded credentials,
 * even when combined with http://, fragments, whitespace, non-track paths, or bare domains.
 */
export function hasPrivateSoundcloudSecret(value: unknown): boolean {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;

  const parsedEntry = parseUrlOrBareDomain(trimmed);
  if (parsedEntry) {
    const { parsed, rawAuthority } = parsedEntry;
    if (isAnySoundcloudHost(parsed.hostname)) {
      if (parsed.username || parsed.password || rawAuthority.includes('@')) {
        return true;
      }
      if (hasSecretPathSegment(parsed.pathname)) {
        return true;
      }
      if (hasSecretTokenParam(parsed.searchParams, parsed.search)) {
        return true;
      }
      if (hasSecretInHash(parsed.hash, true)) {
        return true;
      }
      return false;
    }
  }

  const decodedTrimmed = decodeUriComponentBounded(trimmed).replace(/\\/g, '/');
  if (/soundcloud\.com|snd\.sc/i.test(decodedTrimmed)) {
    if (
      /(?:soundcloud\.com|snd\.sc)\/[^/?#\s]+\/[^/?#\s]+(?:\/[^/?#\s]+)*\/s-[a-zA-Z0-9_-]+(?:[/?#\s]|$)/i.test(
        decodedTrimmed
      ) ||
      SECRET_QUERY_ASSIGNMENT_REGEX.test(decodedTrimmed) ||
      /(?:^|[\s/:])[^/?#\s@]+@[^\s]*(?:soundcloud\.com|snd\.sc)/i.test(decodedTrimmed)
    ) {
      return true;
    }
  }

  return false;
}

/**
 * Returns true if the draft input contains any private SoundCloud secret, opaque shortlink,
 * embedded credentials, or authorization/signature query/header parameters.
 */
export function hasSensitiveDraftSecret(value: unknown): boolean {
  return (
    hasPrivateSoundcloudSecret(value) ||
    isOpaqueSoundcloudShortlink(value) ||
    hasSensitiveUrlCredentialsOrParams(value)
  );
}

/**
 * Sanitizes a SoundCloud draft URL for client-side storage:
 * - Returns null for private/secret-token/credential/authorization/signature URLs or opaque shortlinks
 * - Returns canonical URL for valid public track URLs (strips tracking params)
 * - Discards incomplete or invalid drafts rather than guessing whether they contain secrets
 */
export function sanitizeSoundcloudDraft(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  if (hasSensitiveDraftSecret(value)) return null;

  const parsed = parseSoundcloudTrackUrl(value);
  if (parsed.ok && parsed.canonicalUrl) {
    return parsed.canonicalUrl;
  }
  return null;
}

function resolveAllowlistedBackendErrorCode(
  candidate: unknown
): SoundcloudBackendErrorCode | null {
  if (typeof candidate !== 'string') return null;
  const normalized = candidate.trim().toLowerCase();
  if (
    normalized &&
    Object.prototype.hasOwnProperty.call(SOUNDCLOUD_BACKEND_ERROR_MESSAGES, normalized)
  ) {
    return normalized as SoundcloudBackendErrorCode;
  }
  return null;
}

function resolveSoundcloudJobError(
  raw: Record<string, any>,
  status: JobStatus
): { errorCode: SoundcloudBackendErrorCode | null; error: string | null } {
  const allowlistedCode =
    resolveAllowlistedBackendErrorCode(raw.error_code) ??
    resolveAllowlistedBackendErrorCode(raw.code) ??
    resolveAllowlistedBackendErrorCode(raw.error);

  if (allowlistedCode) {
    return {
      errorCode: allowlistedCode,
      error: SOUNDCLOUD_BACKEND_ERROR_MESSAGES[allowlistedCode],
    };
  }

  if (status === 'failed') {
    return {
      errorCode: 'download_failed',
      error: SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed,
    };
  }

  return { errorCode: null, error: null };
}

// SoundCloud queue serializes Python UTC isoformat (up to microseconds, +00:00).
// Accept fixture Z timestamps and epoch seconds too, but never retain arbitrary text.
function normalizeSoundcloudTimestamp(value: unknown): string | undefined {
  const min = 946684800000;
  const max = 4102444800000;
  if (typeof value === 'number') {
    const ms = value * 1000;
    return Number.isFinite(ms) && ms >= min && ms <= max ? new Date(ms).toISOString() : undefined;
  }
  if (typeof value !== 'string' || value.length > 32) return undefined;
  const match = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2})(?:\.(\d{1,6}))?(?:Z|\+00:00)$/.exec(value);
  if (!match) return undefined;
  const fraction = match[2] || '';
  const canonical = `${match[1]}.${fraction.padEnd(3, '0').slice(0, 3)}Z`;
  const ms = Date.parse(canonical);
  if (!Number.isFinite(ms) || ms < min || ms > max ||
      (ms === max && /[1-9]/.test(fraction.slice(3))) ||
      new Date(ms).toISOString() !== canonical) return undefined;
  return canonical;
}

export function normalizeSoundcloudJob(raw: any, fallbackUrl?: string): SoundcloudJob {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid job payload');
  }
  const id = String(raw.id || raw.job_id || '');
  if (!id) {
    throw new Error('Missing job ID');
  }

  const rawStatus = raw.status;
  const status: JobStatus = rawStatus === 'staged'
    ? 'running'
    : KNOWN_STATUSES.has(rawStatus)
      ? (rawStatus as JobStatus)
      : 'uncertain';

  const rawUrl = typeof raw.url === 'string' ? raw.url : '';
  let canonicalUrl = '';
  if (rawUrl) {
    const parsed = parseSoundcloudTrackUrl(rawUrl);
    if (parsed.ok && parsed.canonicalUrl) {
      canonicalUrl = parsed.canonicalUrl;
    }
  } else if (fallbackUrl) {
    const parsedFallback = parseSoundcloudTrackUrl(fallbackUrl);
    if (parsedFallback.ok && parsedFallback.canonicalUrl) {
      canonicalUrl = parsedFallback.canonicalUrl;
    }
  }

  const { errorCode, error } = resolveSoundcloudJobError(raw, status);

  return {
    id,
    url: canonicalUrl,
    status,
    error,
    errorCode,
    source: 'soundcloud',
    // Ownership is enforced server-side; the panel never needs account identifiers.
    created_at: normalizeSoundcloudTimestamp(raw.created_at),
  };
}

const BASE = '';

async function readAllowlistedResponseErrorCode(
  response: Response
): Promise<SoundcloudBackendErrorCode | null> {
  try {
    const body = await response.json();
    if (!body || typeof body !== 'object') return null;
    return (
      resolveAllowlistedBackendErrorCode((body as any).error_code) ??
      resolveAllowlistedBackendErrorCode((body as any).code) ??
      resolveAllowlistedBackendErrorCode((body as any).error)
    );
  } catch {
    return null;
  }
}

function makeFixedTimeoutOrAbortError(err: any): Error {
  if (err?.name === 'TimeoutError') {
    const error: any = new Error('Verzoek time-out');
    error.name = 'TimeoutError';
    error.status = 'uncertain';
    return error;
  }
  const error: any = new Error('Verzoek time-out');
  error.name = 'AbortError';
  error.status = 'uncertain';
  return error;
}

export async function submitSoundcloudJob(
  url: string,
  options?: { fmt?: string; quality?: string; signal?: AbortSignal }
): Promise<SoundcloudJob> {
  const canonicalUrl = canonicalizeSoundcloudUrl(url);
  const signal = options?.signal;
  let response: Response;

  try {
    response = await authenticatedFetch(`${BASE}/api/soundcloud/jobs`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        url: canonicalUrl,
        ...(options?.fmt ? { fmt: options.fmt } : {}),
        ...(options?.quality ? { quality: options.quality } : {}),
      }),
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw makeFixedTimeoutOrAbortError(err);
    }
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.upstream_error);
  }

  if (response.status === 401) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required);
  }

  if (response.status === 404 || response.status === 405 || response.status === 501) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.backend_not_supported);
  }

  if (response.status === 202) {
    let data: any;
    try {
      data = await response.json();
    } catch {
      throw new Error(SOUNDCLOUD_INVALID_RESPONSE_ERROR);
    }
    return normalizeSoundcloudJob(data, canonicalUrl);
  }

  const allowlistedCode = await readAllowlistedResponseErrorCode(response);
  if (allowlistedCode) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES[allowlistedCode]);
  }
  if (response.status === 429) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited);
  }

  throw new Error(SOUNDCLOUD_SUBMIT_ERROR);
}

export async function listSoundcloudJobs(signal?: AbortSignal): Promise<SoundcloudJob[]> {
  let response: Response;
  try {
    response = await authenticatedFetch(`${BASE}/api/soundcloud/jobs`, {
      method: 'GET',
      signal,
    });
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw makeFixedTimeoutOrAbortError(err);
    }
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.upstream_error);
  }

  if (response.status === 401) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required);
  }

  if (response.status === 404 || response.status === 501) {
    return [];
  }

  if (!response.ok) {
    const allowlistedCode = await readAllowlistedResponseErrorCode(response);
    if (allowlistedCode) {
      throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES[allowlistedCode]);
    }
    if (response.status === 429) {
      throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited);
    }
    throw new Error(SOUNDCLOUD_FETCH_LIST_ERROR);
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new Error(SOUNDCLOUD_FETCH_LIST_ERROR);
  }
  const list = Array.isArray(data)
    ? data
    : data?.jobs && Array.isArray(data.jobs)
    ? data.jobs
    : [];
  return list.map((item: any) => normalizeSoundcloudJob(item));
}

export async function getSoundcloudJob(
  jobId: string,
  signal?: AbortSignal
): Promise<SoundcloudJob> {
  let response: Response;
  try {
    response = await authenticatedFetch(
      `${BASE}/api/soundcloud/jobs/${encodeURIComponent(jobId)}`,
      {
        method: 'GET',
        signal,
      }
    );
  } catch (err: any) {
    if (err?.name === 'TimeoutError' || err?.name === 'AbortError') {
      throw makeFixedTimeoutOrAbortError(err);
    }
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.upstream_error);
  }

  if (response.status === 401) {
    throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.auth_required);
  }

  if (!response.ok) {
    const allowlistedCode = await readAllowlistedResponseErrorCode(response);
    if (allowlistedCode) {
      throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES[allowlistedCode]);
    }
    if (response.status === 404) {
      throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.track_not_found);
    }
    if (response.status === 429) {
      throw new Error(SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited);
    }
    throw new Error(SOUNDCLOUD_FETCH_JOB_ERROR);
  }

  let data: any;
  try {
    data = await response.json();
  } catch {
    throw new Error(SOUNDCLOUD_FETCH_JOB_ERROR);
  }
  return normalizeSoundcloudJob(data);
}
