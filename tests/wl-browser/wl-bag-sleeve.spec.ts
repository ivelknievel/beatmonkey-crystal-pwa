import { test, expect, type BrowserContext, type Page } from '@playwright/test';
import { ALBUMS, fixtures, login, tab, clean } from './fixtures';

// Regression tests for Record bag -> Tracks favourite moment row clicks:
// Core stores Subsonic SONG IDs in set_id/media_id (e.g. 2tOSEwE7kRK1Mg0jJsBXDn),
// where getAlbum(songId) fails with Subsonic error 70 and getSong(songId) resolves
// the parent albumId (6JzkMh67ej6pje5DPrBrWU).

const COLOMBIA_SONG_ID = '2tOSEwE7kRK1Mg0jJsBXDn';
const COLOMBIA_ALBUM_ID = '6JzkMh67ej6pje5DPrBrWU';
const COLOMBIA_TITLE = 'Cosmic Gate live at EDC Colombia 2026';

const VIETNAM_ALBUM_ID = 'fx-album-vietnam-2026';
const VIETNAM_SONG_1_ID = 'fx-song-vietnam-part1';
const VIETNAM_SONG_2_ID = 'fx-song-vietnam-part2';
const VIETNAM_TITLE = 'Cosmic Gate live at Ravolution Vietnam 2026';

const OTHER_ALBUM_ID = 'fx-album-other-2026';
const OTHER_SONG_ID = 'fx-song-other-01';
const OTHER_TITLE = 'Fixture DJ Other live at Awakenings 2026';

const MISSING_SONG_ID = 'fx-song-missing-404';
const LEGACY_ALBUM = ALBUMS[1];

const EXTRA_ALBUMS = [
  {
    id: COLOMBIA_ALBUM_ID,
    name: COLOMBIA_TITLE,
    artist: 'Cosmic Gate',
    duration: 3600,
    year: 2026,
    coverArt: COLOMBIA_ALBUM_ID,
    song: [
      {
        id: COLOMBIA_SONG_ID,
        albumId: COLOMBIA_ALBUM_ID,
        title: COLOMBIA_TITLE,
        artist: 'Cosmic Gate',
        duration: 3600,
      },
    ],
  },
  {
    id: VIETNAM_ALBUM_ID,
    name: VIETNAM_TITLE,
    artist: 'Cosmic Gate',
    duration: 3600,
    year: 2026,
    coverArt: VIETNAM_ALBUM_ID,
    song: [
      {
        id: VIETNAM_SONG_1_ID,
        albumId: VIETNAM_ALBUM_ID,
        title: 'Part 1',
        artist: 'Cosmic Gate',
        duration: 1800,
      },
      {
        id: VIETNAM_SONG_2_ID,
        albumId: VIETNAM_ALBUM_ID,
        title: 'Part 2',
        artist: 'Cosmic Gate',
        duration: 1800,
      },
    ],
  },
  {
    id: OTHER_ALBUM_ID,
    name: OTHER_TITLE,
    artist: 'Fixture DJ Other',
    duration: 3600,
    year: 2026,
    coverArt: OTHER_ALBUM_ID,
    song: [
      {
        id: OTHER_SONG_ID,
        albumId: OTHER_ALBUM_ID,
        title: OTHER_TITLE,
        artist: 'Fixture DJ Other',
        duration: 3600,
      },
    ],
  },
];

const FAVOURITE_MOMENTS = [
  {
    moment_key: 'fav-colombia-touch-me',
    set_id: COLOMBIA_SONG_ID,
    media_id: COLOMBIA_SONG_ID,
    start_seconds: 770,
    artist: 'Rui Da Silva ft. Cassandra Fox',
    title: 'Touch Me (Meduza Remix)',
    remix: null,
    raw_title: null,
    display_time: '12:50',
    set_title: COLOMBIA_TITLE,
    dj_name: 'Cosmic Gate',
    created_at: '2026-12-05 10:00:00',
  },
  {
    moment_key: 'fav-vietnam-touch-me',
    set_id: VIETNAM_SONG_2_ID,
    media_id: VIETNAM_SONG_2_ID,
    start_seconds: 745,
    artist: 'Rui Da Silva ft. Cassandra Fox',
    title: 'Touch Me (Meduza Remix)',
    remix: null,
    raw_title: null,
    display_time: '12:25',
    set_title: VIETNAM_TITLE,
    dj_name: 'Cosmic Gate',
    created_at: '2026-12-04 10:00:00',
  },
  {
    moment_key: 'fav-vietnam-part1',
    set_id: VIETNAM_ALBUM_ID,
    media_id: VIETNAM_SONG_1_ID,
    start_seconds: 120,
    artist: 'Cosmic Gate',
    title: 'Vietnam Part 1 Opener',
    remix: null,
    raw_title: null,
    display_time: '02:00',
    set_title: VIETNAM_TITLE,
    dj_name: 'Cosmic Gate',
    created_at: '2026-12-03 10:00:00',
  },
  {
    moment_key: 'fav-legacy-album',
    set_id: LEGACY_ALBUM.id,
    media_id: null,
    start_seconds: 180,
    artist: 'Fixture Artist B',
    title: 'Second Fixture Tune',
    remix: null,
    raw_title: null,
    display_time: '03:00',
    set_title: LEGACY_ALBUM.name,
    dj_name: LEGACY_ALBUM.artist,
    created_at: '2026-12-02 10:00:00',
  },
  {
    moment_key: 'fav-other-track',
    set_id: OTHER_SONG_ID,
    media_id: OTHER_SONG_ID,
    start_seconds: 420,
    artist: 'Fixture Artist C',
    title: 'Other Stage Anthem',
    remix: null,
    raw_title: null,
    display_time: '07:00',
    set_title: OTHER_TITLE,
    dj_name: 'Fixture DJ Other',
    created_at: '2026-12-01 10:00:00',
  },
  {
    moment_key: 'fav-missing-media',
    set_id: MISSING_SONG_ID,
    media_id: MISSING_SONG_ID,
    start_seconds: 300,
    artist: 'Deleted Artist',
    title: 'Vanished Track',
    remix: null,
    raw_title: null,
    display_time: '05:00',
    // Same set_title as Colombia on purpose: must NEVER title-match to Colombia.
    set_title: COLOMBIA_TITLE,
    dj_name: 'Cosmic Gate',
    created_at: '2026-11-30 10:00:00',
  },
  {
    moment_key: 'fav-no-set',
    set_id: null,
    media_id: null,
    start_seconds: 60,
    artist: 'Orphan Artist',
    title: 'Unlinked Moment',
    remix: null,
    raw_title: null,
    display_time: '01:00',
    set_title: null,
    dj_name: null,
    created_at: '2026-11-29 10:00:00',
  },
];

/** Long enough WAV (> 770 s) with a small sample rate so memory stays tiny. */
function longSilentWav(seconds: number, rate = 4000) {
  const bytes = seconds * rate; // 8-bit unsigned mono PCM
  const data = Buffer.alloc(44 + bytes, 128);
  data.write('RIFF', 0);
  data.writeUInt32LE(36 + bytes, 4);
  data.write('WAVEfmt ', 8);
  data.writeUInt32LE(16, 16);
  data.writeUInt16LE(1, 20);
  data.writeUInt16LE(1, 22);
  data.writeUInt32LE(rate, 24);
  data.writeUInt32LE(rate, 28);
  data.writeUInt16LE(1, 32);
  data.writeUInt16LE(8, 34);
  data.write('data', 36);
  data.writeUInt32LE(bytes, 40);
  return data;
}

const LONG_WAV = longSilentWav(900, 4000);
const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': '*',
  'Cache-Control': 'no-store',
  'x-fixture': '1',
};

function subsonicOk(payload: object) {
  return JSON.stringify({
    'subsonic-response': { status: 'ok', version: '1.16.1', ...payload },
  });
}

function subsonicNotFound() {
  return JSON.stringify({
    'subsonic-response': {
      status: 'failed',
      version: '1.16.1',
      error: { code: 70, message: 'Requested data was not found' },
    },
  });
}

interface BagSleeveHarness {
  streamIds: string[];
  favouriteMutations: string[];
  getAlbumIds: string[];
  getSongIds: string[];
}

async function mountBagSleeveFixtures(
  context: BrowserContext,
  options: { getSongDelayById?: Record<string, number> } = {},
): Promise<BagSleeveHarness> {
  const harness: BagSleeveHarness = {
    streamIds: [],
    favouriteMutations: [],
    getAlbumIds: [],
    getSongIds: [],
  };

  await context.route(/\/api\/favorites\/moments/, async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fallback();
      return;
    }
    if (req.method() !== 'GET') {
      harness.favouriteMutations.push(`${req.method()} ${req.url()}`);
      await route.fallback();
      return;
    }
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: 'application/json',
      body: JSON.stringify({ items: FAVOURITE_MOMENTS, total: FAVOURITE_MOMENTS.length }),
    });
  });

  await context.route(/\/rest\/getSong(?:\.view)?/, async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fallback();
      return;
    }
    const id = new URL(route.request().url()).searchParams.get('id') || '';
    harness.getSongIds.push(id);
    const delay = options.getSongDelayById?.[id] ?? 0;
    if (delay > 0) await new Promise(r => setTimeout(r, delay));

    const song = EXTRA_ALBUMS.flatMap(a => a.song).find(s => s.id === id);
    if (song) {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: 'application/json',
        body: subsonicOk({ song }),
      });
      return;
    }
    // Mirror real Subsonic/Navidrome: album IDs and missing IDs fail with error code 70.
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: 'application/json',
      body: subsonicNotFound(),
    });
  });

  await context.route(/\/rest\/getAlbum(?:\.view)?/, async route => {
    if (route.request().method() === 'OPTIONS') {
      await route.fallback();
      return;
    }
    const id = new URL(route.request().url()).searchParams.get('id') || '';
    harness.getAlbumIds.push(id);

    const album = EXTRA_ALBUMS.find(a => a.id === id);
    if (album) {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: 'application/json',
        body: subsonicOk({ album }),
      });
      return;
    }
    // Song IDs and missing IDs fail getAlbum with Subsonic error 70 (real Core/Navidrome behaviour).
    const isSongOrMissing =
      id === MISSING_SONG_ID || EXTRA_ALBUMS.some(a => a.song.some(s => s.id === id));
    if (isSongOrMissing) {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: 'application/json',
        body: subsonicNotFound(),
      });
      return;
    }
    await route.fallback();
  });

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') {
      await route.fallback();
      return;
    }
    const id = new URL(req.url()).searchParams.get('id') || '';
    if (req.method() === 'HEAD') {
      await route.fulfill({
        status: 200,
        headers: {
          ...CORS_HEADERS,
          'Accept-Ranges': 'bytes',
          'Content-Length': String(LONG_WAV.length),
        },
        contentType: 'audio/wav',
        body: Buffer.alloc(0),
      });
      return;
    }
    harness.streamIds.push(id);
    const range = req.headers().range;
    if (range) {
      const m = /^bytes=(\d+)-(\d*)/.exec(range);
      const start = Number(m?.[1] || 0);
      const end = Math.min(LONG_WAV.length - 1, m?.[2] ? Number(m[2]) : LONG_WAV.length - 1);
      await route.fulfill({
        status: 206,
        headers: {
          ...CORS_HEADERS,
          'Accept-Ranges': 'bytes',
          'Content-Range': `bytes ${start}-${end}/${LONG_WAV.length}`,
        },
        contentType: 'audio/wav',
        body: LONG_WAV.subarray(start, end + 1),
      });
    } else {
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Accept-Ranges': 'bytes' },
        contentType: 'audio/wav',
        body: LONG_WAV,
      });
    }
  });

  return harness;
}

async function openBagTracks(page: Page) {
  await tab(page, 'Record bag').click();
  await expect(page.getByRole('heading', { name: 'Record bag' })).toBeVisible();
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const panel = page.getByRole('tabpanel', { name: 'Favourite tracks' });
  await expect(panel).toBeVisible();
  return panel;
}

async function readAudioState(page: Page) {
  return page.evaluate(() => {
    const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
    if (!a) return { src: '', streamId: null as string | null, currentTime: -1, duration: 0, readyState: 0 };
    let streamId: string | null = null;
    try {
      streamId = new URL(a.src).searchParams.get('id');
    } catch {
      streamId = null;
    }
    return {
      src: a.src,
      streamId,
      currentTime: a.currentTime,
      duration: a.duration,
      readyState: a.readyState,
    };
  });
}

test('Bag → Tracks: clicking Touch Me 12:50 resolves song ID to EDC Colombia album, streams exact media, and seeks real audio to 770s', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context);

  await login(page);
  const panel = await openBagTracks(page);

  await panel
    .getByRole('button', { name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:50', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${COLOMBIA_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(COLOMBIA_TITLE);
  await expect(page.locator('.settitle h1')).toContainText('Cosmic Gate');
  await expect(page.getByText('sleeve not found')).toHaveCount(0);

  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(COLOMBIA_SONG_ID);
  expect(harness.streamIds).toContain(COLOMBIA_SONG_ID);

  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(769);

  const audio = await readAudioState(page);
  expect(audio.currentTime).toBeLessThan(800);
  expect(audio.duration).toBeGreaterThanOrEqual(890);

  expect(harness.favouriteMutations, 'opening a favourite must never mutate favourites').toEqual([]);
  await clean(watch, page);
});

test('Bag → Tracks: separate Vietnam Touch Me 12:25 retains non-first media selection, and switching media on same album works', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context);

  await login(page);
  let panel = await openBagTracks(page);

  await panel
    .getByRole('button', { name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:25', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);
  await expect(page.locator('.settitle .e')).not.toContainText(COLOMBIA_TITLE);

  // Must stream the 2nd song in the album, NOT the 1st song.
  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(VIETNAM_SONG_2_ID);
  expect(harness.streamIds).toContain(VIETNAM_SONG_2_ID);
  expect(harness.streamIds).not.toContain(VIETNAM_SONG_1_ID);

  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(744);
  expect((await readAudioState(page)).currentTime).toBeLessThan(775);

  // Now open another moment on the SAME album pointing to part 1 at 02:00 (120s).
  panel = await openBagTracks(page);
  await panel
    .getByRole('button', { name: 'Cosmic Gate – Vietnam Part 1 Opener, 02:00', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(VIETNAM_SONG_1_ID);
  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(119);
  expect((await readAudioState(page)).currentTime).toBeLessThan(150);

  expect(harness.favouriteMutations).toEqual([]);
  await clean(watch, page);
});

test('Bag → Tracks: legacy album ID and other song-ID tracks open their sleeves and seek real audio', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context);

  await login(page);
  let panel = await openBagTracks(page);

  // Legacy album ID (set_id = albumId, media_id = null; getSong fails 70).
  await panel
    .getByRole('button', { name: 'Fixture Artist B – Second Fixture Tune, 03:00', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${LEGACY_ALBUM.id}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(LEGACY_ALBUM.name);
  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(LEGACY_ALBUM.song[0].id);
  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(179);
  expect((await readAudioState(page)).currentTime).toBeLessThan(210);

  // Other song-ID favourite track.
  panel = await openBagTracks(page);
  await panel
    .getByRole('button', { name: 'Fixture Artist C – Other Stage Anthem, 07:00', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${OTHER_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(OTHER_TITLE);
  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(OTHER_SONG_ID);
  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(419);
  expect((await readAudioState(page)).currentTime).toBeLessThan(450);

  expect(harness.favouriteMutations).toEqual([]);
  await clean(watch, page);
});

test('Bag → Tracks: missing media shows sleeve not found without title matching, and NO SET row does nothing', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context);

  await login(page);
  const panel = await openBagTracks(page);

  // Row with neither set_id nor media_id stays put.
  await panel.getByRole('button', { name: 'Orphan Artist – Unlinked Moment, 01:00', exact: true }).click();
  await expect(page).toHaveURL(/\/wl-dev\/bag$/);

  // Missing song ID (even with Colombia's set_title) must NEVER title-match to Colombia.
  await panel.getByRole('button', { name: 'Deleted Artist – Vanished Track, 05:00', exact: true }).click();
  await expect(page.getByText('sleeve not found')).toBeVisible();
  await expect(page).not.toHaveURL(new RegExp(COLOMBIA_ALBUM_ID));
  expect(harness.streamIds).not.toContain(COLOMBIA_SONG_ID);
  expect(harness.favouriteMutations).toEqual([]);

  await clean(watch, page);
});

test('Bag → Tracks: rapid clicks and unmount prevent stale navigation from slower getSong responses', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context, {
    getSongDelayById: { [COLOMBIA_SONG_ID]: 350 },
  });

  await login(page);
  let panel = await openBagTracks(page);

  // Rapid clicks: slow Colombia first, fast Vietnam second -> Vietnam must win and stay.
  const colombiaBtn = panel.getByRole('button', {
    name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:50',
    exact: true,
  });
  const vietnamBtn = panel.getByRole('button', {
    name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:25',
    exact: true,
  });
  await colombiaBtn.click();
  await vietnamBtn.click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);

  // Wait past Colombia's delayed getSong(350ms) and assert no stale navigation occurred.
  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);

  // Unmount while resolving: click slow Colombia, immediately switch to Dig tab.
  // Dig restores the last visited Vietnam sleeve by design.
  panel = await openBagTracks(page);
  await panel
    .getByRole('button', {
      name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:50',
      exact: true,
    })
    .click();
  await tab(page, 'Dig').click();
  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);

  await page.waitForTimeout(500);
  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);
  await expect(page).not.toHaveURL(new RegExp(COLOMBIA_ALBUM_ID));

  expect(harness.favouriteMutations).toEqual([]);
  await clean(watch, page);
});

test('Bag → Tracks: skips mismatching offline blob for another song on same album, and keeps matching offline blob with same-song controls', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  const harness = await mountBagSleeveFixtures(context);

  await login(page);

  // Seed offline cache for Vietnam album with Part 1 (wrong song for Touch Me 12:25 which is Part 2).
  await page.evaluate(
    async ({ albumId, songId, title }) => {
      const rate = 4000;
      const seconds = 180;
      const bytes = seconds * rate;
      const buf = new ArrayBuffer(44 + bytes);
      const view = new DataView(buf);
      const u8 = new Uint8Array(buf);
      u8.fill(128, 44);
      const writeStr = (off: number, s: string) => {
        for (let i = 0; i < s.length; i++) u8[off + i] = s.charCodeAt(i);
      };
      writeStr(0, 'RIFF');
      view.setUint32(4, 36 + bytes, true);
      writeStr(8, 'WAVEfmt ');
      view.setUint32(16, 16, true);
      view.setUint16(20, 1, true);
      view.setUint16(22, 1, true);
      view.setUint32(24, rate, true);
      view.setUint32(28, rate, true);
      view.setUint16(32, 1, true);
      view.setUint16(34, 8, true);
      writeStr(36, 'data');
      view.setUint32(40, bytes, true);

      const cache = await caches.open('bm-offline-audio-v1');
      await cache.put(
        `/__offline_audio__/${encodeURIComponent(albumId)}`,
        new Response(buf, {
          status: 200,
          headers: { 'Content-Type': 'audio/wav', 'Content-Length': String(buf.byteLength) },
        }),
      );
      localStorage.setItem(
        'bm.offline.sets.v1',
        JSON.stringify([
          {
            albumId,
            songId,
            title,
            artist: 'Cosmic Gate',
            duration: 1800,
            coverArt: '',
            bytes: buf.byteLength,
            savedAt: '2026-12-01T00:00:00.000Z',
          },
        ]),
      );
    },
    { albumId: VIETNAM_ALBUM_ID, songId: VIETNAM_SONG_1_ID, title: VIETNAM_TITLE },
  );

  // Requesting Part 2 must bypass the cached Part 1 blob and stream Part 2 directly.
  let panel = await openBagTracks(page);
  await panel
    .getByRole('button', { name: 'Rui Da Silva ft. Cassandra Fox – Touch Me (Meduza Remix), 12:25', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect(page.locator('.settitle .e')).toContainText(VIETNAM_TITLE);

  await expect
    .poll(async () => (await readAudioState(page)).streamId, { timeout: 10000 })
    .toBe(VIETNAM_SONG_2_ID);
  expect((await readAudioState(page)).src.startsWith('blob:')).toBe(false);
  expect(harness.streamIds).toContain(VIETNAM_SONG_2_ID);
  expect(harness.streamIds).not.toContain(VIETNAM_SONG_1_ID);

  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(744);
  expect((await readAudioState(page)).currentTime).toBeLessThan(775);

  // Requesting the matching cached Part 1 must use the offline blob without streaming Part 1.
  panel = await openBagTracks(page);
  await panel
    .getByRole('button', { name: 'Cosmic Gate – Vietnam Part 1 Opener, 02:00', exact: true })
    .click();

  await expect(page).toHaveURL(new RegExp(`/wl-dev/dig/set/${VIETNAM_ALBUM_ID}(?:\\?|$)`));
  await expect
    .poll(async () => (await readAudioState(page)).src.startsWith('blob:'), { timeout: 10000 })
    .toBe(true);
  expect(harness.streamIds).not.toContain(VIETNAM_SONG_1_ID);

  await expect
    .poll(async () => {
      const state = await readAudioState(page);
      return state.readyState >= 1 ? state.currentTime : -1;
    }, { timeout: 10000 })
    .toBeGreaterThanOrEqual(119);
  expect((await readAudioState(page)).currentTime).toBeLessThan(150);

  // Same-song control on the matching blob must toggle play/pause instead of reloading from 0.
  const primaryBtn = page.locator('.actions .btn-ink');
  await expect(primaryBtn).not.toHaveText(/Play set/);
  await primaryBtn.click();
  await expect
    .poll(async () => (await readAudioState(page)).currentTime, { timeout: 5000 })
    .toBeGreaterThanOrEqual(119);
  expect((await readAudioState(page)).src.startsWith('blob:')).toBe(true);

  expect(harness.favouriteMutations).toEqual([]);
  await clean(watch, page);
});
