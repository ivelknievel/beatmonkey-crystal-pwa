import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');

async function loadTs(file, deps = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(id => {
    if (id in deps) return deps[id];
    throw new Error(`Unexpected import ${id} in ${file}`);
  }, exports);
  return exports;
}

function createMemoryStorage() {
  const store = new Map();
  return {
    store,
    storage: {
      getItem: k => (store.has(k) ? store.get(k) : null),
      setItem: (k, v) => { store.set(k, String(v)); },
      removeItem: k => { store.delete(k); },
    },
  };
}

test('wlNotifications: dedupe on id, newest first, unread count, markAllRead, clear, 100-entry cap, junk/absent localStorage', async () => {
  const prevStorage = globalThis.localStorage;
  const { store, storage } = createMemoryStorage();
  globalThis.localStorage = storage;

  const reactStub = {
    useSyncExternalStore: (_sub, getSnap) => getSnap(),
  };

  try {
    const mod = await loadTs('src/whitelabel/lib/wlNotifications.ts', { react: reactStub });

    // Empty initial state
    assert.deepEqual(mod.listNotifications(), []);
    assert.equal(mod.unreadCount(), 0);

    // Subscribe notifications fires on mutations
    let ticks = 0;
    const unsub = mod.subscribeNotifications(() => { ticks += 1; });

    // Push items: newest first
    mod.pushNotification({ id: 'a', kind: 'download', title: 'First', body: 'Body 1', at: 1000, href: '/dig/set/1' });
    mod.pushNotification({ id: 'b', kind: 'update', title: 'Second', body: 'Body 2', at: 2000 });
    assert.equal(ticks, 2);
    assert.deepEqual(mod.listNotifications().map(n => n.id), ['b', 'a']);
    assert.equal(mod.unreadCount(), 2);
    assert.equal(mod.listNotifications()[1].href, '/dig/set/1');

    // Mark all read
    mod.markAllRead();
    assert.equal(mod.unreadCount(), 0);
    assert.ok(mod.listNotifications().every(n => n.read === true));
    assert.equal(ticks, 3);

    // Dedupe on id: replaces existing entry without duplicating and moves newest first
    mod.pushNotification({ id: 'a', kind: 'download', title: 'First updated', body: 'Updated body', at: 3000 });
    const afterDedupe = mod.listNotifications();
    assert.equal(afterDedupe.length, 2);
    assert.deepEqual(afterDedupe.map(n => n.id), ['a', 'b']);
    assert.equal(afterDedupe[0].title, 'First updated');
    assert.equal(afterDedupe[0].read, false);
    assert.equal(mod.unreadCount(), 1);

    // Clear notifications
    mod.clearNotifications();
    assert.deepEqual(mod.listNotifications(), []);
    assert.equal(mod.unreadCount(), 0);

    unsub();
    const ticksBeforeUnsubPush = ticks;
    mod.pushNotification({ id: 'after-unsub', kind: 'outbox', title: 'Outbox', body: 'Stuck', at: 4000 });
    assert.equal(ticks, ticksBeforeUnsubPush);

    // 100-entry cap (keeps 100 newest, evicts oldest)
    mod.clearNotifications();
    for (let i = 1; i <= 105; i++) {
      mod.pushNotification({
        id: `n-${i}`,
        kind: 'download',
        title: `Set ${i}`,
        body: `Saved ${i}`,
        at: 10_000 + i,
      });
    }
    const capped = mod.listNotifications();
    assert.equal(capped.length, 100);
    assert.equal(capped[0].id, 'n-105');
    assert.equal(capped[99].id, 'n-6');
    assert.equal(capped.some(n => n.id === 'n-1' || n.id === 'n-5'), false);

    // Junk localStorage never throws and filters invalid entries
    store.set(mod.WL_NOTIFICATIONS_KEY, '{not valid json');
    assert.deepEqual(mod.listNotifications(), []);
    assert.equal(mod.unreadCount(), 0);

    store.set(mod.WL_NOTIFICATIONS_KEY, JSON.stringify({ not: 'an array' }));
    assert.deepEqual(mod.listNotifications(), []);

    store.set(mod.WL_NOTIFICATIONS_KEY, JSON.stringify([
      null,
      { id: '', kind: 'update', title: 'Missing id', body: '', at: 100, read: false },
      { id: 'bad-at', kind: 'update', title: 'Bad at', body: '', at: 'nope', read: false },
      { id: 'bad-read', kind: 'update', title: 'Bad read', body: '', at: 100, read: 'yes' },
      { id: 'ok-1', kind: 'update', title: 'Good 1', body: 'Clean', at: 500, read: false },
      { id: 'ok-1', kind: 'update', title: 'Duplicate id', body: 'Ignored', at: 400, read: false },
      { id: 'ok-2', kind: 'download', title: 'Good 2', body: 'Clean 2', at: 600, read: true },
    ]));
    const sanitised = mod.listNotifications();
    assert.deepEqual(sanitised.map(n => n.id), ['ok-2', 'ok-1']);
    assert.equal(mod.unreadCount(), 1);

    // Throwing localStorage never throws
    globalThis.localStorage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
      removeItem: () => { throw new Error('SecurityError'); },
    };
    assert.deepEqual(mod.listNotifications(), []);
    assert.equal(mod.unreadCount(), 0);
    assert.doesNotThrow(() => mod.pushNotification({ id: 'x', kind: 'update', title: 'T', body: 'B' }));
    assert.doesNotThrow(() => mod.markAllRead());
    assert.doesNotThrow(() => mod.clearNotifications());

    // Absent localStorage (SSR / non-browser) never throws
    delete globalThis.localStorage;
    assert.deepEqual(mod.listNotifications(), []);
    assert.equal(mod.unreadCount(), 0);
    assert.doesNotThrow(() => mod.pushNotification({ id: 'ssr', kind: 'update', title: 'SSR', body: 'Safe' }));
    assert.doesNotThrow(() => mod.markAllRead());
    assert.doesNotThrow(() => mod.clearNotifications());

    // Dutch relative time formatting
    assert.equal(mod.formatRelativeTimeNl(100_000, 110_000), 'zojuist');
    assert.equal(mod.formatRelativeTimeNl(100_000, 100_000 + 5 * 60_000), '5 min geleden');
    assert.equal(mod.formatRelativeTimeNl(100_000, 100_000 + 2 * 3600_000), '2 uur geleden');
    assert.equal(mod.formatRelativeTimeNl(100_000, 100_000 + 24 * 3600_000), '1 dag geleden');
    assert.equal(mod.formatRelativeTimeNl(100_000, 100_000 + 3 * 24 * 3600_000), '3 dagen geleden');
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});
