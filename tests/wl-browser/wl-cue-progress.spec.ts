import { test, expect, type BrowserContext, type Locator, type Page, type TestInfo } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fixtures, login, clean } from './fixtures';

// Browser regression tests for per-track cue progress underline in both Sleeve and Booth tracklists.
// Uses existing synthetic fixture harness + a small low-rate WAV long enough to cover 1:15:00 (4500 s).

const CUE_ALBUM_ID = 'fx-album-cue';
const CUE_SONG_ID = 'fx-song-cue';
const CUE_DURATION_SEC = 4500; // 1:15:00

const CUE_ALBUM = {
  id: CUE_ALBUM_ID,
  name: 'Space 92 @ Awakenings Fixture 2026',
  artist: 'Space 92',
  duration: CUE_DURATION_SEC,
  year: 2026,
  coverArt: 'fx-album-01',
  song: [
    {
      id: CUE_SONG_ID,
      albumId: CUE_ALBUM_ID,
      title: 'Space 92 @ Awakenings Fixture 2026',
      artist: 'Space 92',
      duration: CUE_DURATION_SEC,
    },
  ],
};

const CUE_TRACKS = [
  { title: 'Opening Fixture Groove', artist: 'Fixture Artist A', timeSec: 0 },
  { title: 'ID', artist: 'ID', timeSec: 3900 }, // 1:05:00 (window 3900..4094, midpoint 3997 = 1:06:37)
  { title: 'Go Go Go', artist: 'Space 92 & Marie Vaunt', timeSec: 4094 }, // 1:08:14..1:11:28, midpoint 4191 = 1:09:51
  { title: 'ID', artist: 'ID', timeSec: 4288 }, // 1:11:28 (window 4288..4380, span 92 s)
  { title: 'Closing Fixture Track', artist: 'Fixture Artist D', timeSec: 4380 }, // 1:13:00..1:15:00 (last track, span 120 s, midpoint 4440)
];

const GO_GO_GO_START = 4094;
const GO_GO_GO_MID = 4191; // 1:09:51
const GO_GO_GO_Q1 = 4094 + 48.5; // 25%
const GO_GO_GO_Q3 = 4094 + 145.5; // 75%
const ID_BEFORE_GOGOGO_MID = 3997; // 1:06:37 — midpoint of 1:05:00..1:08:14 (NOT 1:05:00..1:11:28)
const LAST_TRACK_MID = 4440; // 1:14:00 — midpoint of 1:13:00..1:15:00

/** Small low-rate WAV long enough for 1:15:00 seeks (4 kHz 8-bit mono, supports 206 byte ranges). */
function longSilentWav(seconds: number, rate = 4000) {
  const bytes = seconds * rate;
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

const LONG_WAV = longSilentWav(CUE_DURATION_SEC, 4000);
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

async function mountCueProgressFixtures(context: BrowserContext, options: { metadataDuration?: number } = {}) {
  const metadataDuration = options.metadataDuration ?? CUE_DURATION_SEC;
  const album = {
    ...CUE_ALBUM,
    duration: metadataDuration,
    song: CUE_ALBUM.song.map(s => ({ ...s, duration: metadataDuration })),
  };

  await context.route(/\/rest\/getAlbum(?:\.view)?/, async route => {
    if (route.request().method() === 'OPTIONS') { await route.fallback(); return; }
    const id = new URL(route.request().url()).searchParams.get('id') || '';
    if (id !== CUE_ALBUM_ID) { await route.fallback(); return; }
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: 'application/json',
      body: subsonicOk({ album }),
    });
  });

  await context.route(/\/rest\/getSong(?:\.view)?/, async route => {
    if (route.request().method() === 'OPTIONS') { await route.fallback(); return; }
    const id = new URL(route.request().url()).searchParams.get('id') || '';
    if (id !== CUE_SONG_ID) { await route.fallback(); return; }
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: 'application/json',
      body: subsonicOk({ song: album.song[0] }),
    });
  });

  await context.route(/\/api\/tracklists\//, async route => {
    if (route.request().method() === 'OPTIONS') { await route.fallback(); return; }
    const id = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1) || '');
    if (id !== CUE_ALBUM_ID) { await route.fallback(); return; }
    await route.fulfill({
      status: 200,
      headers: CORS_HEADERS,
      contentType: 'application/json',
      body: JSON.stringify(CUE_TRACKS),
    });
  });

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    const req = route.request();
    if (req.method() === 'OPTIONS') { await route.fallback(); return; }
    const id = new URL(req.url()).searchParams.get('id') || '';
    if (id !== CUE_SONG_ID) { await route.fallback(); return; }
    if (req.method() === 'HEAD') {
      await route.fulfill({
        status: 200,
        headers: { ...CORS_HEADERS, 'Accept-Ranges': 'bytes', 'Content-Length': String(LONG_WAV.length) },
        contentType: 'audio/wav',
        body: Buffer.alloc(0),
      });
      return;
    }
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
}

async function readAudio(page: Page) {
  return page.evaluate(() => {
    const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
    return {
      t: a?.currentTime ?? -1,
      duration: a?.duration ?? 0,
      paused: a?.paused ?? true,
      ready: a?.readyState ?? 0,
      src: a?.src ?? '',
    };
  });
}

async function seekAudio(page: Page, targetSec: number) {
  await page.evaluate(async t => {
    const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
    if (!a) throw new Error('missing __fixtureAudio');
    if (Math.abs(a.currentTime - t) >= 0.05) {
      await new Promise<void>((resolve, reject) => {
        const timer = window.setTimeout(() => reject(new Error(`seek to ${t}s timed out`)), 8000);
        const done = () => { window.clearTimeout(timer); resolve(); };
        a.addEventListener('seeked', done, { once: true });
        a.currentTime = t;
      });
    }
    a.dispatchEvent(new Event('timeupdate'));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  }, targetSec);
}

async function setAudioPaused(page: Page, paused: boolean) {
  if (paused) {
    await page.evaluate(() => {
      const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
      a?.pause();
    });
    await expect.poll(async () => (await readAudio(page)).paused).toBe(true);
  } else {
    await page.evaluate(async () => {
      const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
      if (a?.paused) await a.play();
    });
    await expect.poll(async () => (await readAudio(page)).paused).toBe(false);
  }
}

interface CurbarMeasurement {
  curCount: number;
  curbarCount: number;
  nonCurCurbarCount: number;
  curTrackIndex: string | null;
  rowWidth: number;
  rowHeight: number;
  rowLeft: number;
  rowBottom: number;
  barWidth: number;
  barHeight: number;
  barLeft: number;
  barBottom: number;
  fillWidth: number;
  fillHeight: number;
  fillLeft: number;
  ratio: number;
  rowBg: string;
  barBg: string;
  fillBg: string;
}

async function measureCurbar(list: Locator): Promise<CurbarMeasurement> {
  return list.evaluate(ol => {
    const curRows = ol.querySelectorAll<HTMLElement>('.trk.cur');
    const curbars = ol.querySelectorAll<HTMLElement>('.curbar');
    const nonCurCurbars = ol.querySelectorAll<HTMLElement>('.trk:not(.cur) .curbar');
    const row = curRows[0] ?? null;
    const bar = row?.querySelector<HTMLElement>('.curbar') ?? null;
    const fill = bar?.querySelector<HTMLElement>('.curbar-fill') ?? null;
    const rr = row?.getBoundingClientRect();
    const br = bar?.getBoundingClientRect();
    const fr = fill?.getBoundingClientRect();
    return {
      curCount: curRows.length,
      curbarCount: curbars.length,
      nonCurCurbarCount: nonCurCurbars.length,
      curTrackIndex: row?.getAttribute('data-track-index') ?? null,
      rowWidth: rr?.width ?? 0,
      rowHeight: rr?.height ?? 0,
      rowLeft: rr?.left ?? 0,
      rowBottom: rr?.bottom ?? 0,
      barWidth: br?.width ?? 0,
      barHeight: br?.height ?? 0,
      barLeft: br?.left ?? 0,
      barBottom: br?.bottom ?? 0,
      fillWidth: fr?.width ?? 0,
      fillHeight: fr?.height ?? 0,
      fillLeft: fr?.left ?? 0,
      ratio: br && br.width > 0 && fr ? fr.width / br.width : -1,
      rowBg: row ? getComputedStyle(row).backgroundColor : '',
      barBg: bar ? getComputedStyle(bar).backgroundColor : '',
      fillBg: fill ? getComputedStyle(fill).backgroundColor : '',
    };
  });
}

function parseRgba(cssColor: string): [number, number, number, number] {
  const m = cssColor.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,/\s]+([\d.]+))?\s*\)/i);
  if (!m) throw new Error(`Unexpected CSS color format: "${cssColor}"`);
  return [Number(m[1]), Number(m[2]), Number(m[3]), m[4] === undefined ? 1 : Number(m[4])];
}

function assertBarGeometryAndColors(m: CurbarMeasurement, expectedTrackIndex: string) {
  expect(m.curCount, 'exactly one current track row').toBe(1);
  expect(m.curbarCount, 'exactly one progress bar in the list').toBe(1);
  expect(m.nonCurCurbarCount, 'no progress bar on non-current rows').toBe(0);
  expect(m.curTrackIndex, 'current row track number').toBe(expectedTrackIndex);

  // Full-width thin underline pinned to the bottom of the current row, left-to-right fill.
  expect(m.barWidth).toBeGreaterThan(150);
  expect(Math.abs(m.barWidth - m.rowWidth)).toBeLessThanOrEqual(1.5);
  expect(m.barHeight).toBeGreaterThanOrEqual(2);
  expect(m.barHeight).toBeLessThanOrEqual(4);
  expect(Math.abs(m.barBottom - m.rowBottom)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(m.barLeft - m.rowLeft)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(m.fillLeft - m.barLeft)).toBeLessThanOrEqual(1.5);
  expect(Math.abs(m.fillHeight - m.barHeight)).toBeLessThanOrEqual(1);

  // Pink progress fill (--wl-pink = #FF3D7F -> rgb(255, 61, 127)) and subtle distinct remainder.
  const [fr, fg, fb, fa] = parseRgba(m.fillBg);
  expect(fr, `fill red channel (${m.fillBg})`).toBeGreaterThanOrEqual(200);
  expect(fg, `fill green channel (${m.fillBg})`).toBeLessThanOrEqual(100);
  expect(fb, `fill blue channel (${m.fillBg})`).toBeGreaterThanOrEqual(100);
  expect(fa, `fill alpha (${m.fillBg})`).toBeGreaterThan(0.9);

  expect(m.barBg, 'remainder track must be visible, not transparent').not.toBe('rgba(0, 0, 0, 0)');
  expect(m.barBg, 'remainder track must differ from pink fill').not.toBe(m.fillBg);
  expect(m.barBg, 'remainder track must differ from row background').not.toBe(m.rowBg);
}

const PROGRESS_SHOTS = process.env.PROGRESS_SHOTS?.trim() || '';
async function saveSettledShot(page: Page, info: TestInfo, name: string) {
  if (!PROGRESS_SHOTS) return;
  mkdirSync(PROGRESS_SHOTS, { recursive: true });
  await page.evaluate(async () => {
    await document.fonts?.ready;
    const finite = document.getAnimations().filter(a => {
      const it = a.effect?.getComputedTiming?.().iterations;
      return typeof it === 'number' && Number.isFinite(it);
    });
    await Promise.all(finite.map(a => a.finished.catch(() => undefined)));
    await new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)));
  });
  await page.screenshot({ path: path.join(PROGRESS_SHOTS, `${info.project.name}-${name}.png`) });
}

async function openCueSetAndPlay(page: Page, options: { expectUnknownDuration?: boolean } = {}) {
  await page.goto(`/wl-dev/dig/set/${CUE_ALBUM_ID}`);
  await expect(page.locator('.settitle h1')).toContainText('Space 92');
  const list = page.locator('.screen-set ol.tl');
  await expect(list.locator('.trk')).toHaveCount(CUE_TRACKS.length);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await readAudio(page)).src, { timeout: 10000 }).toContain(`id=${CUE_SONG_ID}`);
  await expect.poll(async () => (await readAudio(page)).ready, { timeout: 10000 }).toBeGreaterThan(0);
  if (options.expectUnknownDuration) {
    await expect.poll(async () => {
      const d = (await readAudio(page)).duration;
      return !Number.isFinite(d) || d <= 0;
    }, { timeout: 10000 }).toBe(true);
  } else {
    await expect.poll(async () => (await readAudio(page)).duration, { timeout: 10000 }).toBeGreaterThanOrEqual(CUE_DURATION_SEC - 5);
  }
  return list;
}

test('Sleeve view: thin pink cue progress at Go Go Go midpoint (1:09:51), seek, pause, advancing while playing, and track switch', async ({
  page,
  context,
}, info) => {
  const watch = await fixtures(context, page);
  await mountCueProgressFixtures(context);
  await login(page);

  const list = await openCueSetAndPlay(page);

  // Measure Track 3 (Go Go Go) height before it is current to verify zero layout shift.
  const preHeight = await list.locator('.trk[data-track-index="3"]').evaluate(el => el.getBoundingClientRect().height);

  // Pause and seek to exact midpoint 1:09:51 (4191 s) of Go Go Go (1:08:14–1:11:28).
  await setAudioPaused(page, true);
  await seekAudio(page, GO_GO_GO_MID);

  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '3' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const mid = await measureCurbar(list);
  assertBarGeometryAndColors(mid, '3');
  expect(mid.ratio).toBeGreaterThanOrEqual(0.47);
  expect(mid.ratio).toBeLessThanOrEqual(0.53);
  expect(Math.abs(mid.rowHeight - preHeight), 'no layout shift when track becomes current').toBeLessThanOrEqual(1);

  await list.locator('.trk.cur').scrollIntoViewIfNeeded();
  await saveSettledShot(page, info, 'sleeve-midpoint');

  // Seek backward & forward while paused -> bar updates immediately.
  await seekAudio(page, GO_GO_GO_Q1);
  await expect
    .poll(async () => {
      const r = (await measureCurbar(list)).ratio;
      return r >= 0.22 && r <= 0.28;
    }, { timeout: 5000 })
    .toBe(true);
  const atQ1 = await measureCurbar(list);
  expect(atQ1.ratio).toBeGreaterThanOrEqual(0.22);
  expect(atQ1.ratio).toBeLessThanOrEqual(0.28);

  await seekAudio(page, GO_GO_GO_Q3);
  await expect
    .poll(async () => {
      const r = (await measureCurbar(list)).ratio;
      return r >= 0.72 && r <= 0.78;
    }, { timeout: 5000 })
    .toBe(true);
  const atQ3 = await measureCurbar(list);
  expect(atQ3.ratio).toBeGreaterThanOrEqual(0.72);
  expect(atQ3.ratio).toBeLessThanOrEqual(0.78);

  // While paused, progress remains steady.
  await page.waitForTimeout(350);
  const stillPaused = await measureCurbar(list);
  expect(Math.abs(stillPaused.fillWidth - atQ3.fillWidth)).toBeLessThanOrEqual(1);

  // Track switch by clicking Track 4 (ID at 1:11:28, 92 s span) -> starts playing and advances left-to-right.
  await list.locator('.trk[data-track-index="4"] .trk-main').click();
  await expect.poll(async () => (await measureCurbar(list)).curTrackIndex).toBe('4');
  await expect.poll(async () => (await readAudio(page)).paused).toBe(false);

  const w1 = (await measureCurbar(list)).fillWidth;
  await expect
    .poll(async () => (await measureCurbar(list)).fillWidth, { timeout: 5000, message: 'progress bar should advance while playing' })
    .toBeGreaterThan(w1 + 2);

  // Switch to last track (Track 5, 1:13:00–1:15:00) -> uses set duration, midpoint 1:14:00 = 50%.
  await setAudioPaused(page, true);
  await seekAudio(page, LAST_TRACK_MID);
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '5' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const lastMid = await measureCurbar(list);
  assertBarGeometryAndColors(lastMid, '5');
  expect(lastMid.ratio).toBeGreaterThanOrEqual(0.47);
  expect(lastMid.ratio).toBeLessThanOrEqual(0.53);

  // Switch back to Go Go Go start -> near 0%.
  await seekAudio(page, GO_GO_GO_START);
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '3' && m.ratio >= 0 && m.ratio <= 0.03;
    }, { timeout: 5000 })
    .toBe(true);
  const atStart = await measureCurbar(list);
  assertBarGeometryAndColors(atStart, '3');
  expect(atStart.ratio).toBeLessThanOrEqual(0.03);

  await clean(watch, page);
});

test('Booth view: thin pink cue progress at midpoint, seek, pause, IDs with intervening non-ID, advancing while playing, and track switch', async ({
  page,
  context,
}, info) => {
  const watch = await fixtures(context, page);
  await mountCueProgressFixtures(context);
  await login(page);

  await openCueSetAndPlay(page);
  await setAudioPaused(page, true);
  await seekAudio(page, GO_GO_GO_MID);

  // Open Booth from MiniDeck, then open Tracklist sheet and expand to full.
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));

  await booth.getByRole('button', { name: `Open tracklist, ${CUE_TRACKS.length} tracks` }).click();
  const sheet = booth.getByTestId('wl-booth-sheet');
  await expect(sheet).toHaveAttribute('data-state', 'half');
  await sheet.getByRole('button', { name: 'Expand tracklist' }).click();
  await expect(sheet).toHaveAttribute('data-state', 'full');
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));

  const list = sheet.locator('ol.tl');
  await expect(list.locator('.trk')).toHaveCount(CUE_TRACKS.length);

  // Midpoint of Space 92 & Marie Vaunt – Go Go Go (1:08:14–1:11:28, midpoint 1:09:51).
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '3' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const mid = await measureCurbar(list);
  assertBarGeometryAndColors(mid, '3');
  expect(mid.ratio).toBeGreaterThanOrEqual(0.47);
  expect(mid.ratio).toBeLessThanOrEqual(0.53);

  await saveSettledShot(page, info, 'booth-midpoint');

  // Seek while paused -> updates immediately and stays steady while paused.
  await seekAudio(page, GO_GO_GO_Q1);
  await expect
    .poll(async () => {
      const r = (await measureCurbar(list)).ratio;
      return r >= 0.22 && r <= 0.28;
    }, { timeout: 5000 })
    .toBe(true);
  const atQ1 = await measureCurbar(list);
  expect(atQ1.ratio).toBeGreaterThanOrEqual(0.22);
  expect(atQ1.ratio).toBeLessThanOrEqual(0.28);

  await seekAudio(page, GO_GO_GO_Q3);
  await expect
    .poll(async () => {
      const r = (await measureCurbar(list)).ratio;
      return r >= 0.72 && r <= 0.78;
    }, { timeout: 5000 })
    .toBe(true);
  const atQ3 = await measureCurbar(list);
  expect(atQ3.ratio).toBeGreaterThanOrEqual(0.72);
  expect(atQ3.ratio).toBeLessThanOrEqual(0.78);
  await page.waitForTimeout(350);
  expect(Math.abs((await measureCurbar(list)).fillWidth - atQ3.fillWidth)).toBeLessThanOrEqual(1);

  // Switch to IDs chip: Track 2 (ID @ 1:05:00) is followed by intervening non-ID Go Go Go @ 1:08:14
  // before the next ID @ 1:11:28. At 1:06:37 (3997 s), progress MUST be 50% (not 25%).
  await sheet.getByRole('button', { name: 'IDs', exact: true }).click();
  await expect(list.locator('.trk')).toHaveCount(2);

  await seekAudio(page, ID_BEFORE_GOGOGO_MID);
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '2' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const idMid = await measureCurbar(list);
  assertBarGeometryAndColors(idMid, '2');
  expect(idMid.ratio, 'IDs filter must use intervening non-ID cue (50%, not 25%)').toBeGreaterThanOrEqual(0.47);
  expect(idMid.ratio, 'IDs filter must use intervening non-ID cue (50%, not 25%)').toBeLessThanOrEqual(0.53);

  await saveSettledShot(page, info, 'booth-ids-midpoint');

  // Return to All, click Track 5 (Closing Fixture Track @ 1:13:00, 120 s span) -> switches track & advances while playing.
  await sheet.getByRole('button', { name: 'All', exact: true }).click();
  await expect(list.locator('.trk')).toHaveCount(CUE_TRACKS.length);

  await list.locator('.trk[data-track-index="5"] .trk-main').click();
  await expect.poll(async () => (await measureCurbar(list)).curTrackIndex).toBe('5');
  await expect.poll(async () => (await readAudio(page)).paused).toBe(false);

  const w1 = (await measureCurbar(list)).fillWidth;
  await expect
    .poll(async () => (await measureCurbar(list)).fillWidth, { timeout: 5000, message: 'booth progress bar should advance while playing' })
    .toBeGreaterThan(w1 + 2);

  // Pause at last-track midpoint (1:14:00) -> 50% using set duration.
  await setAudioPaused(page, true);
  await seekAudio(page, LAST_TRACK_MID);
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '5' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const lastMid = await measureCurbar(list);
  assertBarGeometryAndColors(lastMid, '5');
  expect(lastMid.ratio).toBeGreaterThanOrEqual(0.47);
  expect(lastMid.ratio).toBeLessThanOrEqual(0.53);

  await clean(watch, page);
});

test('Booth view: unknown duration leaves last-track cue progress at 0 instead of synthetic waveform duration', async ({
  page,
  context,
}) => {
  const watch = await fixtures(context, page);
  await context.addInitScript(() => {
    Object.defineProperty(HTMLMediaElement.prototype, 'duration', {
      get() { return NaN; },
      configurable: true,
    });
  });
  await mountCueProgressFixtures(context, { metadataDuration: 0 });
  await login(page);

  await openCueSetAndPlay(page, { expectUnknownDuration: true });
  await setAudioPaused(page, true);
  // 60 s into the last track (starts at 4380 s). If Booth mistakenly passed effectiveDuration (+240 s),
  // progress would fabricate 60 / 240 = 0.25 instead of 0.
  await seekAudio(page, LAST_TRACK_MID);

  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));

  await booth.getByRole('button', { name: `Open tracklist, ${CUE_TRACKS.length} tracks` }).click();
  const sheet = booth.getByTestId('wl-booth-sheet');
  await expect(sheet).toHaveAttribute('data-state', 'half');
  await sheet.getByRole('button', { name: 'Expand tracklist' }).click();
  await expect(sheet).toHaveAttribute('data-state', 'full');
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished.catch(() => undefined))));

  const list = sheet.locator('ol.tl');
  await expect(list.locator('.trk')).toHaveCount(CUE_TRACKS.length);

  await expect
    .poll(async () => (await measureCurbar(list)).curTrackIndex, { timeout: 5000 })
    .toBe('5');
  const lastUnknown = await measureCurbar(list);
  assertBarGeometryAndColors(lastUnknown, '5');
  expect(lastUnknown.ratio, 'last track with unknown duration must not fabricate progress from effectiveDuration').toBeLessThanOrEqual(0.01);
  expect(lastUnknown.fillWidth, 'last track fill width must stay at 0').toBeLessThanOrEqual(1);

  // Non-last tracks still have a known next cue, so cue progress still resolves normally (~50% at midpoint).
  await seekAudio(page, GO_GO_GO_MID);
  await expect
    .poll(async () => {
      const m = await measureCurbar(list);
      return m.curTrackIndex === '3' && m.ratio >= 0.47 && m.ratio <= 0.53;
    }, { timeout: 5000 })
    .toBe(true);
  const midUnknown = await measureCurbar(list);
  assertBarGeometryAndColors(midUnknown, '3');
  expect(midUnknown.ratio).toBeGreaterThanOrEqual(0.47);
  expect(midUnknown.ratio).toBeLessThanOrEqual(0.53);

  await clean(watch, page);
});
