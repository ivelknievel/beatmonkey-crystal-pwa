import { test, expect, type Page } from '@playwright/test';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { fixtures, login, skipSplash, tab, clean, PLAY, ALBUMS } from './fixtures';

const MENU_SHOT_DIR = process.env.MENU_SHOT_DIR || 'test-results/menu';
mkdirSync(MENU_SHOT_DIR, { recursive: true });

const SET_01 = `/wl-dev/dig/set/${PLAY.id}`;
const SET_02 = `/wl-dev/dig/set/${ALBUMS[1].id}`;
const B2B_ALBUM = {
  id: 'fx-album-b2b',
  name: 'Amber Broos b2b Space 92 @ Tomorrowland 2026',
  artist: 'Amber Broos b2b Space 92',
  duration: 5400,
  year: 2026,
  coverArt: 'fx-album-01',
  song: [
    {
      id: 'fx-song-b2b',
      albumId: 'fx-album-b2b',
      title: 'Amber Broos b2b Space 92 @ Tomorrowland 2026',
      duration: 5400,
    },
  ],
};

const SHARE_RECORDING_ID = 'bm_0123456789abcdef0123456789abcdef';

async function routeShareRecordings(context: Parameters<typeof fixtures>[0]) {
  await context.route('**/api/share/recordings', async route => {
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
      contentType: 'application/json',
      body: JSON.stringify({ recording_id: SHARE_RECORDING_ID }),
    });
  });
}

const audioState = (page: Page) =>
  page.evaluate(() => {
    const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
    return {
      t: a?.currentTime ?? -1,
      paused: a?.paused ?? true,
      src: a?.src ?? '',
      ready: a?.readyState ?? 0,
    };
  });

async function settleAnimations(locator: ReturnType<Page['locator']>) {
  await locator.evaluate(async el => {
    const finiteAnimations = el.getAnimations().filter(a => {
      const endTime = a.effect?.getComputedTiming().endTime;
      return typeof endTime === 'number' && Number.isFinite(endTime);
    });
    await Promise.allSettled(finiteAnimations.map(a => a.finished));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
}

async function assertSettledMenuSheet(page: Page, menu: ReturnType<Page['locator']>, isMobileProject: boolean) {
  await expect(menu).toBeVisible();
  await settleAnimations(menu);
  const transform = await menu.evaluate(el => getComputedStyle(el).transform);
  expect(transform, 'menu sheet slide-in transform has settled').toBe('none');

  const box = await menu.boundingBox();
  const viewport = page.viewportSize();
  expect(box, 'menu sheet has a rendered bounding box').not.toBeNull();
  expect(box!.width, 'menu sheet width is positive').toBeGreaterThan(200);
  expect(box!.height, 'menu sheet height is positive').toBeGreaterThan(100);
  if (viewport) {
    expect(box!.x, 'menu sheet left edge is inside viewport').toBeGreaterThanOrEqual(0);
    expect(box!.y, 'menu sheet top edge is inside viewport').toBeGreaterThanOrEqual(0);
    expect(box!.x + box!.width, 'menu sheet right edge is inside viewport').toBeLessThanOrEqual(viewport.width + 1);
    expect(box!.y + box!.height, 'menu sheet bottom edge is inside viewport').toBeLessThanOrEqual(viewport.height + 1);
    if (isMobileProject) {
      expect(
        Math.abs(box!.y + box!.height - viewport.height),
        'mobile menu sheet is docked flush at bottom of viewport',
      ).toBeLessThanOrEqual(2);
    }
  }

  const firstAction = menu.locator('button.listbtn').first();
  await expect(firstAction).toBeVisible();
  const actionBox = await firstAction.boundingBox();
  expect(actionBox, 'first menu action has a rendered bounding box').not.toBeNull();
  expect(actionBox!.y, 'first menu action is below sheet top').toBeGreaterThanOrEqual(box!.y);
  expect(actionBox!.height, 'first menu action has tappable height').toBeGreaterThanOrEqual(40);
  if (viewport) {
    expect(actionBox!.y + actionBox!.height, 'first menu action is within viewport').toBeLessThanOrEqual(viewport.height + 1);
  }
}

async function seedAuthToken(page: Page) {
  await page.evaluate(async () => {
    const db = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open('beatmonkey-auth', 1);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
      req.onupgradeneeded = () => req.result.createObjectStore('meta', { keyPath: 'key' });
    });
    const tx = db.transaction('meta', 'readwrite');
    const value = `fixture.${btoa(JSON.stringify({ exp: 4102444800, sub: 'fixture' }))}.fixture`;
    tx.objectStore('meta').put({ key: 'bm_auth_token', value });
    await new Promise<void>(resolve => {
      tx.oncomplete = () => resolve();
    });
    db.close();
  });
}

async function playAndOpenBooth(page: Page, setId = PLAY.id, songId = PLAY.song[0].id) {
  await page.goto(`/wl-dev/dig/set/${setId}`);
  await skipSplash(page);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).src).toContain(`id=${songId}`);
  await expect.poll(async () => (await audioState(page)).ready).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if ((await audioState(page)).paused) {
    await deck.getByRole('button', { name: 'Play', exact: true }).click();
  }
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await deck.getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await settleAnimations(booth);
  return booth;
}

test('sleeve recording menu: deduped header, heart offline retry, sections, YouTube at beginning, tracklist submenu + 409 gate, change event, mark played, report artist', async ({
  page,
  context,
}, testInfo) => {
  const watch = await fixtures(context, page, {
    allowConsole: [/\/rest\/stream/, /\/api\/tracklist\/report/],
  });
  await routeShareRecordings(context);

  let failFirstStream = true;
  let streamCalls = 0;
  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    streamCalls += 1;
    if (failFirstStream) {
      failFirstStream = false;
      await route.fulfill({
        status: 500,
        headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
        contentType: 'application/json',
        body: '{"detail":"synthetic stream failure"}',
      });
      return;
    }
    await route.fallback();
  });

  let tracklistReportCalls = 0;
  let artistFixBodies: unknown[] = [];
  let artistReportBodies: unknown[] = [];

  await context.route('**/api/tracklist/report', async route => {
    tracklistReportCalls += 1;
    if (tracklistReportCalls === 1) {
      await route.fulfill({
        status: 409,
        headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
        contentType: 'application/json',
        body: JSON.stringify({
          detail: {
            code: 'artist_unverified',
            artist_check: {
              stored_artist: PLAY.artist,
              suggested: 'Fixture DJ 01 Verified',
              candidates: ['Fixture DJ 01 Verified'],
            },
          },
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, id: 77 }),
    });
  });

  await context.route('**/api/artist/fix', async route => {
    artistFixBodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await context.route('**/api/artist/report', async route => {
    artistReportBodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await login(page);
  await seedAuthToken(page);
  await page.goto(SET_01);
  await skipSplash(page);

  await page.getByTestId('wl-set-menu').click();
  const menu = page.getByTestId('wl-recording-menu');
  await assertSettledMenuSheet(page, menu, testInfo.project.name === 'wl-chromium-mobile');

  // Deduped artist header + event/year/duration metadata.
  await expect(menu.locator('h3')).toHaveText(PLAY.artist);
  const meta = menu.getByTestId('wl-menu-meta');
  await expect(meta).toContainText('Awakenings');
  await expect(meta).toContainText('2026');
  await expect(meta).toContainText('10m');
  await expect(meta).not.toContainText(PLAY.artist);

  // Section headings and exact Sleeve action set (no Booth-only rows, no download row, no duplicate Report tracklist).
  await expect(menu.locator('.rec-menu-sec-h')).toHaveText(['PLAY & SHARE', 'EXPLORE', 'MANAGE', 'REPORT']);
  await expect(menu.getByRole('button', { name: /^Share from / })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Share entire set', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Watch on YouTube', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Start from beginning', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Open set sleeve', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Artist biography', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Tracklist', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Change event', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Mark as played', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Report artist', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: /Report tracklist/ })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: /Download for offline|Remove download|Downloaded for offline/ })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

  // No redundant row subtitles.
  await expect(menu.locator('button.listbtn small')).toHaveCount(0);

  if (testInfo.project.name === 'wl-chromium-mobile') {
    await assertSettledMenuSheet(page, menu, true);
    await page.screenshot({ path: path.join(MENU_SHOT_DIR, 'sleeve-menu-mobile.png'), animations: 'disabled' });
  }

  // Favorite heart in header auto-downloads; failed stream exposes Retry inside header and succeeds on retry.
  const menuHeart = menu.getByTestId('wl-menu-heart');
  await expect(menuHeart).toHaveAttribute('aria-pressed', 'false');
  await menuHeart.click();
  await expect(menuHeart).toHaveAttribute('aria-pressed', 'true');
  await expect(menu).toBeVisible();
  const retryBtn = menu.getByTestId('wl-menu-offline-retry');
  await expect(retryBtn).toBeVisible();
  expect(streamCalls).toBe(1);
  await retryBtn.click();
  await expect(menu.getByTestId('wl-menu-offline-status')).toContainText(/Offline/i, { timeout: 10000 });
  expect(streamCalls).toBe(2);

  // Share entire set -> t=0.
  await menu.getByRole('button', { name: 'Share entire set', exact: true }).click();
  await expect(menu).toHaveCount(0);
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: Array<{ text?: string }> }).__shared.at(-1)?.text ?? ''))
    .toContain(`/listen/${SHARE_RECORDING_ID}?t=0`);

  // Watch on YouTube from Sleeve always opens at the beginning (t=0s).
  await page.getByTestId('wl-set-menu').click();
  await expect(menu).toBeVisible();
  await menu.getByRole('button', { name: 'Watch on YouTube', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.at(-1)))
    .toBe('https://www.youtube.com/watch?v=fixtureVideo&t=0s');

  // Tracklist submenu on a set WITH tracklist: Replace tracklist + single Search again / Report tracklist (409 ArtistGateDialog preserved).
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Tracklist', exact: true }).click();
  await expect(menu.locator('.rec-menu-list button.listbtn')).toHaveCount(2);
  await expect(menu.getByRole('button', { name: 'Replace tracklist', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Add tracklist', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Search again / Report tracklist', exact: true })).toBeVisible();

  await menu.getByRole('button', { name: 'Search again / Report tracklist', exact: true }).click();
  const gate = page.getByTestId('wl-artist-gate-dialog');
  await expect(gate).toBeVisible();
  await gate.getByRole('button', { name: 'Use Fixture DJ 01 Verified', exact: true }).click();
  await expect(gate).toHaveCount(0);
  expect(artistFixBodies).toEqual([{ album_id: PLAY.id, artist: 'Fixture DJ 01 Verified' }]);
  expect(tracklistReportCalls).toBe(2);

  // Change event persists.
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Change event', exact: true }).click();
  await menu.getByRole('button', { name: 'Tomorrowland', exact: true }).click();
  await expect(page.locator('.settitle .e')).toContainText('Tomorrowland');

  // Report artist submenu has no free-text input and posts exact payload.
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Report artist', exact: true }).click();
  await expect(menu.locator('input, textarea')).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Artist is missing', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Artist is incorrect', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Artist is incorrect', exact: true }).click();
  await expect.poll(() => artistReportBodies.length).toBe(1);
  expect(artistReportBodies[0]).toEqual({ song_id: 'fx-song-01', kind: 'incorrect' });

  // Mark as played disables on reopen; Start from beginning resets it and starts playback at 0.
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Mark as played', exact: true }).click();
  await expect(page.getByText('PLAYED', { exact: true })).toBeVisible();

  await page.getByTestId('wl-set-menu').click();
  await expect(menu.getByRole('button', { name: 'Marked as played', exact: true })).toBeDisabled();
  await menu.getByRole('button', { name: 'Start from beginning', exact: true }).click();
  await expect(page.getByText('PLAYED', { exact: true })).toHaveCount(0);
  await expect.poll(async () => (await audioState(page)).ready).toBeGreaterThan(0);

  // Set without a tracklist shows "Add tracklist" in the Tracklist submenu.
  await page.goto(SET_02);
  await skipSplash(page);
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Tracklist', exact: true }).click();
  await expect(menu.locator('.rec-menu-list button.listbtn')).toHaveCount(2);
  await expect(menu.getByRole('button', { name: 'Add tracklist', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Replace tracklist', exact: true })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: 'Search again / Report tracklist', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Add tracklist', exact: true }).click();
  await expect(page.getByTestId('wl-manual-tracklist-dialog')).toBeVisible();
  await page.keyboard.press('Escape');

  // Old manual download removal remains accessible in Record bag -> Offline (no separate download row in menu).
  await tab(page, 'Record bag').click();
  await page.getByRole('tab', { name: 'Offline', exact: true }).click();
  const offlinePanel = page.getByRole('tabpanel', { name: 'Offline' });
  await expect(offlinePanel.locator('li.row-fav-item')).toHaveCount(1);
  await offlinePanel.getByRole('button', { name: new RegExp(`^Delete ${PLAY.artist}.*from offline$`) }).click();
  await expect(offlinePanel.locator('li.row-fav-item')).toHaveCount(0);
  await expect(offlinePanel).toContainText('no sets stored offline');

  await clean(watch, page);
});

test('booth recording menu: Share from m:ss first, YouTube at current time, Open set sleeve, Start from beginning, mobile screenshot', async ({
  page,
  context,
}, testInfo) => {
  const watch = await fixtures(context, page);
  await routeShareRecordings(context);
  await login(page);
  const booth = await playAndOpenBooth(page, PLAY.id, PLAY.song[0].id);

  // Pause at 3:05 (185 s) so timing assertions are exact and deterministic.
  await booth.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(true);
  await page.evaluate(() => {
    const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
    if (a) a.currentTime = 185;
  });
  await expect.poll(async () => Math.floor((await audioState(page)).t)).toBe(185);
  await expect(booth.getByTestId('wl-booth-pos')).toHaveText('3:05');

  await booth.getByRole('button', { name: 'More options', exact: true }).click();
  const menu = page.getByTestId('wl-recording-menu');
  await assertSettledMenuSheet(page, menu, testInfo.project.name === 'wl-chromium-mobile');

  // Deduped header + Booth-only items.
  await expect(menu.locator('h3')).toHaveText(PLAY.artist);
  await expect(menu.getByTestId('wl-menu-meta')).not.toContainText(PLAY.artist);
  await expect(menu.locator('.rec-menu-sec-h')).toHaveText(['PLAY & SHARE', 'EXPLORE', 'MANAGE', 'REPORT']);

  // Share from 3:05 is the very first button in PLAY & SHARE.
  const playShareButtons = await menu.locator('[data-section="play-share"] button.listbtn').allInnerTexts();
  expect(playShareButtons.map(t => t.trim())).toEqual([
    'Share from 3:05',
    'Share entire set',
    'Watch on YouTube',
    'Start from beginning',
  ]);
  await expect(menu.getByRole('button', { name: 'Open set sleeve', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: /Download for offline|Remove download|Downloaded for offline/ })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: /Report tracklist/ })).toHaveCount(0);

  if (testInfo.project.name === 'wl-chromium-mobile') {
    await assertSettledMenuSheet(page, menu, true);
    await page.screenshot({ path: path.join(MENU_SHOT_DIR, 'booth-menu-mobile.png'), animations: 'disabled' });
  }

  // Share from 3:05 -> ?t=185.
  await menu.getByRole('button', { name: 'Share from 3:05', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: Array<{ text?: string }> }).__shared.at(-1)?.text ?? ''))
    .toContain(`/listen/${SHARE_RECORDING_ID}?t=185`);

  // Share entire set -> ?t=0.
  await booth.getByRole('button', { name: 'More options', exact: true }).click();
  await menu.getByRole('button', { name: 'Share entire set', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __shared: Array<{ text?: string }> }).__shared.at(-1)?.text ?? ''))
    .toContain(`/listen/${SHARE_RECORDING_ID}?t=0`);

  // Watch on YouTube from Booth opens at current time (&t=185s).
  await booth.getByRole('button', { name: 'More options', exact: true }).click();
  await menu.getByRole('button', { name: 'Watch on YouTube', exact: true }).click();
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __opened: string[] }).__opened.at(-1)))
    .toBe('https://www.youtube.com/watch?v=fixtureVideo&t=185s');

  // Start from beginning seeks to 0:00.
  await booth.getByRole('button', { name: 'More options', exact: true }).click();
  await menu.getByRole('button', { name: 'Start from beginning', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).t).toBeLessThan(1.5);

  // Open set sleeve closes Booth and navigates to the set page.
  await booth.getByRole('button', { name: 'More options', exact: true }).click();
  await menu.getByRole('button', { name: 'Open set sleeve', exact: true }).click();
  await expect(booth).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`${SET_01}$`));

  await clean(watch, page);
});

test('B2B recording menu: Artist biography offers individual choices (Amber Broos and Space 92) and loads each bio', async ({
  page,
  context,
}, testInfo) => {
  const watch = await fixtures(context, page);

  await context.route(/\/rest\/getAlbum(?:\.view)?/, async route => {
    const url = new URL(route.request().url());
    if (url.searchParams.get('id') === B2B_ALBUM.id) {
      await route.fulfill({
        status: 200,
        headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
        contentType: 'application/json',
        body: JSON.stringify({
          'subsonic-response': { status: 'ok', version: '1.16.1', album: B2B_ALBUM },
        }),
      });
      return;
    }
    await route.fallback();
  });

  await login(page);
  await page.goto(`/wl-dev/dig/set/${B2B_ALBUM.id}`);
  await skipSplash(page);

  await page.getByTestId('wl-set-menu').click();
  const menu = page.getByTestId('wl-recording-menu');
  await assertSettledMenuSheet(page, menu, testInfo.project.name === 'wl-chromium-mobile');

  // Deduped B2B header.
  await expect(menu.locator('h3')).toHaveText('Amber Broos b2b Space 92');
  const meta = menu.getByTestId('wl-menu-meta');
  await expect(meta).toContainText('Tomorrowland');
  await expect(meta).toContainText('2026');
  await expect(meta).toContainText('1h 30m');
  await expect(meta).not.toContainText('Amber Broos');

  // Artist biography opens individual choice submenu for B2B.
  await menu.getByRole('button', { name: 'Artist biography', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Amber Broos', exact: true })).toBeVisible();
  await expect(menu.getByRole('button', { name: 'Space 92', exact: true })).toBeVisible();
  await assertSettledMenuSheet(page, menu, testInfo.project.name === 'wl-chromium-mobile');

  if (testInfo.project.name === 'wl-chromium-mobile') {
    await page.screenshot({ path: path.join(MENU_SHOT_DIR, 'b2b-artist-picker-mobile.png'), animations: 'disabled' });
  }

  // Selecting Amber Broos requests Amber Broos's individual bio.
  await menu.getByRole('button', { name: 'Amber Broos', exact: true }).click();
  const bio = page.getByTestId('wl-artist-bio');
  await expect(bio).toBeVisible();
  await expect(bio).toContainText('Amber Broos Real');
  expect(watch.bioRequests.at(-1)).toContain('/api/discover/dj/Amber%20Broos');
  await page.getByRole('button', { name: 'Close artist biography', exact: true }).click();
  await expect(bio).toHaveCount(0);

  // Selecting Space 92 requests Space 92's individual bio.
  await page.getByTestId('wl-set-menu').click();
  await menu.getByRole('button', { name: 'Artist biography', exact: true }).click();
  await menu.getByRole('button', { name: 'Space 92', exact: true }).click();
  await expect(bio).toBeVisible();
  await expect(bio).toContainText('Space 92 Real');
  expect(watch.bioRequests.at(-1)).toContain('/api/discover/dj/Space%2092');

  await clean(watch, page);
});
