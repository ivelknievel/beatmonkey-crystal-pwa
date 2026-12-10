import { test, expect } from '@playwright/test';

// Set page parity with the Android reference: the ⋯ menu (YouTube, biography, offline
// download, add/replace tracklist, refile, mark as played, start from 0:00), the
// synthetic wave preview, the OFFLINE/YOUTUBE/PLAYED pills and the "More from…" tab.
import { fixtures, login, clean } from './fixtures';

const SET_PAGE = '/wl-dev/dig/set/fx-album-01';
const EXTRAS_KEY = 'wl-set-extras-v1';

test('set page: menu rows, lazy YouTube lookup, refile persists, wave preview', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto(SET_PAGE);

  // Synthetic overview waveform under the pills (same component as the booth sheet).
  await expect(page.locator('.wavepreview canvas')).toBeVisible();

  await expect(page.getByRole('tab', { name: /^Tracklist \(/ })).toHaveAttribute('aria-selected', 'true');
  await expect(page.getByTestId('wl-set-menu')).toBeVisible();
  await page.getByTestId('wl-set-menu').click();

  const sheet = page.getByRole('dialog').first();
  await expect(sheet).toBeVisible();
  for (const label of [
    /Play on YouTube|Find on YouTube/,
    /Artist biography/,
    /Download for offline/,
    /Add tracklist|Replace tracklist/,
    /Refile event/,
    /Mark as played/,
    /Start from 0:00/,
  ]) {
    await expect(sheet.getByRole('button', { name: label })).toBeVisible();
  }

  // The first row must be inside the viewport: focusing a modal sheet may never scroll the
  // page under it (that bug clipped the top three actions on a real phone viewport).
  const firstRow = sheet.getByRole('button', { name: /Play on YouTube|Find on YouTube/ });
  const box = await firstRow.boundingBox();
  const viewport = page.viewportSize();
  expect(box).not.toBeNull();
  expect(box!.y).toBeGreaterThanOrEqual(0);
  expect(box!.y + box!.height).toBeLessThanOrEqual((viewport?.height ?? 844));

  // The YouTube lookup happens when the menu opens; the verified video becomes a pill.
  await page.keyboard.press('Escape');
  await expect(page.getByText('YOUTUBE', { exact: true })).toBeVisible();

  // Refile: detected event is Awakenings for this fixture; move it to Tomorrowland.
  await page.getByTestId('wl-set-menu').click();
  await page.getByRole('button', { name: /Refile event/ }).click();
  const refile = page.getByRole('dialog').first();
  await expect(refile).toContainText('Now: Awakenings');
  await refile.getByRole('button', { name: 'Tomorrowland', exact: true }).click();
  await expect(page.locator('.settitle .e')).toContainText('Tomorrowland');

  const extras = await page.evaluate(key => localStorage.getItem(key), EXTRAS_KEY);
  expect(extras, 'a refile is kept on the device like Android does').toContain('Tomorrowland');

  await page.reload();
  await expect(page.locator('.settitle .e')).toContainText('Tomorrowland');

  await clean(watch, page);
});

test('set page: more from… lists festival neighbours and opens them; mark as played sticks', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto(SET_PAGE);

  await page.getByRole('tab', { name: 'More from…' }).click();
  const more = page.getByTestId('wl-set-more');
  await expect(more).toBeVisible();
  // Fixture artists are all unique, so the DJ section stays empty and the festival one carries the tab.
  await expect(more.locator('.more-h').first()).toContainText('At Awakenings');
  const rows = more.locator('ul.rows li button.row');
  await expect(rows.first()).toBeVisible();
  await rows.first().click();
  await expect(page).toHaveURL(/\/wl-dev\/dig\/set\/fx-album-\d+/);
  await expect(page).not.toHaveURL(new RegExp(`${SET_PAGE}$`));

  // Mark as played: a local flag (the reference never writes this to the catalogue).
  await page.goto(SET_PAGE);
  await page.getByTestId('wl-set-menu').click();
  await page.getByRole('button', { name: /^Mark as played/ }).click();
  await expect(page.getByText('PLAYED', { exact: true })).toBeVisible();

  await page.reload();
  await expect(page.getByText('PLAYED', { exact: true })).toBeVisible();
  await page.getByTestId('wl-set-menu').click();
  await expect(page.getByRole('button', { name: /Marked as played/ })).toBeDisabled();
  await page.keyboard.press('Escape');

  await clean(watch, page);
});

test('set page: a set without a tracklist offers the add-tracklist dialog', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto('/wl-dev/dig/set/fx-album-02');

  await expect(page.locator('.tabs [role="tab"]').first()).toContainText('Tracklist (0)');
  await page.getByRole('button', { name: 'Add tracklist' }).click();
  const dialog = page.getByRole('dialog').first();
  await expect(dialog).toContainText('Add tracklist');
  await expect(dialog.getByLabel(/1001/i)).toBeVisible();

  await clean(watch, page);
});
