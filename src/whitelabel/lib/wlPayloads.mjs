// Pure payload builders and parsers for White Label booth & favourite actions.
// Kept in a dependency-free .mjs module so Node's native test runner imports the exact same code.

/**
 * Builds the JSON body for POST /api/tracklist/report.
 * SetInfo uses `id` as the album id and `title` as the album name.
 */
export function buildReportBody(set) {
  const title = String(set?.title ?? '').trim();
  const artist = String(set?.artist ?? '').trim();
  return {
    album_id: String(set?.id ?? '').trim(),
    artist,
    title,
    album: title,
  };
}

/**
 * Builds the JSON body for POST /api/artist/fix.
 */
export function buildArtistFixBody(albumId, artist) {
  return {
    album_id: String(albumId ?? '').trim(),
    artist: String(artist ?? '').trim(),
  };
}

/**
 * Builds the URL for POST /api/tracklist/manual-map with query parameters.
 * When `apiBase` is omitted, returns a relative `/api/tracklist/manual-map?...` path.
 */
export function buildManualMapUrl(set, url, apiBase = '') {
  const base = String(apiBase ?? '').replace(/\/+$/, '');
  const params = new URLSearchParams({
    albumName: String(set?.title ?? '').trim(),
    artist: String(set?.artist ?? '').trim(),
    tracklistUrl: String(url ?? '').trim(),
  });
  return `${base}/api/tracklist/manual-map?${params.toString()}`;
}

/**
 * Validates that a user-entered tracklist link is an http(s) URL (including 1001.tl shortlinks).
 */
export function isValidHttpUrl(raw) {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

/**
 * Appends `&t=<int>s` (or `?t=<int>s` when no query exists) to a YouTube URL,
 * preserving existing query parameters and rounding seconds down to a non-negative integer.
 * Returns empty string for empty or invalid URLs.
 */
export function youtubeMomentUrl(youtubeUrl, seconds) {
  if (typeof youtubeUrl !== 'string') return '';
  const trimmed = youtubeUrl.trim();
  if (!trimmed) return '';
  const sec = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return '';
    parsed.searchParams.set('t', `${sec}s`);
    return parsed.toString();
  } catch {
    return '';
  }
}

/**
 * Builds a YouTube search results URL for fallback when no direct video is linked.
 */
export function youtubeSearchUrl(query) {
  return `https://www.youtube.com/results?search_query=${encodeURIComponent(String(query ?? '').trim())}`;
}

/**
 * Parses a 409 artist-unverified gate response from POST /api/tracklist/report.
 * Returns null unless HTTP status is 409 and either `detail.code === 'artist_unverified'`
 * or `detail.artist_check` is directly present without a conflicting error code.
 */
export function parseArtistGate(status, body) {
  if (status !== 409 || !body || typeof body !== 'object' || Array.isArray(body)) return null;
  const detail = body.detail;
  if (!detail || typeof detail !== 'object' || Array.isArray(detail)) return null;

  const hasGateCode = detail.code === 'artist_unverified';
  const hasDirectCheck =
    detail.artist_check !== null &&
    typeof detail.artist_check === 'object' &&
    !Array.isArray(detail.artist_check);

  if (!hasGateCode) {
    // Accept detail.artist_check directly when no unrelated detail.code is set.
    if (!hasDirectCheck || (detail.code !== undefined && detail.code !== null && detail.code !== '')) {
      return null;
    }
  }

  const check = hasDirectCheck ? detail.artist_check : detail;
  const suggested = typeof check.suggested === 'string' && check.suggested.trim() ? check.suggested.trim() : null;
  const candidates = Array.isArray(check.candidates)
    ? check.candidates.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())
    : [];

  return {
    status: typeof check.status === 'string' ? check.status : '',
    reason: typeof check.reason === 'string' ? check.reason : '',
    stored_artist: typeof check.stored_artist === 'string' ? check.stored_artist.trim() : '',
    effective_artist: typeof check.effective_artist === 'string' ? check.effective_artist.trim() : '',
    suggested,
    candidates,
    ambiguous: Boolean(check.ambiguous),
  };
}

/**
 * Builds the JSON body for POST /api/favorites/moments.
 * Omits `remix` unless a non-empty remix string is provided.
 */
export function buildFavouriteMomentBody(input) {
  const start = Number.isFinite(input?.start_seconds) && input.start_seconds > 0
    ? Math.floor(input.start_seconds)
    : 0;
  const body = {
    set_id: String(input?.set_id ?? '').trim(),
    start_seconds: start,
    artist: String(input?.artist ?? '').trim(),
    title: String(input?.title ?? '').trim(),
    display_time: String(input?.display_time ?? '').trim(),
    set_title: String(input?.set_title ?? '').trim(),
    dj_name: String(input?.dj_name ?? '').trim(),
  };
  const remix = typeof input?.remix === 'string' ? input.remix.trim() : '';
  if (remix) {
    body.remix = remix;
  }
  return body;
}
