import { expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';

// =====================================================================================
// Shared fixture harness for the White Label browser tests (LOCAL preview build only).
// SYNTHETIC FIXTURES ONLY. Every request to the production host is answered by a fixture
// tagged `x-fixture: 1`; every other non-local host is ABORTED; /app/ is aborted; local
// /api/* gets a 404. A leaked production response, an external request, a page error or
// an unexpected console error fails the test (see `clean`).
// =====================================================================================

export const PROD_HOST = 'music.cyberspeeze.online';
export const SCREEN_DIR = 'docs/wl-slice/screens';
export const BOOTH_SCREEN_DIR = 'docs/wl-booth/screens';
mkdirSync(SCREEN_DIR, { recursive: true });
mkdirSync(BOOTH_SCREEN_DIR, { recursive: true });

export const FESTIVALS = ['Awakenings', 'Tomorrowland', 'Time Warp', 'Dekmantel'];
// 20 synthetic "recent sets". Every name contains "Fixture" so screenshots cannot be
// mistaken for the real library.
export const ALBUMS = Array.from({ length: 20 }, (_, i) => {
  const n = String(i + 1).padStart(2, '0');
  const fest = i % 3 === 2 ? null : FESTIVALS[i % FESTIVALS.length];
  return {
    id: `fx-album-${n}`,
    name: fest ? `Fixture DJ ${n} @ ${fest} 2026` : `Fixture DJ ${n} – Home Session ${n}`,
    artist: `Fixture DJ ${n}`,
    duration: i === 0 ? 600 : 3600 + i * 600,
    year: 2026,
    coverArt: `fx-album-${n}`,
    song: [{ id: `fx-song-${n}`, albumId: `fx-album-${n}`, title: `Fixture set ${n}`, duration: i === 0 ? 600 : 3600 + i * 600 }],
  };
});
export const AWAKENINGS = ALBUMS.filter(a => a.name.includes('Awakenings')).length;
export const UNSORTED = ALBUMS.filter(a => !FESTIVALS.some(f => a.name.includes(f))).length;
export const PLAY = ALBUMS[0]; // 600 s fixture set with audio + tracklist
export const PHOTO_IDS = new Set(['fx-album-01', 'fx-album-04', 'fx-album-07']);
export const TRACKS = [
  { title: 'Opening Fixture Groove', artist: 'Fixture Artist A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 90 },
  { title: 'Second Fixture Tune', artist: 'Fixture Artist B', timeSec: 180 },
  { title: 'Third Fixture Tune', artist: 'Fixture Artist C', timeSec: 300 },
  { title: 'Closing Fixture Track', artist: 'Fixture Artist D', timeSec: 450 },
];

// Extra synthetic set, NOT in the recent-sets feed (library counts stay 20): reachable only by
// URL / getAlbum. 600 s, 24 tracks every 25 s (every 6th an ID) so the booth sheet scrolls.
export const LONG = {
  id: 'fx-album-long', name: 'Fixture DJ 21 – Long Tracklist Session', artist: 'Fixture DJ 21', duration: 600, year: 2026,
  coverArt: 'fx-album-04', song: [{ id: 'fx-song-long', albumId: 'fx-album-long', title: 'Fixture long set', duration: 600 }],
};
export const LONG_TRACKS = Array.from({ length: 24 }, (_, i) => (i % 6 === 5
  ? { title: 'ID', artist: 'ID', timeSec: i * 25 }
  : { title: `Long Fixture Tune ${String(i + 1).padStart(2, '0')}`, artist: `Fixture Artist L${i + 1}`, timeSec: i * 25 }));

// Second page of synthetic albums (returned for getAlbumList2 offset=20).
export const EXTRA_ALBUMS = Array.from({ length: 12 }, (_, i) => {
  const num = 21 + i;
  const n = String(num).padStart(2, '0');
  const fest = i % 3 === 0 ? null : FESTIVALS[i % FESTIVALS.length];
  return {
    id: `fx-album-${n}`,
    name: fest ? `Fixture DJ ${n} @ ${fest} 2026` : `Fixture DJ ${n} – Late Session ${n}`,
    artist: `Fixture DJ ${n}`,
    duration: 2400 + i * 500,
    year: 2026,
    coverArt: `fx-album-${n}`,
    song: [{ id: `fx-song-${n}`, albumId: `fx-album-${n}`, title: `Fixture set ${n}`, duration: 2400 + i * 500 }],
  };
});

// Server-only search album (not in page 1 or page 2 of getAlbumList2; reachable via search3).
export const SEARCH_ONLY_ALBUM = {
  id: 'fx-album-search-99',
  name: 'Fixture Vault Artist @ Dekmantel 2026',
  artist: 'Fixture Vault Artist',
  duration: 2700,
  year: 2026,
  coverArt: 'fx-album-01',
  song: [{ id: 'fx-song-search-99', albumId: 'fx-album-search-99', title: 'Fixture Vault Set', duration: 2700 }],
};

function silentWav(seconds: number) {
  const rate = 8000, bytes = seconds * rate; // 8-bit mono
  const data = Buffer.alloc(44 + bytes, 128);
  data.write('RIFF', 0); data.writeUInt32LE(36 + bytes, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate, 28); data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34); data.write('data', 36); data.writeUInt32LE(bytes, 40);
  return data;
}
function toneWav(seconds: number, percussive = false) {
  const rate = 8000, bytes = seconds * rate; // 8-bit unsigned mono PCM
  const data = Buffer.alloc(44 + bytes);
  data.write('RIFF', 0); data.writeUInt32LE(36 + bytes, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate, 28); data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34); data.write('data', 36); data.writeUInt32LE(bytes, 40);
  for (let i = 0; i < bytes; i++) {
    const t = i / rate;
    // Audible multi-band synthetic groove (bass + mid + treble) so analyser RMS and Butterchurn beat/wave buffers respond strongly.
    const beat = percussive ? (t % 0.5 < 0.12 ? 0.95 : 0.13) : 0.65 + 0.35 * Math.sin(2 * Math.PI * 2.06 * t);
    const sample = beat * (0.45 * Math.sin(2 * Math.PI * 110 * t) + 0.35 * Math.sin(2 * Math.PI * 260 * t) + 0.2 * Math.sin(2 * Math.PI * 520 * t));
    data[44 + i] = Math.max(0, Math.min(255, Math.round(128 + sample * 105)));
  }
  return data;
}
const wav = silentWav(600);
const tone = toneWav(300);
const pulse = toneWav(60, true);
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
function fixtureArt(id: string) {
  const hue = (parseInt(id.slice(-2), 10) * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="hsl(${hue} 70% 45%)"/><circle cx="210" cy="90" r="80" fill="hsl(${(hue + 140) % 360} 80% 60%)"/><text x="290" y="60" text-anchor="end" font-family="monospace" font-size="14" fill="#fff">SYNTHETIC ART</text></svg>`;
}

export interface Watch {
  leaks: string[];
  external: string[];
  appScope: string[];
  pageErrors: string[];
  consoleErrors: string[];
  bioRequests: string[];
  searchRequests: string[];
  albumListRequests: string[];
  /** Recorded as `METHOD url` so a spec can tell a POST from a list read. */
  favouriteMomentRequests: string[];
  importRequests: Array<{ method: string; pathname: string; body: unknown }>;
  bugReportRequests: Array<{ method: string; pathname: string; hasAuth: boolean; body: unknown }>;
  /** `POST savePlayQueue` writes this client sent (cross-device handover must not clobber). */
  playQueueWrites: string[];
}

export interface FixtureOptions {
  /** Synthetic saved play-queue position (seconds) for the restored set (defaults to PLAY). */
  restoreAt?: number;
  /** Optional synthetic album id to restore from playQueue (defaults to PLAY.id). */
  restoreSetId?: string;
  /**
   * Cross-device handover: expose `window.__wlSetPlayQueue(setId, seconds)` so a spec can
   * make another device's save appear on the server while this page stays open.
   */
  playQueueSwitchable?: boolean;
  /** 'error': every tracklist endpoint answers 500 (the existing service then reports no tracklist). */
  tracklist?: 'ok' | 'error';
  /** Serve audible sine-wave WAV instead of silent WAV (for real WebAudio analyser tests). */
  toneAudio?: boolean;
  /** Sharp, regular bass onsets plus a quiet bed to verify beat-aligned rotation. */
  pulseAudio?: boolean;
  /** Route Subsonic `/rest/*` on the same origin (`http://127.0.0.1:4185/rest`), matching deployed Go (`go.beatmonkey.online`). */
  sameOriginAudio?: boolean;
  /** Simulate HEAD 405 on `/rest/stream.view` to verify `GET Range: bytes=0-0` probe fallback. */
  streamHead405?: boolean;
  /** Simulate an unverified cross-origin redirect on `/rest/stream.view` probe. */
  streamHeadRedirectCrossOrigin?: boolean;
  /** Control GET /api/discover/dj/:djName response mode. */
  artistBio?: 'ok' | 'empty' | 'error' | 'malformed';
  /** Add older editions across two index pages for the festival crate browser tests. */
  crateEditions?: boolean;
  /** Fail getAlbumList2 when offset > 0. */
  page2Error?: boolean;
  /** Fail search3 requests with 500. */
  searchError?: boolean;
  /** Fail search3 requests when albumOffset > 0 (page 2+ pagination error). */
  searchPage2Error?: boolean;
  /** Artificial delay in ms keyed by lower-cased search3 query (for stale-response tests). */
  searchDelayByQuery?: Record<string, number>;
  /** Console errors that a specific test deliberately provokes (e.g. the 500s above). */
  allowConsole?: RegExp[];
  /**
   * Favourite moment writes: 'ok' acknowledges and returns the created item, 'error'
   * answers 500 so the offline outbox keeps the action queued and retries it.
   */
  favouriteWrites?: 'ok' | 'error';
  /** Fail POST /api/youtube/download and /api/soundcloud/jobs with 500. */
  importError?: boolean | string;
}

export async function fixtures(context: BrowserContext, page: Page, options: FixtureOptions = {}): Promise<Watch> {
  const watch: Watch = {
    leaks: [], external: [], appScope: [], pageErrors: [], consoleErrors: [],
    bioRequests: [], searchRequests: [], albumListRequests: [], favouriteMomentRequests: [],
    importRequests: [], bugReportRequests: [], playQueueWrites: [],
  };
  // Mutable play queue: another device writing to the account while this page is open.
  let playQueue: { setId?: string; at?: number } = { setId: options.restoreSetId, at: options.restoreAt };
  if (options.playQueueSwitchable) {
    await page.exposeFunction('__wlSetPlayQueue', (setId: string, at: number) => {
      playQueue = { setId, at };
    });
  }
  page.on('response', r => {
    const u = new URL(r.url());
    if (u.hostname === PROD_HOST && r.headers()['x-fixture'] !== '1') watch.leaks.push(r.url());
  });
  page.on('pageerror', e => watch.pageErrors.push(e.message));
  page.on('console', m => {
    if (m.type() !== 'error') return;
    const where = m.location()?.url || '';
    // Known, expected: the existing auth service probes same-origin /api/auth/* which the
    // static preview server does not serve (fixture answers 404/401). Anything else counts.
    if (/Failed to load resource/.test(m.text()) && /127\.0\.0\.1:4185\/api\/auth\//.test(where)) return;
    if (options.allowConsole?.some(re => re.test(`${m.text()} @ ${where}`))) return;
    watch.consoleErrors.push(`${m.text()} @ ${where}`);
  });
  await context.addInitScript(({ sameOriginAudio }) => {
    if (sameOriginAudio) {
      try { localStorage.setItem('bm_server', `${window.location.origin}/rest`); } catch {}
    }
    const Original = window.Audio;
    const Wrapped = function (...args: ConstructorParameters<typeof Audio>) {
      const a = new Original(...args); (window as any).__fixtureAudio = a; return a;
    };
    Wrapped.prototype = Original.prototype;
    window.Audio = Wrapped as typeof Audio;
    (window as any).__opened = [];
    (window as any).__shared = [];
    (window as any).__mediaSourceCount = 0;
    (window as any).__audioContextCount = 0;
    (window as any).__newFunctionCount = 0;
    const OrigFunction = window.Function;
    const WrappedFunction = new Proxy(OrigFunction, {
      construct(target, args, newTarget) {
        (window as any).__newFunctionCount += 1;
        return Reflect.construct(target, args, newTarget);
      },
      apply(target, thisArg, args) {
        (window as any).__newFunctionCount += 1;
        return Reflect.apply(target, thisArg, args);
      },
    });
    window.Function = WrappedFunction;
    const OrigCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (OrigCtx && OrigCtx.prototype?.createMediaElementSource) {
      const origCreate = OrigCtx.prototype.createMediaElementSource;
      OrigCtx.prototype.createMediaElementSource = function (...args: [HTMLMediaElement]) {
        (window as any).__mediaSourceCount += 1;
        return origCreate.apply(this, args);
      };
      const WrappedCtx = new Proxy(OrigCtx, {
        construct(target, args, newTarget) {
          (window as any).__audioContextCount += 1;
          return Reflect.construct(target, args, newTarget);
        },
      });
      window.AudioContext = WrappedCtx;
    }
    window.open = ((url?: string | URL) => { (window as any).__opened.push(String(url)); return null; }) as typeof window.open;
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { (window as any).__shared.push(data); } });
  }, { sameOriginAudio: Boolean(options.sameOriginAudio) });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const isSameOriginRest = options.sameOriginAudio && url.hostname === '127.0.0.1' && url.pathname.startsWith('/rest/');
    if (url.hostname === '127.0.0.1' && !isSameOriginRest) {
      if (url.pathname.startsWith('/app/')) { watch.appScope.push(url.pathname); await route.abort(); return; }
      if (url.pathname === '/api/cast/stream') {
        // Signed cast stream: same-origin audio so the booth can swap <audio>.src for real.
        const castBuf = options.toneAudio ? tone : wav;
        await route.fulfill({ status: 200, headers: { 'Cache-Control': 'no-store', 'x-fixture': '1', 'Accept-Ranges': 'bytes' }, contentType: 'audio/wav', body: castBuf });
        return;
      }
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"local fixture: not served"}' }); return; }
      await route.continue(); return;
    }
    if (!isSameOriginRest && url.hostname !== PROD_HOST) {
      if (options.streamHeadRedirectCrossOrigin && url.hostname === 'unverified-cdn.invalid') {
        await route.fulfill({ status: 200, headers: { 'Cache-Control': 'no-store' }, contentType: 'audio/wav', body: Buffer.alloc(0) });
        return;
      }
      watch.external.push(req.url()); await route.abort(); return;
    }
    const headers = isSameOriginRest
      ? { 'Cache-Control': 'no-store', 'x-fixture': '1' }
      : { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Cache-Control': 'no-store', 'x-fixture': '1' };
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    const json = (v: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(v) });
    const sub = (v: object) => json({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...v } });
    const method = url.pathname.split('/').at(-1)?.replace(/\.view$/, '');
    if (url.pathname.startsWith('/rest/')) {
      if (method === 'stream') {
        if (req.method() === 'HEAD') {
          if (options.streamHeadRedirectCrossOrigin) {
            await route.fulfill({ status: 302, headers: { ...headers, Location: 'https://unverified-cdn.invalid/stream.wav' } });
            return;
          }
          if (options.streamHead405) {
            await route.fulfill({ status: 405, headers });
            return;
          }
          const audioBuf = options.pulseAudio ? pulse : options.toneAudio ? tone : wav;
          await route.fulfill({ status: 200, headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Length': String(audioBuf.length) }, contentType: 'audio/wav', body: Buffer.alloc(0) });
          return;
        }
        const audioBuf = options.pulseAudio ? pulse : options.toneAudio ? tone : wav;
        const range = req.headers().range;
        if (range) {
          const m = /^bytes=(\d+)-(\d*)/.exec(range);
          const start = Number(m?.[1] || 0), end = Math.min(audioBuf.length - 1, m?.[2] ? Number(m[2]) : audioBuf.length - 1);
          await route.fulfill({ status: 206, headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${audioBuf.length}` }, contentType: 'audio/wav', body: audioBuf.subarray(start, end + 1) });
        } else await route.fulfill({ status: 200, headers: { ...headers, 'Accept-Ranges': 'bytes' }, contentType: 'audio/wav', body: audioBuf });
        return;
      }
      if (method === 'getCoverArt') {
        const id = url.searchParams.get('id') || '';
        if (PHOTO_IDS.has(id)) await route.fulfill({ status: 200, headers, contentType: 'image/svg+xml', body: fixtureArt(id) });
        else await route.fulfill({ status: 200, headers, contentType: 'image/png', body: PIXEL }); // "no artwork" placeholder
        return;
      }
      if (method === 'ping') { await sub({}); return; }
      if (method === 'getAlbumList2') {
        watch.albumListRequests.push(req.url());
        const offset = Number(url.searchParams.get('offset') || 0);
        const size = Number(url.searchParams.get('size') || 20);
        if (offset > 0 && options.page2Error) {
          await json({ detail: 'synthetic page error' }, 500);
          return;
        }
        const shelf = [...ALBUMS, ...EXTRA_ALBUMS];
        if (options.crateEditions) {
          shelf[0] = { ...ALBUMS[0], name: 'Fixture DJ 01 @ EDC Las Vegas 2026' };
          shelf.push(
            { ...ALBUMS[0], id: 'fx-edc-mexico', name: 'Fixture DJ 01 @ EDC Mexico 2025' },
            { ...ALBUMS[0], id: 'fx-ultra-miami', name: 'Fixture DJ 01 @ Ultra Music Festival Miami 2025' },
            ...Array.from({ length: 68 }, (_, i) => ({ ...ALBUMS[0], id: `fx-filler-${i}`, name: `Filler recording ${i}` })),
            { ...ALBUMS[0], id: 'fx-edc-thailand', name: 'Fixture DJ 01 @ Electric Daisy Carnival Thailand 2025' },
            { ...ALBUMS[0], id: 'fx-ultra-europe', name: 'Fixture DJ 01 @ Ultra Europe 2025' },
            { ...ALBUMS[0], id: 'fx-brooklyn-1', name: 'Fixture DJ 01 @ Brooklyn Storehouse' },
            { ...ALBUMS[0], id: 'fx-brooklyn-2', name: 'Fixture DJ 02 live at Brooklyn Storehouse' },
          );
        }
        const slice = shelf.slice(offset, offset + size).map(({ song: _s, ...a }) => a);
        await sub({ albumList2: { album: slice } });
        return;
      }
      if (method === 'search3') {
        watch.searchRequests.push(req.url());
        const q = (url.searchParams.get('query') || '').trim().toLowerCase();
        const delay = options.searchDelayByQuery?.[q] ?? 0;
        if (delay > 0) await new Promise(r => setTimeout(r, delay));
        if (options.searchError) {
          await json({ detail: 'synthetic search error' }, 500);
          return;
        }
        const albumOffset = Number(url.searchParams.get('albumOffset') || 0);
        const albumCount = Number(url.searchParams.get('albumCount') || 20);
        const songCount = Number(url.searchParams.get('songCount') ?? 20);
        if (albumOffset > 0 && options.searchPage2Error) {
          await json({ detail: 'synthetic search page error' }, 500);
          return;
        }
        const pool = [...ALBUMS, ...EXTRA_ALBUMS, SEARCH_ONLY_ALBUM];
        const matched = q
          ? pool.filter(a => `${a.artist} ${a.name}`.toLowerCase().includes(q))
          : [];
        const albums = matched.slice(albumOffset, albumOffset + albumCount).map(({ song: _s, ...a }) => a);
        const songs = songCount > 0
          ? matched.slice(0, Math.min(songCount, 5)).map(a => ({ ...a.song[0], artist: a.artist, album: a.name }))
          : [];
        await sub({ searchResult3: { album: albums, song: songs, artist: [] } });
        return;
      }
      if (method === 'getAlbum') { const a = [...ALBUMS, ...EXTRA_ALBUMS, LONG, SEARCH_ONLY_ALBUM].find(x => x.id === url.searchParams.get('id')); await sub(a ? { album: a } : {}); return; }
      if (method === 'getSong') { const s = [...ALBUMS, ...EXTRA_ALBUMS, LONG, SEARCH_ONLY_ALBUM].flatMap(a => a.song).find(x => x.id === url.searchParams.get('id')); await sub(s ? { song: s } : {}); return; }
      if (method === 'getPlayQueue') {
        const target = (playQueue.setId ? ALBUMS.find(a => a.id === playQueue.setId) : null) ?? PLAY;
        await sub(playQueue.at
          ? { playQueue: { current: target.song[0].id, position: playQueue.at * 1000, entry: [{ id: target.song[0].id, albumId: target.id, title: target.song[0].title }], changed: new Date().toISOString(), changedBy: 'fixture-device' } }
          : {});
        return;
      }
      if (method === 'savePlayQueue') {
        watch.playQueueWrites.push(req.url());
        await sub({});
        return;
      }
      if (method === 'getStarred2') { await sub({ starred2: { album: [ALBUMS[3], ALBUMS[5]].map(({ song: _s, ...a }) => a), song: [] } }); return; }
      await sub({}); return; // savePlayQueue/star/unstar etc.: acknowledged, nothing stored
    }
    if (url.pathname === '/api/favorites/moments' && req.method() !== 'GET') {
      watch.favouriteMomentRequests.push(`${req.method()} ${req.url()}`);
      if (options.favouriteWrites === 'error') { await json({ detail: 'synthetic favourite write failure' }, 500); return; }
      const body = req.postDataJSON() as Record<string, unknown> | null;
      await json({
        item: {
          moment_key: 'fixture-moment-new',
          set_id: typeof body?.set_id === 'string' ? body.set_id : ALBUMS[1].id,
          media_id: null,
          start_seconds: typeof body?.start_seconds === 'number' ? body.start_seconds : 0,
          artist: typeof body?.artist === 'string' ? body.artist : 'Fixture Artist',
          title: typeof body?.title === 'string' ? body.title : 'Fixture Tune',
          remix: null,
          display_time: typeof body?.display_time === 'string' ? body.display_time : '0:00',
          set_title: typeof body?.set_title === 'string' ? body.set_title : ALBUMS[1].name,
          dj_name: typeof body?.dj_name === 'string' ? body.dj_name : ALBUMS[1].artist,
          created_at: '2026-12-10 12:00:00',
        },
      });
      return;
    }
    if (url.pathname.startsWith('/api/favorites/moments/') && req.method() === 'DELETE') {
      watch.favouriteMomentRequests.push(`${req.method()} ${req.url()}`);
      if (options.favouriteWrites === 'error') { await json({ detail: 'synthetic favourite write failure' }, 500); return; }
      await json({ ok: true });
      return;
    }
    if (url.pathname === '/api/favorites/moments') {
      watch.favouriteMomentRequests.push(`${req.method()} ${req.url()}`);
      await json({
        items: [{
          moment_key: 'fixture-moment-1',
          set_id: ALBUMS[1].id,
          media_id: null,
          start_seconds: 180,
          artist: 'Fixture Artist B',
          title: 'Second Fixture Tune',
          remix: null,
          raw_title: null,
          display_time: '03:00',
          set_title: ALBUMS[1].name,
          dj_name: ALBUMS[1].artist,
          created_at: '2026-12-01 10:00:00',
        }],
        total: 1,
      });
      return;
    }
    if (url.pathname === '/api/festivals') { await json(FESTIVALS.map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g, '-'), logo: '', date: '2026', description: 'Synthetic fixture festival', stages: [] }))); return; }
    if (url.pathname.startsWith('/api/festivals/logo/')) {
      const name = decodeURIComponent(url.pathname.slice('/api/festivals/logo/'.length));
      if (FESTIVALS.some(f => f.toLowerCase() === name.toLowerCase())
          || (options.crateEditions && name === 'EDC Las Vegas')) {
        await route.fulfill({ status: 200, headers, contentType: 'image/png', body: PIXEL });
      } else {
        await json({ detail: 'Festival logo not found' }, 404);
      }
      return;
    }
    if (url.pathname === '/api/discover/djs') { await json({ djs: Array.from({ length: 8 }, (_, i) => ({ dj_name: `Fixture DJ ${String(i + 1).padStart(2, '0')}`, liveset_count: 2 + i, genres: 'Techno, House' })) }); return; }
    if (url.pathname.startsWith('/api/discover/dj/')) {
      watch.bioRequests.push(req.url());
      const djName = decodeURIComponent(url.pathname.slice('/api/discover/dj/'.length));
      const mode = options.artistBio ?? 'ok';
      if (mode === 'error') { await json({ detail: 'synthetic bio failure' }, 500); return; }
      if (mode === 'malformed') { await json({ unexpected: 42 }); return; }
      if (mode === 'empty') {
        await json({
          dj_name: djName,
          real_name: '',
          bio: '',
          image_url: '',
          logo_url: '',
          genres: '',
          known_events: '',
          festival_history: '',
          additional_genres: '',
          livesets: [],
        });
        return;
      }
      await json({
        dj_name: djName,
        real_name: `${djName} Real`,
        bio: `${djName} is a synthetic fixture artist for hermetic regression testing.\n\nKnown for long club sets.`,
        image_url: '',
        logo_url: '',
        genres: 'Techno, Minimal',
        known_events: 'Awakenings, Time Warp',
        festival_history: 'Dekmantel',
        additional_genres: 'House',
        livesets: [{ id: PLAY.id, title: PLAY.name }],
      });
      return;
    }
    if (options.tracklist === 'error' && /^\/api\/(tracklists\/|tracklist\/|scrape\/)/.test(url.pathname)) { await json({ detail: 'synthetic fixture failure' }, 500); return; }
    if (url.pathname.startsWith('/api/tracklists/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1) || '');
      await json(id === PLAY.id ? TRACKS : id === LONG.id ? LONG_TRACKS : []);
      return;
    }
    if (url.pathname === '/api/tracklist/resolve') { await json({ found: false }); return; }
    if (url.pathname === '/api/cast/stream-token' && req.method() === 'POST') {
      // The signed url must live on the app origin (the preview server), not on the API host:
      // the booth swaps <audio>.src to it and the local fixture has to serve those bytes.
      const pageUrl = req.frame()?.page()?.url() || '';
      const appOrigin = pageUrl ? new URL(pageUrl).origin : url.origin;
      await json({
        url: `${appOrigin}/api/cast/stream?t=fixture-token`,
        expires_in: 21600,
        expires_at: '2026-12-11T00:00:00Z',
      });
      return;
    }
    if (url.pathname === '/api/identify-by-album' && req.method() === 'POST') {
      await json({
        success: true,
        artist: 'Fixture Identified Artist',
        title: 'Fixture Identified Track',
        album: 'Fixture White Label EP',
        spotify_url: 'https://open.spotify.com/track/fixture-id-01',
      });
      return;
    }
    if (url.pathname === '/api/recording/attribution') {
      await json({ added_by: url.searchParams.get('album_id') === PLAY.id ? 'Demo DJ Fan' : null });
      return;
    }
    if (url.pathname === '/api/recording/source') {
      // Set page menu: a verified video for the playing album, a search query otherwise.
      const albumId = url.searchParams.get('album_id') ?? '';
      const album = [...ALBUMS, ...EXTRA_ALBUMS, LONG].find(a => a.id === albumId);
      await json({
        found: Boolean(album && album.id === PLAY.id),
        youtube_url: album && album.id === PLAY.id ? 'https://www.youtube.com/watch?v=fixtureVideo' : null,
        search_query: album ? `${album.artist} ${album.name}` : 'fixture query',
        song_id: album?.song[0]?.id ?? null,
        album_id: albumId,
      });
      return;
    }
    if (url.pathname === '/api/youtube/download' && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown> | null;
      watch.importRequests.push({ method: req.method(), pathname: url.pathname, body });
      if (options.importError) {
        await json({ detail: typeof options.importError === 'string' ? options.importError : 'synthetic import failure' }, 500);
        return;
      }
      await json({
        ok: true,
        queued: true,
        job_id: 'fx-yt-job-1',
        status: 'queued',
        message: 'Import queued',
      }, 202);
      return;
    }
    if (url.pathname.startsWith('/api/youtube/download/job/') && req.method() === 'GET') {
      const jobId = decodeURIComponent(url.pathname.slice('/api/youtube/download/job/'.length));
      watch.importRequests.push({ method: req.method(), pathname: url.pathname, body: null });
      await json({
        job_id: jobId,
        status: 'completed',
        ok: 1,
        stdout: 'Fixture DJ 01 @ Awakenings 2026',
        message: 'Import complete',
      });
      return;
    }
    if (url.pathname === '/api/soundcloud/jobs' && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown> | null;
      watch.importRequests.push({ method: req.method(), pathname: url.pathname, body });
      if (options.importError) {
        await json({ detail: typeof options.importError === 'string' ? options.importError : 'synthetic import failure' }, 500);
        return;
      }
      await json({ job_id: 'fx-sc-job-1', status: 'queued' }, 202);
      return;
    }
    if (url.pathname.startsWith('/api/soundcloud/jobs/') && req.method() === 'GET') {
      const jobId = decodeURIComponent(url.pathname.slice('/api/soundcloud/jobs/'.length));
      watch.importRequests.push({ method: req.method(), pathname: url.pathname, body: null });
      await json({
        job_id: jobId,
        status: 'completed',
        message: 'Fixture DJ SoundCloud Live Set',
      });
      return;
    }
    if (url.pathname === '/api/bugreport' && req.method() === 'POST') {
      const body = req.postDataJSON() as Record<string, unknown> | null;
      const hasAuth = Boolean(req.headers()['authorization']);
      watch.bugReportRequests.push({ method: req.method(), pathname: url.pathname, hasAuth, body });
      await json({ status: 'ok', report_id: 101 });
      return;
    }
    await json({ detail: 'No synthetic fixture for this endpoint' }, 404);
  });
  return watch;
}

/** The startup splash covers the app for 4.2s; tapping it is the real user's "TAP TO SKIP". */
export async function skipSplash(page: Page) {
  const splash = page.getByTestId('wl-splash');
  if (await splash.count() === 0) return;
  await splash.click({ timeout: 3000 }).catch(() => undefined);
  await expect(splash).toHaveCount(0, { timeout: 5000 });
}

export async function login(page: Page) {
  await page.goto('/wl-dev/');
  await skipSplash(page);
  await page.getByLabel('Username', { exact: true }).fill('fixture-user');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-fixture-only'); // not a real credential
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}
export const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true });
export async function shot(page: Page, info: TestInfo, name: string, dir = SCREEN_DIR) {
  await page.screenshot({ path: `${dir}/${info.project.name}-${name}.png` });
}
export async function clean(watch: Watch, page: Page) {
  expect(watch.leaks, 'production responses without fixture tag').toEqual([]);
  expect(watch.external, 'unexpected external requests').toEqual([]);
  expect(watch.appScope, 'requests into the production /app/ scope').toEqual([]);
  expect(watch.pageErrors, 'uncaught page errors').toEqual([]);
  expect(watch.consoleErrors, 'console errors').toEqual([]);
  const sw = await page.evaluate(async () => ({ controlled: !!navigator.serviceWorker?.controller, regs: (await navigator.serviceWorker?.getRegistrations?.() ?? []).map(r => r.scope) }));
  expect(sw).toEqual({ controlled: false, regs: [] });
}