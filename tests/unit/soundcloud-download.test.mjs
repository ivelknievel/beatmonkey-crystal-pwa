import test from 'node:test';
test('privacy: unknown query and deeply encoded private drafts never persist', () => {
  const mod = loadSoundcloudModule();
  for (const value of ['https://soundcloud.com/artist/track?foo=OpaqueSecret', 'https%2525253A%2525252F%2525252Fsoundcloud.com%2525252Fartist%2525252Ftrack%2525252Fs-Secret']) {
    assert.equal(mod.sanitizeSoundcloudDraft(value), null);
  }
});
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { webcrypto } from 'node:crypto';
import { createRequire } from 'node:module';
import vm from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = new URL('../../', import.meta.url);

function source(path) {
  return readFileSync(new URL(path, root), 'utf8');
}

function loadTs(path, deps = {}, globals = {}) {
  const fullUrl = new URL(path, root);
  if (!existsSync(fullUrl)) {
    throw new Error(`Cannot find module '${path}'`);
  }
  const text = source(path).replace(/import\.meta\.env\.VITE_GOOGLE_CLIENT_ID/g, "'fixture-client'");
  const js = ts.transpileModule(text, {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  }).outputText;

  const context = {
    exports: {},
    require: (id) => {
      if (id in deps) return deps[id];
      throw Error('Unexpected dependency: ' + id);
    },
    URL,
    URLSearchParams,
    TextEncoder,
    TextDecoder,
    Uint8Array,
    Headers,
    Request,
    Response,
    atob,
    btoa,
    fetch: async () => {
      throw Error('Unexpected network fetch call');
    },
    console,
    crypto: webcrypto,
    setTimeout,
    clearTimeout,
    AbortController,
    AbortSignal,
    ...globals,
  };
  vm.runInNewContext(js, context, { filename: path });
  return context.exports;
}

function loadSoundcloudModule(authenticatedFetch = async () => new Response('[]')) {
  const ytMod = loadTs('src/services/youtubeDownloads.ts', {
    './authService': { authenticatedFetch },
  });
  return loadTs('src/services/soundcloudDownloads.ts', {
    './authService': { authenticatedFetch },
    './youtubeDownloads': ytMod,
  });
}

test('privacy review 3: SoundCloud metadata is constrained to queue timestamps, never owner data', async () => {
  const secret = 'SyntheticSecret-Authorization-Bearer-abc';
  const raw = { job_id: 'sc-safe', status: 'pending', url: 'https://soundcloud.com/artist/track', created_at: secret, owner: secret, user_id: secret };
  const mod = loadSoundcloudModule(async (url, opts = {}) => new Response(
    JSON.stringify(opts.method === 'GET' && url === '/api/soundcloud/jobs' ? [raw] : raw),
    { status: opts.method === 'POST' ? 202 : 200 }
  ));
  for (const job of [mod.normalizeSoundcloudJob(raw), ...(await mod.listSoundcloudJobs()), await mod.getSoundcloudJob('sc-safe'), await mod.submitSoundcloudJob(raw.url)]) {
    assert.equal(job.created_at, undefined);
    assert.equal(job.owner, undefined);
    assert.ok(!JSON.stringify(job).includes(secret));
    assert.equal(job.id, 'sc-safe');
  }
  assert.equal(mod.normalizeSoundcloudJob({ ...raw, created_at: null, owner: null }).owner, undefined);
  for (const created_at of [secret, '2026-02-30T12:00:00+00:00', '2026-01-01T00:00:00.1234567+00:00', '2026-01-01T00:00:00+01:00', '2100-01-01T00:00:00.000001+00:00', {}, 1e30]) {
    assert.equal(mod.normalizeSoundcloudJob({ ...raw, created_at }).created_at, undefined);
  }
  for (const [created_at, expected] of [
    ['2026-11-24T14:00:00.123456+00:00', '2026-11-24T14:00:00.123Z'],
    ['2026-11-24T14:00:00+00:00', '2026-11-24T14:00:00.000Z'],
    ['2026-11-24T14:00:00.000Z', '2026-11-24T14:00:00.000Z'],
    [946684800, '2000-01-01T00:00:00.000Z'],
  ]) assert.equal(mod.normalizeSoundcloudJob({ ...raw, created_at }).created_at, expected);
});

test('privacy review 3: secret metadata does not render in SoundCloud panel fixture', async () => {
  const secret = 'SyntheticSecret-Authorization-Bearer-abc';
  const panel = mountPanel({ authenticatedFetch: async (url) => new Response(JSON.stringify(
    url === '/api/soundcloud/jobs' ? [{ job_id: 'sc-safe', status: 'pending', url: 'https://soundcloud.com/artist/track', created_at: secret, owner: secret, user_id: secret }] : []
  ), { status: 200 }) });
  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();
  const rendered = textContent(panel.tree);
  assert.ok(rendered.includes('https://soundcloud.com/artist/track'));
  assert.ok(!rendered.includes(secret));
  panel.unmount();
});

test('soundcloudDownloads.ts exports required validation and job API contracts', () => {
  const mod = loadSoundcloudModule();
  assert.strictEqual(typeof mod.parseSoundcloudTrackUrl, 'function');
  assert.strictEqual(typeof mod.validateSoundcloudUrl, 'function');
  assert.strictEqual(typeof mod.canonicalizeSoundcloudUrl, 'function');
  assert.strictEqual(typeof mod.submitSoundcloudJob, 'function');
  assert.strictEqual(typeof mod.listSoundcloudJobs, 'function');
  assert.strictEqual(typeof mod.getSoundcloudJob, 'function');
});

test('accepts public SoundCloud track links and strips screenshot tracking query params cleanly', () => {
  const mod = loadSoundcloudModule();

  const clean = mod.parseSoundcloudTrackUrl('https://soundcloud.com/solomun/customer-is-king');
  assert.strictEqual(clean.ok, true);
  assert.strictEqual(clean.code, 'valid');
  assert.strictEqual(clean.canonicalUrl, 'https://soundcloud.com/solomun/customer-is-king');
  assert.strictEqual(clean.strippedTracking, false);

  const trackedCases = [
    'https://soundcloud.com/solomun/customer-is-king?si=3f8a9c12b4d54e6f90123456789abcde&utm_source=clipboard&utm_medium=text&utm_campaign=social_sharing',
    'https://m.soundcloud.com/charlotte-de-witte/overdrive/?ref=clipboard&p=i&c=0&si=abcdef0123456789&utm_source=clipboard&utm_medium=text&utm_campaign=social_sharing',
    'https://www.soundcloud.com/amelie_lens/follow_me?fbclid=IwAR123&gclid=abc&in=amelie_lens/sets/exhale',
  ];

  for (const url of trackedCases) {
    const res = mod.parseSoundcloudTrackUrl(url);
    assert.strictEqual(res.ok, true, `Expected valid: ${url} (${res.error})`);
    assert.strictEqual(res.strippedTracking, true, `Expected strippedTracking for ${url}`);
    assert.ok(res.canonicalUrl && !res.canonicalUrl.includes('?'), 'Canonical URL must have no query string');
    assert.ok(res.canonicalUrl.startsWith('https://soundcloud.com/'), 'Canonical host must be https://soundcloud.com/');
  }

  assert.strictEqual(
    mod.canonicalizeSoundcloudUrl('https://m.soundcloud.com/solomun/customer-is-king/?si=123&utm_source=clipboard'),
    'https://soundcloud.com/solomun/customer-is-king'
  );
});

test('explicitly rejects SoundCloud shortlinks with a helpful Dutch message', () => {
  const mod = loadSoundcloudModule();

  for (const shortUrl of [
    'https://on.soundcloud.com/AbCdEf123',
    'http://on.soundcloud.com/AbCdEf123',
    'https://snd.sc/AbCdEf',
    'https://www.snd.sc/AbCdEf',
    'https://on.soundcloud.com/',
  ]) {
    const res = mod.parseSoundcloudTrackUrl(shortUrl);
    assert.strictEqual(res.ok, false, `Shortlink must be rejected: ${shortUrl}`);
    assert.strictEqual(res.code, 'shortlink', `Expected shortlink code for ${shortUrl}`);
    assert.match(res.error || '', /shortlinks/i);
    assert.match(res.error || '', /soundcloud\.com/i);
    assert.strictEqual(mod.validateSoundcloudUrl(shortUrl), false);
  }
});

test('rejects private/secret-token links even when combined with tracking query params', () => {
  const mod = loadSoundcloudModule();

  const secretCases = [
    'https://soundcloud.com/solomun/unreleased-id/s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased-id/s-AbCd12345?si=123&utm_source=clipboard',
    'https://soundcloud.com/solomun/unreleased-id?secret_token=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased-id?si=abc&secret_token=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased-id?token=secret',
    'https://soundcloud.com/solomun/unreleased-id?access_token=xyz',
    'https://soundcloud.com/solomun/unreleased-id?s=s-AbCd123',
    'https://soundcloud.com/solomun/unreleased-id?in=solomun/sets/private/s-AbCd123',
  ];

  for (const url of secretCases) {
    const res = mod.parseSoundcloudTrackUrl(url);
    assert.strictEqual(res.ok, false, `Secret-token link must be rejected: ${url}`);
    assert.strictEqual(res.code, 'secret_token', `Expected secret_token code for ${url}`);
    assert.match(res.error || '', /secret token|privé/i);
  }
});

test('rejects playlists, artist profiles, reserved routes, and all unsafe links', () => {
  const mod = loadSoundcloudModule();

  const invalidCases = [
    '',
    '   ',
    'not a url',
    'http://soundcloud.com/solomun/customer-is-king',
    'javascript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'file:///etc/passwd',
    'ftp://soundcloud.com/solomun/customer-is-king',
    'https://user:pass@soundcloud.com/solomun/customer-is-king',
    'https://user@soundcloud.com/solomun/customer-is-king',
    'https://soundcloud.com:8443/solomun/customer-is-king',
    'https://soundcloud.com:443/solomun/customer-is-king',
    'https://soundcloud.com/solomun/customer-is-king#t=1:20',
    'https://soundcloud.com/solomun/customer-is-king\\evil',
    'https://soundcloud.com/solomun/customer-is-king\nhttps://evil.com',
    'https://soundcloud.com/%2e%2e/customer-is-king',
    'https://soundcloud.com/solomun/customer-is-king%2fextra',
    'https://api.soundcloud.com/tracks/12345',
    'https://w.soundcloud.com/player/?url=https://soundcloud.com/a/b',
    'https://soundcloud.com.evil.com/solomun/customer-is-king',
    'https://evil-soundcloud.com/solomun/customer-is-king',
    'https://youtube.com/watch?v=dQw4w9WgXcQ',
    'https://soundcloud.com/',
    'https://soundcloud.com/solomun',
    'https://soundcloud.com/solomun/sets/tulum-2026',
    'https://soundcloud.com/solomun/likes',
    'https://soundcloud.com/discover',
    'https://soundcloud.com/solomun/customer-is-king/recommended',
    'https://soundcloud.com/solomun/customer-is-king?redirect=https://evil.com',
  ];

  for (const url of invalidCases) {
    assert.strictEqual(mod.validateSoundcloudUrl(url), false, `Expected invalid: ${url}`);
    assert.throws(() => mod.canonicalizeSoundcloudUrl(url));
  }
});

test('submitSoundcloudJob sends stripped canonical URL, handles 202/401/404/timeout, and blocks unsafe URLs before fetch', async () => {
  let calledUrl = '';
  let calledBody = null;
  let fetchCalls = 0;

  const mod = loadSoundcloudModule(async (url, opts) => {
    fetchCalls++;
    calledUrl = url;
    calledBody = JSON.parse(opts.body);
    return new Response(
      JSON.stringify({
        job_id: 'sc-job-1',
        status: 'pending',
        url: calledBody.url,
        created_at: '2026-11-24T14:00:00.000Z',
      }),
      { status: 202, headers: { 'Content-Type': 'application/json' } }
    );
  });

  // Shortlink or secret token must fail before fetch is called
  await assert.rejects(() => mod.submitSoundcloudJob('https://on.soundcloud.com/AbCdEf'));
  await assert.rejects(() => mod.submitSoundcloudJob('https://soundcloud.com/a/b?secret_token=s-123'));
  assert.strictEqual(fetchCalls, 0, 'Unsafe or shortlink URLs must never trigger a network call');

  const job = await mod.submitSoundcloudJob(
    'https://m.soundcloud.com/solomun/customer-is-king?si=abc123&utm_source=clipboard&utm_medium=text&utm_campaign=social_sharing',
    { fmt: 'mp3' }
  );

  assert.strictEqual(fetchCalls, 1);
  assert.strictEqual(calledUrl, '/api/soundcloud/jobs');
  assert.strictEqual(calledBody.url, 'https://soundcloud.com/solomun/customer-is-king');
  assert.strictEqual(job.id, 'sc-job-1');
  assert.strictEqual(job.status, 'pending');
  assert.strictEqual(job.source, 'soundcloud');
  assert.strictEqual(job.url, 'https://soundcloud.com/solomun/customer-is-king');

  // 404 backend-not-deployed gives honest Dutch error
  const mod404 = loadSoundcloudModule(async () => new Response('{"detail":"Not Found"}', { status: 404 }));
  await assert.rejects(
    () => mod404.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    /nog niet door de server ondersteund/i
  );

  // 401 gives safe Dutch reauth error
  const mod401 = loadSoundcloudModule(async () => new Response('{"detail":"Unauthorized"}', { status: 401 }));
  await assert.rejects(
    () => mod401.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    /sessie verlopen/i
  );

  // Timeout gives uncertain status error
  const modTimeout = loadSoundcloudModule(async () => {
    const e = new Error('aborted');
    e.name = 'TimeoutError';
    throw e;
  });
  await assert.rejects(
    () => modTimeout.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    (err) => err.status === 'uncertain'
  );
});

test('listSoundcloudJobs returns empty array on 404, canonicalizes URLs, and propagates AbortSignal', async () => {
  const mod404 = loadSoundcloudModule(async () => new Response('{}', { status: 404 }));
  const empty = await mod404.listSoundcloudJobs();
  assert.strictEqual(Array.from(empty).length, 0);

  let seenSignal = null;
  const modList = loadSoundcloudModule(async (_url, opts) => {
    seenSignal = opts.signal;
    return new Response(
      JSON.stringify([
        {
          job_id: 'sc-2',
          url: 'https://www.soundcloud.com/solomun/customer-is-king?si=track123',
          status: 'running',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const ac = new AbortController();
  const jobs = await modList.listSoundcloudJobs(ac.signal);
  assert.strictEqual(seenSignal, ac.signal);
  assert.strictEqual(jobs.length, 1);
  assert.strictEqual(jobs[0].url, 'https://soundcloud.com/solomun/customer-is-king');
  assert.strictEqual(jobs[0].source, 'soundcloud');
});

test('authService includes /api/soundcloud/jobs in idempotent 401 retry alongside /api/youtube/jobs', () => {
  const authSrc = source('src/services/authService.ts');
  assert.ok(authSrc.includes("url === '/api/youtube/jobs'"), 'YouTube retry must remain intact');
  assert.ok(authSrc.includes("url === '/api/soundcloud/jobs'"), 'SoundCloud retry must be registered');
});

function createMemoryStorage() {
  const map = new Map();
  return {
    map,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    },
    clear() {
      map.clear();
    },
  };
}

function findNodes(node, pred, out = []) {
  if (!node || typeof node !== 'object') return out;
  if (Array.isArray(node)) {
    for (const item of node) findNodes(item, pred, out);
    return out;
  }
  if (pred(node)) out.push(node);
  const ch = node.props?.children;
  if (ch !== undefined && ch !== null) {
    findNodes(ch, pred, out);
  }
  return out;
}

function textContent(node) {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (!node || typeof node !== 'object') return '';
  if (Array.isArray(node)) return node.map(textContent).join('');
  return textContent(node.props?.children);
}

function mountPanel({
  authenticatedFetch,
  accountScope = 'https://fixture.example::user-a',
  sessionStorage = createMemoryStorage(),
  localStorage = createMemoryStorage(),
  onInvalidateDiscovery = () => {},
} = {}) {
  const ytMod = loadTs('src/services/youtubeDownloads.ts', {
    './authService': { authenticatedFetch },
  });
  const scMod = loadTs('src/services/soundcloudDownloads.ts', {
    './authService': { authenticatedFetch },
    './youtubeDownloads': ytMod,
  });

  const hooks = [];
  let hookIdx = 0;
  const pendingEffects = [];
  const effectCleanups = [];
  let currentTree = null;

  function depsChanged(prev, next) {
    if (!prev || !next || prev.length !== next.length) return true;
    for (let i = 0; i < next.length; i += 1) {
      if (!Object.is(prev[i], next[i])) return true;
    }
    return false;
  }

  const ReactMock = {
    useState(initial) {
      const idx = hookIdx++;
      if (!(idx in hooks)) {
        hooks[idx] = typeof initial === 'function' ? initial() : initial;
      }
      const setState = (updater) => {
        const nextVal = typeof updater === 'function' ? updater(hooks[idx]) : updater;
        hooks[idx] = nextVal;
      };
      return [hooks[idx], setState];
    },
    useRef(initial) {
      const idx = hookIdx++;
      if (!(idx in hooks)) {
        hooks[idx] = { current: initial };
      }
      return hooks[idx];
    },
    useCallback(fn, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { fn, deps };
      }
      return hooks[idx].fn;
    },
    useMemo(fn, deps) {
      const idx = hookIdx++;
      if (!(idx in hooks) || depsChanged(hooks[idx].deps, deps)) {
        hooks[idx] = { val: fn(), deps };
      }
      return hooks[idx].val;
    },
    useEffect(fn, deps) {
      const idx = hookIdx++;
      const prev = hooks[idx];
      if (!prev || depsChanged(prev.deps, deps)) {
        hooks[idx] = { deps };
        pendingEffects.push({ idx, fn });
      }
    },
  };

  const jsxRuntime = {
    Fragment: Symbol('Fragment'),
    jsx: (type, props, key) => ({ type, props, key }),
    jsxs: (type, props, key) => ({ type, props, key }),
  };

  const iconStub = new Proxy(
    {},
    {
      get(_t, prop) {
        return function IconStub(props) {
          return { type: `icon:${String(prop)}`, props };
        };
      },
    }
  );

  const authState = {
    accountScope,
    logout: () => {},
  };
  const useAuthStore = (selector) => selector(authState);
  useAuthStore.getState = () => authState;

  const timerQueue = [];
  let nextTimerId = 1;
  const windowMock = {
    sessionStorage,
    localStorage,
    setTimeout: (fn, ms) => {
      const id = nextTimerId++;
      timerQueue.push({ id, fn, ms, cleared: false });
      return id;
    },
    clearTimeout: (id) => {
      const item = timerQueue.find((t) => t.id === id);
      if (item) item.cleared = true;
    },
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const documentMock = {
    hidden: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  const navigatorMock = {
    onLine: true,
    clipboard: { readText: async () => '' },
  };

  const panelMod = loadTs(
    'src/components/YouTubeDownloadPanel.tsx',
    {
      react: { default: ReactMock, ...ReactMock },
      'react/jsx-runtime': jsxRuntime,
      'lucide-react': iconStub,
      '../services/youtubeDownloads': ytMod,
      '../services/soundcloudDownloads': scMod,
      '../services/discoveryApi': {
        invalidateDiscoveryCache: async () => {
          onInvalidateDiscovery();
        },
      },
      '../stores/useAuthStore': { useAuthStore },
    },
    {
      window: windowMock,
      document: documentMock,
      navigator: navigatorMock,
    }
  );

  const { YouTubeDownloadPanel } = panelMod;

  function renderOnly() {
    hookIdx = 0;
    currentTree = YouTubeDownloadPanel();
    while (pendingEffects.length > 0) {
      const { idx, fn } = pendingEffects.shift();
      if (typeof effectCleanups[idx] === 'function') {
        effectCleanups[idx]();
      }
      effectCleanups[idx] = fn();
    }
    return currentTree;
  }

  async function flush(rounds = 6) {
    for (let i = 0; i < rounds; i += 1) {
      await new Promise((r) => setTimeout(r, 0));
      renderOnly();
    }
  }

  function unmount() {
    for (let i = 0; i < effectCleanups.length; i += 1) {
      if (typeof effectCleanups[i] === 'function') {
        effectCleanups[i]();
      }
    }
  }

  renderOnly();

  return {
    get tree() {
      return currentTree;
    },
    renderOnly,
    flush,
    unmount,
    sessionStorage,
    localStorage,
    setAccountScope(nextScope) {
      authState.accountScope = nextScope;
      renderOnly();
    },
    async runNextTimer() {
      const next = timerQueue.find((t) => !t.cleared);
      if (!next) return false;
      next.cleared = true;
      await next.fn();
      await flush();
      return true;
    },
    buttonByText(label) {
      const matches = findNodes(
        currentTree,
        (n) => n.type === 'button' && textContent(n).includes(label)
      );
      assert.ok(matches.length >= 1, `Expected button containing "${label}"`);
      return matches[0];
    },
    inputById(id) {
      const matches = findNodes(currentTree, (n) => n.type === 'input' && n.props?.id === id);
      assert.strictEqual(matches.length, 1, `Expected input#${id}`);
      return matches[0];
    },
    alerts() {
      return findNodes(currentTree, (n) => n.props?.role === 'alert').map(textContent);
    },
    form() {
      const matches = findNodes(currentTree, (n) => n.type === 'form');
      assert.strictEqual(matches.length, 1, 'Expected form');
      return matches[0];
    },
  };
}

test('regression (non-track routes): rejects SoundCloud collection, chart, profile, and malformed routes', () => {
  const mod = loadSoundcloudModule();

  const nonTrackRoutes = [
    'https://soundcloud.com/tracks/123456',
    'https://soundcloud.com/playlists/123456',
    'https://soundcloud.com/sets/123456',
    'https://soundcloud.com/albums/123456',
    'https://soundcloud.com/users/123456',
    'https://soundcloud.com/genres/techno',
    'https://soundcloud.com/genre/house',
    'https://soundcloud.com/explore/electronic',
    'https://soundcloud.com/player/123456',
    'https://soundcloud.com/embed/123456',
    'https://soundcloud.com/feed/following',
    'https://soundcloud.com/library/likes',
    'https://soundcloud.com/go/plus',
    'https://soundcloud.com/solomun/playlists',
    'https://soundcloud.com/solomun/stations',
    'https://soundcloud.com/solomun/favorites',
    'https://soundcloud.com/solomun/tags',
    'https://soundcloud.com/solomun/embed',
    'https://soundcloud.com/solomun//customer-is-king',
  ];

  for (const url of nonTrackRoutes) {
    const res = mod.parseSoundcloudTrackUrl(url);
    assert.strictEqual(res.ok, false, `Non-track route must be rejected: ${url}`);
    assert.strictEqual(res.code, 'unsupported_path', `Expected unsupported_path for ${url}`);
    assert.strictEqual(mod.validateSoundcloudUrl(url), false);
  }
});

test('regression (server URL unsafe display): normalizeSoundcloudJob and panel reject unsafe/private server URLs', async () => {
  const maliciousJobs = [
    { job_id: 'sc-xss', url: 'javascript:alert(1)', status: 'completed' },
    { job_id: 'sc-evil', url: 'https://evil.com/phish', status: 'running' },
    { job_id: 'sc-secret-path', url: 'https://soundcloud.com/solomun/unreleased/s-Secret999?si=1', status: 'pending' },
    { job_id: 'sc-secret-query', url: 'https://soundcloud.com/solomun/unreleased?secret_token=s-999', status: 'pending' },
    { job_id: 'sc-playlist', url: 'https://soundcloud.com/solomun/sets/tulum-2026', status: 'pending' },
    { job_id: 'sc-valid', url: 'https://m.soundcloud.com/solomun/customer-is-king?si=track123', status: 'completed' },
  ];

  const scMod = loadSoundcloudModule(async () =>
    new Response(JSON.stringify(maliciousJobs), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  );

  const normalized = await scMod.listSoundcloudJobs();
  assert.strictEqual(normalized.length, 6);
  for (const job of normalized.slice(0, 5)) {
    assert.strictEqual(job.url, '', `Unsafe/private server URL must never survive normalization: ${job.id} -> ${job.url}`);
  }
  assert.strictEqual(normalized[5].url, 'https://soundcloud.com/solomun/customer-is-king');

  const panel = mountPanel({
    authenticatedFetch: async (url) => {
      if (url === '/api/youtube/jobs') {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/soundcloud/jobs') {
        return new Response(JSON.stringify(maliciousJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  const renderedText = textContent(panel.tree);
  assert.ok(!renderedText.includes('javascript:alert'), 'Unsafe javascript: URL must never be displayed');
  assert.ok(!renderedText.includes('evil.com'), 'Foreign host URL must never be displayed');
  assert.ok(!renderedText.includes('s-Secret999'), 'Private secret path URL must never be displayed');
  assert.ok(!renderedText.includes('secret_token'), 'Private secret query URL must never be displayed');
  assert.ok(!renderedText.includes('/sets/tulum-2026'), 'Non-track set URL must never be displayed');
  assert.ok(
    renderedText.includes('https://soundcloud.com/solomun/customer-is-king'),
    'Canonical valid public SoundCloud URL must still be displayed'
  );
  panel.unmount();
});

test('regression (privacy): raw private SoundCloud URLs are never persisted to storage and stale stored secrets are purged', async () => {
  const sessionStorage = createMemoryStorage();
  const localStorage = createMemoryStorage();
  const scope = 'https://fixture.example::privacy-user';
  const scKey = `bm_sc_draft_${scope}`;
  const ytKey = `bm_yt_draft_${scope}`;

  // Pre-seed stale private SoundCloud drafts to ensure mount purges them
  sessionStorage.setItem(scKey, 'https://soundcloud.com/solomun/unreleased/s-StaleSecret1');
  localStorage.setItem(scKey, 'https://soundcloud.com/solomun/unreleased?secret_token=s-StaleSecret2');

  const panel = mountPanel({
    accountScope: scope,
    sessionStorage,
    localStorage,
    authenticatedFetch: async () => new Response('[]', { status: 200 }),
  });

  assert.strictEqual(sessionStorage.getItem(scKey), null, 'Stale private draft must be purged from sessionStorage');
  assert.strictEqual(localStorage.getItem(scKey), null, 'Stale private draft must be purged from localStorage');

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  assert.strictEqual(panel.inputById('sc-download-url').props.value, '', 'Purged stale private draft must not populate input');

  // Typing or pasting private SoundCloud URLs must never persist to storage
  const privateUrls = [
    'https://soundcloud.com/solomun/unreleased/s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?secret_token=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?token=xyz&si=123',
    'https://soundcloud.com/solomun/unreleased?in=solomun/sets/private/s-AbCd123',
    'http://soundcloud.com/solomun/unreleased/s-AbCd12345#t=10',
    'https://user:pass@soundcloud.com/solomun/customer-is-king',
  ];

  for (const privUrl of privateUrls) {
    panel.inputById('sc-download-url').props.onChange({ target: { value: privUrl } });
    panel.renderOnly();
    assert.strictEqual(sessionStorage.getItem(scKey), null, `Private URL must not persist in sessionStorage: ${privUrl}`);
    assert.strictEqual(localStorage.getItem(scKey), null, `Private URL must not persist in localStorage: ${privUrl}`);
  }

  // Also ensure pasting a private SoundCloud URL while on YouTube tab does not persist under yt draft key
  panel.buttonByText('YouTube').props.onClick();
  await panel.flush();
  panel.inputById('yt-download-url').props.onChange({
    target: { value: 'https://soundcloud.com/solomun/unreleased/s-AbCd12345' },
  });
  panel.renderOnly();
  assert.strictEqual(sessionStorage.getItem(ytKey), null, 'Private SoundCloud URL must not persist in YouTube draft storage');

  // Public SoundCloud URL with tracking params persists only its canonical public URL (no tracking params)
  panel.buttonByText('SoundCloud').props.onClick();
  await panel.flush();
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://m.soundcloud.com/solomun/customer-is-king?si=abc123&utm_source=clipboard' },
  });
  panel.renderOnly();
  assert.strictEqual(
    sessionStorage.getItem(scKey),
    'https://soundcloud.com/solomun/customer-is-king',
    'Public SoundCloud draft should persist only canonical URL without tracking params'
  );

  // Public YouTube draft continues to persist normally
  panel.buttonByText('YouTube').props.onClick();
  await panel.flush();
  panel.inputById('yt-download-url').props.onChange({
    target: { value: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' },
  });
  panel.renderOnly();
  assert.strictEqual(
    sessionStorage.getItem(ytKey),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );
  panel.unmount();
});

test('regression (provider failure isolation & YouTube unchanged): SoundCloud 500/network failure does not disturb YouTube list, polling, or submit', async () => {
  const ytServerJobs = [
    {
      job_id: 'yt-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  const submittedYtBodies = [];

  const panel = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytServerJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/youtube/jobs' && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        submittedYtBodies.push(body);
        const created = {
          job_id: 'yt-2',
          url: body.url,
          status: 'pending',
          created_at: '2026-11-24T12:05:00.000Z',
        };
        ytServerJobs.push(created);
        return new Response(JSON.stringify(created), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs') {
        return new Response(JSON.stringify({ detail: 'SoundCloud upstream down' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  // Open YouTube panel while SoundCloud endpoint returns 500
  panel.buttonByText('YouTube-set toevoegen').props.onClick();
  await panel.flush();

  let renderedText = textContent(panel.tree);
  assert.ok(
    renderedText.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'YouTube job must still render when SoundCloud list fails with 500'
  );
  assert.ok(renderedText.includes('Bezig'), 'YouTube job status must render cleanly');
  assert.deepEqual(
    panel.alerts(),
    [],
    'SoundCloud fetch error must not show a disturbing alert on the YouTube tab'
  );

  // Polling must still update YouTube job from running -> completed despite SoundCloud 500
  ytServerJobs[0].status = 'completed';
  const ranPoll = await panel.runNextTimer();
  assert.strictEqual(ranPoll, true, 'Polling timer must remain scheduled for active YouTube job');
  renderedText = textContent(panel.tree);
  assert.ok(renderedText.includes('Voltooid'), 'YouTube job must transition to Voltooid via polling despite SoundCloud 500');

  // Submitting a YouTube job remains completely unchanged
  panel.inputById('yt-download-url').props.onChange({
    target: { value: 'https://www.youtube.com/watch?v=hTBlDqsvwi8' },
  });
  panel.renderOnly();
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();

  assert.strictEqual(submittedYtBodies.length, 1);
  assert.strictEqual(submittedYtBodies[0].url, 'https://www.youtube.com/watch?v=hTBlDqsvwi8');
  renderedText = textContent(panel.tree);
  assert.ok(renderedText.includes('In wachtrij'), 'New YouTube job must appear as In wachtrij');

  // Switching to SoundCloud tab surfaces the SoundCloud fetch error while preserving YouTube jobs
  panel.buttonByText('SoundCloud').props.onClick();
  await panel.flush();
  renderedText = textContent(panel.tree);
  assert.ok(
    renderedText.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'YouTube jobs must remain visible even when SoundCloud tab reports SoundCloud fetch failure'
  );
  assert.ok(
    panel.alerts().some((msg) => /soundcloud/i.test(msg)),
    'SoundCloud tab should surface the SoundCloud fetch failure notice'
  );

  panel.unmount();
});

test('regression (hung SoundCloud never blocks YouTube updates & polling; account/abort-safe)', async () => {
  const ytServerJobs = [
    {
      job_id: 'yt-hung-sc-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  const scSignals = [];

  const panel = mountPanel({
    accountScope: 'https://fixture.example::account-a',
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytServerJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        scSignals.push(opts.signal);
        // Never resolves: simulates hung SoundCloud upstream/request
        return new Promise(() => {});
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('YouTube-set toevoegen').props.onClick();
  await panel.flush();

  let renderedText = textContent(panel.tree);
  assert.ok(
    renderedText.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'Timely YouTube jobs must render immediately even while SoundCloud request hangs forever'
  );
  assert.ok(renderedText.includes('Bezig'), 'Initial YouTube running status must render');
  assert.deepEqual(panel.alerts(), [], 'Hung SoundCloud must not produce an error alert on YouTube tab');
  assert.strictEqual(
    panel.buttonByText('Status vernieuwen').props.disabled,
    false,
    'Refresh button must not stay disabled on YouTube tab when SoundCloud hangs'
  );

  // Poll 1: YouTube still running -> polling remains scheduled despite hung SoundCloud
  const ranPoll1 = await panel.runNextTimer();
  assert.strictEqual(ranPoll1, true, 'First poll timer must fire even while initial SoundCloud request never resolved');

  // Poll 2: YouTube transitions running -> completed while SoundCloud still never resolves
  ytServerJobs[0].status = 'completed';
  const ranPoll2 = await panel.runNextTimer();
  assert.strictEqual(ranPoll2, true, 'Second poll timer must remain scheduled despite hung SoundCloud');
  renderedText = textContent(panel.tree);
  assert.ok(
    renderedText.includes('Voltooid'),
    'YouTube job must transition to Voltooid via polling even when SoundCloud never resolves'
  );

  panel.unmount();
  assert.ok(scSignals.length >= 1, 'Expected SoundCloud fetch attempts');
  assert.ok(
    scSignals.every((sig) => sig && sig.aborted === true),
    'All pending SoundCloud requests must be aborted on unmount'
  );
});

test('regression (account/abort-safe): late deferred SoundCloud response after account switch or abort never leaks into new account', async () => {
  const scDeferreds = [];
  let currentServerYtJobs = [
    {
      job_id: 'yt-acc-a',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  let scCalls = 0;

  const panel = mountPanel({
    accountScope: 'https://fixture.example::account-a',
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs') {
        return new Response(JSON.stringify(currentServerYtJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs') {
        scCalls += 1;
        if (scCalls === 1) {
          let resolveFn;
          const promise = new Promise((resolve) => {
            resolveFn = resolve;
          });
          scDeferreds.push({ signal: opts.signal, resolve: resolveFn });
          return promise;
        }
        return new Response(
          JSON.stringify([
            {
              job_id: 'sc-acc-b',
              url: 'https://soundcloud.com/solomun/track-b',
              status: 'completed',
              created_at: '2026-11-24T12:01:00.000Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('YouTube-set toevoegen').props.onClick();
  await panel.flush();

  assert.ok(textContent(panel.tree).includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'));
  assert.strictEqual(scDeferreds.length, 1);
  assert.strictEqual(scDeferreds[0].signal.aborted, false);

  // Switch account to B while Account A's SoundCloud request is still pending
  currentServerYtJobs = [];
  panel.setAccountScope('https://fixture.example::account-b');
  await panel.flush();

  assert.strictEqual(
    scDeferreds[0].signal.aborted,
    true,
    'Account switch must abort in-flight SoundCloud request from Account A'
  );

  // Simulate buggy/uncooperative transport ignoring AbortSignal and resolving late with Account A data
  scDeferreds[0].resolve(
    new Response(
      JSON.stringify([
        {
          job_id: 'sc-leaked-a',
          url: 'https://soundcloud.com/solomun/leaked-account-a',
          status: 'completed',
          created_at: '2026-11-24T12:02:00.000Z',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  );
  await panel.flush();

  const renderedB = textContent(panel.tree);
  assert.ok(
    !renderedB.includes('leaked-account-a'),
    'Late SoundCloud response from Account A must never appear in Account B state'
  );
  assert.ok(
    renderedB.includes('https://soundcloud.com/solomun/track-b'),
    'Account B SoundCloud jobs must remain intact'
  );
  panel.unmount();
});

test('regression (privacy): encoded secret paths and encoded secret query names/values are detected, rejected, redacted, and never persisted', async () => {
  const mod = loadSoundcloudModule();
  const sessionStorage = createMemoryStorage();
  const localStorage = createMemoryStorage();
  const scope = 'https://fixture.example::encoded-privacy';
  const scKey = `bm_sc_draft_${scope}`;
  const ytKey = `bm_yt_draft_${scope}`;

  const encodedSecretUrls = [
    'https://soundcloud.com/solomun/unreleased/%73-AbCd12345',
    'https://soundcloud.com/solomun/unreleased/s%2dAbCd12345',
    'https://soundcloud.com/solomun/unreleased%2fs-AbCd12345',
    'https://soundcloud.com/solomun/unreleased/%2573-AbCd12345',
    'https://soundcloud.com/solomun/unreleased%252fs-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?%73ecret_token=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?%2573ecret_token=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?secret%5Ftoken=abc',
    'https://soundcloud.com/solomun/unreleased?%2573=s-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?s%3Ds-AbCd12345',
    'https://soundcloud.com/solomun/unreleased?%73%3Dabc',
    'https://soundcloud.com/solomun/unreleased?si=1%26secret_token=abc',
    'https://soundcloud.com/solomun/unreleased?in=solomun%252fsets%252f%73-AbCd123',
    'https://soundcloud.com/solomun/unreleased#%73ecret_token=abc',
    'https://soundcloud.com/solomun/unreleased#/%73-AbCd12345',
    'soundcloud.com/solomun/unreleased/%73-AbCd12345',
    'soundcloud.com/solomun/unreleased?%73ecret_token=abc',
  ];

  for (const url of encodedSecretUrls) {
    const parsed = mod.parseSoundcloudTrackUrl(url);
    assert.strictEqual(parsed.ok, false, `Encoded secret URL must be rejected: ${url}`);
    if (url.startsWith('https://') && !url.includes('#')) {
      assert.strictEqual(parsed.code, 'secret_token', `Expected secret_token code for ${url}, got ${parsed.code}`);
    }
    assert.strictEqual(mod.hasPrivateSoundcloudSecret(url), true, `hasPrivateSoundcloudSecret must detect: ${url}`);
    assert.strictEqual(mod.sanitizeSoundcloudDraft(url), null, `sanitizeSoundcloudDraft must return null for: ${url}`);
  }

  const normalized = mod.normalizeSoundcloudJob({
    job_id: 'sc-enc-1',
    url: 'https://soundcloud.com/solomun/unreleased/%73-SecretPath1',
    status: 'failed',
    error: 'Failed fetching https://soundcloud.com/solomun/unreleased/%73-SecretPath1?%73ecret_token=tok999',
  });
  assert.strictEqual(normalized.url, '');
  assert.ok(!normalized.error.includes('SecretPath1'), 'Encoded secret path token must be redacted from job error');
  assert.ok(!normalized.error.includes('tok999'), 'Encoded secret query value must be redacted from job error');

  const panel = mountPanel({
    accountScope: scope,
    sessionStorage,
    localStorage,
    authenticatedFetch: async () => new Response('[]', { status: 200 }),
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  for (const url of encodedSecretUrls) {
    panel.inputById('sc-download-url').props.onChange({ target: { value: url } });
    panel.renderOnly();
    assert.strictEqual(sessionStorage.getItem(scKey), null, `Encoded secret must not persist in sessionStorage: ${url}`);
    assert.strictEqual(localStorage.getItem(scKey), null, `Encoded secret must not persist in localStorage: ${url}`);
  }

  panel.buttonByText('YouTube').props.onClick();
  await panel.flush();
  for (const url of encodedSecretUrls) {
    panel.inputById('yt-download-url').props.onChange({ target: { value: url } });
    panel.renderOnly();
    assert.strictEqual(sessionStorage.getItem(ytKey), null, `Encoded secret must not persist in yt sessionStorage: ${url}`);
    assert.strictEqual(localStorage.getItem(ytKey), null, `Encoded secret must not persist in yt localStorage: ${url}`);
  }

  panel.unmount();
});

test('regression (privacy): stale secret in localStorage is purged even when sessionStorage holds a non-secret draft', async () => {
  const sessionStorage = createMemoryStorage();
  const localStorage = createMemoryStorage();
  const scope = 'https://fixture.example::mixed-storage-privacy';
  const scKey = `bm_sc_draft_${scope}`;
  const ytKey = `bm_yt_draft_${scope}`;

  // sessionStorage has valid non-secret drafts, while localStorage still holds stale secrets
  sessionStorage.setItem(scKey, 'https://soundcloud.com/solomun/customer-is-king');
  localStorage.setItem(scKey, 'https://soundcloud.com/solomun/unreleased/s-StaleLocalSecret');
  sessionStorage.setItem(ytKey, 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  localStorage.setItem(ytKey, 'https://soundcloud.com/solomun/unreleased?%73ecret_token=StaleYtLocalSecret');

  const panel = mountPanel({
    accountScope: scope,
    sessionStorage,
    localStorage,
    authenticatedFetch: async () => new Response('[]', { status: 200 }),
  });

  assert.strictEqual(
    localStorage.getItem(scKey),
    null,
    'Stale secret in localStorage scKey must be purged even when sessionStorage has a non-secret'
  );
  assert.strictEqual(
    localStorage.getItem(ytKey),
    null,
    'Stale secret in localStorage ytKey must be purged even when sessionStorage has a non-secret'
  );
  assert.strictEqual(
    sessionStorage.getItem(scKey),
    'https://soundcloud.com/solomun/customer-is-king',
    'Valid non-secret SoundCloud draft in sessionStorage must be preserved'
  );
  assert.strictEqual(
    sessionStorage.getItem(ytKey),
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
    'Valid non-secret YouTube draft in sessionStorage must be preserved'
  );

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();
  assert.strictEqual(
    panel.inputById('sc-download-url').props.value,
    'https://soundcloud.com/solomun/customer-is-king'
  );

  panel.buttonByText('YouTube').props.onClick();
  await panel.flush();
  assert.strictEqual(
    panel.inputById('yt-download-url').props.value,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ'
  );

  panel.unmount();
});

test('regression (review - persisted drafts leak authorization/signature and opaque SoundCloud shortlinks)', async () => {
  const mod = loadSoundcloudModule();
  const sessionStorage = createMemoryStorage();
  const localStorage = createMemoryStorage();
  const scope = 'https://fixture.example::review-draft-leak';
  const scKey = `bm_sc_draft_${scope}`;
  const ytKey = `bm_yt_draft_${scope}`;

  // Pre-seed stale opaque shortlinks and authorization/signature drafts in both storages
  sessionStorage.setItem(scKey, 'https://on.soundcloud.com/StaleShort1');
  localStorage.setItem(
    scKey,
    'https://soundcloud.com/solomun/track?authorization=Bearer%20stale123&signature=stalesig'
  );
  sessionStorage.setItem(ytKey, 'https://snd.sc/StaleShort2');
  localStorage.setItem(
    ytKey,
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&signature=ytstalesig&authorization=ytstaleauth'
  );

  const panel = mountPanel({
    accountScope: scope,
    sessionStorage,
    localStorage,
    authenticatedFetch: async () => new Response('[]', { status: 200 }),
  });

  assert.strictEqual(sessionStorage.getItem(scKey), null, 'Stale shortlink in sc sessionStorage must be purged');
  assert.strictEqual(localStorage.getItem(scKey), null, 'Stale auth/sig draft in sc localStorage must be purged');
  assert.strictEqual(sessionStorage.getItem(ytKey), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ', 'Safe canonical local draft replaces stale session shortlink');
  assert.strictEqual(localStorage.getItem(ytKey), null, 'Stale auth/sig draft in yt localStorage must be purged');

  const leakyDrafts = [
    'https://on.soundcloud.com/AbCdEf123',
    'http://on.soundcloud.com/AbCdEf123',
    'on.soundcloud.com/AbCdEf123',
    'https://snd.sc/AbCdEf',
    'https://www.snd.sc/AbCdEf',
    'snd.sc/AbCdEf',
    'https://soundcloud.com/solomun/track?authorization=BearerSecret123',
    'https://soundcloud.com/solomun/track?signature=SigSecret123',
    'https://soundcloud.com/solomun/track?%61uthorization=EncodedAuth',
    'https://soundcloud.com/solomun/track?%73ignature=EncodedSig',
    'https://soundcloud.com/solomun/track?X-Amz-Signature=aws123&X-Amz-Credential=cred',
    'https://cf-media.sndcdn.com/track.mp3?Policy=pol&Signature=cfSig&Key-Pair-Id=kpid',
    'https://www.youtube.com/watch?v=dQw4w9WgXcQ&signature=ytSig&authorization=ytAuth',
    'Authorization: Bearer my-secret-jwt-token',
  ];

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  for (const draft of leakyDrafts) {
    assert.strictEqual(
      mod.sanitizeSoundcloudDraft(draft),
      null,
      `sanitizeSoundcloudDraft must reject leaky draft: ${draft}`
    );
    panel.inputById('sc-download-url').props.onChange({ target: { value: draft } });
    panel.renderOnly();
    assert.strictEqual(sessionStorage.getItem(scKey), null, `Leaky draft must not persist in sc sessionStorage: ${draft}`);
    assert.strictEqual(localStorage.getItem(scKey), null, `Leaky draft must not persist in sc localStorage: ${draft}`);
  }

  // Also ensure none of those leak when pasted into the YouTube tab
  panel.buttonByText('YouTube').props.onClick();
  await panel.flush();
  for (const draft of leakyDrafts) {
    panel.inputById('yt-download-url').props.onChange({ target: { value: draft } });
    panel.renderOnly();
    const expected = draft.startsWith('https://www.youtube.com/watch?v=') ? 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' : null;
    assert.strictEqual(sessionStorage.getItem(ytKey), expected, `Only canonical YouTube draft may persist: ${draft}`);
    assert.strictEqual(localStorage.getItem(ytKey), null, `Leaky draft must not persist in yt localStorage: ${draft}`);
  }

  // Positive control: public SoundCloud track whose slug is "signature" still persists canonically
  panel.buttonByText('SoundCloud').props.onClick();
  await panel.flush();
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://soundcloud.com/solomun/signature?si=track123' },
  });
  panel.renderOnly();
  assert.strictEqual(
    sessionStorage.getItem(scKey),
    'https://soundcloud.com/solomun/signature',
    'Public track named "signature" must still persist canonically'
  );

  panel.unmount();
});

test('regression (allowlisted backend errors - arbitrary bare-domain/encoded/raw errors map to fixed allowlisted messages)', () => {
  const mod = loadSoundcloudModule();
  assert.strictEqual(
    mod.redactSoundcloudSecrets,
    undefined,
    'Regex-based redaction promise redactSoundcloudSecrets must be removed'
  );

  const arbitraryErrors = [
    'Failed fetching soundcloud.com/solomun/unreleased/s-BareSecret1',
    'Failed fetching www.soundcloud.com/solomun/unreleased/s-BareSecret2?si=1',
    'Failed fetching m.soundcloud.com/solomun/unreleased/%73-BareSecret3?%73ecret_token=BareTok3',
    'Failed fetching soundcloud.com/solomun/unreleased?secret_token=BareTok4&authorization=BareAuth4&signature=BareSig4',
    'Failed fetching snd.sc/AbCd?token=BareTok5',
    'Failed fetching soundcloud.com/solomun/unreleased#secret_token=BareHash6',
    'Failed fetching user:secretpass@soundcloud.com/solomun/unreleased',
    'Error on (soundcloud.com/solomun/unreleased/s-BarePunct7).',
    'Failed fetching https%3A%2F%2Fon.soundcloud.com%2FEncodedLeak1',
    'Failed fetching https%253A%252F%252Fon.soundcloud.com%252FDoubleEncodedLeak2',
    'Authorization: Bearer abc',
    'Public soundcloud.com/solomun/customer-is-king failed upstream',
  ];

  arbitraryErrors.forEach((input, idx) => {
    const normalized = mod.normalizeSoundcloudJob({
      job_id: `sc-allowlist-${idx}`,
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error: input,
      message: `raw-msg-${idx}: ${input}`,
      detail: `raw-detail-${idx}: Bearer x`,
    });
    assert.strictEqual(normalized.errorCode, 'download_failed');
    assert.strictEqual(
      normalized.error,
      mod.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed,
      `Arbitrary backend error must map to fixed allowlisted message: got "${normalized.error}"`
    );
    assert.strictEqual('message' in normalized, false, 'Raw message field must not be retained');
    assert.strictEqual('detail' in normalized, false, 'Raw detail field must not be retained');
    assert.ok(!JSON.stringify(normalized).includes('raw-msg-'), 'No raw message may survive');
    assert.ok(!JSON.stringify(normalized).includes('[redacted'), 'No regex redaction placeholder');
  });
});

test('regression (review - YouTube refresh clears SoundCloud errors)', async () => {
  const ytServerJobs = [
    {
      job_id: 'yt-refresh-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  let returnSc401OnPost = false;

  const panel = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytServerJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response('[]', {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
        if (returnSc401OnPost) {
          return new Response(JSON.stringify({ detail: 'Unauthorized' }), { status: 401 });
        }
        return new Response(JSON.stringify({ detail: 'Not Found' }), { status: 404 });
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  // Trigger a SoundCloud validation error on the SoundCloud tab
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://on.soundcloud.com/AbCdEf123' },
  });
  panel.renderOnly();
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();

  assert.ok(
    panel.alerts().some((msg) => /shortlinks/i.test(msg)),
    'SoundCloud shortlink error must be visible before YouTube refresh'
  );

  // Background YouTube poll succeeds while user is on SoundCloud tab -> must NOT clear SoundCloud error
  await panel.runNextTimer();
  assert.ok(
    panel.alerts().some((msg) => /shortlinks/i.test(msg)),
    'YouTube polling refresh must NOT clear SoundCloud validation error'
  );

  // Trigger a SoundCloud 401 submit error (with auth error action)
  returnSc401OnPost = true;
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://soundcloud.com/solomun/customer-is-king' },
  });
  panel.renderOnly();
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();

  assert.ok(
    panel.alerts().some((msg) => /sessie verlopen/i.test(msg)),
    'SoundCloud 401 error must be visible before YouTube poll'
  );

  // Another YouTube poll succeeds -> must NOT clear SoundCloud 401 error or auth button
  await panel.runNextTimer();
  assert.ok(
    panel.alerts().some((msg) => /sessie verlopen/i.test(msg)),
    'YouTube polling refresh must NOT clear SoundCloud 401 error'
  );
  assert.ok(
    panel.buttonByText('Opnieuw inloggen'),
    'YouTube polling refresh must NOT clear SoundCloud auth recovery action'
  );

  panel.unmount();
});

test('regression (review - polling abort starvation)', async () => {
  const ytServerJobs = [
    {
      job_id: 'yt-fast-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  let scCalls = 0;
  const scPollRequests = [];

  const panel = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytServerJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        scCalls += 1;
        // Initial open fetch resolves immediately with a pending SoundCloud job
        if (scCalls === 1) {
          return new Response(
            JSON.stringify([
              {
                job_id: 'sc-slow-1',
                url: 'https://soundcloud.com/solomun/customer-is-king',
                status: 'pending',
                created_at: '2026-11-24T12:01:00.000Z',
              },
            ]),
            { status: 200, headers: { 'Content-Type': 'application/json' } }
          );
        }
        // Poll 1 SoundCloud request is slow (takes longer than 5s YouTube poll interval)
        if (scCalls === 2) {
          let resolveFn;
          const p = new Promise((resolve) => {
            resolveFn = resolve;
          });
          scPollRequests.push({ signal: opts.signal, resolve: resolveFn });
          return p;
        }
        // Subsequent SoundCloud requests resolve immediately with completed
        return new Response(
          JSON.stringify([
            {
              job_id: 'sc-slow-1',
              url: 'https://soundcloud.com/solomun/customer-is-king',
              status: 'completed',
              created_at: '2026-11-24T12:01:00.000Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();
  assert.ok(textContent(panel.tree).includes('In wachtrij'));

  // Poll 1 fires: YouTube resolves quickly and schedules Poll 2 while SoundCloud Poll 1 is still in-flight
  const ranPoll1 = await panel.runNextTimer();
  assert.strictEqual(ranPoll1, true);
  assert.strictEqual(scPollRequests.length, 1);
  assert.strictEqual(scPollRequests[0].signal.aborted, false);

  // Poll 2 fires before slow SoundCloud Poll 1 finished: must NOT abort the in-flight SoundCloud poll
  const ranPoll2 = await panel.runNextTimer();
  assert.strictEqual(ranPoll2, true);
  assert.strictEqual(
    scPollRequests[0].signal.aborted,
    false,
    'Fast YouTube poll timer must NOT abort slow in-flight SoundCloud poll (abort starvation)'
  );

  // Slow SoundCloud Poll 1 finally resolves with completed -> UI must receive the update
  scPollRequests[0].resolve(
    new Response(
      JSON.stringify([
        {
          job_id: 'sc-slow-1',
          url: 'https://soundcloud.com/solomun/customer-is-king',
          status: 'completed',
          created_at: '2026-11-24T12:01:00.000Z',
        },
      ]),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    )
  );
  await panel.flush();

  assert.ok(
    textContent(panel.tree).includes('Voltooid'),
    'Slow SoundCloud poll update must land instead of being starved'
  );

  // Also ensure manual "Status vernieuwen" clears pending poll timer so next timer cannot abort manual refresh
  let manualYtResolve;
  const manualPanel = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        if (opts.signal && manualYtResolve === undefined) {
          // first call resolves fast
          manualYtResolve = null;
          return new Response(JSON.stringify(ytServerJobs), { status: 200 });
        }
        return new Promise((resolve) => {
          manualYtResolve = { signal: opts.signal, resolve };
        });
      }
      if (url === '/api/soundcloud/jobs') {
        return new Response('[]', { status: 200 });
      }
      return new Response('{}', { status: 404 });
    },
  });
  manualPanel.buttonByText('YouTube-set toevoegen').props.onClick();
  await manualPanel.flush();
  manualPanel.buttonByText('Status vernieuwen').props.onClick();
  await manualPanel.flush();
  assert.ok(manualYtResolve && manualYtResolve.signal);
  // Running any queued timer now must not exist/abort the manual refresh
  await manualPanel.runNextTimer();
  assert.strictEqual(
    manualYtResolve.signal.aborted,
    false,
    'Pending poll timer must not fire and abort in-flight manual refresh'
  );

  panel.unmount();
  manualPanel.unmount();
});

test('regression (review - cross-provider job-ID collision)', async () => {
  const ytJobs = [
    {
      job_id: 'shared-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'running',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];
  const scJobs = [
    {
      job_id: 'shared-1',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'pending',
      created_at: '2026-11-24T12:01:00.000Z',
    },
  ];
  let invalidateCount = 0;

  const panel = mountPanel({
    onInvalidateDiscovery: () => {
      invalidateCount += 1;
    },
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(scJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        const created = {
          job_id: 'shared-1',
          url: body.url,
          status: 'pending',
          created_at: '2026-11-24T12:02:00.000Z',
        };
        scJobs.push(created);
        return new Response(JSON.stringify(created), {
          status: 202,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  let rendered = textContent(panel.tree);
  assert.ok(
    rendered.includes('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    'YouTube job with colliding ID "shared-1" must remain visible'
  );
  assert.ok(
    rendered.includes('https://soundcloud.com/solomun/customer-is-king'),
    'SoundCloud job with colliding ID "shared-1" must also remain visible'
  );

  // Verify React keys for rendered job cards are unique across providers
  const jobCards = findNodes(
    panel.tree,
    (n) =>
      n.type === 'div' &&
      typeof n.props?.className === 'string' &&
      n.props.className.includes('rounded-xl') &&
      n.props.className.includes('justify-between')
  );
  assert.strictEqual(jobCards.length, 2, 'Expected 2 distinct job cards for colliding job IDs');
  assert.notStrictEqual(
    jobCards[0].key,
    jobCards[1].key,
    'React keys for YouTube and SoundCloud jobs with the same ID must be distinct'
  );
  assert.ok(
    rendered.includes('YouTube') && rendered.includes('SoundCloud'),
    'Both provider badges must render for colliding job IDs'
  );

  // Completing YouTube job 'shared-1' first, then SoundCloud job 'shared-1' later must invalidate cache for both
  ytJobs[0].status = 'completed';
  await panel.runNextTimer();
  assert.strictEqual(invalidateCount, 1, 'First completed provider job should invalidate discovery cache');

  scJobs[0].status = 'completed';
  await panel.runNextTimer();
  assert.strictEqual(
    invalidateCount,
    2,
    'Second completed provider job with same ID must also trigger discovery cache invalidation'
  );

  // Submitting a SoundCloud job returning an ID that collides with an existing YouTube job must not evict the YouTube job
  ytJobs.push({
    job_id: 'shared-submit-1',
    video_id: 'hTBlDqsvwi8',
    status: 'running',
    created_at: '2026-11-24T12:03:00.000Z',
  });
  panel.buttonByText('Status vernieuwen').props.onClick();
  await panel.flush();

  // Mock POST returning shared-submit-1
  const panel2 = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(
          JSON.stringify([
            {
              job_id: 'shared-submit-1',
              video_id: 'hTBlDqsvwi8',
              status: 'running',
              created_at: '2026-11-24T12:03:00.000Z',
            },
          ]),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        );
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response('[]', { status: 200, headers: { 'Content-Type': 'application/json' } });
      }
      if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
        const body = JSON.parse(opts.body);
        return new Response(
          JSON.stringify({
            job_id: 'shared-submit-1',
            url: body.url,
            status: 'pending',
            created_at: '2026-11-24T12:04:00.000Z',
          }),
          { status: 202, headers: { 'Content-Type': 'application/json' } }
        );
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel2.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel2.flush();
  panel2.inputById('sc-download-url').props.onChange({
    target: { value: 'https://soundcloud.com/solomun/customer-is-king' },
  });
  panel2.renderOnly();
  await panel2.form().props.onSubmit({ preventDefault() {} });
  await panel2.flush();

  const rendered2 = textContent(panel2.tree);
  assert.ok(
    rendered2.includes('https://www.youtube.com/watch?v=hTBlDqsvwi8'),
    'Submitting SoundCloud job with colliding ID must NOT evict existing YouTube job'
  );
  assert.ok(
    rendered2.includes('https://soundcloud.com/solomun/customer-is-king'),
    'Submitted SoundCloud job must also be present'
  );

  panel.unmount();
  panel2.unmount();
});

test('regression (allowlisted errors - job normalization replaces encoded/double-encoded URLs, short tokens, and raw messages with fixed allowlist)', async () => {
  const leakyCases = [
    {
      input: 'Failed resolving https://on.soundcloud.com/OpaqueLeak1',
      forbidden: ['OpaqueLeak1', 'on.soundcloud.com'],
    },
    {
      input: 'Failed resolving https%3A%2F%2Fon.soundcloud.com%2FEncodedLeak1',
      forbidden: ['EncodedLeak1', 'on.soundcloud.com'],
    },
    {
      input: 'Failed resolving https%253A%252F%252Fon.soundcloud.com%252FDoubleEncodedLeak1',
      forbidden: ['DoubleEncodedLeak1', 'on.soundcloud.com'],
    },
    {
      input: 'Failed fetching https%3A%2F%2Fsnd.sc%2FEncodedSnd1 and https%253A%252F%252Fsnd.sc%252FDoubleSnd2',
      forbidden: ['EncodedSnd1', 'DoubleSnd2', 'snd.sc'],
    },
    {
      input: 'Failed fetching https%253A%252F%252Fsoundcloud.com%252Fsolomun%252Funreleased%252Fs-DoubleSecret3',
      forbidden: ['DoubleSecret3'],
    },
    {
      input: 'HTTP 401 Authorization: Bearer a',
      forbidden: ['Bearer a', 'HTTP 401'],
    },
    {
      input: 'Request failed with Bearer abc and bearer%20xy and bearer+z',
      forbidden: ['Bearer abc', 'bearer%20xy', 'bearer+z'],
    },
    {
      input: 'HTTP 401 Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjMifQ.sigLeak1',
      forbidden: ['eyJhbGciOiJIUzI1NiJ9', 'sigLeak1'],
    },
    {
      input: 'Public soundcloud.com/solomun/customer-is-king failed upstream; arbitrary stacktrace /app/worker.py',
      forbidden: ['worker.py', 'arbitrary stacktrace', 'failed upstream'],
    },
  ];

  const mod = loadSoundcloudModule(async (url, opts = {}) => {
    if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
      return new Response(
        JSON.stringify({
          job_id: 'sc-post-allowlist',
          url: 'https://soundcloud.com/solomun/customer-is-king',
          status: 'failed',
          message:
            'POST failed at https%3A%2F%2Fon.soundcloud.com%2FPostOpaque1 with Bearer ab',
          detail: 'SecretPostDetail',
        }),
        { status: 202, headers: { 'Content-Type': 'application/json' } }
      );
    }
    if (url.startsWith('/api/soundcloud/jobs/')) {
      return new Response(
        JSON.stringify({
          job_id: 'sc-get-allowlist',
          url: 'https://soundcloud.com/solomun/customer-is-king',
          status: 'failed',
          error_code: 'track_not_found',
          error: 'https%253A%252F%252Fon.soundcloud.com%252FGetSecret1 Bearer abc',
          message: 'GetRawMessage1',
          raw_url: 'https://on.soundcloud.com/GetRawUrl1',
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      );
    }
    return new Response(
      JSON.stringify(
        leakyCases.map((c, idx) => ({
          job_id: `sc-norm-allow-${idx}`,
          url: 'https://soundcloud.com/solomun/customer-is-king',
          status: 'failed',
          error: c.input,
          message: `RawServerMessage${idx}: Bearer xy`,
          extra_debug: `RawExtraDebug${idx}`,
        }))
      ),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  });

  const listed = await mod.listSoundcloudJobs();
  assert.strictEqual(listed.length, leakyCases.length);
  listed.forEach((job, idx) => {
    const serialized = JSON.stringify(job);
    for (const secret of leakyCases[idx].forbidden) {
      assert.ok(
        !serialized.includes(secret),
        `Secret "${secret}" must never appear in normalized SoundCloud job: got ${serialized}`
      );
    }
    assert.ok(!serialized.includes(`RawServerMessage${idx}`), 'Raw message field must not be retained');
    assert.ok(!serialized.includes(`RawExtraDebug${idx}`), 'Arbitrary extra fields must not be retained');
    assert.ok(!serialized.includes('[redacted'), 'No regex redaction placeholder expected');
    assert.strictEqual(job.errorCode, 'download_failed');
    assert.strictEqual(job.error, mod.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed);
  });

  const submitted = await mod.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king');
  assert.strictEqual(submitted.errorCode, 'download_failed');
  assert.strictEqual(submitted.error, mod.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.download_failed);
  assert.ok(!JSON.stringify(submitted).includes('PostOpaque1'));
  assert.ok(!JSON.stringify(submitted).includes('SecretPostDetail'));
  assert.strictEqual('message' in submitted, false);

  const fetchedOne = await mod.getSoundcloudJob('sc-get-allowlist');
  assert.strictEqual(fetchedOne.errorCode, 'track_not_found');
  assert.strictEqual(fetchedOne.error, mod.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.track_not_found);
  assert.ok(!JSON.stringify(fetchedOne).includes('GetSecret1'));
  assert.ok(!JSON.stringify(fetchedOne).includes('GetRawMessage1'));
  assert.ok(!JSON.stringify(fetchedOne).includes('GetRawUrl1'));

  // Non-failed job with arbitrary server message or error drops raw text completely
  const pendingWithRawMsg = mod.normalizeSoundcloudJob({
    job_id: 'sc-pending-raw',
    url: 'https://soundcloud.com/solomun/customer-is-king',
    status: 'pending',
    message: 'Queued https%3A%2F%2Fon.soundcloud.com%2FPendingLeak with Bearer abc',
    error: 'NonFailedLeak',
  });
  assert.strictEqual(pendingWithRawMsg.error, null);
  assert.strictEqual(pendingWithRawMsg.errorCode, null);
  assert.strictEqual('message' in pendingWithRawMsg, false);
  assert.ok(!JSON.stringify(pendingWithRawMsg).includes('PendingLeak'));
  assert.ok(!JSON.stringify(pendingWithRawMsg).includes('NonFailedLeak'));

  // All allowlisted error_code values map to fixed Dutch messages while stripping raw messages
  for (const [code, expectedMsg] of Object.entries(mod.SOUNDCLOUD_BACKEND_ERROR_MESSAGES)) {
    const normalizedCodeJob = mod.normalizeSoundcloudJob({
      job_id: `sc-code-${code}`,
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error_code: code,
      error: 'ArbitraryUnsafeBackendText https%253A%252F%252Fon.soundcloud.com%252FSecret',
      message: 'RawUnsafeMessage Bearer xyz',
    });
    assert.strictEqual(normalizedCodeJob.errorCode, code);
    assert.strictEqual(normalizedCodeJob.error, expectedMsg);
    assert.ok(!JSON.stringify(normalizedCodeJob).includes('ArbitraryUnsafeBackendText'));
    assert.ok(!JSON.stringify(normalizedCodeJob).includes('RawUnsafeMessage'));
  }
});

test('regression (allowlisted errors - SoundCloud fetch error paths never leak arbitrary server or transport messages)', async () => {
  // 1. Fetch throws arbitrary error containing encoded URLs & short Bearer token
  const leakyError = new Error(
    'Fetch failed for https%3A%2F%2Fon.soundcloud.com%2FFetchThrow1 https%253A%252F%252Fsnd.sc%252FDoubleThrow2 Bearer abc'
  );
  const modThrow = loadSoundcloudModule(async () => {
    throw leakyError;
  });

  for (const fn of [
    () => modThrow.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    () => modThrow.listSoundcloudJobs(),
    () => modThrow.getSoundcloudJob('sc-1'),
  ]) {
    await assert.rejects(fn, (err) => {
      assert.ok(!err.message.includes('FetchThrow1'), `Fetch error leaked encoded URL: ${err.message}`);
      assert.ok(!err.message.includes('DoubleThrow2'), `Fetch error leaked double-encoded URL: ${err.message}`);
      assert.ok(!err.message.includes('Bearer abc'), `Fetch error leaked short Bearer: ${err.message}`);
      assert.ok(
        modThrow.SOUNDCLOUD_ALLOWED_UI_MESSAGES.has(err.message),
        `Thrown message must be allowlisted, got: ${err.message}`
      );
      return true;
    });
  }

  // 2. TimeoutError/AbortError on submit/list/get must not leak raw err.message
  const modTimeout = loadSoundcloudModule(async () => {
    const e = new Error('Timeout at https%3A%2F%2Fon.soundcloud.com%2FTimeoutLeak Bearer a');
    e.name = 'TimeoutError';
    throw e;
  });
  await assert.rejects(
    () => modTimeout.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    (err) => {
      assert.strictEqual(err.status, 'uncertain');
      assert.ok(!err.message.includes('TimeoutLeak'));
      assert.ok(!err.message.includes('Bearer a'));
      return true;
    }
  );
  await assert.rejects(
    () => modTimeout.listSoundcloudJobs(),
    (err) => !err.message.includes('TimeoutLeak') && !err.message.includes('Bearer a')
  );
  await assert.rejects(
    () => modTimeout.getSoundcloudJob('sc-1'),
    (err) => !err.message.includes('TimeoutLeak') && !err.message.includes('Bearer a')
  );

  // 3. HTTP error responses (400/429/500) with arbitrary body never leak detail, while honoring allowlisted error_code
  const mod429 = loadSoundcloudModule(async () =>
    new Response(
      JSON.stringify({
        error_code: 'rate_limited',
        detail: 'https%253A%252F%252Fon.soundcloud.com%252FSecret429 Bearer ab',
      }),
      { status: 429, headers: { 'Content-Type': 'application/json' } }
    )
  );
  await assert.rejects(
    () => mod429.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    (err) => err.message === mod429.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited
  );
  await assert.rejects(
    () => mod429.listSoundcloudJobs(),
    (err) => err.message === mod429.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited
  );
  await assert.rejects(
    () => mod429.getSoundcloudJob('sc-1'),
    (err) => err.message === mod429.SOUNDCLOUD_BACKEND_ERROR_MESSAGES.rate_limited
  );

  const mod500 = loadSoundcloudModule(async () =>
    new Response(
      JSON.stringify({
        error_code: 'non_allowlisted_internal_code',
        detail: 'Arbitrary server error https%3A%2F%2Fon.soundcloud.com%2FLeak500 Bearer xy',
      }),
      { status: 500, headers: { 'Content-Type': 'application/json' } }
    )
  );
  for (const fn of [
    () => mod500.submitSoundcloudJob('https://soundcloud.com/solomun/customer-is-king'),
    () => mod500.listSoundcloudJobs(),
    () => mod500.getSoundcloudJob('sc-1'),
  ]) {
    await assert.rejects(fn, (err) => {
      assert.ok(!err.message.includes('Leak500'));
      assert.ok(!err.message.includes('Bearer xy'));
      assert.ok(!err.message.includes('non_allowlisted_internal_code'));
      assert.ok(mod500.SOUNDCLOUD_ALLOWED_UI_MESSAGES.has(err.message));
      return true;
    });
  }
});

test('regression (draft & validation): encoded/double-encoded URLs and short Bearer tokens never pass validation or persist', async () => {
  const mod = loadSoundcloudModule();
  const sessionStorage = createMemoryStorage();
  const localStorage = createMemoryStorage();
  const scope = 'https://fixture.example::short-bearer-double-enc';
  const scKey = `bm_sc_draft_${scope}`;
  const ytKey = `bm_yt_draft_${scope}`;

  const sensitiveCases = [
    'https%3A%2F%2Fon.soundcloud.com%2FEncoded1',
    'https%3A%2F%2Fsnd.sc%2FEncoded2',
    'https%253A%252F%252Fon.soundcloud.com%252FDoubleEncoded1',
    'https%253A%252F%252Fsnd.sc%252FDoubleEncoded2',
    'https%253A%252F%252Fsoundcloud.com%252Fsolomun%252Funreleased%252Fs-DoubleSecret3',
    'https%253A%252F%252Fsoundcloud.com%252Fsolomun%252Funreleased%253Fsecret_token%253Ds-DoubleTok3',
    'https://soundcloud.com/solomun/track?in=https%253A%252F%252Fon.soundcloud.com%252FDoubleInParam',
    'Authorization: Bearer a',
    'Authorization: Bearer abc',
    'Bearer a',
    'Bearer abc',
    'Bearer 12345',
    'bearer%20ab',
    'bearer%2520xy',
    'bearer+z',
    'https://soundcloud.com/solomun/track?authorization=Bearer%20a',
    'https://soundcloud.com/solomun/track?authorization=Bearer%2520xy',
  ];

  for (const val of sensitiveCases) {
    assert.strictEqual(mod.parseSoundcloudTrackUrl(val).ok, false, `Must reject: ${val}`);
    assert.strictEqual(mod.hasSensitiveDraftSecret(val), true, `hasSensitiveDraftSecret must detect: ${val}`);
    assert.strictEqual(mod.sanitizeSoundcloudDraft(val), null, `sanitizeSoundcloudDraft must return null: ${val}`);
  }

  // Positive control: public track with "bearer" slug remains valid
  const okBearerSlug = mod.parseSoundcloudTrackUrl('https://soundcloud.com/solomun/the-bearer-of-news?si=123');
  assert.strictEqual(okBearerSlug.ok, true);
  assert.strictEqual(okBearerSlug.canonicalUrl, 'https://soundcloud.com/solomun/the-bearer-of-news');

  sessionStorage.setItem(scKey, 'Bearer abc');
  localStorage.setItem(ytKey, 'https%253A%252F%252Fon.soundcloud.com%252FDoubleStale');

  const panel = mountPanel({
    accountScope: scope,
    sessionStorage,
    localStorage,
    authenticatedFetch: async () => new Response('[]', { status: 200 }),
  });

  assert.strictEqual(sessionStorage.getItem(scKey), null, 'Stale short Bearer must be purged');
  assert.strictEqual(localStorage.getItem(ytKey), null, 'Stale double-encoded shortlink must be purged');

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  for (const val of sensitiveCases) {
    panel.inputById('sc-download-url').props.onChange({ target: { value: val } });
    panel.renderOnly();
    assert.strictEqual(sessionStorage.getItem(scKey), null, `Must not persist in sc sessionStorage: ${val}`);
    assert.strictEqual(localStorage.getItem(scKey), null, `Must not persist in sc localStorage: ${val}`);
  }

  panel.unmount();
});

test('regression (UI paths - SoundCloud jobs, fetch errors, and submit errors render only allowlisted Dutch messages; YouTube unchanged)', async () => {
  const scJobs = [
    {
      job_id: 'sc-ui-err-1',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error: 'Failed resolving https%3A%2F%2Fon.soundcloud.com%2FUiEnc1 and https%253A%252F%252Fsnd.sc%252FUiDoubleSnd2',
      message: 'RawUiMsg1',
      created_at: '2026-11-24T12:05:00.000Z',
    },
    {
      job_id: 'sc-ui-err-2',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error_code: 'geo_restricted',
      error: 'Raw geo leak https://on.soundcloud.com/UiGeoSecret',
      message: 'RawGeoMsg',
      created_at: '2026-11-24T12:04:00.000Z',
    },
    {
      job_id: 'sc-ui-err-3',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error: 'HTTP 403 Authorization: Bearer abc | Bearer xy',
      created_at: '2026-11-24T12:03:00.000Z',
    },
    {
      job_id: 'sc-ui-err-pos',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'failed',
      error: 'Public soundcloud.com/solomun/customer-is-king upstream 502',
      created_at: '2026-11-24T12:01:00.000Z',
    },
    {
      job_id: 'sc-ui-pending-msg',
      url: 'https://soundcloud.com/solomun/customer-is-king',
      status: 'pending',
      message: 'Queued Bearer abc https%3A%2F%2Fon.soundcloud.com%2FPendingUiLeak',
      created_at: '2026-11-24T12:00:00.000Z',
    },
  ];

  const ytJobs = [
    {
      job_id: 'yt-ui-err-1',
      video_id: 'dQw4w9WgXcQ',
      status: 'failed',
      error: 'Failed format',
      created_at: '2026-11-24T12:06:00.000Z',
    },
  ];

  let failScFetchMode = 'none';
  let failScPostMode = 'none';

  const panel = mountPanel({
    authenticatedFetch: async (url, opts = {}) => {
      if (url === '/api/youtube/jobs' && (!opts.method || opts.method === 'GET')) {
        return new Response(JSON.stringify(ytJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && (!opts.method || opts.method === 'GET')) {
        if (failScFetchMode === 'throw_secret') {
          throw new Error('Network fail https%253A%252F%252Fon.soundcloud.com%252FUiFetchThrow Bearer abc 401');
        }
        return new Response(JSON.stringify(scJobs), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
        if (failScPostMode === 'throw_secret_401') {
          throw new Error('HTTP 401 Authorization: Bearer abc at https%3A%2F%2Fon.soundcloud.com%2FSubmitLeak');
        }
        if (failScPostMode === 'http_500_secret') {
          return new Response(
            JSON.stringify({ detail: 'RawSubmit500Leak Bearer xy https%253A%252F%252Fsnd.sc%252FSub500' }),
            { status: 500, headers: { 'Content-Type': 'application/json' } }
          );
        }
      }
      return new Response('{}', { status: 404 });
    },
  });

  panel.buttonByText('SoundCloud-track toevoegen').props.onClick();
  await panel.flush();

  const renderedText = textContent(panel.tree);
  const forbiddenTexts = [
    'UiEnc1',
    'UiDoubleSnd2',
    'RawUiMsg1',
    'UiGeoSecret',
    'RawGeoMsg',
    'Bearer abc',
    'Bearer xy',
    'upstream 502',
    'PendingUiLeak',
    '[redacted',
  ];

  for (const forbidden of forbiddenTexts) {
    assert.ok(
      !renderedText.includes(forbidden),
      `Rendered UI must never expose "${forbidden}" in SoundCloud paths`
    );
  }

  assert.ok(
    renderedText.includes('SoundCloud-download mislukt. Probeer het later opnieuw.'),
    'Arbitrary failed SoundCloud job errors must display fixed allowlisted fallback message'
  );
  assert.ok(
    renderedText.includes('Deze SoundCloud-track is niet beschikbaar in deze regio.'),
    'Allowlisted error_code geo_restricted must display its fixed Dutch message'
  );
  assert.ok(
    renderedText.includes('https://soundcloud.com/solomun/customer-is-king'),
    'Public SoundCloud job URL must still render'
  );
  assert.ok(
    renderedText.includes('YouTube-download mislukt. Probeer het later opnieuw.'),
    'YouTube job error must use a safe fixed message'
  );

  // Trigger SoundCloud fetch failure throwing arbitrary text containing "401" and secrets
  failScFetchMode = 'throw_secret';
  panel.buttonByText('Status vernieuwen').props.onClick();
  await panel.flush();
  const fetchAlerts = panel.alerts().join(' | ');
  assert.ok(!fetchAlerts.includes('UiFetchThrow'), 'SoundCloud fetch alert must not leak URL');
  assert.ok(!fetchAlerts.includes('Bearer abc'), 'SoundCloud fetch alert must not leak short Bearer');

  // Trigger SoundCloud submit throwing arbitrary text with "401" and secrets
  failScPostMode = 'throw_secret_401';
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://soundcloud.com/solomun/customer-is-king' },
  });
  panel.renderOnly();
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();
  const submit401Alerts = panel.alerts().join(' | ');
  assert.ok(!submit401Alerts.includes('SubmitLeak'));
  assert.ok(!submit401Alerts.includes('Bearer abc'));

  // Trigger SoundCloud submit HTTP 500 with arbitrary detail
  failScPostMode = 'http_500_secret';
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();
  const submit500Alerts = panel.alerts().join(' | ');
  assert.ok(!submit500Alerts.includes('RawSubmit500Leak'));
  assert.ok(!submit500Alerts.includes('Sub500'));
  assert.ok(!submit500Alerts.includes('Bearer xy'));

  // Verify static Dutch shortlink guidance alert remains intact when shortlink is submitted
  panel.inputById('sc-download-url').props.onChange({
    target: { value: 'https://on.soundcloud.com/UiAlertShort1' },
  });
  panel.renderOnly();
  await panel.form().props.onSubmit({ preventDefault() {} });
  await panel.flush();
  assert.ok(
    panel.alerts().some((msg) => msg.includes('on.soundcloud.com') && msg.includes('snd.sc')),
    'Static Dutch validation message mentioning shortlink hosts must remain intact'
  );

  panel.unmount();
});

test('regression (preserve retry & YouTube): authService 401 refresh retries SoundCloud and YouTube POST/GET once', async () => {
  const jwt = (sub = 'user-1') =>
    'e30.' + Buffer.from(JSON.stringify({ sub, user_name: 'alice', exp: Date.now() / 1000 + 3600 })).toString('base64url') + '.sig';

  const freshToken = jwt('user-1');
  const calls = [];
  const dbStore = new Map();
  const localMap = new Map();
  const db = {
    get: async (_s, k) => dbStore.get(k),
    put: async (_s, v) => dbStore.set(v.key, v),
    delete: async (_s, k) => dbStore.delete(k),
  };

  let scPostAttempts = 0;
  let ytPostAttempts = 0;

  const authApi = loadTs(
    'src/services/authService.ts',
    { idb: { openDB: async () => db } },
    {
      localStorage: {
        getItem: (k) => localMap.get(k) ?? null,
        setItem: (k, v) => localMap.set(k, v),
        removeItem: (k) => localMap.delete(k),
      },
      window: { location: { origin: 'https://fixture.example' } },
      fetch: async (url, opts = {}) => {
        calls.push({ url, method: opts.method || 'GET', auth: new Headers(opts.headers).get('Authorization') });
        if (url === '/api/auth/refresh') {
          return new Response(JSON.stringify({ token: freshToken }), { status: 200 });
        }
        if (url === '/api/soundcloud/jobs' && opts.method === 'POST') {
          scPostAttempts += 1;
          if (scPostAttempts === 1) return new Response('{"detail":"Unauthorized"}', { status: 401 });
          return new Response(
            JSON.stringify({ job_id: 'sc-retry-1', status: 'pending', url: 'https://soundcloud.com/solomun/customer-is-king' }),
            { status: 202 }
          );
        }
        if (url === '/api/youtube/jobs' && opts.method === 'POST') {
          ytPostAttempts += 1;
          if (ytPostAttempts === 1) return new Response('{"detail":"Unauthorized"}', { status: 401 });
          return new Response(
            JSON.stringify({ job_id: 'yt-retry-1', status: 'pending', video_id: 'dQw4w9WgXcQ' }),
            { status: 202 }
          );
        }
        return new Response('[]', { status: 200 });
      },
    }
  );

  await authApi.saveToken(jwt('user-1'));
  const scRes = await authApi.authenticatedFetch('/api/soundcloud/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://soundcloud.com/solomun/customer-is-king' }),
  });
  assert.strictEqual(scRes.status, 202);
  assert.strictEqual(scPostAttempts, 2, 'SoundCloud POST must retry once after 401 refresh');

  const ytRes = await authApi.authenticatedFetch('/api/youtube/jobs', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' }),
  });
  assert.strictEqual(ytRes.status, 202);
  assert.strictEqual(ytPostAttempts, 2, 'YouTube POST must still retry once after 401 refresh');
  assert.ok(calls.some((c) => c.url === '/api/auth/refresh'));
});


test('INDEPENDENT YouTube unknown query draft must not retain opaque secret', async () => {
 const panel = mountPanel({authenticatedFetch: async()=>new Response('[]')});
 panel.buttonByText('YouTube-set toevoegen').props.onClick(); panel.renderOnly();
 const secret='https://soundcloud.com/artist/track?foo=OpaqueSecret';
 panel.inputById('yt-download-url').props.onChange({target:{value:secret}}); panel.renderOnly();
 assert.equal(panel.sessionStorage.getItem('bm_yt_draft_https://fixture.example::user-a'), null);
});
test('INDEPENDENT YouTube quadruple encoded private draft must not persist', async () => {
 const panel=mountPanel({authenticatedFetch: async()=>new Response('[]')});
 panel.buttonByText('YouTube-set toevoegen').props.onClick(); panel.renderOnly();
 let secret='https://soundcloud.com/artist/track/s-SyntheticSecret';
 for(let i=0;i<4;i++) secret=encodeURIComponent(secret);
 panel.inputById('yt-download-url').props.onChange({target:{value:secret}}); panel.renderOnly();
 assert.equal(panel.sessionStorage.getItem('bm_yt_draft_https://fixture.example::user-a'), null);
});
test('INDEPENDENT YouTube failed job must not render server secret', async () => {
 const secret='s-SyntheticSecret';
 const panel=mountPanel({authenticatedFetch:async(url)=>new Response(JSON.stringify(url.includes('youtube')?[{id:'id1',url:'https://www.youtube.com/watch?v=dQw4w9WgXcQ',status:'failed',error:'upstream https://soundcloud.com/artist/track/'+secret}]:[]))});
 panel.buttonByText('YouTube-set toevoegen').props.onClick(); panel.renderOnly(); await panel.flush();
 assert.equal(textContent(panel.tree).includes(secret),false);
});
test('INDEPENDENT YouTube fetch transport error must not render secret', async () => {
 const secret='SyntheticTransportSecret';
 const panel=mountPanel({authenticatedFetch:async(url)=>{if(url.includes('youtube'))throw Error('network '+secret);return new Response('[]')}});
 panel.buttonByText('YouTube-set toevoegen').props.onClick(); panel.renderOnly(); await panel.flush();
 assert.equal(textContent(panel.tree).includes(secret),false);
});
test('INDEPENDENT SoundCloud synthetic canonical draft and private block', () => {
 const sc=loadSoundcloudModule();
 assert.equal(sc.sanitizeSoundcloudDraft('https://soundcloud.com/a/b?si=OpaqueSecret'),'https://soundcloud.com/a/b');
 assert.equal(sc.sanitizeSoundcloudDraft('https://soundcloud.com/a/b?foo=OpaqueSecret'),null);
 let value='https://soundcloud.com/a/b/s-SyntheticSecret';for(let i=0;i<4;i++)value=encodeURIComponent(value);
 assert.equal(sc.sanitizeSoundcloudDraft(value),null);
});

test('INDEPENDENT YouTube valid submission strips opaque query before POST', async () => {
 const sent=[]; const panel=mountPanel({authenticatedFetch:async(url,opts={})=>{if(url.includes('youtube')&&opts.method==='POST'){sent.push(JSON.parse(opts.body).url);return new Response('{}',{status:500})}return new Response('[]')}});
 panel.buttonByText('YouTube-set toevoegen').props.onClick();panel.renderOnly();await panel.flush();
 panel.inputById('yt-download-url').props.onChange({target:{value:'https://www.youtube.com/watch?v=dQw4w9WgXcQ&foo=OpaqueSecret'}});panel.renderOnly();
 await panel.form().props.onSubmit({preventDefault(){}});panel.renderOnly();
 assert.equal(sent[0], 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});
test('INDEPENDENT SoundCloud error echo never renders secret', async()=>{
 const panel=mountPanel({authenticatedFetch:async(url)=>new Response(JSON.stringify(url.includes('soundcloud')?[{id:'sc1',url:'https://soundcloud.com/a/b',status:'failed',error:'s-SyntheticSecret'}]:[]))});
 panel.buttonByText('SoundCloud-track toevoegen').props.onClick();panel.renderOnly();await panel.flush();assert.equal(textContent(panel.tree).includes('SyntheticSecret'),false);
});


test('YouTube stale drafts are purged or canonicalized independently in both stores', () => {
 const key='bm_yt_draft_https://fixture.example::user-a';
 const sessionStorage=createMemoryStorage(), localStorage=createMemoryStorage();
 sessionStorage.setItem(key,'https://www.youtube.com/watch?v=dQw4w9WgXcQ&foo=OpaqueSecret');
 localStorage.setItem(key,'https://soundcloud.com/a/b?foo=short');
 const panel=mountPanel({sessionStorage,localStorage,authenticatedFetch:async()=>new Response('[]')});
 assert.equal(sessionStorage.getItem(key),'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 assert.equal(localStorage.getItem(key),null); panel.unmount();
 const localOnly=createMemoryStorage(); localOnly.setItem(key,'https://youtu.be/dQw4w9WgXcQ?token=abc');
 const p2=mountPanel({sessionStorage:createMemoryStorage(),localStorage:localOnly,authenticatedFetch:async()=>new Response('[]')});
 assert.equal(p2.sessionStorage.getItem(key),'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
 assert.equal(localOnly.getItem(key),null); p2.unmount();
});

test('YouTube submit errors hide short, encoded, auth-looking and timeout secrets', async () => {
 for (const message of ['Bearer xy', '401 secret%2Fabc', 'sessie verlopen secret', 'network s-a']) {
  const panel=mountPanel({authenticatedFetch:async(url,opts={})=>{if(url.includes('youtube') && opts.method==='POST') throw Error(message);return new Response('[]')}});
  panel.buttonByText('YouTube-set toevoegen').props.onClick(); panel.renderOnly(); await panel.flush();
  panel.inputById('yt-download-url').props.onChange({target:{value:'https://youtu.be/dQw4w9WgXcQ'}});panel.renderOnly();
  await panel.form().props.onSubmit({preventDefault(){}});await panel.flush();
  assert.ok(!textContent(panel.tree).includes(message)); panel.unmount();
 }
});

test('YouTube service canonicalizes before actual 401 refresh retry and rejects invalid URL before fetch', async () => {
 const jwt='e30.'+Buffer.from(JSON.stringify({sub:'user-1',exp:Date.now()/1000+3600})).toString('base64url')+'.sig';
 const store=new Map(), local=new Map(), bodies=[];
 const db={get:async(_s,k)=>store.get(k),put:async(_s,v)=>store.set(v.key,v),delete:async(_s,k)=>store.delete(k)};
 const auth=loadTs('src/services/authService.ts',{idb:{openDB:async()=>db}},{localStorage:{getItem:k=>local.get(k)??null,setItem:(k,v)=>local.set(k,v),removeItem:k=>local.delete(k)},window:{location:{origin:'https://fixture.example'}},fetch:async(url,opts={})=>{
  if(url==='/api/auth/refresh')return new Response(JSON.stringify({token:jwt}),{status:200});
  if(url==='/api/youtube/jobs'){bodies.push(JSON.parse(opts.body));return bodies.length===1?new Response('{}',{status:401}):new Response(JSON.stringify({id:'yt1',status:'pending'}),{status:202});}
  throw Error('unexpected');
 }});
 await auth.saveToken(jwt);
 const yt=loadTs('src/services/youtubeDownloads.ts',{'./authService':auth});
 await yt.submitYoutubeJob('https://youtu.be/dQw4w9WgXcQ?token=abc',{fmt:'mp3'});
 assert.equal(bodies.length,2); for(const body of bodies){assert.equal(body.url,'https://www.youtube.com/watch?v=dQw4w9WgXcQ'); assert.equal(body.fmt,'mp3');}
 await assert.rejects(yt.submitYoutubeJob('https://soundcloud.com/a/b?foo=abc')); assert.equal(bodies.length,2);
});


test('YouTube normalized jobs and service transport never retain arbitrary secrets', async () => {
 const secret='Bearer xy%252Fz';
 const yt=loadTs('src/services/youtubeDownloads.ts',{'./authService':{authenticatedFetch:async()=>{throw Error(secret)}}});
 const job=yt.normalizeJob({id:'j',status:'failed',url:'https://soundcloud.com/a/b/s-secret',error:secret,message:secret,extra:secret});
 assert.equal(job.url,''); assert.equal(JSON.stringify(job).includes(secret),false);
 assert.equal(job.error,'YouTube-download mislukt. Probeer het later opnieuw.');
 for (const run of [()=>yt.listYoutubeJobs(),()=>yt.getYoutubeJob('j'),()=>yt.submitYoutubeJob('https://youtu.be/dQw4w9WgXcQ')]) {
  await assert.rejects(run(), err=>!err.message.includes(secret));
 }
});
