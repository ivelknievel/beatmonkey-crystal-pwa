import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('Shelf: import button opens dark club sheet, submits YouTube & SoundCloud without polling, and Studio has no import', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);

  // Verify the notifications bell exists at the top right of Dig
  await expect(page.getByTestId('wl-notifications-btn')).toBeVisible();

  // Navigate to Shelf ("Catalogue")
  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();

  const importBtn = page.getByRole('button', { name: 'Import set', exact: true });
  await expect(importBtn).toBeVisible();

  // Open the dark bottom sheet
  await importBtn.click();
  const sheet = page.getByTestId('wl-import-sheet');
  await expect(sheet).toBeVisible();
  await expect(sheet.getByRole('heading', { name: 'Import a set' })).toBeVisible();
  await expect(sheet.getByText('No bananas. Just bangers.')).toBeVisible();

  const urlInput = sheet.getByLabel('YouTube or SoundCloud link', { exact: true });
  const submitBtn = sheet.getByRole('button', { name: 'Import set', exact: true });

  // Invalid link shows inline error and keeps sheet open without calling API
  await urlInput.fill('https://example.com/not-a-set');
  await submitBtn.click();
  await expect(sheet.getByTestId('wl-import-error')).toBeVisible();
  expect(watch.importRequests).toHaveLength(0);

  // Valid YouTube link calls POST /api/youtube/download and shows confirmation (no polling)
  await urlInput.fill('https://www.youtube.com/watch?v=fixtureSet01');
  await submitBtn.click();

  const done = sheet.getByTestId('wl-import-done');
  await expect(done).toBeVisible();
  await expect(done.getByRole('heading', { name: "The big ape's on it." })).toBeVisible();
  await expect(done.getByText('Your set is being processed. You can keep listening.')).toBeVisible();
  await expect(done.getByText(/Check the bell\s+at the top right of\s+Dig\s+for updates\./)).toBeVisible();

  // Back to the shelf closes the sheet
  await done.getByRole('button', { name: 'Back to the shelf', exact: true }).click();
  await expect(sheet).toHaveCount(0);

  // Reopen and submit a SoundCloud link
  await importBtn.click();
  await expect(sheet).toBeVisible();
  await sheet.getByLabel('YouTube or SoundCloud link', { exact: true }).fill('https://m.soundcloud.com/fixture-dj/live-set');
  await sheet.getByRole('button', { name: 'Import set', exact: true }).click();
  await expect(sheet.getByTestId('wl-import-done')).toBeVisible();
  await sheet.getByTestId('wl-import-close').click();
  await expect(sheet).toHaveCount(0);

  // Exact POST requests only — no GET polling
  expect(watch.importRequests).toEqual([
    {
      method: 'POST',
      pathname: '/api/youtube/download',
      body: { url: 'https://www.youtube.com/watch?v=fixtureSet01', fmt: 'mp3', quality: '192k' },
    },
    {
      method: 'POST',
      pathname: '/api/soundcloud/jobs',
      body: { url: 'https://m.soundcloud.com/fixture-dj/live-set', fmt: 'mp3', quality: '192k' },
    },
  ]);

  // Studio no longer contains the import UI
  await tab(page, 'Studio').click();
  await expect(page.getByRole('heading', { name: 'Studio' })).toBeVisible();
  await expect(page.getByLabel('Media URL', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);

  await clean(watch, page);
});

test('Shelf: import server error shows message and keeps sheet open', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    importError: 'Queue is temporarily full.',
    allowConsole: [/Failed to load resource.*500/],
  });
  await login(page);

  await tab(page, 'Catalogue').click();
  await page.getByRole('button', { name: 'Import set', exact: true }).click();
  const sheet = page.getByTestId('wl-import-sheet');
  await sheet.getByLabel('YouTube or SoundCloud link', { exact: true }).fill('https://youtu.be/fixtureSet99');
  await sheet.getByRole('button', { name: 'Import set', exact: true }).click();

  await expect(sheet).toBeVisible();
  await expect(sheet.getByTestId('wl-import-error')).toHaveText('Queue is temporarily full.');
  await expect(sheet.getByTestId('wl-import-done')).toHaveCount(0);

  await clean(watch, page);
});
