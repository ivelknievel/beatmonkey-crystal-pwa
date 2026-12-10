import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';

// Offline outbox for favourite moments: pure queue rules plus the release wiring that
// keeps a deploy from taking over a running session.
const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');
async function load(file) {
  const { stripTypeScriptTypes } = await import('node:module');
  const js = stripTypeScriptTypes(read(file), { mode: 'strip' });
  return import('data:text/javascript;base64,' + Buffer.from(js).toString('base64'));
}
const Q = await load('src/whitelabel/lib/wlFavouriteQueue.ts');

const moment = (over = {}) => ({
  set_id: 'alb1',
  start_seconds: 125.7,
  artist: 'Adriatique',
  title: 'Rollox',
  display_time: '2:05',
  set_title: 'Awakenings 2026',
  dj_name: 'Adriatique',
  ...over,
});

test('momentKeyOf: floor, non-negative, never NaN', () => {
  assert.equal(Q.momentKeyOf('alb1', 125.7), 'alb1:125');
  assert.equal(Q.momentKeyOf('alb1', 0), 'alb1:0');
  assert.equal(Q.momentKeyOf('alb1', -5), 'alb1:0');
  assert.equal(Q.momentKeyOf('alb1', NaN), 'alb1:0');
  assert.equal(Q.payloadKey(moment()), 'alb1:125');
});

test('enqueueAdd: one op per moment, a second tap replaces instead of duplicating', () => {
  let q = Q.enqueueAdd([], moment(), 1000, 'add-1');
  assert.equal(q.length, 1);
  assert.equal(q[0].kind, 'add');
  assert.equal(q[0].status, 'pending');
  assert.equal(q[0].attempts, 0);
  q = Q.enqueueAdd(q, moment({ title: 'Rollox (Edit)' }), 2000, 'add-2');
  assert.equal(q.length, 1, 'a repeated tap for one moment must not queue twice');
  assert.equal(q[0].id, 'add-2');
  assert.equal(q[0].input.title, 'Rollox (Edit)');
  q = Q.enqueueAdd(q, moment({ start_seconds: 300 }), 3000, 'add-3');
  assert.equal(q.length, 2, 'different moments queue independently');
});

test('offline add then remove cancels locally when nothing was ever sent', () => {
  const q = Q.enqueueAdd([], moment(), 1000, 'add-1');
  const after = Q.enqueueRemove(q, 'alb1:125', null, 2000, 'rm-1');
  assert.deepEqual(after, [], 'an unsent add has nothing to delete on the server');
});

test('remove after a failed attempt keeps the moment key and supersedes the add', () => {
  const queued = Q.enqueueAdd([], moment(), 1000, 'add-1');
  const attempted = queued.map(op => Q.applyAttemptResult({ op, status: 0, error: 'offline' }));
  assert.equal(attempted[0].attempts, 1);
  const after = Q.enqueueRemove(attempted, 'alb1:125', null, 2000, 'rm-1');
  assert.equal(after.length, 1);
  assert.equal(after[0].kind, 'remove');
  assert.equal(after[0].key, 'alb1:125');
  assert.equal(after[0].momentKey, null, 'the server key is still unknown, resolved at flush time');
});

test('cancelOp and findOpByPendingKey use the synthetic pending key', () => {
  const q = Q.enqueueAdd([], moment(), 1000, 'op-42');
  assert.equal(q[0].momentKey, null);
  assert.equal(Q.isPendingMomentKey('pending:op-42'), true);
  assert.equal(Q.isPendingMomentKey('6f2c9e2b'), false);
  assert.equal(Q.findOpByPendingKey(q, 'pending:op-42')?.id, 'op-42');
  assert.deepEqual(Q.cancelOp(q, 'op-42'), []);
});

test('summariseQueue: pending vs failed, and the keys a row badge needs', () => {
  const pending = Q.enqueueAdd([], moment(), 1000, 'a');
  const failedQueue = pending.map(op => ({ ...op, status: 'failed', lastError: 'HTTP 422' }));
  assert.deepEqual([...Q.summariseQueue(pending).syncingKeys], ['alb1:125']);
  assert.equal(Q.summariseQueue(pending).pendingCount, 1);
  assert.equal(Q.summariseQueue(pending).failedCount, 0);
  assert.equal(Q.summariseQueue(failedQueue).pendingCount, 0);
  assert.equal(Q.summariseQueue(failedQueue).failedCount, 1);
  assert.equal(Q.summariseQueue(failedQueue).syncingKeys.size, 0);
});

test('applyQueueToTracks: hearts show instantly, removed rows disappear, no duplicates', () => {
  const server = [
    { momentKey: 'srv-1', setId: 'alb1', startSeconds: 125, artist: 'Adriatique', title: 'Rollox' },
    { momentKey: 'srv-2', setId: 'alb2', startSeconds: 60, artist: 'KREAM', title: 'Tension' },
  ];
  const withAdd = Q.applyQueueToTracks(server, Q.enqueueAdd([], moment({ start_seconds: 400, title: 'New one' }), 1000, 'add-1'));
  assert.equal(withAdd.length, 3);
  assert.equal(withAdd[0].momentKey, 'pending:add-1');
  assert.equal(withAdd[0].setId, 'alb1');
  assert.equal(withAdd[0].startSeconds, 400);
  assert.equal(withAdd[0].artist, 'Adriatique');

  const forExisting = Q.applyQueueToTracks(server, Q.enqueueAdd([], moment(), 1000, 'add-2'));
  assert.equal(forExisting.length, 2, 'an already saved moment must not appear twice');

  const removed = Q.applyQueueToTracks(server, Q.enqueueRemove([], 'alb2:60', 'srv-2', 1000, 'rm-1'));
  assert.deepEqual(removed.map(t => t.momentKey), ['srv-1']);

  // Record Bag removes only know the server key; hiding must still work.
  const removedByKeyOnly = Q.applyQueueToTracks(server, Q.enqueueRemove([], 'server:srv-2', 'srv-2', 1000, 'rm-2'));
  assert.deepEqual(removedByKeyOnly.map(t => t.momentKey), ['srv-1']);
});

test('isReconciled: only the server state may empty the queue', () => {
  const add = Q.enqueueAdd([], moment(), 1000, 'add-1')[0];
  assert.equal(Q.isReconciled(add, []), false, 'an unconfirmed add must stay queued');
  assert.equal(Q.isReconciled(add, [{ momentKey: 'x', setId: 'alb1', startSeconds: 125, artist: 'Adriatique', title: 'Rollox' }]), true);
  assert.equal(Q.isReconciled(add, [{ momentKey: 'x', setId: 'alb1', startSeconds: 125, artist: 'Someone else', title: 'Rollox' }]), false);
  const remove = Q.enqueueRemove([], 'alb2:60', 'srv-2', 1000, 'rm-1')[0];
  assert.equal(Q.isReconciled(remove, [{ momentKey: 'srv-1', setId: 'alb1', startSeconds: 10 }]), true);
  assert.equal(Q.isReconciled(remove, [{ momentKey: 'srv-2', setId: 'alb2', startSeconds: 60 }]), false);
});

test('failure classification separates "later" from "never"', () => {
  assert.equal(Q.classifyFailure(null), 'retry');
  assert.equal(Q.classifyFailure(0), 'retry');
  assert.equal(Q.classifyFailure(401), 'retry');
  assert.equal(Q.classifyFailure(429), 'retry');
  assert.equal(Q.classifyFailure(503), 'retry');
  assert.equal(Q.classifyFailure(400), 'fatal');
  assert.equal(Q.classifyFailure(422), 'fatal');
  assert.equal(Q.classifyFailure(404), 'fatal');
});

test('applyAttemptResult: confirmed on 2xx, bounded retries, then a visible failure', () => {
  const base = Q.enqueueAdd([], moment(), 1000, 'add-1')[0];
  const ok = Q.applyAttemptResult({ op: base, status: 200, error: null, momentKey: 'srv-9' });
  assert.equal(ok.status, 'confirmed');
  assert.equal(ok.momentKey, 'srv-9');

  let op = base;
  for (let i = 1; i <= 2; i += 1) {
    op = Q.applyAttemptResult({ op, status: 500, error: 'boom' });
    assert.equal(op.status, 'pending', `attempt ${i} should still retry`);
    assert.equal(op.attempts, i);
  }
  op = Q.applyAttemptResult({ op, status: 500, error: 'boom' });
  assert.equal(op.status, 'failed', 'the third failure becomes visible instead of silent');

  const fatal = Q.applyAttemptResult({ op: base, status: 422, error: 'bad payload' });
  assert.equal(fatal.status, 'failed');
  assert.equal(fatal.lastError, 'bad payload');

  const revived = Q.reviveForRetry([op, { ...base, id: 'ok', status: 'confirmed' }]);
  assert.equal(revived[0].status, 'pending');
  assert.equal(revived[0].attempts, 0);
  assert.equal(revived[1].status, 'confirmed', 'manual retry only revives failures');
});

test('sanitiseQueue keeps a corrupted store harmless', () => {
  const good = Q.enqueueAdd([], moment(), 1000, 'keep-me')[0];
  const raw = [
    good,
    null,
    'nope',
    { id: 'x', kind: 'add', key: 'k' },       // add without a payload
    { id: 'y', kind: 'remove', key: 'alb1:1' },
    { id: 'z', kind: 'explode', key: 'k' },
    { kind: 'add', key: 'k', input: moment() }, // no id
  ];
  const cleaned = Q.sanitiseQueue(raw);
  assert.deepEqual(cleaned.map(op => op.id), ['keep-me', 'y']);
  assert.deepEqual(Q.sanitiseQueue('not-an-array'), []);
  assert.deepEqual(Q.sanitiseQueue(undefined), []);
});

test('release wiring: a deploy waits for consent and never hijacks playback', () => {
  const cfg = read('vite.wl.config.ts');
  const worker = cfg.slice(cfg.indexOf('const serviceWorker ='));
  assert.doesNotMatch(
    worker.slice(0, worker.indexOf('self.addEventListener(\'message\'')),
    /self\.skipWaiting\(\)/,
    'install must not skipWaiting: the new worker has to wait for consent',
  );
  assert.match(worker, /WL_SKIP_WAITING/, 'the page activates an update through an explicit message');
  assert.match(worker, /self\.clients\.claim\(\)/, 'a first install still takes control of the shell');

  const main = read('src/whitelabel/main.tsx');
  assert.match(main, /offerWlUpdate\(reg\.waiting\)/);
  assert.match(main, /addEventListener\('updatefound'/);
  // Isolation guards that must survive this change.
  assert.match(main, /register\(`\$\{WL_BASE\}sw\.js`, \{ scope: WL_BASE \}\)/);
  assert.match(main, /!import\.meta\.env\.PROD \|\| WL_BASE\.includes\('wl-dev'\)/);

  const update = read('src/whitelabel/state/wlUpdate.ts');
  assert.match(update, /navigator\.serviceWorker\.controller/, 'a first install is not an update prompt');
  assert.match(update, /usePlayerStore\.getState\(\)\.isPlaying/, 'consent must check live playback');
  assert.match(update, /WL_SKIP_WAITING/);
});

test('favourite writes go through the outbox, not straight to the API', () => {
  const data = read('src/whitelabel/data/favourites.ts');
  assert.match(data, /enqueueFavouriteAdd/);
  assert.match(data, /enqueueFavouriteRemove/);
  assert.match(data, /startFavouriteOutbox/);
  // The only POST/DELETE left is the transport the outbox calls.
  assert.equal((data.match(/method: 'POST'/g) ?? []).length, 1);
  assert.equal((data.match(/method: 'DELETE'/g) ?? []).length, 1);
  const outbox = read('src/whitelabel/data/favouriteOutbox.ts');
  assert.match(outbox, /'wl-favourites-outbox-v1'/);
  assert.match(outbox, /localStorage/, 'the queue must survive a reload');
  assert.doesNotMatch(outbox, /beatmonkey_|bm_offline/, 'own storage namespace only');
});
