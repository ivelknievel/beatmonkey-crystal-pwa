import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('Catalogue Festivals tab matches Dig crates order/counts, puts Unsorted last, and filters Sets by crate', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    crateEditions: true,
    allowConsole: [/404.*\/api\/festivals\/logo\/Ultra%20Music%20Festival/],
  });
  await login(page);

  // Wait for Dig's full crate library to resolve (EDC spans pages 1 and 2).
  const digCrates = page.getByRole('region', { name: 'Festival crates' });
  await expect(digCrates.getByRole('button', { name: 'EDC 3 SETS' })).toBeVisible();

  const digTiles = await digCrates.locator('button.bin').evaluateAll(els =>
    els.map(el => ({
      label: (el.querySelector('.t')?.textContent || '').trim(),
      count: Number(((el.querySelector('.n')?.textContent || '').match(/\d+/) || ['0'])[0]),
    })),
  );
  expect(digTiles.length).toBeGreaterThan(2);
  expect(digTiles.at(-1)?.label).toBe('Unsorted');

  // Switch to Catalogue → Festivals tab.
  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();
  await page.getByRole('tab', { name: 'Festivals', exact: true }).click();
  const festPanel = page.getByRole('tabpanel', { name: 'Festivals' });
  await expect(festPanel.getByRole('button', { name: /EDC/ })).toBeVisible();

  const catRows = await festPanel.locator('button.row').evaluateAll(els =>
    els.map(el => ({
      label: (el.querySelector('.a')?.textContent || '').trim(),
      subtitle: (el.querySelector('.b')?.textContent || '').trim(),
      count: Number(((el.querySelector('.c')?.textContent || '').match(/\d+/) || ['0'])[0]),
    })),
  );

  // Order and counts match Dig crate tiles exactly, with Unsorted last.
  expect(catRows.map(({ label, count }) => ({ label, count }))).toEqual(digTiles);
  expect(catRows.at(-1)?.label).toBe('Unsorted');
  expect(catRows.at(-1)?.subtitle).toBe('sets without a known event · white labels');

  // Venue crate uses recurring venue subtitle and does not request a festival logo.
  const venueRow = festPanel.getByRole('button', { name: /Brooklyn Storehouse/ });
  await expect(venueRow.locator('.b')).toHaveText('recurring venue');
  await expect(venueRow.locator('.th-fest img')).toHaveCount(0);

  // EDC row uses logoName ("EDC Las Vegas") for the logo image.
  const edcRow = festPanel.getByRole('button', { name: /EDC/ });
  await expect(edcRow.locator('.th-fest img')).toHaveAttribute('src', /\/api\/festivals\/logo\/EDC%20Las%20Vegas$/);

  // Search inside Festivals tab filters rows by label and Unsorted aliases.
  const searchInput = page.locator('#wl-cat-search');
  await searchInput.fill('edc');
  await expect(festPanel.locator('button.row')).toHaveCount(1);
  await expect(festPanel.locator('button.row .a')).toHaveText(['EDC']);

  await searchInput.fill('misc');
  await expect(festPanel.locator('button.row')).toHaveCount(1);
  await expect(festPanel.locator('button.row .a')).toHaveText(['Unsorted']);

  await searchInput.fill('no event');
  await expect(festPanel.locator('button.row')).toHaveCount(1);
  await expect(festPanel.locator('button.row .a')).toHaveText(['Unsorted']);

  await searchInput.fill('');
  await expect(festPanel.locator('button.row')).toHaveCount(digTiles.length);

  // Tapping EDC switches to Sets showing all 3 EDC sets and the dismissible crate chip.
  await edcRow.click();
  await expect(page.getByRole('tab', { name: 'Sets', exact: true })).toHaveAttribute('aria-selected', 'true');
  const crateChip = page.getByTestId('wl-cat-crate-chip');
  await expect(crateChip).toBeVisible();
  await expect(crateChip).toContainText('EDC');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('3 of 3 in EDC');
  const setsPanel = page.getByRole('tabpanel', { name: 'Sets' });
  await expect(setsPanel.locator('ul.rows > li')).toHaveCount(3);
  await expect(setsPanel).toContainText('EDC Las Vegas 2026');
  await expect(setsPanel).toContainText('EDC Mexico 2025');
  await expect(setsPanel).toContainText('Electric Daisy Carnival Thailand 2025');

  // Duration filter applies on top of the crate filter.
  const filterBar = page.getByRole('toolbar', { name: 'Filter sets' });
  await filterBar.getByRole('button', { name: '1–2 hours', exact: true }).click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('0 of 3 in EDC');
  await filterBar.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('3 of 3 in EDC');

  // Clearing the chip restores the normal paginated list.
  await crateChip.click();
  await expect(crateChip).toHaveCount(0);
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 of 20 loaded');

  // Tapping Unsorted shows the full Unsorted crate, and typing in search clears the crate filter.
  const unsortedCount = digTiles.at(-1)!.count;
  await page.getByRole('tab', { name: 'Festivals', exact: true }).click();
  await festPanel.getByRole('button', { name: /Unsorted/ }).click();
  await expect(crateChip).toContainText('Unsorted');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText(`${unsortedCount} of ${unsortedCount} in Unsorted`);
  await expect(setsPanel.locator('ul.rows > li')).toHaveCount(unsortedCount);

  await searchInput.fill('Tomorrowland');
  await expect(crateChip).toHaveCount(0);

  await clean(watch, page);
});
