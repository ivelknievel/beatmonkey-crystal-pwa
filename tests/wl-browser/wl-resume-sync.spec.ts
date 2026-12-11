import { test, expect } from '@playwright/test';

// White Label dev slice — cross-device handover (phone ⇄ desktop) against the LOCAL preview
// build. The server play queue is the only channel between devices: a set stopped on the
// phone must continue here, and this window must never write its own stale position back.
// Synthetic fixtures only; the harness fails the test on production/external traffic.
import { fixtures, login, tab, clean } from './fixtures';

const MIN_SYNC_GAP_MS = 4200; // the store throttles focus-driven syncs

/** The mini deck carries the live position and owner of whatever is on the turntable. */
const deck = (page: import('@playwright/test').Page) => page.getByTestId('wl-minideck');

test('a paused deck follows the other device\'s play queue on focus', async ({ page, context }) => {
  const watch = await fixtures(context, page, { restoreAt: 200, playQueueSwitchable: true });
  await login(page);
  const handover = deck(page);
  await expect(handover.locator('.t2')).toHaveText(/Fixture DJ 01.*3:20/);

  // The phone stops another set at 15:00 while this window stays open.
  await page.evaluate(() => (window as any).__wlSetPlayQueue('fx-album-04', 900));
  await page.waitForTimeout(MIN_SYNC_GAP_MS);
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });

  await expect(handover.locator('.t2')).toHaveText(/Fixture DJ 04.*15:00/, { timeout: 15000 });
  // A deck that was only restored never publishes its own position.
  expect(watch.playQueueWrites, 'restored deck wrote a stale position back').toEqual([]);
  await clean(watch, page);
});

test('the same set continues at the position the other device saved', async ({ page, context }) => {
  const watch = await fixtures(context, page, { restoreAt: 200, playQueueSwitchable: true });
  await login(page);
  const handover = deck(page);
  await expect(handover.locator('.t2')).toHaveText(/Fixture DJ 01.*3:20/);

  await page.evaluate(() => (window as any).__wlSetPlayQueue('fx-album-01', 400));
  await page.waitForTimeout(MIN_SYNC_GAP_MS);
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });

  await expect(handover.locator('.t2')).toHaveText(/Fixture DJ 01.*6:40/, { timeout: 15000 });
  await clean(watch, page);
});

test('Studio → App shows build, account and the last deck-sync evidence', async ({ page, context }) => {
  const watch = await fixtures(context, page, { restoreAt: 200 });
  await login(page);
  await tab(page, 'Studio').click();
  const info = page.getByTestId('wl-app-info');
  await expect(info).toBeVisible();
  // The build identity is what answers "did this device get the new bundle?".
  await expect(page.getByTestId('wl-build-info')).toHaveText(/\d+\.\d+\.\d+/);
  await expect(page.getByTestId('wl-account-info')).toContainText('fixture-user');
  // The restored deck was adopted from the server queue: that read is on record.
  await expect(page.getByTestId('wl-deck-sync-read')).toContainText('adopt-deck');
  await expect(page.getByTestId('wl-deck-sync-read')).toContainText('Fixture set 01');
  await clean(watch, page);
});

test('audio playing on this device is never replaced by the other device', async ({ page, context }) => {
  const watch = await fixtures(context, page, { restoreAt: 200, playQueueSwitchable: true });
  await login(page);
  const handover = deck(page);
  const card = page.getByRole('article', { name: /On the turntable: Fixture DJ 01/ });
  await card.getByRole('button', { name: 'Resume at 3:20' }).click();
  await expect(handover.getByRole('button', { name: 'Pause' })).toBeVisible();

  await page.evaluate(() => (window as any).__wlSetPlayQueue('fx-album-04', 900));
  await page.waitForTimeout(MIN_SYNC_GAP_MS);
  await page.evaluate(() => { window.dispatchEvent(new Event('focus')); });
  await page.waitForTimeout(1500);

  await expect(handover.locator('.t2')).toHaveText(/Fixture DJ 01/);
  expect(await page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(false);
  // Local playback did happen, so a save is legitimate here.
  await clean(watch, page);
});
