import { test, expect } from '@playwright/test';
import { fixtures, login, skipSplash, tab, clean } from './fixtures';

const SET_01 = '/wl-dev/dig/set/fx-album-01';
const SET_02 = '/wl-dev/dig/set/fx-album-02';
const SET_03 = '/wl-dev/dig/set/fx-album-03';
const SET_05 = '/wl-dev/dig/set/fx-album-05';
const SET_07 = '/wl-dev/dig/set/fx-album-07';

test('hearting a recording auto-downloads offline, plays actual audio blob offline with stream blocked, preserves on unheart, and ignores track moments', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    toneAudio: true,
    allowConsole: [/ERR_INTERNET_DISCONNECTED/],
  });
  let streamCalls = 0;
  let blockStreams = false;

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    streamCalls += 1;
    if (blockStreams) {
      await route.abort('internetdisconnected');
      return;
    }
    await route.fallback();
  });

  await login(page);
  await page.goto(SET_01);
  await skipSplash(page);

  const heartBtn = page.getByRole('button', { name: 'Add to record bag', exact: true });
  await expect(heartBtn).toBeVisible();
  await expect(heartBtn).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('wl-set-offline')).toHaveCount(0);

  // No bulk migration of pre-starred albums on login.
  expect(streamCalls).toBe(0);

  // Single tap on the recording heart favorites it and automatically downloads it offline.
  await heartBtn.click();
  const likedBtn = page.getByRole('button', { name: 'Remove from record bag', exact: true });
  await expect(likedBtn).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wl-set-offline')).toBeVisible({ timeout: 10000 });
  expect(streamCalls).toBe(1);

  // Go completely offline and block all network stream requests.
  blockStreams = true;
  await context.setOffline(true);

  await page.getByRole('button', { name: 'Play set', exact: true }).click();

  // Verify the actual HTML <audio> element uses a blob: URL and advances currentTime offline.
  await expect.poll(async () => {
    return await page.evaluate(() => {
      const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
      return {
        src: a?.src ?? '',
        paused: a?.paused ?? true,
        currentTime: a?.currentTime ?? 0,
      };
    });
  }, { timeout: 8000 }).toMatchObject({
    paused: false,
  });

  const startState = await page.evaluate(() => {
    const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
    return { src: a?.src ?? '', currentTime: a?.currentTime ?? 0 };
  });
  expect(startState.src.startsWith('blob:')).toBe(true);

  await expect.poll(async () => {
    return await page.evaluate(() => {
      const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
      return a?.currentTime ?? 0;
    });
  }, { timeout: 6000 }).toBeGreaterThan(startState.currentTime + 0.15);

  // Zero network stream requests occurred during offline playback.
  expect(streamCalls).toBe(1);

  // Back online: unhearting must NOT delete the offline download.
  await context.setOffline(false);
  await likedBtn.click();
  await expect(page.getByRole('button', { name: 'Add to record bag', exact: true })).toHaveAttribute('aria-pressed', 'false');
  await expect(page.getByTestId('wl-set-offline')).toBeVisible();

  // Track moment hearts must remain independent and never trigger recording offline downloads.
  const firstTrackHeart = page.locator('.trk').first().locator('button.fav');
  await expect(firstTrackHeart).toBeVisible();
  await firstTrackHeart.click();
  await expect(firstTrackHeart).toHaveAttribute('aria-pressed', 'true');
  expect(streamCalls).toBe(1);

  await clean(watch, page);
});

test('download failure on heart retains favorite and exposes visible retry that succeeds (set page and booth)', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    allowConsole: [/\/rest\/stream/],
  });
  let failNextStream = true;
  let streamCalls = 0;

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    streamCalls += 1;
    if (failNextStream) {
      failNextStream = false;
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

  await login(page);
  await page.goto(SET_02);
  await skipSplash(page);

  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();

  // Favorite is retained despite offline download error; visible status + retry shown.
  await expect(page.getByRole('button', { name: 'Remove from record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');
  const retryBanner = page.getByTestId('wl-offline-retry-banner');
  await expect(retryBanner).toBeVisible();
  await expect(page.getByTestId('wl-set-offline')).toHaveCount(0);
  expect(streamCalls).toBe(1);

  // Retry succeeds and marks the set offline while keeping it favorited.
  await retryBanner.getByRole('button', { name: /Retry download/i }).click();
  await expect(page.getByTestId('wl-set-offline')).toBeVisible({ timeout: 10000 });
  await expect(retryBanner).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Remove from record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');
  expect(streamCalls).toBe(2);

  // BoothPlayer recording heart also auto-downloads a different recording without opening the menu.
  await page.goto(SET_05);
  await skipSplash(page);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => {
    return await page.evaluate(() => {
      const a = (window as unknown as { __fixtureAudio?: HTMLAudioElement }).__fixtureAudio;
      return Boolean(a && !a.paused);
    });
  }, { timeout: 8000 }).toBe(true);
  await page.getByTestId('wl-minideck').locator('.deck-open').click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();

  const callsBeforeBoothHeart = streamCalls;
  await booth.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await expect(booth.getByRole('button', { name: 'In your record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect.poll(() => streamCalls).toBeGreaterThan(callsBeforeBoothHeart);

  await booth.getByRole('button', { name: 'Close player', exact: true }).click();
  await expect(page.getByTestId('wl-set-offline')).toBeVisible({ timeout: 10000 });

  await clean(watch, page);
});

test('deduplication avoids duplicate stream downloads while in-flight and when already downloaded', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  let streamCalls = 0;
  let releaseFirstStream: (() => void) | null = null;
  const firstStreamHeld = new Promise<void>(resolve => {
    releaseFirstStream = resolve;
  });

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    streamCalls += 1;
    if (streamCalls === 1) {
      await firstStreamHeld;
    }
    await route.fallback();
  });

  await login(page);
  await page.goto(SET_03);
  await skipSplash(page);

  // Tap heart -> download starts and is held in-flight.
  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await expect.poll(() => streamCalls).toBe(1);
  await expect(page.getByTestId('wl-offline-status')).toBeVisible();

  // Unheart and re-heart while still in-flight -> must NOT trigger a second fetch.
  await page.getByRole('button', { name: 'Remove from record bag', exact: true }).click();
  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await page.waitForTimeout(250);
  expect(streamCalls).toBe(1);

  // Release the in-flight download -> completes once.
  releaseFirstStream?.();
  await expect(page.getByTestId('wl-set-offline')).toBeVisible({ timeout: 10000 });
  expect(streamCalls).toBe(1);

  // Unheart and re-heart after already downloaded -> preserves download, zero extra fetches.
  await page.getByRole('button', { name: 'Remove from record bag', exact: true }).click();
  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await page.waitForTimeout(250);
  expect(streamCalls).toBe(1);
  await expect(page.getByTestId('wl-set-offline')).toBeVisible();

  // Record bag → Offline lists the recording once (no duplicates).
  await tab(page, 'Record bag').click();
  await page.getByRole('tab', { name: 'Offline', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Offline' }).locator('li.row-fav-item')).toHaveCount(1);

  await clean(watch, page);
});

test('cellular preference blocks auto-download by default, persists when enabled in Studio, and preserves existing downloads', async ({ page, context }) => {
  await context.addInitScript(() => {
    Object.defineProperty(navigator, 'connection', {
      configurable: true,
      get: () => ({ type: 'cellular', effectiveType: '4g', saveData: false }),
    });
  });

  const watch = await fixtures(context, page);
  let streamCalls = 0;

  await context.route(/\/rest\/stream(?:\.view)?/, async route => {
    streamCalls += 1;
    await route.fallback();
  });

  await login(page);
  await page.goto(SET_05);
  await skipSplash(page);

  // Default: Wi-Fi only (cellular off). Hearting retains favorite, blocks auto-download, shows status.
  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove from record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wl-offline-retry-banner')).toBeVisible();
  await expect(page.getByTestId('wl-set-offline')).toHaveCount(0);
  expect(streamCalls).toBe(0);

  // Enable cellular downloads in Studio and verify persistence across reload.
  await tab(page, 'Studio').click();
  const cellularToggle = page.getByTestId('wl-cellular-pref');
  await expect(cellularToggle).toBeVisible();
  await expect(cellularToggle).toHaveAttribute('aria-checked', 'false');
  await cellularToggle.click();
  await expect(cellularToggle).toHaveAttribute('aria-checked', 'true');

  await page.reload();
  await skipSplash(page);
  await expect(page.getByTestId('wl-cellular-pref')).toHaveAttribute('aria-checked', 'true');

  // Hearting a recording on cellular now auto-downloads it.
  await page.goto(SET_07);
  await skipSplash(page);
  await page.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove from record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wl-set-offline')).toBeVisible({ timeout: 10000 });
  expect(streamCalls).toBe(1);

  // Disabling cellular downloads again preserves existing offline downloads.
  await tab(page, 'Studio').click();
  await page.getByTestId('wl-cellular-pref').click();
  await expect(page.getByTestId('wl-cellular-pref')).toHaveAttribute('aria-checked', 'false');

  await tab(page, 'Record bag').click();
  await page.getByRole('tab', { name: 'Offline', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Offline' }).locator('li.row-fav-item')).toHaveCount(1);

  await clean(watch, page);
});
