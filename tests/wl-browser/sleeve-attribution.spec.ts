import { test, expect } from '@playwright/test';
import { fixtures, login, clean, ALBUMS, PLAY, tab } from './fixtures';

test('Sleeve shows the verified contributor, and omits the row for unknown sets', async ({ context, page }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await tab(page, 'Catalogue').click();
  await page.getByRole('button', { name: new RegExp(PLAY.artist) }).first().click();
  await expect(page.getByTestId('wl-set-attribution')).toHaveText('Added by Demo DJ Fan');
  await page.getByRole('button', { name: 'Back' }).click();
  const response = page.waitForResponse(r => r.url().includes('/api/recording/attribution') && r.url().includes(ALBUMS[1].id));
  await page.getByRole('button', { name: new RegExp(ALBUMS[1].artist) }).first().click();
  await response;
  await expect(page.getByRole('heading', { name: ALBUMS[1].artist, exact: true })).toBeVisible();
  await expect(page.getByTestId('wl-set-attribution')).toHaveCount(0);
  await clean(watch, page);
});
