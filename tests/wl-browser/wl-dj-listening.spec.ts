import { expect, test } from '@playwright/test';
import { clean, fixtures, login, tab } from './fixtures';

test('Dig DJ history counts real playback, persists, and never shows another account’s DJ', async ({ page, context }) => {
  test.setTimeout(80000);
  const watch = await fixtures(context, page, { restoreAt: 200 });
  await login(page);
  const djs = page.getByRole('region', { name: "DJ's" });
  await expect(page.getByRole('article', { name: /On the turntable: Fixture DJ 01/ })).toBeVisible();
  await expect(djs.getByText('DJs show up here', { exact: false })).toBeVisible();
  await expect(djs.getByRole('button')).toHaveCount(0);

  await page.getByRole('article', { name: /On the turntable: Fixture DJ 01/ }).getByRole('button', { name: /Open set: Fixture DJ 01/ }).click();
  await page.getByRole('button', { name: /Play from 3:00: track 3/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeGreaterThanOrEqual(180);
  await tab(page, 'Dig').click();
  const dj = djs.getByRole('button', { name: 'Fixture DJ 01. Search in catalogue' });
  await expect(dj).toHaveCount(0); // Restore/seek jumped to 3 min but did not qualify.
  await expect(dj).toBeVisible({ timeout: 42000 });
  await expect(djs.getByRole('button')).toHaveCount(1); // Global library DJs never appear.

  await dj.click();
  await expect(page.getByRole('searchbox')).toHaveValue('Fixture DJ 01');
  await tab(page, 'Dig').click();
  await page.reload();
  await expect(dj).toBeVisible({ timeout: 12000 });
  await tab(page, 'Studio').click();
  await page.getByRole('button', { name: /^Sign out/ }).click();
  await page.getByLabel('Username', { exact: true }).fill('another-fixture-user');
  await page.getByLabel('Password', { exact: true }).fill('synthetic-fixture-only');
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await tab(page, 'Dig').click();
  await expect(djs.getByText('DJs show up here', { exact: false })).toBeVisible();
  await expect(djs.getByRole('button')).toHaveCount(0);
  await clean(watch, page);
});
