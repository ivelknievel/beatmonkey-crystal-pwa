/**
 * Durable outbox for favourite track moments: storage, retry schedule and the React
 * binding. Pure queue rules live in `../lib/wlFavouriteQueue.ts`; transport is injected
 * by `favourites.ts` so this module never talks to the API itself.
 *
 * Behaviour contract (mirrors Android):
 *  - a heart tap is queued immediately and survives a reload, an offline start or a crash;
 *  - queued actions replay on start, on `online`, on returning to the tab and on an
 *    explicit retry, with a bounded number of automatic attempts;
 *  - a failure is never silent: it ends up in the banner with a retry button.
 */
import { useSyncExternalStore } from 'react';
import {
  applyAttemptResult,
  cancelOp,
  enqueueAdd,
  enqueueRemove,
  reviveForRetry,
  sanitiseQueue,
  summariseQueue,
  type FavouriteMomentPayload,
  type FavouriteOp,
  type ServerMomentLike,
} from '../lib/wlFavouriteQueue';

const STORAGE_KEY = 'wl-favourites-outbox-v1';
const RETRY_INTERVAL_MS = 30_000;

export interface OutboxTransport {
  listMoments: () => Promise<ServerMomentLike[]>;
  addMoment: (input: FavouriteMomentPayload) => Promise<{ ok: boolean; status: number; error?: string; momentKey?: string | null }>;
  removeMoment: (momentKey: string) => Promise<{ ok: boolean; status: number; error?: string }>;
}

export interface OutboxSnapshot {
  ops: readonly FavouriteOp[];
  flushing: boolean;
  lastError: string | null;
  /** Server list read after the last successful flush, used to keep the UI honest. */
  syncedAt: number | null;
}

let snapshot: OutboxSnapshot = { ops: [], flushing: false, lastError: null, syncedAt: null };
let account: string | null = null;
let transport: OutboxTransport | null = null;
let started = false;
let retryTimer: ReturnType<typeof setInterval> | null = null;
const listeners = new Set<() => void>();
const refreshHandlers = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

function setSnapshot(next: Partial<OutboxSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  emit();
}

function readStored(): { account: string | null; ops: FavouriteOp[] } {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { account: null, ops: [] };
    const parsed = JSON.parse(raw) as { account?: unknown; ops?: unknown };
    return {
      account: typeof parsed?.account === 'string' ? parsed.account : null,
      ops: sanitiseQueue(parsed?.ops),
    };
  } catch {
    return { account: null, ops: [] };
  }
}

function persist(): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ account, ops: snapshot.ops }));
  } catch {
    // Quota or private mode: the queue still works for this session.
  }
}

/** Ties the queue to one signed-in account; a different account never inherits writes. */
export function setOutboxAccount(next: string | null): void {
  if (next === account) return;
  const stored = readStored();
  account = next;
  const usable = stored.account === next ? stored.ops : [];
  setSnapshot({ ops: usable, lastError: null });
  persist();
}

function setOps(ops: FavouriteOp[], extra: Partial<OutboxSnapshot> = {}): void {
  setSnapshot({ ops, ...extra });
  persist();
}

export function subscribeOutbox(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getOutboxSnapshot(): OutboxSnapshot {
  return snapshot;
}

export function useFavouriteOutbox(): OutboxSnapshot {
  return useSyncExternalStore(subscribeOutbox, getOutboxSnapshot, getOutboxSnapshot);
}

/** Consumers re-read their server list after a flush so confirmed rows replace the optimistic ones. */
export function registerFavouriteRefresh(handler: () => void): () => void {
  refreshHandlers.add(handler);
  return () => refreshHandlers.delete(handler);
}

function notifyRefresh(): void {
  for (const handler of refreshHandlers) {
    try { handler(); } catch { /* a stale screen must not break the flush */ }
  }
}

export function enqueueFavouriteAdd(input: FavouriteMomentPayload): void {
  setOps(enqueueAdd(snapshot.ops, input));
  void flushFavouriteOutbox();
}

export function enqueueFavouriteRemove(key: string, momentKey: string | null): void {
  setOps(enqueueRemove(snapshot.ops, key, momentKey));
  void flushFavouriteOutbox();
}

export function cancelFavouriteOp(opId: string): void {
  setOps(cancelOp(snapshot.ops, opId));
}

function online(): boolean {
  try { return typeof navigator === 'undefined' ? true : navigator.onLine !== false; } catch { return true; }
}

export async function flushFavouriteOutbox(): Promise<void> {
  if (!transport || snapshot.flushing) return;
  if (snapshot.ops.length === 0) return;
  if (!online()) return;

  setSnapshot({ flushing: true });
  const active = transport;
  let changed = false;
  let lastError: string | null = null;
  const queuedAtStart = [...snapshot.ops];

  const loadMoments = async (): Promise<ServerMomentLike[] | null> => {
    try {
      return await active.listMoments();
    } catch {
      return null;
    }
  };
  // Always mutate the live queue: a heart tapped mid-flush must never be clobbered.
  const updateOps = (fn: (ops: readonly FavouriteOp[]) => FavouriteOp[], extra: Partial<OutboxSnapshot> = {}) => {
    setOps(fn(snapshot.ops), extra);
    changed = true;
  };

  try {
    for (const queued of queuedAtStart) {
      const current = snapshot.ops.find(op => op.id === queued.id);
      // Only never-confirmed ops are attempted; a confirmed write waits for the list read
      // to prove it, and must never be sent twice (that would duplicate the moment).
      if (!current || current.status !== 'pending') continue;

      if (current.kind === 'add' && current.input) {
        const result = await active.addMoment(current.input);
        updateOps(list => list.map(op => (op.id === current.id
          ? applyAttemptResult({ op, status: result.status, error: result.ok ? null : result.error ?? 'Could not save favourite track', momentKey: result.momentKey ?? null })
          : op)), result.ok ? { lastError } : { lastError: result.error ?? 'Could not save favourite track' });
        if (!result.ok) lastError = result.error ?? 'Could not save favourite track';
        continue;
      }

      if (current.kind === 'remove') {
        let momentKey = current.momentKey;
        if (!momentKey) {
          // Queued while the server key was still unknown (offline add, then remove):
          // resolve it from the list instead of guessing.
          const moments = await loadMoments();
          const match = (moments ?? []).find(m => `${m.setId}:${Math.floor(m.startSeconds ?? 0)}` === current.key);
          momentKey = match?.momentKey ?? null;
          if (!momentKey) {
            // Nothing on the server: the add never landed, so the intent is satisfied.
            updateOps(list => list.filter(op => op.id !== current.id));
            continue;
          }
        }
        const result = await active.removeMoment(momentKey);
        if (result.ok || result.status === 404) {
          updateOps(list => list.filter(op => op.id !== current.id));
          continue;
        }
        lastError = result.error ?? 'Could not remove favourite track';
        updateOps(list => list.map(op => (op.id === current.id
          ? applyAttemptResult({ op, status: result.status, error: result.error ?? 'Could not remove favourite track' })
          : op)), { lastError });
      }
    }

    // Reconcile against one fresh read so confirmed rows become real rows.
    const moments = await loadMoments();
    if (moments) {
      const resolved = snapshot.ops.filter(op => {
        if (op.kind !== 'add' || op.status === 'failed') return true;
        const byKey = moments.filter(m => `${m.setId}:${Math.floor(m.startSeconds ?? 0)}` === op.key);
        const landed = byKey.length > 0 && (op.momentKey ? moments.some(m => m.momentKey === op.momentKey) : true);
        return !landed;
      });
      if (resolved.length !== snapshot.ops.length) updateOps(() => resolved);
      setSnapshot({ syncedAt: Date.now() });
    }
    if (changed) notifyRefresh();
  } finally {
    setSnapshot({ flushing: false });
  }
}

export async function retryFavouriteOutbox(): Promise<void> {
  setOps(reviveForRetry(snapshot.ops), { lastError: null });
  await flushFavouriteOutbox();
}

/**
 * Wires transport, listeners and the retry interval. Idempotent: the shell may call it
 * on every render pass without stacking handlers.
 */
export function startFavouriteOutbox(nextTransport: OutboxTransport): void {
  transport = nextTransport;
  if (started) return;
  started = true;
  const stored = readStored();
  setSnapshot({ ops: stored.account === account ? stored.ops : [] });

  if (typeof window !== 'undefined') {
    window.addEventListener('online', () => { void flushFavouriteOutbox(); });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') void flushFavouriteOutbox();
    });
  }
  retryTimer = setInterval(() => {
    if (snapshot.ops.some(op => op.status === 'pending')) void flushFavouriteOutbox();
  }, RETRY_INTERVAL_MS);
  void flushFavouriteOutbox();
}

/** Test/teardown hook: stops the interval and forgets the transport. */
export function stopFavouriteOutbox(): void {
  if (retryTimer) { clearInterval(retryTimer); retryTimer = null; }
  transport = null;
  started = false;
}

export function outboxSummary(snapshotValue: OutboxSnapshot = snapshot) {
  return summariseQueue(snapshotValue.ops);
}
