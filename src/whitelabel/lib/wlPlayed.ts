/**
 * Local per-set playback progress map for the White Label PWA.
 *
 * The Subsonic playqueue only stores one active entry, so Catalogue's "Unplayed"
 * filter tracks per-set progress locally under `wl-played-v1`.
 */

export const WL_PLAYED_KEY = 'wl-played-v1';
export const WL_PLAYED_MAX_ENTRIES = 300;

export interface PlayedEntry {
  pos: number;
  at: number;
}

export type PlayedMap = Record<string, PlayedEntry>;

function normalizeId(setId: unknown): string {
  return typeof setId === 'string' ? setId.trim() : '';
}

function readMap(): PlayedMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(WL_PLAYED_KEY);
    if (!raw) return {};
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    const out: PlayedMap = {};
    for (const [rawKey, value] of Object.entries(parsed as Record<string, unknown>)) {
      const id = normalizeId(rawKey);
      if (!id || !value || typeof value !== 'object' || Array.isArray(value)) continue;
      const pos = (value as Record<string, unknown>).pos;
      const at = (value as Record<string, unknown>).at;
      if (typeof pos !== 'number' || !Number.isFinite(pos) || pos <= 0) continue;
      if (typeof at !== 'number' || !Number.isFinite(at)) continue;
      out[id] = { pos, at };
    }
    return out;
  } catch {
    return {};
  }
}

function writeMap(map: PlayedMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(WL_PLAYED_KEY, JSON.stringify(map));
  } catch {
    /* storage unavailable, blocked, or full */
  }
}

export function markSetPlayed(setId: string, positionSec: number, now = Date.now()): void {
  const id = normalizeId(setId);
  if (!id) return;
  if (typeof positionSec !== 'number' || !Number.isFinite(positionSec) || positionSec <= 0) return;

  const map = readMap();
  map[id] = { pos: positionSec, at: Number.isFinite(now) ? now : Date.now() };

  const entries = Object.entries(map);
  if (entries.length > WL_PLAYED_MAX_ENTRIES) {
    entries.sort((a, b) => a[1].at - b[1].at);
    const excess = entries.length - WL_PLAYED_MAX_ENTRIES;
    for (let i = 0; i < excess; i++) {
      delete map[entries[i][0]];
    }
  }

  writeMap(map);
}

export function hasPlaybackProgress(setId: string): boolean {
  const id = normalizeId(setId);
  if (!id) return false;
  const entry = readMap()[id];
  return !!entry && Number.isFinite(entry.pos) && entry.pos > 0;
}

export function clearSetPlayed(setId: string): void {
  const id = normalizeId(setId);
  if (!id) return;
  const map = readMap();
  if (!(id in map)) return;
  delete map[id];
  writeMap(map);
}

export function listPlayedSets(): PlayedMap {
  return readMap();
}
