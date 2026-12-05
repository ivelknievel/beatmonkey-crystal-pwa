import { test, expect, type BrowserContext, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';

// =====================================================================================
// White Label dev slice — browser tests against the LOCAL preview build (127.0.0.1:4185).
// SYNTHETIC FIXTURES ONLY. Every request to the production host is answered by a fixture
// tagged `x-fixture: 1`; every other non-local host is ABORTED. A leaked production
// response or an unexpected external request fails the test.
// =====================================================================================

const PROD_HOST = 'music.cyberspeeze.online';
const SCREEN_DIR = 'docs/wl-slice/screens';
mkdirSync(SCREEN_DIR, { recursive: true });

const FESTIVALS = ['Awakenings', 'Tomorrowland', 'Time Warp', 'Dekmantel'];
// 20 synthetic "recent sets". Every name contains "Fixture" so screenshots cannot be
// mistaken for the real library.
const ALBUMS = Array.from({ length: 20 }, (_, i) => {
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
const AWAKENINGS = ALBUMS.filter(a => a.name.includes('Awakenings')).length;
const UNSORTED = ALBUMS.filter(a => !FESTIVALS.some(f => a.name.includes(f))).length;
const PLAY = ALBUMS[0]; // 600 s fixture set with audio + tracklist
const PHOTO_IDS = new Set(['fx-album-01', 'fx-album-04', 'fx-album-07']);
const TRACKS = [
  { title: 'Opening Fixture Groove', artist: 'Fixture Artist A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 90 },
  { title: 'Second Fixture Tune', artist: 'Fixture Artist B', timeSec: 180 },
  { title: 'Third Fixture Tune', artist: 'Fixture Artist C', timeSec: 300 },
  { title: 'Closing Fixture Track', artist: 'Fixture Artist D', timeSec: 450 },
];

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

interface Watch { leaks: string[]; external: string[]; appScope: string[]; pageErrors: string[]; consoleErrors: string[] }

async function fixtures(context: BrowserContext, page: Page, options: { restoreAt?: number } = {}): Promise<Watch> {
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
      if (method === 'getAlbum') { const a = ALBUMS.find(x => x.id === url.searchParams.get('id')); await sub(a ? { album: a } : {}); return; }
      if (method === 'getSong') { const s = ALBUMS.flatMap(a => a.song).find(x => x.id === url.searchParams.get('id')); await sub(s ? { song: s } : {}); return; }
      if (method === 'getPlayQueue') {
        await sub(options.restoreAt ? { playQueue: { current: PLAY.song[0].id, position: options.restoreAt * 1000, entry: [{ id: PLAY.song[0].id, albumId: PLAY.id }] } } : {});
        return;
      }
      if (method === 'getStarred2') { await sub({ starred2: { album: [ALBUMS[3], ALBUMS[5]].map(({ song: _s, ...a }) => a), song: [] } }); return; }
      await sub({}); return; // savePlayQueue/star/unstar etc.: acknowledged, nothing stored
    }
    if (url.pathname === '/api/festivals') { await json(FESTIVALS.map(name => ({ name, slug: name.toLowerCase().replace(/\s+/g, '-'), logo: '', date: '2026', description: 'Synthetic fixture festival', stages: [] }))); return; }
    if (url.pathname === '/api/discover/djs') { await json({ djs: Array.from({ length: 8 }, (_, i) => ({ dj_name: `Fixture DJ ${String(i + 1).padStart(2, '0')}`, liveset_count: 2 + i, genres: 'Techno, House' })) }); return; }
    if (url.pathname.startsWith('/api/tracklists/')) { await json(decodeURIComponent(url.pathname.split('/').at(-1) || '') === PLAY.id ? TRACKS : []); return; }
    if (url.pathname === '/api/tracklist/resolve') { await json({ found: false }); return; }
    await json({ detail: 'No synthetic fixture for this endpoint' }, 404);
  });
  return watch;
}

async function login(page: Page) {
  await page.goto('/wl-dev/');
  await page.getByLabel('Username', { exact: true }).fill('fixture-user');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-fixture-only'); // not a real credential
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();
}
const tab = (page: Page, name: string) => page.getByRole('navigation', { name: 'Main' }).getByRole('button', { name, exact: true });
async function shot(page: Page, info: TestInfo, name: string) {
  await page.screenshot({ path: `${SCREEN_DIR}/${info.project.name}-${name}.png` });
}
async function clean(watch: Watch, page: Page) {
  expect(watch.leaks, 'production responses without fixture tag').toEqual([]);
  expect(watch.external, 'unexpected external requests').toEqual([]);
  expect(watch.appScope, 'requests into the production /app/ scope').toEqual([]);
  expect(watch.pageErrors, 'uncaught page errors').toEqual([]);
  expect(watch.consoleErrors, 'console errors').toEqual([]);
  const sw = await page.evaluate(async () => ({ controlled: !!navigator.serviceWorker?.controller, regs: (await navigator.serviceWorker?.getRegistrations?.() ?? []).map(r => r.scope) }));
  expect(sw).toEqual({ controlled: false, regs: [] });
}

test('shell: sign in, four working tabs, Dig content, no service worker, no production traffic', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await shotLogin(page, info);
  await login(page);
  await expect(tab(page, 'Dig')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Dig', exact: true })).toBeVisible();
  const crate = page.getByRole('group', { name: /Crate New in: sleeve 1 of 20/ });
  await expect(crate).toBeVisible();
  await expect(page.getByRole('button', { name: new RegExp(`Unsorted · ${UNSORTED}`) })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Festival crates' })).toBeVisible();
  await expect(page.getByRole('heading', { name: "DJ's" })).toBeVisible();
  await expect(page.getByText('SOURCE: /api/festivals')).toBeVisible();
  await page.waitForTimeout(400); // fonts + sleeve artwork settle
  await shot(page, info, '01-dig');
  await page.getByRole('heading', { name: 'Festival crates' }).scrollIntoViewIfNeeded();
  await shot(page, info, '02-dig-lower');

  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();
  await expect(page.getByText('20 of 20 loaded')).toBeVisible();
  await page.getByRole('searchbox').fill('Awakenings');
  await expect(page.getByText(/^\d+ of 20 loaded$/)).toHaveText(`${AWAKENINGS} of 20 loaded`);
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'No event', exact: true }).click();
  await expect(page.getByText(`${UNSORTED} of 20 loaded`)).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.locator('.wl-app .note[data-placeholder]')).toContainText('Paging & server search not wired yet');
  await shot(page, info, '03-catalogue');

  await tab(page, 'Record bag').click();
  await expect(page.getByRole('heading', { name: 'Record bag' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Fixture DJ 04/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Hot cues' }).click();
  await expect(page.getByRole('note')).toContainText('Hot cues are not wired');
  await shot(page, info, '04-record-bag-placeholder');

  await tab(page, 'Studio').click();
  await expect(page.getByTestId('wl-sw-status')).toHaveText('off · none registered');
  await page.getByRole('radio', { name: 'Midnight Crate' }).click();
  await expect(page.locator('.wl-app')).toHaveAttribute('data-theme', 'midnight-crate');
  await shot(page, info, '05-studio-midnight');
  await page.getByRole('radio', { name: 'White Label' }).click();
  await clean(watch, page);
});

async function shotLogin(page: Page, info: TestInfo) {
  await page.goto('/wl-dev/');
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, info, '00-login');
}

test('crate digging: buttons, keyboard and drag flip sleeves; front sleeve opens the set page', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.getByRole('button', { name: 'Next sleeve' }).click();
  await expect(page.getByRole('group', { name: /sleeve 2 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: /Open set: Fixture DJ 02/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('group', { name: /sleeve 3 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: 'Previous sleeve' }).click();
  await page.getByRole('button', { name: 'Previous sleeve' }).click();
  await expect(page.getByRole('group', { name: /sleeve 1 of 20/ })).toBeVisible();
  // Drag down across the crate = flip forward (dominant axis, snap on release).
  await page.locator('.crate').scrollIntoViewIfNeeded();
  const b = (await page.locator('.crate').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2 - 40, b.y + 120);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + b.width / 2 - 40, b.y + 120 + i * 18, { steps: 2 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: /sleeve ([3-9]|1\d) of 20/ })).toBeVisible();
  expect(b.height).toBeGreaterThan(300);
  // Back to the first sleeve and open it.
  await page.getByRole('button', { name: 'New in', exact: true }).click();
  await expect(page.getByRole('group', { name: /sleeve 1 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: /Open set: Fixture DJ 01/ }).click();
  await expect(page).toHaveURL(/\/wl-dev\/dig\/set\/fx-album-01$/);
  await expect(page.getByRole('heading', { name: 'Fixture DJ 01' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Tracklist, 5 tracks' })).toBeVisible();
  await clean(watch, page);
});

test('set page: play through the existing player store, mini deck follows the tracklist, −15 and pause work', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto('/wl-dev/dig/set/fx-album-01');
  await expect(page.getByRole('list', { name: 'Tracklist, 5 tracks' })).toBeVisible();
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio?.src || '')).toContain('id=fx-song-01');
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio?.readyState || 0)).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist A – Opening Fixture Groove');
  if (await page.evaluate(() => (window as any).__fixtureAudio.paused)) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(false);

  await page.getByRole('button', { name: /Play from 3:00: track 3/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeGreaterThanOrEqual(180);
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist B – Second Fixture Tune');
  await expect(page.getByRole('button', { name: /Play from 3:00: track 3/ })).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(300);
  await shot(page, info, '06-set-playing');

  await deck.getByRole('button', { name: 'Back 15 seconds' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeLessThan(180);
  await expect(deck.locator('.t1')).toHaveText('ID – ID · what is this?');
  await deck.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(true);

  // Mini deck stays on every tab; tapping it opens the (reused) full player.
  await tab(page, 'Studio').click();
  await expect(deck).toBeVisible();
  await deck.getByRole('button', { name: /^Open player:/ }).click();
  const player = page.getByRole('dialog', { name: 'Volledig scherm speler', exact: true });
  await expect(player).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, info, '09-reused-crystal-player');
  await page.keyboard.press('Escape');
  await expect(player).not.toBeVisible();
  await expect(deck).toBeVisible();
  await clean(watch, page);
});

test('tracklist: swipe left shares, swipe right searches Spotify, IDs have no Spotify, ⋯ menu offers the same', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto('/wl-dev/dig/set/fx-album-01');
  const rows = page.locator('.trk');
  await expect(rows).toHaveCount(5);
  const swipe = async (index: number, dx: number, dy = 2) => {
    const row = rows.nth(index);
    await row.scrollIntoViewIfNeeded();
    const b = (await row.boundingBox())!;
    const y = b.y + b.height / 2, x = b.x + b.width / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
    await page.mouse.up();
  };
  await swipe(0, 120);
  await expect.poll(() => page.evaluate(() => (window as any).__opened)).toEqual(['https://open.spotify.com/search/Fixture%20Artist%20A%20Opening%20Fixture%20Groove']);
  await swipe(2, -120);
  await expect.poll(() => page.evaluate(() => (window as any).__shared.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).__shared[0].text)).toBe('Fixture Artist B – Second Fixture Tune · at 3:00 in Fixture DJ 01 – Fixture DJ 01 @ Awakenings 2026');
  await swipe(1, 120); // ID track: Spotify disabled
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__opened.length)).toBe(1);
  // Vertical drag over a row is a scroll gesture: no swipe action and no tap/seek.
  await swipe(3, 6, 40);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => ({ opened: (window as any).__opened.length, shared: (window as any).__shared.length }))).toEqual({ opened: 1, shared: 1 });
  // A swipe or drag never seeks/starts playback.
  expect(await page.evaluate(() => (window as any).__fixtureAudio?.src || '')).toBe('');

  await page.getByRole('button', { name: 'More actions: ID – ID' }).click();
  const menu = page.getByRole('dialog', { name: 'ID – ID' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: /Search on Spotify/ })).toBeDisabled();
  await shot(page, info, '07-track-menu');
  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await page.getByRole('button', { name: 'More actions: Fixture Artist C – Third Fixture Tune' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Search on Spotify/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__opened.at(-1))).toBe('https://open.spotify.com/search/Fixture%20Artist%20C%20Third%20Fixture%20Tune');
  await clean(watch, page);
});

test('tab stacks: a set opened in Catalogue survives a trip to Dig; re-tapping the tab returns to its root', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await tab(page, 'Catalogue').click();
  await page.getByRole('button', { name: /^Fixture DJ 05 – / }).click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue\/set\/fx-album-05$/);
  await tab(page, 'Dig').click();
  await expect(page).toHaveURL(/\/wl-dev\/dig$/);
  await tab(page, 'Catalogue').click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue\/set\/fx-album-05$/);
  await expect(page.getByRole('heading', { name: 'Fixture DJ 05' })).toBeVisible();
  await tab(page, 'Catalogue').click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue$/);
  await clean(watch, page);
});

test('restored play queue shows up under "On the turntable" with the real saved position', async ({ page, context }, info) => {
  const watch = await fixtures(context, page, { restoreAt: 200 });
  await login(page);
  const card = page.getByRole('article', { name: /On the turntable: Fixture DJ 01/ });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Resume at 3:20' })).toBeVisible();
  await expect(page.getByTestId('wl-minideck').locator('.t1')).toHaveText('Fixture Artist B – Second Fixture Tune');
  expect(await page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(true);
  await page.waitForTimeout(300);
  await shot(page, info, '08-dig-on-the-turntable');
  await clean(watch, page);
});
