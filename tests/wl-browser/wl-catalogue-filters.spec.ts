import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('catalogue parity: Unplayed & Offline filter chips and real festival logo images', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);

  // Drive real playback briefly on Fixture DJ 01 (fx-album-01) so progress is recorded locally.
  await page.goto('/wl-dev/dig/set/fx-album-01');
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio?.readyState || 0)).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if (await page.evaluate(() => (window as any).__fixtureAudio.paused)) {
    await deck.getByRole('button', { name: 'Play', exact: true }).click();
  }
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeGreaterThan(0);
  await deck.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(true);

  // Confirm localStorage recorded progress under wl-played-v1.
  await expect.poll(() => page.evaluate(() => {
    const raw = localStorage.getItem('wl-played-v1');
    if (!raw) return 0;
    const parsed = JSON.parse(raw);
    return parsed['fx-album-01']?.pos ?? 0;
  })).toBeGreaterThan(0);

  // Open Catalogue and verify both new filter chips exist.
  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();
  const filterBar = page.getByRole('toolbar', { name: 'Filter sets' });
  const unplayedChip = filterBar.getByRole('button', { name: 'Unplayed', exact: true });
  const offlineChip = filterBar.getByRole('button', { name: 'Offline', exact: true });
  await expect(unplayedChip).toBeVisible();
  await expect(offlineChip).toBeVisible();
  await expect(unplayedChip).toHaveAttribute('aria-pressed', 'false');
  await expect(offlineChip).toHaveAttribute('aria-pressed', 'false');

  // Under "All", Fixture DJ 01 is listed (20 of 20 loaded).
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 of 20 loaded');
  await expect(page.getByRole('button', { name: /^Fixture DJ 01 – / })).toBeVisible();

  // Clicking "Unplayed" hides the played set (19 of 20 loaded).
  await unplayedChip.click();
  await expect(unplayedChip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('19 of 20 loaded');
  await expect(page.getByRole('button', { name: /^Fixture DJ 01 – / })).toHaveCount(0);

  // Clicking "Offline" with no downloaded sets shows the empty state.
  await offlineChip.click();
  await expect(offlineChip).toHaveAttribute('aria-pressed', 'true');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('0 of 20 loaded');
  await expect(page.getByText('nothing on this shelf')).toBeVisible();

  // Festivals tab renders an <img> for a known festival name and keeps "?" (no <img>) for Unsorted.
  await page.getByRole('tab', { name: 'Festivals', exact: true }).click();
  const festPanel = page.getByRole('tabpanel', { name: 'Festivals' });
  await expect(festPanel).toBeVisible();

  const awakeningsRow = festPanel.getByRole('button', { name: /Awakenings/ });
  const awakeningsImg = awakeningsRow.locator('.th-fest img');
  await expect(awakeningsImg).toHaveCount(1);
  await expect(awakeningsImg).toHaveAttribute('src', /\/api\/festivals\/logo\/Awakenings$/);
  await expect(awakeningsImg).toHaveAttribute('loading', 'lazy');
  await expect(awakeningsImg).toHaveAttribute('decoding', 'async');
  await expect.poll(() => awakeningsImg.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth > 0)).toBe(true);

  const unsortedRow = festPanel.getByRole('button', { name: /Unsorted/ });
  await expect(unsortedRow.locator('.th-fest img')).toHaveCount(0);
  await expect(unsortedRow.locator('.th-fest')).toHaveText('?');

  await clean(watch, page);
});
