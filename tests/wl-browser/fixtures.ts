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

function silentWav(seconds: number) {
  const rate = 8000, bytes = seconds * rate; // 8-bit mono
  const data = Buffer.alloc(44 + bytes, 128);
  data.write('RIFF', 0); data.writeUInt32LE(36 + bytes, 4); data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24); data.writeUInt32LE(rate, 28); data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34); data.write('data', 36); data.writeUInt32LE(bytes, 40);
  return data;
}
const wav = silentWav(600);
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
function fixtureArt(id: string) {
  const hue = (parseInt(id.slice(-2), 10) * 47) % 360;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="300" height="300"><rect width="300" height="300" fill="hsl(${hue} 70% 45%)"/><circle cx="210" cy="90" r="80" fill="hsl(${(hue + 140) % 360} 80% 60%)"/><text x="290" y="60" text-anchor="end" font-family="monospace" font-size="14" fill="#fff">SYNTHETIC ART</text></svg>`;
}

export interface Watch { leaks: string[]; external: string[]; appScope: string[]; pageErrors: string[]; consoleErrors: string[] }

export interface FixtureOptions {
  /** Synthetic saved play-queue position (seconds) for the restored set (defaults to PLAY). */
  restoreAt?: number;
  /** Optional synthetic album id to restore from playQueue (defaults to PLAY.id). */
  restoreSetId?: string;
  /** 'error': every tracklist endpoint answers 500 (the existing service then reports no tracklist). */
  tracklist?: 'ok' | 'error';
  /** Console errors that a specific test deliberately provokes (e.g. the 500s above). */
  allowConsole?: RegExp[];
}

export async function fixtures(context: BrowserContext, page: Page, options: FixtureOptions = {}): Promise<Watch> {
  const watch: Watch = { leaks: [], external: [], appScope: [], pageErrors: [], consoleErrors: [] };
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
  await context.addInitScript(() => {
    const Original = window.Audio;
    const Wrapped = function (...args: ConstructorParameters<typeof Audio>) {
      const a = new Original(...args); (window as any).__fixtureAudio = a; return a;
    };
    Wrapped.prototype = Original.prototype;
    window.Audio = Wrapped as typeof Audio;
    (window as any).__opened = [];
    (window as any).__shared = [];
    window.open = ((url?: string | URL) => { (window as any).__opened.push(String(url)); return null; }) as typeof window.open;
    Object.defineProperty(navigator, 'share', { configurable: true, value: async (data: ShareData) => { (window as any).__shared.push(data); } });
  });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    if (url.hostname === '127.0.0.1') {
      if (url.pathname.startsWith('/app/')) { watch.appScope.push(url.pathname); await route.abort(); return; }
      if (url.pathname.startsWith('/api/')) { await route.fulfill({ status: 404, contentType: 'application/json', body: '{"detail":"local fixture: not served"}' }); return; }
      await route.continue(); return;
    }
    if (url.hostname !== PROD_HOST) { watch.external.push(req.url()); await route.abort(); return; }
    const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Cache-Control': 'no-store', 'x-fixture': '1' };
    if (req.method() === 'OPTIONS') { await route.fulfill({ status: 204, headers }); return; }
    const json = (v: unknown, status = 200) => route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(v) });
    const sub = (v: object) => json({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...v } });
    const method = url.pathname.split('/').at(-1)?.replace(/\.view$/, '');
    if (url.pathname.startsWith('/rest/')) {
      if (method === 'stream') {
        const range = req.headers().range;
        if (range) {
          const m = /^bytes=(\d+)-(\d*)/.exec(range);
          const start = Number(m?.[1] || 0), end = Math.min(wav.length - 1, m?.[2] ? Number(m[2]) : wav.length - 1);
          await route.fulfill({ status: 206, headers: { ...headers, 'Accept-Ranges': 'bytes', 'Content-Range': `bytes ${start}-${end}/${wav.length}` }, contentType: 'audio/wav', body: wav.subarray(start, end + 1) });
        } else await route.fulfill({ status: 200, headers: { ...headers, 'Accept-Ranges': 'bytes' }, contentType: 'audio/wav', body: wav });
        return;
      }
      if (method === 'getCoverArt') {
        const id = url.searchParams.get('id') || '';
        if (PHOTO_IDS.has(id)) await route.fulfill({ status: 200, headers, contentType: 'image/svg+xml', body: fixtureArt(id) });
        else await route.fulfill({ status: 200, headers, contentType: 'image/png', body: PIXEL }); // "no artwork" placeholder
        return;
      }
      if (method === 'ping') { await sub({}); return; }
      if (method === 'getAlbumList2') { await sub({ albumList2: { album: ALBUMS.map(({ song: _s, ...a }) => a) } }); return; }
      if (method === 'getAlbum') { const a = [...ALBUMS, LONG].find(x => x.id === url.searchParams.get('id')); await sub(a ? { album: a } : {}); return; }
      if (method === 'getSong') { const s = [...ALBUMS, LONG].flatMap(a => a.song).find(x => x.id === url.searchParams.get('id')); await sub(s ? { song: s } : {}); return; }
      if (method === 'getPlayQueue') {
        const target = (options.restoreSetId ? ALBUMS.find(a => a.id === options.restoreSetId) : null) ?? PLAY;
        await sub(options.restoreAt ? { playQueue: { current: target.song[0].id, position: options.restoreAt * 1000, entry: [{ id: target.song[0].id, albumId: target.id }] } } : {});
        return;
      }
      if (method === 'getStarred2') { await sub({ starred2: { album: [ALBUMS[3], ALBUMS[5]].map(({ song: _s, ...a }) => a), song: [] } }); return; }
      await sub({}); return; // savePlayQueue/star/unstar etc.: acknowledged, nothing stored
    }
    if (url.pathname === '/api/festivals') { await json(FESTIVALS.map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g, '-'), logo: '', date: '2026', description: 'Synthetic fixture festival', stages: [] }))); return; }
    if (url.pathname === '/api/discover/djs') { await json({ djs: Array.from({ length: 8 }, (_, i) => ({ dj_name: `Fixture DJ ${String(i + 1).padStart(2, '0')}`, liveset_count: 2 + i, genres: 'Techno, House' })) }); return; }
    if (options.tracklist === 'error' && /^\/api\/(tracklists\/|tracklist\/|scrape\/)/.test(url.pathname)) { await json({ detail: 'synthetic fixture failure' }, 500); return; }
    if (url.pathname.startsWith('/api/tracklists/')) {
      const id = decodeURIComponent(url.pathname.split('/').at(-1) || '');
      await json(id === PLAY.id ? TRACKS : id === LONG.id ? LONG_TRACKS : []);
      return;
    }
    if (url.pathname === '/api/tracklist/resolve') { await json({ found: false }); return; }
    await json({ detail: 'No synthetic fixture for this endpoint' }, 404);
  });
  return watch;
}

export async function login(page: Page) {
  await page.goto('/wl-dev/');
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

