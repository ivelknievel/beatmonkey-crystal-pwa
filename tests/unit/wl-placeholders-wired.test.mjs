import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import ts from 'typescript';

const root = process.cwd();
const read = p => readFileSync(path.join(root, p), 'utf8');

async function loadTs(file, deps = {}) {
  const code = ts.transpileModule(read(file), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  const exports = {};
  new Function('require', 'exports', code)(id => {
    if (id in deps) return deps[id];
    throw new Error(`Unexpected import ${id} in ${file}`);
  }, exports);
  return exports;
}

test('visualizer: AudioEngine reuses a single MediaElementAudioSourceNode + parallel destination/analyser/tap graph', async () => {
  let ctxCount = 0;
  let sourceCount = 0;
  let analyserCount = 0;
  let gainCount = 0;
  let resumeCount = 0;
  const connections = [];
  const disconnected = [];

  class FakeAudio {
    constructor() {
      this.paused = true;
      this.currentTime = 0;
      this.duration = 600;
      this.readyState = 1;
      this.listeners = new Map();
    }
    addEventListener(type, fn) { this.listeners.set(type, fn); }
    removeEventListener(type) { this.listeners.delete(type); }
    load() {}
    pause() { this.paused = true; }
    play() { this.paused = false; return Promise.resolve(); }
    removeAttribute() {}
  }

  class FakeAudioContext {
    constructor() {
      ctxCount++;
      this.state = 'suspended';
      this.destination = { kind: 'destination' };
    }
    createAnalyser() {
      analyserCount++;
      return {
        kind: 'analyser',
        fftSize: 2048,
        frequencyBinCount: 128,
        connect(dest) { connections.push(['analyser', dest.kind]); },
        disconnect() { disconnected.push('analyser'); },
        getByteFrequencyData() {},
      };
    }
    createGain() {
      gainCount++;
      return {
        kind: 'tap',
        gain: { value: 1 },
        connect(dest) { connections.push(['tap', dest.kind]); },
        disconnect(target) { disconnected.push(target ? `tap:${target.kind}` : 'tap'); },
      };
    }
    createMediaElementSource(el) {
      sourceCount++;
      return {
        kind: 'source',
        el,
        connect(dest) { connections.push(['source', dest.kind]); },
        disconnect() { disconnected.push('source'); },
      };
    }
    resume() {
      resumeCount++;
      this.state = 'running';
      return Promise.resolve();
    }
    close() { this.state = 'closed'; }
  }

  const prevWindow = globalThis.window;
  const prevAudio = globalThis.Audio;
  globalThis.window = {
    AudioContext: FakeAudioContext,
    addEventListener() {},
    removeEventListener() {},
  };
  globalThis.Audio = FakeAudio;

  try {
    const { AudioEngine } = await loadTs('src/engine/AudioEngine.ts', {
      '../services/subsonic': {
        getStreamUrl: id => `https://example.test/stream/${id}`,
        getCoverUrl: id => `https://example.test/cover/${id}`,
        savePlayQueue: async () => true,
      },
    });

    // Before init(), ensureAudioContext fails cleanly without creating an orphan context
    assert.equal(AudioEngine.hasAudioGraph(), false);
    assert.equal(AudioEngine.getVisualizationGraph(), null);
    assert.equal(AudioEngine.ensureAudioContext(), false);
    assert.equal(ctxCount, 0);
    assert.equal(sourceCount, 0);

    AudioEngine.init();
    // Still unattached until explicit opt-in
    assert.equal(AudioEngine.hasAudioGraph(), false);
    assert.equal(AudioEngine.getVisualizationGraph(), null);
    assert.equal(await AudioEngine.resumeAudioContext(), 'unavailable');
    assert.equal(ctxCount, 0);

    // First opt-in creates exactly one context + source + analyser + tap
    assert.equal(AudioEngine.ensureAudioContext(), true);
    assert.equal(AudioEngine.hasAudioGraph(), true);
    assert.equal(ctxCount, 1);
    assert.equal(sourceCount, 1);
    assert.equal(analyserCount, 1);
    assert.equal(gainCount, 1);
    assert.ok(AudioEngine.getAnalyser());
    assert.equal(AudioEngine.getAudioContextState(), 'running');

    const graph = AudioEngine.getVisualizationGraph();
    assert.ok(graph);
    assert.equal(graph.tap.kind, 'tap', 'Butterchurn taps isolated GainNode, never source->destination');
    // Speaker output is wired directly from source -> destination (parallel to analyser & tap)
    assert.deepEqual(connections, [
      ['source', 'destination'],
      ['source', 'analyser'],
      ['source', 'tap'],
    ]);

    // Repeated open/close/reopen must NEVER create a second AudioContext or MediaElementAudioSourceNode
    assert.equal(AudioEngine.ensureAudioContext(), true);
    assert.equal(AudioEngine.ensureAudioContext(), true);
    assert.equal(await AudioEngine.resumeAudioContext(), 'running');
    assert.equal(ctxCount, 1);
    assert.equal(sourceCount, 1);
    assert.equal(analyserCount, 1);
    assert.equal(gainCount, 1);
    assert.equal(resumeCount, 1);

    AudioEngine.destroy();
    assert.equal(AudioEngine.hasAudioGraph(), false);
    assert.ok(disconnected.includes('tap'));
    assert.ok(disconnected.includes('source'));
    assert.ok(disconnected.includes('analyser'));
  } finally {
    globalThis.window = prevWindow;
    globalThis.Audio = prevAudio;
  }
});

test('visualizer: BoothVisualizer uses local Butterchurn on shared AudioEngine graph with pre-attach safety gate', () => {
  const vizSrc = read('src/whitelabel/components/booth/BoothVisualizer.tsx');
  assert.doesNotMatch(vizSrc, /new\s+(window\.)?(webkit)?AudioContext\b/);
  assert.doesNotMatch(vizSrc, /createMediaElementSource\s*\(/);
  assert.doesNotMatch(vizSrc, /https?:\/\/|cdn\.|unpkg\.com|jsdelivr/);
  assert.match(vizSrc, /import\('butterchurn'\)/);
  assert.match(vizSrc, /import\('virtual:wl-butterchurn-presets'\)/);
  assert.match(vizSrc, /verifyAudioCorsContract\(/);
  assert.match(vizSrc, /AudioEngine\.getVisualizationGraph\(/);
  assert.match(vizSrc, /prefersReducedMotion\(/);
  assert.match(vizSrc, /hasWebGL2Support\(/);
  assert.match(vizSrc, /webglcontextlost/);
  // Verify CORS check precedes AudioEngine.ensureAudioContext() in actual code execution order
  const corsIdx = vizSrc.indexOf('await verifyAudioCorsContract(');
  const attachIdx = vizSrc.indexOf('if (!AudioEngine.ensureAudioContext())');
  assert.ok(corsIdx > 0 && attachIdx > corsIdx, 'verifyAudioCorsContract must run before AudioEngine.ensureAudioContext()');

  // BoothPlayer must NOT prematurely call ensureAudioContext() before eligibility checks
  // and must lazy-load BoothVisualizer with a safe fallback when the chunk cannot load.
  const boothSrc = read('src/whitelabel/components/booth/BoothPlayer.tsx');
  assert.doesNotMatch(boothSrc, /AudioEngine\.ensureAudioContext\(/);
  assert.doesNotMatch(boothSrc, /from\s+['"]butterchurn/);
  assert.doesNotMatch(boothSrc, /from\s+['"]\.\/BoothVisualizer['"]/);
  assert.match(boothSrc, /AudioEngine\.hasAudioGraph\(\)/);
  assert.match(boothSrc, /import\(['"]\.\/BoothVisualizer['"]\)\.catch\(/);
  assert.match(boothSrc, /VizErrorBoundary/);

  // Placeholder text for the three wired features must be gone from UI sources.
  assert.doesNotMatch(boothSrc, /projectM visualiser is not wired/i);
  assert.doesNotMatch(boothSrc, /PLACEHOLDER\s*·\s*not wired in the web booth/i);
  const catalogueSrc = read('src/whitelabel/screens/CatalogueScreen.tsx');
  assert.doesNotMatch(catalogueSrc, /Paging & server search not wired/i);
  const digSrc = read('src/whitelabel/screens/DigScreen.tsx');
  assert.doesNotMatch(digSrc, /Paging past the first/i);
});

test('visualizerSafety: enforces same-origin whitelist and verified redirect/CORS contract before createMediaElementSource', async () => {
  const safety = await loadTs('src/whitelabel/lib/visualizerSafety.ts');
  const origin = 'https://go.beatmonkey.online';

  // Same-origin whitelist
  assert.equal(safety.isSameOriginUrl('https://go.beatmonkey.online/rest/stream.view?id=1', origin), true);
  assert.equal(safety.isSameOriginUrl('/rest/stream.view?id=1', origin), true);
  assert.equal(safety.isSameOriginUrl('blob:https://go.beatmonkey.online/abc-123', origin), true);
  assert.equal(safety.isSameOriginUrl('https://music.cyberspeeze.online/rest/stream.view?id=1', origin), false);
  assert.equal(safety.isSameOriginUrl('blob:https://other.example/abc', origin), false);
  assert.equal(safety.isSameOriginUrl('data:audio/wav;base64,AA==', origin), false);

  // Non-anonymous crossOrigin attribute fails closed without fetching
  let fetchCalled = 0;
  const noFetch = async () => { fetchCalled++; throw new Error('must not fetch'); };
  const badAttr = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: null,
    fetchImpl: noFetch,
  });
  assert.deepEqual(badAttr, { eligible: false, reason: 'cors-blocked' });
  assert.equal(fetchCalled, 0);

  // Cross-origin mediaUrl or cross-origin serverBaseUrl fails closed without fetching
  const xMedia = await safety.verifyAudioCorsContract({
    mediaUrl: 'https://music.cyberspeeze.online/rest/stream.view?id=1',
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: noFetch,
  });
  assert.deepEqual(xMedia, { eligible: false, reason: 'cross-origin' });
  const xServer = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: 'https://music.cyberspeeze.online/rest',
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: noFetch,
  });
  assert.deepEqual(xServer, { eligible: false, reason: 'cross-origin' });
  assert.equal(fetchCalled, 0);

  // Same-origin HEAD 200 passes
  const sameOk = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async (url, init) => {
      assert.equal(init.method, 'HEAD');
      assert.equal(init.mode, 'cors');
      assert.equal(init.credentials, 'same-origin');
      return { ok: true, status: 200, type: 'basic', url, headers: new Headers() };
    },
  });
  assert.deepEqual(sameOk, { eligible: true, finalOrigin: origin });

  // HEAD 405 falls back to GET Range: bytes=0-0 and passes on 206
  const methods = [];
  let cancelled = false;
  const head405 = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async (url, init) => {
      methods.push(init.method);
      if (init.method === 'HEAD') return { ok: false, status: 405, type: 'basic', url, headers: new Headers() };
      assert.equal(init.headers.Range, 'bytes=0-0');
      return {
        ok: true,
        status: 206,
        type: 'basic',
        url,
        headers: new Headers(),
        body: { cancel: async () => { cancelled = true; } },
      };
    },
  });
  assert.deepEqual(methods, ['HEAD', 'GET']);
  assert.equal(cancelled, true);
  assert.deepEqual(head405, { eligible: true, finalOrigin: origin });

  // Same-origin URL redirecting to cross-origin WITHOUT matching ACAO fails closed
  const badRedirect = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      type: 'cors',
      url: 'https://cdn.other.example/audio.mp3',
      headers: new Headers(),
    }),
  });
  assert.deepEqual(badRedirect, {
    eligible: false,
    reason: 'redirect-blocked',
    finalOrigin: 'https://cdn.other.example',
  });

  // Same-origin URL redirecting to cross-origin WITH verified CORS header passes
  const goodRedirect = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      type: 'cors',
      url: 'https://cdn.other.example/audio.mp3',
      headers: new Headers({ 'access-control-allow-origin': origin }),
    }),
  });
  assert.deepEqual(goodRedirect, {
    eligible: true,
    finalOrigin: 'https://cdn.other.example',
  });

  // Opaque response and network/CORS throw fail closed
  const opaque = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async () => ({ ok: false, status: 0, type: 'opaque', url: '', headers: new Headers() }),
  });
  assert.deepEqual(opaque, { eligible: false, reason: 'cors-blocked' });

  const thrown = await safety.verifyAudioCorsContract({
    mediaUrl: `${origin}/rest/stream.view?id=1`,
    serverBaseUrl: `${origin}/rest`,
    pageOrigin: origin,
    crossOriginAttr: 'anonymous',
    fetchImpl: async () => { throw new TypeError('Failed to fetch (CORS)'); },
  });
  assert.deepEqual(thrown, { eligible: false, reason: 'cors-blocked' });
});

test('artist biography: getArtistBio uses authenticatedFetch read-only, validates schema, and rejects 401/403/malformed', async () => {
  const calls = [];
  let nextStatus = 200;
  let nextBody = {
    dj_name: 'Charlotte de Witte',
    real_name: 'Charlotte de Witte',
    bio: 'Belgian techno DJ and producer.\n\nFounder of KNTXT.',
    image_url: 'https://music.cyberspeeze.online/static/dj/cdw.jpg',
    logo_url: '/static/logos/cdw.png',
    genres: 'Techno, Acid Techno',
    additional_genres: 'techno, Hard Techno',
    known_events: 'Awakenings, Tomorrowland',
    festival_history: 'Time Warp, Awakenings',
    livesets: [{ id: '1' }, { id: '2' }],
  };

  const { parseArtistBioResponse, getArtistBio } = await loadTs('src/services/discoveryApi.ts', {
    './authService': {
      authenticatedFetch: async (url, init) => {
        calls.push({ url, init });
        return {
          ok: nextStatus >= 200 && nextStatus < 300,
          status: nextStatus,
          json: async () => nextBody,
        };
      },
    },
    './cache': { get: async () => null, set: async () => {}, del: async () => {}, TTL: { FESTIVAL: 1, TRACKLIST: 1 } },
    './subsonic': { getCoverUrl: id => id, getAlbumList: async () => ({}), getSearch3: async () => ({}) },
  });

  // Valid populated payload via authenticatedFetch
  const bio = await getArtistBio('Charlotte de Witte');
  assert.equal(calls.length, 1);
  assert.match(calls[0].url, /\/api\/discover\/dj\/Charlotte%20de%20Witte$/);
  assert.doesNotMatch(calls[0].url, /refresh=/, 'must remain strictly read-only');
  assert.equal(bio.djName, 'Charlotte de Witte');
  assert.equal(bio.livesetCount, 2);
  assert.deepEqual(bio.genres, ['Techno', 'Acid Techno', 'Hard Techno']);
  assert.deepEqual(bio.knownEvents, ['Awakenings', 'Tomorrowland']);
  assert.deepEqual(bio.festivalHistory, ['Time Warp', 'Awakenings']);

  // Auth rejection (401/403) surfaces clean error without leaking payload
  nextStatus = 401;
  await assert.rejects(() => getArtistBio('Charlotte de Witte'), /Artist biography unavailable \(401\)/);
  nextStatus = 403;
  await assert.rejects(() => getArtistBio('Charlotte de Witte'), /Artist biography unavailable \(403\)/);
  nextStatus = 200;

  // Empty valid backend response (as returned when uncached in SQLite)
  const empty = parseArtistBioResponse({
    dj_name: 'New Artist',
    real_name: '',
    bio: '',
    image_url: '',
    logo_url: '',
    genres: '',
    known_events: '',
    festival_history: '',
    additional_genres: '',
    livesets: [],
  }, 'New Artist');
  assert.ok(empty);
  assert.equal(empty.bio, '');
  assert.deepEqual(empty.genres, []);
  assert.equal(empty.livesetCount, 0);

  // Unsafe URL schemes are stripped
  const unsafe = parseArtistBioResponse({ dj_name: 'X', bio: 'ok', image_url: 'javascript:alert(1)', logo_url: 'data:text/html,hi' }, 'X');
  assert.equal(unsafe.imageUrl, '');
  assert.equal(unsafe.logoUrl, '');

  // Malformed payloads rejected
  assert.equal(parseArtistBioResponse(null, 'X'), null);
  assert.equal(parseArtistBioResponse([], 'X'), null);
  assert.equal(parseArtistBioResponse({ unrelated: true }, 'X'), null);
  assert.equal(parseArtistBioResponse({ dj_name: 'X', bio: 123 }, 'X'), null);
  assert.equal(parseArtistBioResponse({ dj_name: 'X', livesets: 'not-an-array' }, 'X'), null);
});

test('whole shelf: catalogueLogic normalizes IDs, deduplicates pages/search3, and keeps filter/sort honest', async () => {
  const logic = await loadTs('src/whitelabel/lib/catalogueLogic.ts');
  const cover = id => `cover:${id}`;

  const parsed = logic.normalizeSearch3Response({
    searchResult3: {
      album: [
        { id: ' alb-1 ', name: 'DJ One @ Awakenings', artist: 'DJ One', duration: 5400, coverArt: 'c1' },
        { id: '   ', name: 'Invalid empty id', artist: 'Nobody', duration: 100 },
      ],
      song: [
        { id: 'song-1', albumId: 'alb-1', title: 'Duplicate via song', artist: 'DJ One', duration: 5400 },
        { id: 'song-2', albumId: ' alb-2 ', album: 'DJ Two – Home Session', title: 'Track', artist: 'DJ Two', duration: 2400 },
        { id: 'song-3', title: 'Standalone Song Set', artist: 'DJ Three', duration: 8000 },
      ],
      artist: [
        { id: 'ar-1', name: 'DJ One', albumCount: 4 },
        { id: 'ar-dup', name: 'dj one', albumCount: 2 },
      ],
    },
  }, cover);

  assert.equal(parsed.rawAlbumCount, 2);
  assert.deepEqual(parsed.sets.map(s => s.id), ['alb-1', 'alb-2', 'song-3']);
  assert.equal(parsed.sets[0].title, 'DJ One @ Awakenings', 'album metadata wins over duplicate song');
  assert.equal(parsed.sets[1].songId, 'song-2');
  assert.equal(parsed.artists.length, 1);

  // Merge pages without duplicates (and duplicate-only page adds 0 items)
  const page1 = [{ id: 'alb-1', title: 'Loaded' }];
  const merged = logic.mergeSetsById(
    page1,
    [{ id: ' alb-1 ', title: 'Duplicate' }, { id: 'alb-2', title: 'Page 2' }],
  );
  assert.deepEqual(merged.map(s => s.id), ['alb-1', 'alb-2']);
  assert.equal(merged[0].title, 'Loaded');
  const dupOnly = logic.mergeSetsById(merged, [{ id: 'alb-1', title: 'Dup' }, { id: 'alb-2', title: 'Dup2' }]);
  assert.equal(dupOnly.length - merged.length, 0, 'duplicate-only page reports zero added items');

  // Filter & sort honesty on merged search pool
  const pool = [
    { id: 'a', artist: 'Zeta', title: 'Set A', duration: 2400, catNo: 'BM-001', festivalName: null, coverArt: '' },
    { id: 'b', artist: 'Alpha', title: 'Set B', duration: 7500, catNo: 'BM-002', festivalName: 'Awakenings', coverArt: '' },
    { id: 'c', artist: 'Mid', title: 'Set C', duration: 4000, catNo: 'BM-003', festivalName: null, coverArt: '' },
  ];
  assert.deepEqual(logic.applyFilterAndSort(pool, 'lt1', 'new', []).map(s => s.id), ['a']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'gt2', 'new', []).map(s => s.id), ['b']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'nofest', 'az', []).map(s => s.id), ['c', 'a']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'all', 'long', []).map(s => s.id), ['b', 'c', 'a']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'bag', 'new', ['c']).map(s => s.id), ['c']);

  // New filters: unplayed and offline (with predicates + missing-predicate fallback)
  const progressed = new Set(['b']);
  const offline = new Set(['a', 'c']);
  const preds = { hasProgress: id => progressed.has(id), isOffline: id => offline.has(id) };
  assert.deepEqual(logic.applyFilterAndSort(pool, 'unplayed', 'new', [], preds).map(s => s.id), ['a', 'c']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'offline', 'new', [], preds).map(s => s.id), ['a', 'c']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'offline', 'az', [], preds).map(s => s.id), ['c', 'a']);
  // Missing predicate must return the list unchanged (never silently empty)
  assert.deepEqual(logic.applyFilterAndSort(pool, 'unplayed', 'new', []).map(s => s.id), ['a', 'b', 'c']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'offline', 'new', []).map(s => s.id), ['a', 'b', 'c']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'unplayed', 'new', [], {}).map(s => s.id), ['a', 'b', 'c']);
  assert.deepEqual(logic.applyFilterAndSort(pool, 'offline', 'new', [], {}).map(s => s.id), ['a', 'b', 'c']);
});

test('wlPlayed: mark/read/clear, ignores invalid inputs, survives junk/missing storage, caps at 300 oldest-first', async () => {
  const played = await loadTs('src/whitelabel/lib/wlPlayed.ts');
  const prevStorage = globalThis.localStorage;
  const store = new Map();
  globalThis.localStorage = {
    getItem: k => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => { store.set(k, String(v)); },
    removeItem: k => { store.delete(k); },
  };
  try {
    assert.equal(played.hasPlaybackProgress('set-1'), false);
    assert.deepEqual(played.listPlayedSets(), {});

    // Ignore empty ids and positions <= 0 or non-finite
    played.markSetPlayed('', 120, 1000);
    played.markSetPlayed('   ', 120, 1000);
    played.markSetPlayed('set-1', 0, 1000);
    played.markSetPlayed('set-1', -5, 1000);
    played.markSetPlayed('set-1', Number.NaN, 1000);
    assert.equal(played.hasPlaybackProgress('set-1'), false);
    assert.deepEqual(played.listPlayedSets(), {});

    // Mark, read, overwrite, clear
    played.markSetPlayed('set-1', 42.5, 1000);
    assert.equal(played.hasPlaybackProgress('set-1'), true);
    assert.deepEqual(played.listPlayedSets()['set-1'], { pos: 42.5, at: 1000 });
    played.clearSetPlayed('set-1');
    assert.equal(played.hasPlaybackProgress('set-1'), false);
    assert.deepEqual(played.listPlayedSets(), {});

    // Junk localStorage never throws
    store.set(played.WL_PLAYED_KEY, '{not valid json');
    assert.equal(played.hasPlaybackProgress('set-1'), false);
    assert.deepEqual(played.listPlayedSets(), {});
    store.set(played.WL_PLAYED_KEY, JSON.stringify(['not', 'an', 'object']));
    assert.deepEqual(played.listPlayedSets(), {});
    store.set(played.WL_PLAYED_KEY, JSON.stringify({
      good: { pos: 15, at: 500 },
      zero: { pos: 0, at: 500 },
      badAt: { pos: 15, at: 'nope' },
      '': { pos: 15, at: 500 },
    }));
    assert.deepEqual(played.listPlayedSets(), { good: { pos: 15, at: 500 } });

    // Cap at 300 entries, evicting oldest `at`
    store.clear();
    for (let i = 1; i <= 305; i++) {
      played.markSetPlayed(`set-${i}`, i, 10_000 + i);
    }
    const all = played.listPlayedSets();
    assert.equal(Object.keys(all).length, 300);
    for (let i = 1; i <= 5; i++) {
      assert.equal(played.hasPlaybackProgress(`set-${i}`), false, `oldest entry set-${i} should be evicted`);
    }
    assert.equal(played.hasPlaybackProgress('set-6'), true);
    assert.equal(played.hasPlaybackProgress('set-305'), true);

    // Unavailable / throwing localStorage never throws
    globalThis.localStorage = {
      getItem: () => { throw new Error('SecurityError'); },
      setItem: () => { throw new Error('QuotaExceededError'); },
    };
    assert.equal(played.hasPlaybackProgress('set-305'), false);
    assert.deepEqual(played.listPlayedSets(), {});
    assert.doesNotThrow(() => played.markSetPlayed('set-x', 99, 1000));
    assert.doesNotThrow(() => played.clearSetPlayed('set-x'));
  } finally {
    if (prevStorage === undefined) delete globalThis.localStorage;
    else globalThis.localStorage = prevStorage;
  }
});
