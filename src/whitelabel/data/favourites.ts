import { useCallback, useEffect, useMemo, useState } from 'react';
import { authenticatedFetch } from '../../services/authService';
import { API_BASE } from '../../services/discoveryApi';
import { buildFavouriteMomentBody, type FavouriteMomentInput } from '../lib/wlPayloads.mjs';
import {
  applyQueueToTracks,
  findOpByPendingKey,
  isPendingMomentKey,
  momentKeyOf,
  momentKeyOfTrack,
  summariseQueue,
  type ServerMomentLike,
} from '../lib/wlFavouriteQueue';
import {
  cancelFavouriteOp,
  enqueueFavouriteAdd,
  enqueueFavouriteRemove,
  registerFavouriteRefresh,
  retryFavouriteOutbox,
  setOutboxAccount,
  startFavouriteOutbox,
  useFavouriteOutbox,
  type OutboxTransport,
} from './favouriteOutbox';

export { buildFavouriteMomentBody };
export type { FavouriteMomentInput };

/**
 * Favourite track moments (`GET / POST / DELETE /api/favorites/moments`, Core API).
 *
 * Writes go through the durable outbox (`./favouriteOutbox.ts`), so a heart tapped
 * without network is queued and replayed instead of lost — the same behaviour Android
 * has with its SYNCING badge and retry.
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

function toServerMoment(track: FavouriteTrack): ServerMomentLike {
  return {
    momentKey: track.momentKey,
    setId: track.setId,
    startSeconds: track.startSeconds,
    artist: track.artist,
    title: track.title,
  };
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

async function listMomentsRaw(): Promise<FavouriteTrack[]> {
  const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments?limit=200`);
  if (!res.ok) throw new Error(await readErrorMessage(res, `HTTP ${res.status}`));
  const body = (await res.json()) as FavouritesResponse;
  const items = Array.isArray(body.items) ? body.items : [];
  return items.filter(i => i && typeof i === 'object').map(i => toTrack(i as Record<string, unknown>));
}

interface WriteResult {
  ok: boolean;
  /** 0 means the request never reached the server (offline, DNS, aborted). */
  status: number;
  error?: string;
  momentKey?: string | null;
}

async function postMoment(input: FavouriteMomentInput): Promise<WriteResult> {
  const body = buildFavouriteMomentBody(input);
  try {
    const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await readErrorMessage(res, `Could not save favourite track (HTTP ${res.status})`) };
    }
    const raw = (await res.json().catch(() => null)) as Record<string, unknown> | null;
    const item = raw && typeof raw === 'object'
      ? (raw.item && typeof raw.item === 'object' ? (raw.item as Record<string, unknown>) : raw)
      : null;
    return { ok: true, status: res.status, momentKey: item && item.moment_key ? String(item.moment_key) : null };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'Could not save favourite track' };
  }
}

async function deleteMoment(momentKey: string): Promise<WriteResult> {
  try {
    const res = await authenticatedFetch(`${API_BASE}/api/favorites/moments/${encodeURIComponent(momentKey)}`, { method: 'DELETE' });
    if (!res.ok) {
      return { ok: false, status: res.status, error: await readErrorMessage(res, `Could not remove favourite track (HTTP ${res.status})`) };
    }
    return { ok: true, status: res.status };
  } catch (err) {
    return { ok: false, status: 0, error: err instanceof Error ? err.message : 'Could not remove favourite track' };
  }
}

const outboxTransport: OutboxTransport = {
  listMoments: async () => (await listMomentsRaw()).map(toServerMoment),
  addMoment: input => postMoment(input),
  removeMoment: momentKey => deleteMoment(momentKey),
};

/**
 * Starts the favourite outbox for the signed-in account. Called once by the shell;
 * idempotent, and a different account never inherits another account's queued writes.
 */
export function startFavouriteSync(account: string | null): void {
  setOutboxAccount(account);
  startFavouriteOutbox(outboxTransport);
}

/** Loads the signed-in user's favourite track moments, newest first, merged with unsynced writes. */
export function useFavouriteTracks(enabled: boolean) {
  const outbox = useFavouriteOutbox();
  const [tracks, setTracks] = useState<FavouriteTrack[] | null>(null);
  const [state, setState] = useState<FavouritesState>('idle');

  const load = useCallback(async () => {
    setState('loading');
    try {
      const items = await listMomentsRaw();
      setTracks(items);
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

  // After a flush confirmed writes, re-read so real rows replace the optimistic ones.
  useEffect(() => {
    const off = registerFavouriteRefresh(() => { void load(); });
    return () => { off(); };
  }, [load]);

  const merged = useMemo(
    () => (tracks === null ? null : applyQueueToTracks(tracks, outbox.ops)),
    [tracks, outbox.ops],
  );

  return { tracks: merged, state, reload: load };
}

/** Deterministic lookup key for matching a set cue against saved moments. */
export function cueMomentLookupKey(setId: string, startSeconds: number): string {
  return momentKeyOf(setId, startSeconds);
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

/** Saves a track moment directly (server call, no queue). Only for explicit non-UI use. */
export async function addFavouriteMoment(input: FavouriteMomentInput): Promise<FavouriteTrack | null> {
  const result = await postMoment(input);
  if (!result.ok) throw new Error(result.error ?? 'Could not save favourite track');
  return null;
}

/** Removes a saved track moment directly (server call, no queue). */
export async function removeFavouriteMoment(momentKey: string): Promise<void> {
  const trimmed = momentKey.trim();
  if (!trimmed) throw new Error('Missing favourite moment key');
  const result = await deleteMoment(trimmed);
  if (!result.ok) throw new Error(result.error ?? 'Could not remove favourite track');
}

export interface ToggleFavouriteInput extends FavouriteMomentInput {
  /** Existing server moment_key when toggling an already-favourited moment off. */
  momentKey?: string | null;
}

/**
 * Favourite mutations for the UI: every action is queued and applied optimistically,
 * so a tap works offline and shows up in every view immediately.
 */
export function useFavouriteActions(reload?: () => Promise<void> | void) {
  const outbox = useFavouriteOutbox();
  const summary = summariseQueue(outbox.ops);

  const toggle = useCallback(
    async (input: ToggleFavouriteInput, existingMomentKey?: string | null): Promise<boolean> => {
      const targetMomentKey = existingMomentKey ?? input.momentKey ?? null;
      if (isPendingMomentKey(targetMomentKey)) {
        // The heart belongs to a queued add that never reached the server: cancel it locally.
        const op = findOpByPendingKey(outbox.ops, targetMomentKey as string);
        if (op) cancelFavouriteOp(op.id);
        return false;
      }
      if (targetMomentKey) {
        enqueueFavouriteRemove(momentKeyOf(input.set_id, input.start_seconds), targetMomentKey);
        return false;
      }
      enqueueFavouriteAdd(input);
      return true;
    },
    [outbox.ops],
  );

  const remove = useCallback(
    async (momentKey: string, at?: { setId?: string | null; startSeconds?: number | null }): Promise<void> => {
      if (isPendingMomentKey(momentKey)) {
        const op = findOpByPendingKey(outbox.ops, momentKey);
        if (op) cancelFavouriteOp(op.id);
        return;
      }
      const key = momentKeyOfTrack({ setId: at?.setId ?? null, startSeconds: at?.startSeconds ?? null }) ?? `server:${momentKey}`;
      enqueueFavouriteRemove(key, momentKey);
    },
    [outbox.ops],
  );

  return {
    /** Kept for callers that disable a row while writing; writes are now instant. */
    savingKey: null as string | null,
    toggle,
    remove,
    /** Lookup keys with an unsynced action, for the row badge. */
    pendingKeys: summary.syncingKeys,
    pendingCount: summary.pendingCount,
    failedCount: summary.failedCount,
    retry: retryFavouriteOutbox,
    reload,
  };
}
