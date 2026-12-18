import { getAlbum, getStreamUrl } from '../../services/subsonic';
import type { SetInfo } from '../../types';

/**
 * Offline audio for the White Label PWA.
 *
 * The WL variant deliberately runs without a service worker, so this stores the
 * audio response in the Cache API and tracks the metadata in localStorage. On a
 * cache hit the player gets a blob: URL; every failure path falls back to the
 * normal stream so playback never depends on this cache.
 */

const CACHE_NAME = 'bm-offline-audio-v1';
const META_KEY = 'bm.offline.sets.v1';
const ALLOW_CELLULAR_KEY = 'bm.offline.allow-cellular.v1';

export interface OfflineSet {
  albumId: string;
  songId: string;
  title: string;
  artist: string;
  duration: number;
  coverArt: string;
  bytes: number;
  savedAt: string;
}

const cacheKey = (albumId: string) => `/__offline_audio__/${encodeURIComponent(albumId)}`;

function readMeta(): OfflineSet[] {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x): x is OfflineSet => !!x && typeof x.albumId === 'string') : [];
  } catch {
    return [];
  }
}

function writeMeta(items: OfflineSet[]): void {
  try {
    localStorage.setItem(META_KEY, JSON.stringify(items));
  } catch {
    /* storage full or blocked: metadata is best effort */
  }
}

export function listOfflineSets(): OfflineSet[] {
  return readMeta().sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
}

export function isOfflineSaved(albumId: string): boolean {
  return readMeta().some(s => s.albumId === albumId);
}

export function offlineSupported(): boolean {
  return typeof caches !== 'undefined' && typeof fetch !== 'undefined' && typeof localStorage !== 'undefined';
}

export function getAllowCellularDownloads(): boolean {
  try {
    return localStorage.getItem(ALLOW_CELLULAR_KEY) === '1';
  } catch {
    return false;
  }
}

export function setAllowCellularDownloads(allow: boolean): void {
  try {
    localStorage.setItem(ALLOW_CELLULAR_KEY, allow ? '1' : '0');
  } catch {
    /* storage blocked: keep in-memory preference */
  }
}

/** True when the browser reports a cellular or data-saver connection. */
export function isCellularConnection(): boolean {
  try {
    const nav = typeof navigator !== 'undefined'
      ? (navigator as Navigator & { connection?: { type?: string; saveData?: boolean } })
      : null;
    const conn = nav?.connection;
    if (!conn) return false;
    return conn.type === 'cellular' || conn.saveData === true;
  } catch {
    return false;
  }
}

async function resolveDownloadSongId(set: SetInfo): Promise<string> {
  if (set.songId && !isDirectSource(set.songId)) return set.songId;
  if (!/^https?:\/\//.test(set.id)) {
    try {
      const data = await getAlbum(set.id);
      const firstSong = data?.album?.song?.[0];
      if (firstSong?.id) return firstSong.id;
    } catch {
      /* fall back to set.id if album metadata is unreachable */
    }
  }
  return set.id;
}

/** Saves one set's audio stream in the Cache API. Throws with a readable message on failure. */
export async function saveOfflineSet(set: SetInfo, onProgress?: (received: number, total: number | null) => void): Promise<OfflineSet> {
  if (!offlineSupported()) throw new Error('Offline storage is not available in this browser.');
  const songId = await resolveDownloadSongId(set);
  const url = getStreamUrl(songId);
  const response = await fetch(url, { credentials: 'omit' });
  if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}).`);

  const total = Number(response.headers.get('content-length')) || null;
  let body: Response;
  if (response.body && onProgress) {
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        chunks.push(value);
        received += value.byteLength;
        onProgress(received, total);
      }
    }
    const size = chunks.reduce((n, c) => n + c.byteLength, 0);
    const merged = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
      merged.set(chunk, offset);
      offset += chunk.byteLength;
    }
    body = new Response(merged, {
      status: 200,
      headers: {
        'Content-Type': response.headers.get('content-type') || 'audio/mpeg',
        'Content-Length': String(size),
      },
    });
  } else {
    const buf = await response.arrayBuffer();
    body = new Response(buf, {
      status: 200,
      headers: {
        'Content-Type': response.headers.get('content-type') || 'audio/mpeg',
        'Content-Length': String(buf.byteLength),
      },
    });
  }

  const cache = await caches.open(CACHE_NAME);
  // cache.put consumes the response; keep a clone for the size probe.
  const size = Number(body.headers.get('content-length')) || 0;
  await cache.put(cacheKey(set.id), body);

  const item: OfflineSet = {
    albumId: set.id,
    songId,
    title: set.title,
    artist: set.artist,
    duration: set.duration || 0,
    coverArt: set.coverArt || '',
    bytes: size,
    savedAt: new Date().toISOString(),
  };
  writeMeta([item, ...readMeta().filter(s => s.albumId !== set.id)]);
  return item;
}

/** Returns a blob: URL for a saved set, or null. Caller must revoke nothing: object URLs are cached per song. */
const blobUrls = new Map<string, string>();

export async function offlineBlobForAlbum(albumId: string, requestedSongId?: string | null): Promise<string | null> {
  if (!offlineSupported()) return null;
  const meta = readMeta().find(s => s.albumId === albumId);
  if (!meta) return null;
  if (requestedSongId && meta.songId !== requestedSongId) return null;
  const cached = blobUrls.get(meta.songId);
  if (cached) return cached;
  try {
    const cache = await caches.open(CACHE_NAME);
    const hit = await cache.match(cacheKey(albumId));
    if (!hit) return null;
    const blob = await hit.blob();
    const url = URL.createObjectURL(blob);
    blobUrls.set(meta.songId, url);
    return url;
  } catch {
    return null;
  }
}

/** True when a playing blob: URL belongs to this album's saved offline copy of `songId`. */
export function isOfflineBlobForSong(
  currentSongId: string | null | undefined,
  albumId: string,
  songId: string,
): boolean {
  if (!currentSongId || !currentSongId.startsWith('blob:')) return false;
  if (blobUrls.get(songId) === currentSongId) return true;
  const meta = readMeta().find(s => s.albumId === albumId);
  return Boolean(meta && meta.songId === songId && !blobUrls.has(meta.songId));
}

export async function removeOfflineSet(albumId: string): Promise<void> {
  const meta = readMeta().find(s => s.albumId === albumId);
  if (meta) {
    const url = blobUrls.get(meta.songId);
    if (url) {
      URL.revokeObjectURL(url);
      blobUrls.delete(meta.songId);
    }
  }
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.delete(cacheKey(albumId));
  } catch {
    /* cache may be unavailable */
  }
  writeMeta(readMeta().filter(s => s.albumId !== albumId));
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
}

/** True when the engine should treat this source as a direct URL, not a song id. */
export function isDirectSource(idOrUrl: string): boolean {
  return /^(https?:|blob:)/.test(idOrUrl);
}
