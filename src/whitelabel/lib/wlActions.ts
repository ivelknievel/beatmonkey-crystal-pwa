import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import type { SetInfo } from '../../types';
import {
  buildArtistFixBody,
  buildManualMapUrl,
  buildReportBody,
  isValidHttpUrl,
  parseArtistGate,
  youtubeMomentUrl,
  youtubeSearchUrl,
  type ArtistCheck,
  type ArtistFixBody,
  type ReportBody,
  type ReportSetInput,
} from './wlPayloads.mjs';

export {
  buildArtistFixBody,
  buildManualMapUrl,
  buildReportBody,
  isValidHttpUrl,
  parseArtistGate,
  youtubeMomentUrl,
  youtubeSearchUrl,
};
export type { ArtistCheck, ArtistFixBody, ReportBody, ReportSetInput };

export interface RecordingSourceResponse {
  found: boolean;
  youtube_url: string | null;
  search_query: string;
  song_id: string | null;
  album_id: string | null;
}

export type ReportTracklistResult =
  | { ok: true; id?: string | number }
  | { ok: false; gate: ArtistCheck };

export type ArtistReportKind = 'missing' | 'incorrect';

export interface IdentifyResult {
  success: boolean;
  artist?: string;
  title?: string;
  album?: string;
  spotify_url?: string;
  error?: string;
}

async function readJsonSafe(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return null;
  }
}

function errorMessageFromBody(body: unknown, fallback: string): string {
  if (body && typeof body === 'object') {
    const obj = body as Record<string, unknown>;
    if (typeof obj.error === 'string' && obj.error.trim()) return obj.error.trim();
    if (typeof obj.detail === 'string' && obj.detail.trim()) return obj.detail.trim();
    if (typeof obj.message === 'string' && obj.message.trim()) return obj.message.trim();
  }
  return fallback;
}

/**
 * Looks up the YouTube source (or fallback search query) for a recording.
 */
export async function fetchRecordingAttribution(albumId: string, signal?: AbortSignal): Promise<string | null> {
  const params = new URLSearchParams({ album_id: albumId });
  const res = await authenticatedFetch(
    `${API_BASE}/api/recording/attribution?${params.toString()}`,
    { signal, cache: 'no-store' },
  );
  if (!res.ok) return null;
  const raw = await readJsonSafe(res) as { added_by?: unknown } | null;
  return typeof raw?.added_by === 'string' && raw.added_by.trim() ? raw.added_by.trim() : null;
}

export async function fetchRecordingSource(
  set: Pick<SetInfo, 'id' | 'songId' | 'artist' | 'title'>,
): Promise<RecordingSourceResponse> {
  const params = new URLSearchParams({ album_id: set.id });
  if (set.songId) params.set('song_id', set.songId);
  const res = await authenticatedFetch(`${API_BASE}/api/recording/source?${params.toString()}`);
  if (!res.ok) {
    const body = await readJsonSafe(res);
    throw new Error(errorMessageFromBody(body, `Could not look up YouTube source (HTTP ${res.status})`));
  }
  const raw = (await readJsonSafe(res)) as Record<string, unknown> | null;
  return {
    found: Boolean(raw?.found),
    youtube_url: typeof raw?.youtube_url === 'string' && raw.youtube_url.trim() ? raw.youtube_url.trim() : null,
    search_query: typeof raw?.search_query === 'string' && raw.search_query.trim()
      ? raw.search_query.trim()
      : `${set.artist} ${set.title}`.trim(),
    song_id: typeof raw?.song_id === 'string' ? raw.song_id : null,
    album_id: typeof raw?.album_id === 'string' ? raw.album_id : null,
  };
}

/**
 * Reports a missing or incorrect tracklist. Returns `{ ok: false, gate }` when
 * the server blocks the re-search behind the 409 artist confirmation gate.
 */
export async function reportTracklist(set: ReportSetInput): Promise<ReportTracklistResult> {
  const res = await authenticatedFetch(`${API_BASE}/api/tracklist/report`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildReportBody(set)),
  });
  const body = await readJsonSafe(res);
  if (res.status === 409) {
    const gate = parseArtistGate(res.status, body);
    if (gate) return { ok: false, gate };
  }
  if (!res.ok) {
    throw new Error(errorMessageFromBody(body, `Tracklist report failed (HTTP ${res.status})`));
  }
  const obj = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  const id = typeof obj.id === 'string' || typeof obj.id === 'number' ? obj.id : undefined;
  return { ok: true, id };
}

/**
 * Reports a missing or incorrect artist for the currently playing song.
 */
export async function reportArtist(songId: string, kind: ArtistReportKind): Promise<void> {
  const trimmedSongId = songId.trim();
  if (!trimmedSongId) {
    throw new Error('Could not report artist (missing song ID)');
  }
  const res = await authenticatedFetch('/api/artist/report', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ song_id: trimmedSongId, kind }),
  });
  if (!res.ok) {
    const body = await readJsonSafe(res);
    throw new Error(errorMessageFromBody(body, `Could not report artist (HTTP ${res.status})`));
  }
}

/**
 * Stores a confirmed artist override for the album (also updates the library artist).
 */
export async function fixArtist(albumId: string, artist: string): Promise<void> {
  const res = await authenticatedFetch(`${API_BASE}/api/artist/fix`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(buildArtistFixBody(albumId, artist)),
  });
  if (!res.ok) {
    const body = await readJsonSafe(res);
    throw new Error(errorMessageFromBody(body, `Could not update artist (HTTP ${res.status})`));
  }
}

/**
 * Maps a manual 1001Tracklists URL (including 1001.tl shortlinks) to the recording.
 * Endpoint does not require authentication; uses plain fetch.
 */
export async function addManualTracklist(
  set: Pick<SetInfo, 'artist' | 'title'>,
  url: string,
): Promise<unknown> {
  const trimmed = url.trim();
  if (!isValidHttpUrl(trimmed)) {
    throw new Error('Please enter a valid http(s) URL');
  }
  const endpoint = buildManualMapUrl(set, trimmed, API_BASE);
  const res = await fetch(endpoint, { method: 'POST' });
  const body = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(errorMessageFromBody(body, `Could not save tracklist link (HTTP ${res.status})`));
  }
  return body;
}

/**
 * Mints a short-lived signed stream URL for Remote Playback (Chromecast / AirPlay).
 * Never surfaces the signed URL or token in error messages.
 */
export async function requestCastStreamToken(songId: string): Promise<string> {
  const res = await authenticatedFetch(`${API_BASE}/api/cast/stream-token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ song_id: songId }),
  });
  if (!res.ok) {
    throw new Error('CAST_TOKEN_FAILED');
  }
  const raw = (await readJsonSafe(res)) as Record<string, unknown> | null;
  const url = typeof raw?.url === 'string' ? raw.url.trim() : '';
  if (!url || !isValidHttpUrl(url)) {
    throw new Error('CAST_TOKEN_INVALID');
  }
  return url;
}

/**
 * Identifies the track playing in an album at a given offset in seconds.
 */
export async function identifyAtOffset(
  setId: string,
  offsetSeconds: number,
  signal?: AbortSignal,
): Promise<IdentifyResult> {
  const form = new FormData();
  form.append('album_id', setId);
  form.append('offset_seconds', String(Math.max(0, Math.floor(offsetSeconds))));
  const res = await authenticatedFetch(`${API_BASE}/api/identify-by-album`, {
    method: 'POST',
    body: form,
    signal,
  });
  const body = await readJsonSafe(res);
  if (!res.ok) {
    throw new Error(errorMessageFromBody(body, `Could not identify track (HTTP ${res.status})`));
  }
  const raw = (body && typeof body === 'object' ? body : {}) as Record<string, unknown>;
  return {
    success: Boolean(raw.success),
    artist: typeof raw.artist === 'string' && raw.artist.trim() ? raw.artist.trim() : undefined,
    title: typeof raw.title === 'string' && raw.title.trim() ? raw.title.trim() : undefined,
    album: typeof raw.album === 'string' && raw.album.trim() ? raw.album.trim() : undefined,
    spotify_url: typeof raw.spotify_url === 'string' && isValidHttpUrl(raw.spotify_url)
      ? raw.spotify_url.trim()
      : undefined,
    error: typeof raw.error === 'string' && raw.error.trim() ? raw.error.trim() : undefined,
  };
}
