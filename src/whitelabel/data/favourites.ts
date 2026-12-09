import { useCallback, useEffect, useState } from 'react';
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import { buildFavouriteMomentBody, type FavouriteMomentInput } from '../lib/wlPayloads.mjs';

export { buildFavouriteMomentBody };
export type { FavouriteMomentInput };

/**
 * Favourite track moments (`GET / POST / DELETE /api/favorites/moments`, Core API).
 */
export interface FavouriteTrack {
  momentKey: string;
  setId: string | null;
  mediaId: string | null;
  startSeconds: number | null;
  artist: string;
  title: string;
  remix: string | null;
  displayTime: string | null;
  setTitle: string | null;
  djName: string | null;
  createdAt: string | null;
}

export type FavouritesState = 'idle' | 'loading' | 'ready' | 'error';

interface FavouritesResponse {
  items?: Array<Record<string, unknown>>;
  total?: number;
}

const txt = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null);
const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

function toTrack(raw: Record<string, unknown>): FavouriteTrack {
  return {
    momentKey: String(raw.moment_key ?? ''),
    setId: txt(raw.set_id),
    mediaId: txt(raw.media_id),
    startSeconds: num(raw.start_seconds),
    artist: txt(raw.artist) ?? 'Unknown',
    title: txt(raw.title) ?? 'Untitled',
    remix: txt(raw.remix),
    displayTime: txt(raw.display_time),
    setTitle: txt(raw.set_title),
    djName: txt(raw.dj_name),
    createdAt: txt(raw.created_at),
  };
}

/** Loads the signed-in user's favourite track moments, newest first. */
export function useFavouriteTracks(enabled: boolean) {
  const [tracks, setTracks] = useState<FavouriteTrack[] | null>(null);
  const [state, setState] = useState<FavouritesState>('idle');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments?limit=200`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as FavouritesResponse;
      const items = Array.isArray(body.items) ? body.items : [];
      setTracks(items.filter(i => i && typeof i === 'object').map(i => toTrack(i as Record<string, unknown>)));
      setState('ready');
    } catch {
      setTracks(null);
      setState('error');
    }
  }, []);

  useEffect(() => {
    if (!enabled || state !== 'idle') return;
    void load();
  }, [enabled, state, load]);

  return { tracks, state, reload: load };
}

async function readErrorMessage(res: Response, fallback: string): Promise<string> {
  try {
    const body = (await res.json()) as Record<string, unknown> | null;
    if (body && typeof body === 'object') {
      if (typeof body.detail === 'string' && body.detail.trim()) return body.detail.trim();
      if (typeof body.error === 'string' && body.error.trim()) return body.error.trim();
      if (typeof body.message === 'string' && body.message.trim()) return body.message.trim();
    }
  } catch {
    // Non-JSON error response; keep fallback message.
  }
  return fallback;
}

/** Deterministic lookup key for matching a set cue against saved moments. */
export function cueMomentLookupKey(setId: string, startSeconds: number): string {
  const sec = Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : 0;
  return `${setId}:${sec}`;
}

/** Finds a matching favourite track moment for a given set cue. */
export function findFavouriteMoment(
  tracks: readonly FavouriteTrack[] | null | undefined,
  setId: string,
  startSeconds: number,
  artist?: string,
  title?: string,
): FavouriteTrack | undefined {
  if (!tracks?.length) return undefined;
  const targetSec = Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : 0;
  const matches = tracks.filter(
    (t) => t.setId === setId && t.startSeconds !== null && Math.floor(t.startSeconds) === targetSec,
  );
  if (matches.length <= 1) return matches[0];
  const normArtist = (artist ?? '').trim().toLowerCase();
  const normTitle = (title ?? '').trim().toLowerCase();
  return (
    matches.find(
      (t) => t.artist.trim().toLowerCase() === normArtist && t.title.trim().toLowerCase() === normTitle,
    ) ?? matches[0]
  );
}

/** Saves a track moment to the signed-in user's favourite moments. */
export async function addFavouriteMoment(input: FavouriteMomentInput): Promise<FavouriteTrack | null> {
  const body = buildFavouriteMomentBody(input);
  const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `Could not save favourite track (HTTP ${res.status})`));
  }
  const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!raw || typeof raw !== 'object') return null;
  const item = raw.item && typeof raw.item === 'object' ? (raw.item as Record<string, unknown>) : raw;
  return item.moment_key ? toTrack(item) : null;
}

/** Removes a saved track moment by its server moment_key. */
export async function removeFavouriteMoment(momentKey: string): Promise<void> {
  const trimmed = momentKey.trim();
  if (!trimmed) throw new Error('Missing favourite moment key');
  const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments/${encodeURIComponent(trimmed)}`, {
    method: 'DELETE',
  });
  if (!res.ok) {
    throw new Error(await readErrorMessage(res, `Could not remove favourite track (HTTP ${res.status})`));
  }
}

export interface ToggleFavouriteInput extends FavouriteMomentInput {
  /** Existing server moment_key when toggling an already-favourited moment off. */
  momentKey?: string | null;
}

/**
 * Hook for optimistic-free favourite moment mutations (await request, then reload).
 * Surfaces request failures as thrown Errors.
 */
export function useFavouriteActions(reload?: () => Promise<void> | void) {
  const [savingKey, setSavingKey] = useState<string | null>(null);

  const toggle = useCallback(
    async (input: ToggleFavouriteInput, existingMomentKey?: string | null): Promise<boolean> => {
      const targetMomentKey = existingMomentKey ?? input.momentKey ?? null;
      const busyKey = targetMomentKey || cueMomentLookupKey(input.set_id, input.start_seconds);
      setSavingKey(busyKey);
      try {
        if (targetMomentKey) {
          await removeFavouriteMoment(targetMomentKey);
          await reload?.();
          return false;
        }
        await addFavouriteMoment(input);
        await reload?.();
        return true;
      } finally {
        setSavingKey((prev) => (prev === busyKey ? null : prev));
      }
    },
    [reload],
  );

  const remove = useCallback(
    async (momentKey: string): Promise<void> => {
      setSavingKey(momentKey);
      try {
        await removeFavouriteMoment(momentKey);
        await reload?.();
      } finally {
        setSavingKey((prev) => (prev === momentKey ? null : prev));
      }
    },
    [reload],
  );

  return { savingKey, toggle, remove };
}
