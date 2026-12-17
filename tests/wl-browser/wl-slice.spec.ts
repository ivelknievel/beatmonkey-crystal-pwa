import { test, expect, type Page, type TestInfo } from '@playwright/test';

// White Label dev slice — browser tests against the LOCAL preview build (127.0.0.1:4185).
// Synthetic fixtures only; the harness (fixtures.ts) fails a test on any production or
// external traffic, /app/ request, page error, console error or service worker.
import { fixtures, login, tab, shot, clean, skipSplash, EXTRA_ALBUMS, FESTIVALS, UNSORTED } from './fixtures';

test('shell: sign in, four working tabs, Dig content, no service worker, no production traffic', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await shotLogin(page, info);
  await login(page);
  await expect(tab(page, 'Dig')).toHaveAttribute('aria-current', 'page');
  await expect(page.getByRole('heading', { name: 'Dig', exact: true })).toBeVisible();
  const crate = page.getByRole('group', { name: /Crate New in: sleeve 1 of 20/ });
  await expect(crate).toBeVisible();
  const fullUnsorted = UNSORTED + EXTRA_ALBUMS.filter(a => !FESTIVALS.some(f => a.name.includes(f))).length;
  await expect(page.getByRole('toolbar', { name: 'Choose a crate' }).getByRole('button', { name: /Unsorted/ })).toHaveCount(0);
  const festivalRow = page.getByRole('region', { name: 'Festival crates' });
  await expect(festivalRow.getByRole('button').last()).toHaveAccessibleName(`Unsorted ${fullUnsorted} SETS`);
  await expect(page.getByRole('heading', { name: 'Festival crates' })).toBeVisible();
  {
    const isBeyondStartView = await festivalRow.getByRole('button').last().evaluate(bin => {
      const rail = bin.parentElement!;
      return rail.scrollLeft === 0 && bin.getBoundingClientRect().left >= rail.getBoundingClientRect().right;
    });
    expect(isBeyondStartView).toBe(true);
  }

  await expect(page.getByRole('heading', { name: "DJ's" })).toBeVisible();
  await expect(page.getByRole('button', { name: /festival spotlight|recent sets loaded/i })).toHaveCount(0);
  await expect(page.locator('.screen-dig > section > .h-sec > h2')).toHaveText(['Dig', 'Festival crates', "DJ's"]);
  await expect(page.locator('.wl-app [data-placeholder]')).toHaveCount(0);
  await page.waitForTimeout(400); // fonts + sleeve artwork settle
  await shot(page, info, '01-dig');
  await page.getByRole('heading', { name: 'Festival crates' }).scrollIntoViewIfNeeded();
  await shot(page, info, '02-dig-lower');

  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('heading', { name: 'The whole shelf' })).toBeVisible();
  await expect(page.getByText('20 of 20 loaded')).toBeVisible();
  await page.getByRole('searchbox').fill('Awakenings');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText(/^\d+ matches$/);
  await page.getByRole('searchbox').fill('');
  await page.getByRole('button', { name: 'No event', exact: true }).click();
  await expect(page.getByText(`${UNSORTED} of 20 loaded`)).toBeVisible();
  await page.getByRole('button', { name: 'All', exact: true }).click();
  await expect(page.getByTestId('wl-cat-load-more')).toBeVisible();
  await expect(page.locator('.wl-app .note[data-placeholder]')).toHaveCount(0);
  await shot(page, info, '03-catalogue');

  await tab(page, 'Record bag').click();
  await expect(page.getByRole('heading', { name: 'Record bag' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Fixture DJ 04/ })).toBeVisible();
  await expect(page.getByRole('tablist', { name: 'Record bag sections' }).getByRole('tab')).toHaveText(['Tracks', 'Sets', 'Offline']);
  await page.getByRole('tab', { name: 'Tracks', exact: true }).click();
  const favPanel = page.getByRole('tabpanel', { name: 'Favourite tracks' });
  await expect(favPanel).toBeVisible();
  await expect(favPanel.getByRole('button', { name: /Fixture Artist B – Second Fixture Tune, 03:00/ })).toBeVisible();
  await page.getByRole('tab', { name: 'Offline', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Offline' })).toBeVisible();
  await page.getByRole('tab', { name: 'Sets', exact: true }).click();
  await expect(page.getByRole('tabpanel', { name: 'Sets' })).toBeVisible();
  await shot(page, info, '04-record-bag');

  await tab(page, 'Studio').click();
  await expect(page.getByTestId('wl-sw-status')).toHaveText('off · none registered');
  await page.getByRole('radio', { name: 'Midnight Crate' }).click();
  await expect(page.locator('.wl-app')).toHaveAttribute('data-theme', 'midnight-crate');
  await shot(page, info, '05-studio-midnight');
  await page.getByRole('radio', { name: 'BeatMonkey' }).click();
  await clean(watch, page);
});

test('Dig: festival crates still select sleeves, and DJs still open a filtered catalogue', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  const crates = page.getByRole('region', { name: 'Festival crates' });
  await crates.getByRole('button', { name: /Awakenings/ }).click();
  await expect(page.getByRole('group', { name: /Crate Awakenings: sleeve 1 of/ })).toBeVisible();

  const djs = page.getByRole('region', { name: "DJ's" });
  await djs.getByRole('button', { name: /^Fixture DJ 01, .*Search in catalogue/ }).click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue$/);
  await expect(page.getByRole('searchbox')).toHaveValue('Fixture DJ 01');
  await clean(watch, page);
});

test('Dig: older editions share branded crates, show artwork and keep the original set names', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    crateEditions: true,
    allowConsole: [/404.*\/api\/festivals\/logo\/Ultra%20Music%20Festival/],
  });
  await login(page);
  const crates = page.getByRole('region', { name: 'Festival crates' });
  const edc = crates.getByRole('button', { name: 'EDC 3 SETS' });
  const ultra = crates.getByRole('button', { name: 'Ultra Music Festival 2 SETS' });
  await expect(edc).toBeVisible();
  expect(watch.albumListRequests.some(u => new URL(u).searchParams.get('offset') === '100')).toBe(true);
  await expect(crates.getByRole('button', { name: /EDC Las Vegas|EDC Mexico|Carnival Thailand/ })).toHaveCount(0);
  await edc.scrollIntoViewIfNeeded();
  await expect(edc.locator('img.loaded')).toBeVisible();
  await ultra.scrollIntoViewIfNeeded();
  await expect(ultra.locator('.crate-mark img')).toHaveCount(0);
  await expect(ultra.locator('.crate-mark .rubber')).toBeVisible();
  await edc.click();
  const deck = page.getByRole('group', { name: /Crate EDC:/ });
  await expect(deck).toHaveAttribute('aria-label', /1 of 3.*EDC Las Vegas/);
  await deck.getByRole('button', { name: 'Next sleeve' }).click();
  await expect(deck).toHaveAttribute('aria-label', /2 of 3.*EDC Mexico/);
  await deck.getByRole('button', { name: 'Next sleeve' }).click();
  await expect(deck).toHaveAttribute('aria-label', /3 of 3.*Electric Daisy Carnival Thailand/);
  const venue = crates.getByRole('button', { name: 'Brooklyn Storehouse 2 SETS · VENUE' });
  await venue.click();
  const venueDeck = page.getByRole('group', { name: /Crate Brooklyn Storehouse:/ });
  await expect(venueDeck).toHaveAttribute('aria-label', /1 of 2.*Brooklyn Storehouse/);
  await expect(crates.getByRole('button').last()).toHaveAccessibleName(/Unsorted/);
  await page.getByRole('button', { name: 'New in', exact: true }).click();
  await expect(page.getByRole('group', { name: /Crate New in: sleeve 1 of 20/ })).toBeVisible();
  await clean(watch, page);
});

async function shotLogin(page: Page, info: TestInfo) {
  await page.goto('/wl-dev/');
  await skipSplash(page);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await page.waitForTimeout(300);
  await shot(page, info, '00-login');
}

test('crate digging: buttons, keyboard and drag flip sleeves; front sleeve opens the set page', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.getByRole('button', { name: 'Next sleeve' }).click();
  await expect(page.getByRole('group', { name: /sleeve 2 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: /Open set: Fixture DJ 02/ }).focus();
  await page.keyboard.press('ArrowDown');
  await expect(page.getByRole('group', { name: /sleeve 3 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: 'Previous sleeve' }).click();
  await page.getByRole('button', { name: 'Previous sleeve' }).click();
  await expect(page.getByRole('group', { name: /sleeve 1 of 20/ })).toBeVisible();
  // Drag down across the crate = flip forward (dominant axis, snap on release).
  await page.locator('.crate').scrollIntoViewIfNeeded();
  const b = (await page.locator('.crate').boundingBox())!;
  await page.mouse.move(b.x + b.width / 2 - 40, b.y + 120);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(b.x + b.width / 2 - 40, b.y + 120 + i * 18, { steps: 2 });
  await page.mouse.up();
  await expect(page.getByRole('group', { name: /sleeve ([3-9]|1\d) of 20/ })).toBeVisible();
  expect(b.height).toBeGreaterThan(300);
  // Back to the first sleeve and open it.
  await page.getByRole('button', { name: 'New in', exact: true }).click();
  await expect(page.getByRole('group', { name: /sleeve 1 of 20/ })).toBeVisible();
  await page.getByRole('button', { name: /Open set: Fixture DJ 01/ }).click();
  await expect(page).toHaveURL(/\/wl-dev\/dig\/set\/fx-album-01$/);
  await expect(page.getByRole('heading', { name: 'Fixture DJ 01' })).toBeVisible();
  await expect(page.getByRole('list', { name: 'Tracklist, 5 tracks' })).toBeVisible();
  await clean(watch, page);
});

test('set page: play through the existing player store, mini deck follows the tracklist, −15 and pause work', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto('/wl-dev/dig/set/fx-album-01');
  await expect(page.getByRole('list', { name: 'Tracklist, 5 tracks' })).toBeVisible();
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio?.src || '')).toContain('id=fx-song-01');
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio?.readyState || 0)).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist A – Opening Fixture Groove');
  if (await page.evaluate(() => (window as any).__fixtureAudio.paused)) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(false);

  await page.getByRole('button', { name: /Play from 3:00: track 3/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeGreaterThanOrEqual(180);
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist B – Second Fixture Tune');
  await expect(page.getByRole('button', { name: /Play from 3:00: track 3/ })).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(300);
  await shot(page, info, '06-set-playing');

  await deck.getByRole('button', { name: 'Back 15 seconds' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.currentTime)).toBeLessThan(180);
  await expect(deck.locator('.t1')).toHaveText('ID – ID · what is this?');
  await deck.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(true);

  // Mini deck stays on every tab; tapping it opens the WL booth (replaces the reused Crystal player).
  await tab(page, 'Studio').click();
  await expect(deck).toBeVisible();
  await deck.getByRole('button', { name: /^Open player:/ }).click();
  const player = page.getByRole('dialog', { name: /^Booth player:/ });
  await expect(player).toBeVisible();
  await expect(page.getByRole('dialog', { name: 'Volledig scherm speler' })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(player).not.toBeVisible();
  await expect(deck).toBeVisible();
  await clean(watch, page);
});

test('tracklist: swipe left shares, swipe right searches Spotify, IDs have no Spotify, ⋯ menu offers the same', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto('/wl-dev/dig/set/fx-album-01');
  const rows = page.locator('.trk');
  await expect(rows).toHaveCount(5);
  const swipe = async (index: number, dx: number, dy = 2) => {
    const row = rows.nth(index);
    await row.scrollIntoViewIfNeeded();
    const b = (await row.boundingBox())!;
    const y = b.y + b.height / 2, x = b.x + b.width / 2;
    await page.mouse.move(x, y); await page.mouse.down();
    for (let i = 1; i <= 10; i++) await page.mouse.move(x + (dx * i) / 10, y + (dy * i) / 10);
    await page.mouse.up();
  };
  await swipe(0, 120);
  await expect.poll(() => page.evaluate(() => (window as any).__opened)).toEqual(['https://open.spotify.com/search/Fixture%20Artist%20A%20Opening%20Fixture%20Groove']);
  await swipe(2, -120);
  await expect.poll(() => page.evaluate(() => (window as any).__shared.length)).toBe(1);
  expect(await page.evaluate(() => (window as any).__shared[0].text)).toBe('Fixture Artist B – Second Fixture Tune · at 3:00 in Fixture DJ 01 – Fixture DJ 01 @ Awakenings 2026');
  await swipe(1, 120); // ID track: Spotify disabled
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => (window as any).__opened.length)).toBe(1);
  // Vertical drag over a row is a scroll gesture: no swipe action and no tap/seek.
  await swipe(3, 6, 40);
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => ({ opened: (window as any).__opened.length, shared: (window as any).__shared.length }))).toEqual({ opened: 1, shared: 1 });
  // A swipe or drag never seeks/starts playback.
  expect(await page.evaluate(() => (window as any).__fixtureAudio?.src || '')).toBe('');

  await page.getByRole('button', { name: 'More actions: ID – ID' }).click();
  const menu = page.getByRole('dialog', { name: 'ID – ID' });
  await expect(menu).toBeVisible();
  await expect(menu.getByRole('button', { name: /Search on Spotify/ })).toBeDisabled();
  await shot(page, info, '07-track-menu');
  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();
  await page.getByRole('button', { name: 'More actions: Fixture Artist C – Third Fixture Tune' }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Search on Spotify/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__opened.at(-1))).toBe('https://open.spotify.com/search/Fixture%20Artist%20C%20Third%20Fixture%20Tune');
  await clean(watch, page);
});

test('tab stacks: a set opened in Catalogue survives a trip to Dig; re-tapping the tab returns to its root', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await tab(page, 'Catalogue').click();
  await page.getByRole('button', { name: /^Fixture DJ 05 – / }).click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue\/set\/fx-album-05$/);
  await tab(page, 'Dig').click();
  await expect(page).toHaveURL(/\/wl-dev\/dig$/);
  await tab(page, 'Catalogue').click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue\/set\/fx-album-05$/);
  await expect(page.getByRole('heading', { name: 'Fixture DJ 05' })).toBeVisible();
  await tab(page, 'Catalogue').click();
  await expect(page).toHaveURL(/\/wl-dev\/catalogue$/);
  await clean(watch, page);
});

test('restored play queue shows up under "On the turntable" with the real saved position', async ({ page, context }, info) => {
  const watch = await fixtures(context, page, { restoreAt: 200 });
  await login(page);
  const card = page.getByRole('article', { name: /On the turntable: Fixture DJ 01/ });
  await expect(card).toBeVisible();
  await expect(card.getByRole('button', { name: 'Resume at 3:20' })).toBeVisible();
  await expect(page.getByTestId('wl-minideck').locator('.t1')).toHaveText('Fixture Artist B – Second Fixture Tune');
  expect(await page.evaluate(() => (window as any).__fixtureAudio.paused)).toBe(true);
  await page.waitForTimeout(300);
  await shot(page, info, '08-dig-on-the-turntable');
  await clean(watch, page);
});