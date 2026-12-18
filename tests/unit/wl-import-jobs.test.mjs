import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import * as wlPayloads from '../../src/whitelabel/lib/wlPayloads.mjs';
import { deferred, tick } from './player-helpers.mjs';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');

function loadTs(file, deps = {}) {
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

function jsonResponse(body, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  };
}

function setupHarness(fetchImpl) {
  const prevStorage = globalThis.localStorage;
  const { store, storage } = createMemoryStorage();
  globalThis.localStorage = storage;

  const wlImport = loadTs('src/whitelabel/lib/wlImport.ts', { './wlPayloads.mjs': wlPayloads });
  const notifications = [];
  const wlNotifications = {
    pushNotification: input => {
      notifications.push(input);
      return { ...input, at: input.at ?? Date.now(), read: false };
    },
  };
  const fetches = [];
  const authService = {
    authenticatedFetch: async (url, init) => {
      fetches.push({ url, init });
      return fetchImpl(url, init);
    },
  };
  const discoveryApi = { API_BASE: 'https://go.beatmonkey.online' };

  const mod = loadTs('src/whitelabel/state/wlImportJobs.ts', {
    '../../services/authService': authService,
    '../../services/discoveryApi': discoveryApi,
    '../lib/wlImport': wlImport,
    '../lib/wlNotifications': wlNotifications,
  });

  const cleanup = () => {
    mod.stopImportJobPolling();
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  };

  return { mod, store, notifications, fetches, cleanup };
}

test('wlImportJobs: persists jobs under wl.importJobs.v1, deduplicates, and tolerates junk storage', () => {
  const { mod, store, cleanup } = setupHarness(async () => jsonResponse({ status: 'queued' }));
  try {
    assert.equal(mod.WL_IMPORT_JOBS_KEY, 'wl.importJobs.v1');
    assert.equal(mod.WL_IMPORT_POLL_INTERVAL_MS, 10_000);
    assert.equal(mod.WL_IMPORT_JOB_MAX_AGE_MS, 45 * 60 * 1000);

    // Track jobs and dedupe on provider + jobId
    mod.trackImportJob({
      provider: 'youtube',
      jobId: 'abc123',
      url: 'https://youtu.be/abc123',
      startedAt: 1000,
    });
    mod.trackImportJob({
      provider: 'youtube',
      jobId: 'abc123',
      url: 'https://youtu.be/abc123-updated',
      startedAt: 2000,
    });
    mod.trackImportJob({
      provider: 'soundcloud',
      jobId: 'sc-9',
      url: 'https://soundcloud.com/dj/set',
      startedAt: 3000,
    });

    const jobs = mod.listTrackedImportJobs();
    assert.equal(jobs.length, 2);
    assert.deepEqual(jobs, [
      { provider: 'youtube', jobId: 'abc123', url: 'https://youtu.be/abc123-updated', startedAt: 2000 },
      { provider: 'soundcloud', jobId: 'sc-9', url: 'https://soundcloud.com/dj/set', startedAt: 3000 },
    ]);
    assert.ok(store.has('wl.importJobs.v1'));

    // Junk / invalid storage entries are ignored safely
    store.set('wl.importJobs.v1', '{broken json');
    assert.deepEqual(mod.listTrackedImportJobs(), []);
    store.set('wl.importJobs.v1', JSON.stringify([
      null,
      { provider: 'vimeo', jobId: '1', url: 'https://vimeo.com/1', startedAt: 100 },
      { provider: 'youtube', jobId: '   ', url: 'https://youtu.be/x', startedAt: 100 },
      { provider: 'youtube', jobId: 'ok-1', url: 'https://youtu.be/ok', startedAt: 500 },
    ]));
    assert.deepEqual(mod.listTrackedImportJobs(), [
      { provider: 'youtube', jobId: 'ok-1', url: 'https://youtu.be/ok', startedAt: 500 },
    ]);
  } finally {
    cleanup();
  }
});

test('wlImportJobs: resumes stored jobs, handles running -> completed with stdout/message/url fallback and Catalogue link', async () => {
  let pollCount = 0;
  const { mod, store, notifications, fetches, cleanup } = setupHarness(async url => {
    pollCount += 1;
    if (url.endsWith('/api/youtube/download/job/yt-1')) {
      if (pollCount === 1) {
        return jsonResponse({ job_id: 'yt-1', status: 'running', ok: null, message: 'Downloading...' });
      }
      return jsonResponse({
        job_id: 'yt-1',
        status: 'completed',
        ok: 1,
        stdout: 'Downloading audio...\nDJ Fixture @ Awakenings 2026',
        message: 'Done',
      });
    }
    if (url.endsWith('/api/soundcloud/jobs/sc-1')) {
      return jsonResponse({
        job: { id: 'sc-1', status: 'completed', message: 'SoundCloud Live Set 2026' },
      });
    }
    if (url.endsWith('/api/youtube/download/job/yt-fallback')) {
      return jsonResponse({ job_id: 'yt-fallback', status: 'completed', ok: 1 });
    }
    return jsonResponse({}, 404);
  });

  try {
    // Seed persisted job before resume (simulating app start / post-login)
    store.set('wl.importJobs.v1', JSON.stringify([
      { provider: 'youtube', jobId: 'yt-1', url: 'https://youtu.be/fixture1', startedAt: Date.now() },
    ]));

    mod.resumeImportJobs();
    await tick();
    await tick();

    // First poll saw 'running': job stays persisted, no notification yet
    assert.equal(fetches.length, 1);
    assert.equal(fetches[0].url, 'https://go.beatmonkey.online/api/youtube/download/job/yt-1');
    assert.equal(mod.listTrackedImportJobs().length, 1);
    assert.equal(notifications.length, 0);

    // Add SoundCloud + URL-fallback YouTube jobs and run next poll
    mod.trackImportJob({ provider: 'soundcloud', jobId: 'sc-1', url: 'https://soundcloud.com/dj/live', startedAt: Date.now() });
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-fallback', url: 'https://youtu.be/fallback99', startedAt: Date.now() });

    await mod.pollTrackedImportJobs();

    // All three completed and were removed from storage
    assert.deepEqual(mod.listTrackedImportJobs(), []);
    assert.equal(notifications.length, 3);

    const ytNotif = notifications.find(n => n.id === 'import:youtube:yt-1');
    assert.deepEqual(ytNotif, {
      id: 'import:youtube:yt-1',
      kind: 'import',
      title: 'Set imported',
      body: 'DJ Fixture @ Awakenings 2026',
      href: '/catalogue',
    });

    const scNotif = notifications.find(n => n.id === 'import:soundcloud:sc-1');
    assert.deepEqual(scNotif, {
      id: 'import:soundcloud:sc-1',
      kind: 'import',
      title: 'Set imported',
      body: 'SoundCloud Live Set 2026',
      href: '/catalogue',
    });

    const fbNotif = notifications.find(n => n.id === 'import:youtube:yt-fallback');
    assert.deepEqual(fbNotif, {
      id: 'import:youtube:yt-fallback',
      kind: 'import',
      title: 'Set imported',
      body: 'https://youtu.be/fallback99',
      href: '/catalogue',
    });
  } finally {
    cleanup();
  }
});

test('wlImportJobs: handles failed status, 404/403 stop, 45-min timeout, and max 1 in-flight request per job', async () => {
  const inflightDeferred = deferred();
  const { mod, notifications, fetches, cleanup } = setupHarness(async url => {
    if (url.endsWith('/yt-fail')) {
      return jsonResponse({ job_id: 'yt-fail', status: 'failed', ok: 0, message: 'Video unavailable' });
    }
    if (url.endsWith('/yt-404')) {
      return jsonResponse({ detail: 'not found' }, 404);
    }
    if (url.endsWith('/yt-403')) {
      return jsonResponse({ detail: 'forbidden' }, 403);
    }
    if (url.endsWith('/yt-slow')) {
      return inflightDeferred.promise;
    }
    return jsonResponse({ status: 'running' });
  });

  try {
    const t0 = 1_000_000;
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-fail', url: 'https://youtu.be/fail', startedAt: t0 });
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-404', url: 'https://youtu.be/404', startedAt: t0 });
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-403', url: 'https://youtu.be/403', startedAt: t0 });
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-timeout', url: 'https://youtu.be/old', startedAt: t0 - mod.WL_IMPORT_JOB_MAX_AGE_MS });
    mod.trackImportJob({ provider: 'youtube', jobId: 'yt-slow', url: 'https://youtu.be/slow', startedAt: t0 });

    // Start first poll; yt-slow stays in flight while others settle
    const firstPoll = mod.pollTrackedImportJobs(t0 + 1000);
    await tick();

    // Trigger a second concurrent poll while yt-slow is still in flight
    const secondPoll = mod.pollTrackedImportJobs(t0 + 2000);
    await tick();

    // yt-slow must only have 1 request in flight
    const slowCalls = fetches.filter(f => f.url.endsWith('/yt-slow'));
    assert.equal(slowCalls.length, 1);

    // yt-timeout must NOT have been fetched
    const timeoutCalls = fetches.filter(f => f.url.endsWith('/yt-timeout'));
    assert.equal(timeoutCalls.length, 0);

    // Release yt-slow
    inflightDeferred.resolve(jsonResponse({ job_id: 'yt-slow', status: 'running', ok: null }));
    await Promise.all([firstPoll, secondPoll]);

    // Only yt-slow remains tracked
    assert.deepEqual(mod.listTrackedImportJobs().map(j => j.jobId), ['yt-slow']);

    // Failure & timeout notifications pushed; 404 & 403 stopped silently
    assert.equal(notifications.length, 2);
    assert.deepEqual(
      notifications.find(n => n.id === 'import:youtube:yt-fail'),
      {
        id: 'import:youtube:yt-fail',
        kind: 'import',
        title: 'Import failed',
        body: 'Video unavailable',
      },
    );
    assert.deepEqual(
      notifications.find(n => n.id === 'import:youtube:yt-timeout'),
      {
        id: 'import:youtube:yt-timeout',
        kind: 'import',
        title: 'Import failed',
        body: 'Timed out waiting for import.',
      },
    );
  } finally {
    cleanup();
  }
});
