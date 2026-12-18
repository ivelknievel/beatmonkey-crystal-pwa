import { test, expect, type Page } from '@playwright/test';
import { fixtures, login, clean, PLAY } from './fixtures';

const audio = (page: Page) => page.evaluate(() => {
  const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
  return { t: a?.currentTime ?? -1, paused: a?.paused ?? true, src: a?.src ?? '', ready: a?.readyState ?? 0 };
});

const booth = (page: Page) => page.getByTestId('wl-booth');

async function playSet(page: Page, id: string, songId: string) {
  await page.goto(`/wl-dev/dig/set/${id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audio(page)).src).toContain(`id=${songId}`);
  await expect.poll(async () => (await audio(page)).ready).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if ((await audio(page)).paused) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
}

async function openBooth(page: Page) {
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await expect(booth(page)).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Booth player:/ })).toBeVisible();
  await booth(page).evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
}

test('booth: report artist submenu has no free text and posts exact payloads (tracklist report lives in Tracklist submenu)', async ({ page, context }, testInfo) => {
  const watch = await fixtures(context, page);
  const requests: Array<{ method: string; body: unknown }> = [];

  await page.route('**/api/artist/report', async route => {
    const req = route.request();
    expect(req.headers().authorization).toMatch(/^Bearer fixture\./);
    requests.push({ method: req.method(), body: req.postDataJSON() });
    await route.fulfill({ headers: { 'x-fixture': '1' },
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await login(page);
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
    await new Promise<void>(resolve => { tx.oncomplete = () => resolve(); });
    db.close();
  });
  await playSet(page, PLAY.id, 'fx-song-01');
  await openBooth(page);

  const b = booth(page);
  await b.getByRole('button', { name: 'More options' }).click();

  const menu = page.getByTestId('wl-recording-menu');
  await expect(menu).toBeVisible();
  await expect(menu.locator('.rec-menu-sec-h')).toHaveText(['PLAY & SHARE', 'EXPLORE', 'MANAGE', 'REPORT']);
  await expect(menu.getByRole('button', { name: /Report tracklist/ })).toHaveCount(0);
  await expect(menu.locator('[data-section="report"] button.listbtn')).toHaveText(['Report artist']);

  // Single tracklist re-search / report action lives inside the Tracklist submenu (no duplicate top-level row).
  await menu.getByRole('button', { name: 'Tracklist', exact: true }).click();
  await expect(menu.getByRole('button', { name: 'Search again / Report tracklist', exact: true })).toBeVisible();
  await menu.getByRole('button', { name: 'Back to menu', exact: true }).click();

  await menu.getByRole('button', { name: 'Report artist', exact: true }).click();

  const sheet = page.getByRole('dialog', { name: 'Report artist', exact: true });
  await expect(sheet).toBeVisible();
  await sheet.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await expect(sheet.getByRole('button', { name: 'Artist is missing', exact: true })).toBeVisible();
  await expect(sheet.getByRole('button', { name: 'Artist is incorrect', exact: true })).toBeVisible();
  await expect(sheet.locator('input, textarea')).toHaveCount(0);

  await page.screenshot({ path: testInfo.outputPath('artist-report-sheet.png'), animations: 'disabled' });

  await sheet.getByRole('button', { name: 'Artist is missing', exact: true }).click();
  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0].method).toBe('POST');
  expect(requests[0].body).toEqual({ song_id: 'fx-song-01', kind: 'missing' });
  expect(Object.keys(requests[0].body as Record<string, unknown>).sort()).toEqual(['kind', 'song_id']);
  await expect(page.getByText('Artist report sent')).toBeVisible();

  await b.getByRole('button', { name: 'More options' }).click();
  await page.getByTestId('wl-recording-menu').getByRole('button', { name: 'Report artist', exact: true }).click();
  const sheet2 = page.getByRole('dialog', { name: 'Report artist', exact: true });
  await expect(sheet2).toBeVisible();
  await sheet2.getByRole('button', { name: 'Artist is incorrect', exact: true }).click();

  await expect.poll(() => requests.length).toBe(2);
  expect(requests[1].method).toBe('POST');
  expect(requests[1].body).toEqual({ song_id: 'fx-song-01', kind: 'incorrect' });
  expect(Object.keys(requests[1].body as Record<string, unknown>).sort()).toEqual(['kind', 'song_id']);
  await expect(page.getByText('Artist report sent')).toBeVisible();

  await clean(watch, page);
});

test('booth: report artist failure shows visible Retry, prevents double-submit, and succeeds on retry', async ({ page, context }, testInfo) => {
  const watch = await fixtures(context, page, {
    allowConsole: [/Failed to load resource: the server responded with a status of 500.*\/api\/artist\/report/],
  });
  const requests: Array<{ method: string; body: unknown }> = [];
  let releaseRetry!: () => void;

  await page.route('**/api/artist/report', async route => {
    const req = route.request();
    requests.push({ method: req.method(), body: req.postDataJSON() });
    if (requests.length === 1) {
      await route.fulfill({ headers: { 'x-fixture': '1' },
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: 'Report service unavailable' }),
      });
      return;
    }
    await new Promise<void>(resolve => { releaseRetry = resolve; });
    await route.fulfill({ headers: { 'x-fixture': '1' },
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true }),
    });
  });

  await login(page);
  await playSet(page, PLAY.id, 'fx-song-01');
  await openBooth(page);

  const b = booth(page);
  await b.getByRole('button', { name: 'More options' }).click();
  await page.getByTestId('wl-recording-menu').getByRole('button', { name: 'Report artist', exact: true }).click();
  await page.getByRole('dialog', { name: 'Report artist', exact: true })
    .getByRole('button', { name: 'Artist is incorrect', exact: true })
    .click();

  await expect.poll(() => requests.length).toBe(1);
  expect(requests[0]).toEqual({
    method: 'POST',
    body: { song_id: 'fx-song-01', kind: 'incorrect' },
  });

  const errorBanner = b.getByTestId('wl-artist-report-error');
  await expect(errorBanner).toBeVisible();
  await expect(errorBanner).toContainText('Report service unavailable');
  const retryBtn = errorBanner.getByRole('button', { name: 'Retry', exact: true });
  await expect(retryBtn).toBeVisible();

  await page.screenshot({ path: testInfo.outputPath('artist-report-failure-retry.png') });

  await retryBtn.click();
  await expect.poll(() => requests.length).toBe(2);
  await expect(retryBtn).toBeDisabled();
  expect(requests.length).toBe(2);

  releaseRetry?.();

  await expect(errorBanner).toHaveCount(0);
  await expect(page.getByText('Artist report sent')).toBeVisible();
  expect(requests[1]).toEqual({
    method: 'POST',
    body: { song_id: 'fx-song-01', kind: 'incorrect' },
  });

  await clean(watch, page);
});