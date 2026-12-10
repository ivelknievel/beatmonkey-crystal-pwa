import { test, expect, type Page } from '@playwright/test';

// Offline favourite writes: the White Label app is installable, so a heart tapped when
// Core is unreachable must survive a reload and become a visible, retryable item instead
// of silently disappearing (Android has SYNCING + retry for the same action).
import { fixtures, login, clean } from './fixtures';

const OUTBOX_KEY = 'wl-favourites-outbox-v1';
const SET_PAGE = '/wl-dev/dig/set/fx-album-01';

/** The first track's heart; a stable row, unlike a locator keyed on its changing label. */
const firstHeart = (page: Page) => page.locator('.trk').first().locator('button.fav');

async function storedOps(page: Page): Promise<Array<Record<string, unknown>>> {
  const raw = await page.evaluate(key => localStorage.getItem(key), OUTBOX_KEY);
  if (!raw) return [];
  return (JSON.parse(raw) as { ops?: Array<Record<string, unknown>> }).ops ?? [];
}

test('favourite write that fails stays favourited across reloads and becomes a retry banner', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    favouriteWrites: 'error',
    allowConsole: [/\/api\/favorites\/moments/],
  });
  await login(page);
  await page.goto(SET_PAGE);

  await expect(firstHeart(page)).toBeVisible();
  await firstHeart(page).click();

  // Optimistic: the heart is on immediately, with the queued marker, long before a server answer.
  await expect(firstHeart(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(firstHeart(page)).toHaveAttribute('data-sync', '1');

  const ops = await storedOps(page);
  expect(ops, 'the queued write must be on disk, not only in memory').toHaveLength(1);
  expect(ops[0].kind).toBe('add');
  expect(ops[0].status).not.toBe('confirmed');

  // Reload: the queue is restored and the heart is still on (this is the data-loss proof).
  await page.reload();
  await expect(firstHeart(page)).toHaveAttribute('aria-pressed', 'true');
  await expect(firstHeart(page)).toHaveAttribute('data-sync', '1');

  // A second reload means a third failed attempt: the outbox stops retrying silently and shows up.
  await page.reload();
  const banner = page.getByTestId('wl-fav-outbox-banner');
  await expect(banner).toBeVisible();
  await expect(banner).toContainText('1 favourite change not synced');
  await expect(firstHeart(page)).toHaveAttribute('aria-pressed', 'true');

  // Manual retry re-arms the queue instead of dropping the action.
  await banner.getByRole('button', { name: 'Retry' }).click();
  await expect(banner).toHaveCount(0);
  expect(await storedOps(page)).toHaveLength(1);

  await clean(watch, page);
});

test('a favourite write that succeeds is sent once and drops its queued marker', async ({ page, context }) => {
  const watch = await fixtures(context, page, { favouriteWrites: 'ok' });
  await login(page);
  await page.goto(SET_PAGE);

  await expect(firstHeart(page)).toBeVisible();
  await firstHeart(page).click();
  await expect(firstHeart(page)).toHaveAttribute('aria-pressed', 'true');

  // Exactly one POST: a confirmed write is never replayed (that would duplicate the moment).
  await expect.poll(() => watch.favouriteMomentRequests.filter(u => u.startsWith('POST ')).length).toBe(1);
  await expect(firstHeart(page)).not.toHaveAttribute('data-sync', '1');
  await expect(page.getByTestId('wl-fav-outbox-banner')).toHaveCount(0);
  await expect(firstHeart(page)).toHaveAttribute('aria-pressed', 'true');

  await clean(watch, page);
});
