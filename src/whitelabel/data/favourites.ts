import { useCallback, useEffect, useState } from 'react';
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';

/**
 * Favourite track moments (`GET /api/favorites/moments`, Core API).
 * The Android app writes these; the PWA only reads them for the Record Bag.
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
