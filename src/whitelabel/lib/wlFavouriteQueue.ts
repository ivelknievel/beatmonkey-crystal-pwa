/**
 * Offline outbox for favourite track moments (pure logic, no DOM, no network).
 *
 * The White Label app is installable and used offline, but Core writes used to be
 * fire-and-forget: a heart tapped without network threw and the moment was gone.
 * Android queues the same action and retries it, so the PWA keeps an equivalent
 * durable queue here while `favouriteOutbox.ts` owns storage and transport.
 *
 * Op lifecycle: `pending` (never confirmed by the server) -> `confirmed` (server
 * acknowledged, kept until a list read proves the new state) | `failed` (manual
 * retry only). Nothing here may throw on malformed input: a corrupt entry is
 * dropped, never allowed to break the app.
 */

export interface FavouriteMomentPayload {
  set_id: string;
  start_seconds: number;
  artist: string;
  title: string;
  remix?: string | null;
  display_time: string;
  set_title: string;
  dj_name: string;
}

export type FavouriteOpStatus = 'pending' | 'confirmed' | 'failed';

export interface FavouriteOp {
  /** Stable client id; also used to build a synthetic `pending:` moment key. */
  id: string;
  kind: 'add' | 'remove';
  /** Lookup key `<set_id>:<floor(start_seconds)>`. */
  key: string;
  input: FavouriteMomentPayload | null;
  /** Server moment key, once known (from the POST response or the remove caller). */
  momentKey: string | null;
  createdAt: number;
  attempts: number;
  lastError: string | null;
  status: FavouriteOpStatus;
}

export const MAX_AUTO_ATTEMPTS = 3;
export const PENDING_MOMENT_PREFIX = 'pending:';

/** Canonical lookup key for one moment inside one set. */
export function momentKeyOf(setId: string, startSeconds: number): string {
  const sec = Number.isFinite(startSeconds) && startSeconds > 0 ? Math.floor(startSeconds) : 0;
  return `${setId}:${sec}`;
}

export function payloadKey(input: FavouriteMomentPayload): string {
  return momentKeyOf(input.set_id, input.start_seconds);
}

export function isPendingMomentKey(momentKey: string | null | undefined): boolean {
  return typeof momentKey === 'string' && momentKey.startsWith(PENDING_MOMENT_PREFIX);
}

/** Server moments only carry `set_id` + `start_seconds`; reuse the same key rule. */
export function momentKeyOfTrack(track: { setId?: string | null; startSeconds?: number | null }): string | null {
  if (!track || typeof track.setId !== 'string' || !track.setId) return null;
  const sec = typeof track.startSeconds === 'number' && Number.isFinite(track.startSeconds) ? track.startSeconds : 0;
  return momentKeyOf(track.setId, sec);
}

function nextId(kind: string, key: string, now: number, nth: number): string {
  return `${kind}:${key}:${now}:${nth}`;
}

/**
 * Queues an add. Any queued op for the same moment is superseded, so a double tap
 * cannot leave an add and a remove for one moment in the queue.
 */
export function enqueueAdd(
  queue: readonly FavouriteOp[],
  input: FavouriteMomentPayload,
  now = Date.now(),
  id?: string,
): FavouriteOp[] {
  const key = payloadKey(input);
  const rest = queue.filter(op => op.key !== key);
  const op: FavouriteOp = {
    id: id ?? nextId('add', key, now, queue.length),
    kind: 'add',
    key,
    input,
    momentKey: null,
    createdAt: now,
    attempts: 0,
    lastError: null,
    status: 'pending',
  };
  return [...rest, op];
}

/**
 * Queues a remove. An add that was never sent is cancelled locally (nothing to
 * delete on the server); otherwise the add is replaced by a remove that resolves
 * its server key at flush time when the caller did not know it yet.
 */
export function enqueueRemove(
  queue: readonly FavouriteOp[],
  key: string,
  momentKey: string | null,
  now = Date.now(),
  id?: string,
): FavouriteOp[] {
  const existing = queue.find(op => op.key === key);
  if (existing && existing.kind === 'add' && existing.attempts === 0 && existing.status === 'pending') {
    return queue.filter(op => op !== existing);
  }
  const rest = queue.filter(op => op.key !== key);
  const op: FavouriteOp = {
    id: id ?? nextId('remove', key, now, queue.length),
    kind: 'remove',
    key,
    input: null,
    momentKey: momentKey ?? existing?.momentKey ?? null,
    createdAt: now,
    attempts: 0,
    lastError: null,
    status: 'pending',
  };
  return [...rest, op];
}

/** Cancels one queued action by op id (used when a `pending:` heart is tapped off). */
export function cancelOp(queue: readonly FavouriteOp[], opId: string): FavouriteOp[] {
  return queue.filter(op => op.id !== opId);
}

/** Resolves the queued op behind a synthetic `pending:<opId>` moment key. */
export function findOpByPendingKey(queue: readonly FavouriteOp[], pendingKey: string): FavouriteOp | undefined {
  if (!isPendingMomentKey(pendingKey)) return undefined;
  const id = pendingKey.slice(PENDING_MOMENT_PREFIX.length);
  return queue.find(op => op.id === id);
}

export interface SyncSummary {
  pendingCount: number;
  failedCount: number;
  /** Lookup keys with an unsynced action, for the row badges. */
  syncingKeys: ReadonlySet<string>;
}

export function summariseQueue(queue: readonly FavouriteOp[]): SyncSummary {
  const syncingKeys = new Set<string>();
  let pendingCount = 0;
  let failedCount = 0;
  for (const op of queue) {
    if (op.status === 'failed') { failedCount += 1; continue; }
    // Confirmed writes are already on the server; only an unconfirmed one needs a badge.
    if (op.status !== 'pending') continue;
    pendingCount += 1;
    syncingKeys.add(op.key);
  }
  return { pendingCount, failedCount, syncingKeys };
}

function sameText(a: string | null | undefined, b: string | null | undefined): boolean {
  return (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
}

export interface ServerMomentLike {
  momentKey?: string | null;
  setId?: string | null;
  startSeconds?: number | null;
  artist?: string | null;
  title?: string | null;
}

/**
 * Does the server list already contain this add? Used both to reconcile an add whose
 * request outcome was unknown and to drop a confirmed add after the next list read.
 */
export function serverHasMoment(moments: readonly ServerMomentLike[], op: FavouriteOp): boolean {
  const matches = moments.filter(m => momentKeyOfTrack(m) === op.key);
  if (matches.length === 0) return false;
  if (!op.input) return true;
  return matches.some(m => sameText(m.artist, op.input!.artist) && sameText(m.title, op.input!.title));
}

/**
 * Merges the durable queue over a server list so hearts, the Record Bag and the set
 * page all show the same optimistic truth while offline.
 */
export function applyQueueToTracks<T extends ServerMomentLike>(tracks: readonly T[], queue: readonly FavouriteOp[]): T[] {
  const removes = new Set(queue.filter(op => op.kind === 'remove').map(op => op.key));
  // A remove queued from the Record Bag knows only the server key, so hide on that too.
  const removeKeys = new Set(
    queue.filter(op => op.kind === 'remove' && op.momentKey).map(op => op.momentKey as string),
  );
  const kept = tracks.filter(t => {
    const key = momentKeyOfTrack(t);
    if (key !== null && removes.has(key)) return false;
    return !(t.momentKey && removeKeys.has(t.momentKey));
  });
  const adds = queue.filter(op => op.kind === 'add' && op.input);
  if (adds.length === 0) return kept;
  const seen = new Set(kept.map(t => momentKeyOfTrack(t)).filter((k): k is string => k !== null));
  const synthetic = adds
    .filter(op => !seen.has(op.key))
    .map(op => {
      const input = op.input!;
      const entry = {
        momentKey: op.momentKey ?? `${PENDING_MOMENT_PREFIX}${op.id}`,
        setId: input.set_id,
        mediaId: null,
        startSeconds: input.start_seconds,
        artist: input.artist,
        title: input.title,
        remix: input.remix ?? null,
        displayTime: input.display_time ?? null,
        setTitle: input.set_title ?? null,
        djName: input.dj_name ?? null,
        createdAt: new Date(op.createdAt).toISOString(),
      };
      return entry as unknown as T;
    });
  return [...synthetic, ...kept];
}

/** True when the server already reflects this op, so it can leave the queue. */
export function isReconciled(op: FavouriteOp, moments: readonly ServerMomentLike[]): boolean {
  if (op.kind === 'add') return serverHasMoment(moments, op);
  const keyed = moments.filter(m => momentKeyOfTrack(m) === op.key);
  if (op.momentKey) return !moments.some(m => m.momentKey === op.momentKey);
  return keyed.length === 0;
}

export type OpFailureKind = 'retry' | 'fatal';

/**
 * Classifies a failed request. Auth, rate limiting and transport problems are worth
 * retrying later; a rejected payload is not, so it becomes a visible failed item.
 */
export function classifyFailure(status: number | null): OpFailureKind {
  if (status === null) return 'retry';
  if (status === 401 || status === 403 || status === 408 || status === 429) return 'retry';
  if (status >= 500) return 'retry';
  if (status === 404) return 'fatal';
  if (status >= 400) return 'fatal';
  return 'retry';
}

export interface ApplyResultOptions {
  op: FavouriteOp;
  status: number | null;
  error: string | null;
  momentKey?: string | null;
}

/** Returns the op after one attempt: confirmed, still pending, or definitively failed. */
export function applyAttemptResult({ op, status, error, momentKey }: ApplyResultOptions): FavouriteOp {
  const kind = classifyFailure(status);
  if (kind === 'fatal') {
    return { ...op, attempts: op.attempts + 1, status: 'failed', lastError: error, momentKey: momentKey ?? op.momentKey };
  }
  const attempts = op.attempts + 1;
  const succeeded = status !== null && status >= 200 && status < 300;
  if (succeeded) {
    return {
      ...op,
      attempts,
      status: 'confirmed',
      lastError: null,
      momentKey: momentKey ?? op.momentKey,
    };
  }
  return {
    ...op,
    attempts,
    status: attempts >= MAX_AUTO_ATTEMPTS ? 'failed' : 'pending',
    lastError: error,
  };
}

/** Marks a failed op ready for a manual retry (banner button). */
export function reviveForRetry(queue: readonly FavouriteOp[]): FavouriteOp[] {
  return queue.map(op => (op.status === 'failed' ? { ...op, status: 'pending', attempts: 0 } : op));
}

/** Drops entries that cannot be interpreted; keeps a corrupted store harmless. */
export function sanitiseQueue(raw: unknown): FavouriteOp[] {
  if (!Array.isArray(raw)) return [];
  const out: FavouriteOp[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const op = item as Partial<FavouriteOp>;
    if (typeof op.id !== 'string' || !op.id) continue;
    if (op.kind !== 'add' && op.kind !== 'remove') continue;
    if (typeof op.key !== 'string' || !op.key) continue;
    if (op.kind === 'add') {
      const input = op.input as FavouriteMomentPayload | null | undefined;
      if (!input || typeof input !== 'object' || typeof input.set_id !== 'string' || !input.set_id) continue;
    }
    out.push({
      id: op.id,
      kind: op.kind,
      key: op.key,
      input: op.kind === 'add' ? (op.input as FavouriteMomentPayload) : null,
      momentKey: typeof op.momentKey === 'string' && op.momentKey ? op.momentKey : null,
      createdAt: typeof op.createdAt === 'number' && Number.isFinite(op.createdAt) ? op.createdAt : 0,
      attempts: typeof op.attempts === 'number' && Number.isFinite(op.attempts) && op.attempts > 0 ? Math.floor(op.attempts) : 0,
      lastError: typeof op.lastError === 'string' && op.lastError ? op.lastError : null,
      status: op.status === 'confirmed' || op.status === 'failed' ? op.status : 'pending',
    });
  }
  return out;
}
