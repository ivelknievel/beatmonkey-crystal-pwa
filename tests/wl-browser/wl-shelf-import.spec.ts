import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('Shelf: import queues YouTube async & SoundCloud, polls in background, and notifies under Dig bell', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);

  // Verify the notifications bell exists at the top right of Dig with no unread badge initially
  await expect(page.getByTestId('wl-notifications-btn')).toBeVisible();
  await expect(page.getByTestId('wl-notifications-badge')).toHaveCount(0);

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

  // Valid YouTube link calls POST /api/youtube/download with async: true and shows confirmation immediately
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

  // Initial POST payloads: YouTube includes async: true; SoundCloud does not
  expect(watch.importRequests.slice(0, 2)).toEqual([
    {
      method: 'POST',
      pathname: '/api/youtube/download',
      body: { url: 'https://www.youtube.com/watch?v=fixtureSet01', fmt: 'mp3', quality: '192k', async: true },
    },
    {
      method: 'POST',
      pathname: '/api/soundcloud/jobs',
      body: { url: 'https://m.soundcloud.com/fixture-dj/live-set', fmt: 'mp3', quality: '192k' },
    },
  ]);

  // Return to Dig and wait for the 10 s background poll to complete the fixture jobs and show unread badge
  await tab(page, 'Dig').click();
  const badge = page.getByTestId('wl-notifications-badge');
  await expect(badge).toBeVisible({ timeout: 15000 });
  await expect(badge).toHaveText('2');

  // Open the bell notifications sheet and verify the imported set notifications
  await page.getByTestId('wl-notifications-btn').click();
  const notifSheet = page.getByTestId('wl-notifications-sheet');
  await expect(notifSheet).toBeVisible();
  await expect(notifSheet.getByText('Set imported').first()).toBeVisible();
  await expect(notifSheet.getByText('Fixture DJ 01 @ Awakenings 2026')).toBeVisible();
  await expect(notifSheet.getByText('Fixture DJ SoundCloud Live Set')).toBeVisible();

  // Background GET polls fired for both jobs
  expect(watch.importRequests).toContainEqual({
    method: 'GET',
    pathname: '/api/youtube/download/job/fx-yt-job-1',
    body: null,
  });
  expect(watch.importRequests).toContainEqual({
    method: 'GET',
    pathname: '/api/soundcloud/jobs/fx-sc-job-1',
    body: null,
  });

  // Clicking the notification navigates to Catalogue/Shelf
  await notifSheet.getByRole('button', { name: /Fixture DJ 01 @ Awakenings 2026/ }).click();
  await expect(notifSheet).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();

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
