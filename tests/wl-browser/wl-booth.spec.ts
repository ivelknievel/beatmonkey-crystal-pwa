import { test, expect, type Page } from '@playwright/test';
import { fixtures, login, tab, shot, clean, BOOTH_SCREEN_DIR, PLAY, LONG } from './fixtures';

// White Label booth (full player) — LOCAL preview build, synthetic fixtures only (see fixtures.ts).
// The booth drives the SHARED production player store/AudioEngine; assertions read the real
// <audio> element the engine created (wrapped by the fixture init script as __fixtureAudio).
// Chromium only. A 390×844 Chromium viewport is a layout check, not iPhone/Safari verification.

const audio = (page: Page) => page.evaluate(() => {
  const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
  return { t: a?.currentTime ?? -1, paused: a?.paused ?? true, src: a?.src ?? '', ready: a?.readyState ?? 0 };
});
const time = async (page: Page) => (await audio(page)).t;
const near = async (page: Page, target: number, tol = 2.5) => {
  await expect.poll(() => time(page), { message: `audio near ${target}s` }).toBeGreaterThanOrEqual(target - tol);
  await expect.poll(() => time(page), { message: `audio near ${target}s` }).toBeLessThanOrEqual(target + tol + 1.5);
};
const booth = (page: Page) => page.getByTestId('wl-booth');
const bshot = (page: Page, info: Parameters<typeof shot>[1], name: string) => shot(page, info, name, BOOTH_SCREEN_DIR);

async function playSet(page: Page, id: string, songId: string) {
  await page.goto(`/wl-dev/dig/set/${id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audio(page)).src).toContain(`id=${songId}`);
  await expect.poll(async () => (await audio(page)).ready).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if ((await audio(page)).paused) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
}
async function openBooth(page: Page) {
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  await expect(booth(page)).toBeVisible();
  await expect(page.getByRole('dialog', { name: /^Booth player:/ })).toBeVisible();
  // Wait for the 0.42 s slide-in so pointer coordinates are measured on the settled layout.
  await booth(page).evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
}
async function pause(page: Page) {
  if (!(await audio(page)).paused) await booth(page).getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
}

test('booth: opens from the mini deck on the real player store; transport, in-set prev/next, undo; close keeps playing', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await playSet(page, PLAY.id, 'fx-song-01');
  await openBooth(page);
  const b = booth(page);
  const now = b.getByTestId('wl-booth-now');
  await expect(now).toContainText('NOW · TRACK 1/5');
  await expect(now).toContainText('Opening Fixture Groove');
  await expect(b.getByRole('button', { name: 'Close player' })).toBeFocused();
  await expect(page.getByTestId('wl-minideck')).toHaveCount(0);
  expect(await page.locator('.wl-under').evaluate(el => (el as HTMLElement).inert), 'app under the booth is inert').toBe(true);
  await expect(b.getByRole('button', { name: 'Open tracklist, 5 tracks' })).toHaveText(/TRACKLIST · 5/);

  await b.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
  await b.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);

  const next = b.getByRole('button', { name: 'Next track in set' });
  const prev = b.getByRole('button', { name: 'Previous track in set' });
  await next.click();
  await near(page, 90);
  await expect(now).toContainText('NOW · TRACK 2/5');
  await expect(now).toContainText('ID – ID');
  await expect(b.getByRole('button', { name: 'What is this? Listen along' })).toBeVisible();
  await expect(b.locator('.undo.on')).toContainText(/Back to 0:0\d/);
  await next.click();
  await near(page, 180);
  await expect(now).toContainText('Second Fixture Tune');
  await expect(b.getByTestId('wl-booth-upnext')).toContainText(/Up next in \d:\d\d · Fixture Artist C – Third Fixture Tune/);
  await page.waitForTimeout(400);
  await bshot(page, info, '10-booth-playing');

  await prev.click(); // ≤ 5 s into track 3 → previous track (in the same set)
  await near(page, 90);
  await expect(b.locator('.undo.on')).toContainText(/Back to 3:0\d/);
  await b.locator('.undo.on').click();
  await near(page, 180);
  await expect(b.locator('.undo.on')).toHaveCount(0);

  const t0 = await time(page);
  await b.getByRole('button', { name: 'Forward 30 seconds' }).click();
  await near(page, t0 + 30);
  const t1 = await time(page);
  await b.getByRole('button', { name: 'Back 15 seconds' }).click();
  await near(page, t1 - 15);

  await next.click(); await near(page, 300);
  await next.click(); await near(page, 450);
  await expect(now).toContainText('NOW · TRACK 5/5');
  await expect(next).toBeDisabled();
  await expect(b.getByTestId('wl-booth-upnext')).toHaveText('Last track of the set');
  await prev.click(); // only ~0–2 s into the last track → previous track, still the same set
  await near(page, 300);

  await b.getByRole('button', { name: 'Close player' }).click();
  await expect(booth(page)).toHaveCount(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  await expect(deck.getByRole('button', { name: /^Open player:/ })).toBeFocused();
  expect((await audio(page)).paused, 'closing the booth never stops playback').toBe(false);
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist C – Third Fixture Tune');
  await openBooth(page);
  await page.keyboard.press('Escape');
  await expect(booth(page)).toHaveCount(0);
  await clean(watch, page);
});

test('booth: overview waveform tap/fine-scrub/keyboard seek, jog wheel, double-tap skips, label tap = play/pause', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await playSet(page, PLAY.id, 'fx-song-01');
  await openBooth(page);
  await pause(page);
  const b = booth(page);
  const now = b.getByTestId('wl-booth-now');
  const ovw = b.getByTestId('wl-overview');
  const box = (await ovw.boundingBox())!;
  const y = box.y + box.height / 2;

  await page.mouse.click(box.x + box.width * 0.5, y);
  await near(page, 300, 3);
  await expect(now).toContainText('Third Fixture Tune');
  await expect(ovw).toHaveAttribute('aria-valuenow', /^(29[7-9]|30[0-3])$/);

  // Fine scrub: hold, drag ≥ 28 px up → 3-minute window around the touch point.
  await page.mouse.move(box.x + box.width * 0.25, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.25, y - 40, { steps: 6 });
  await page.mouse.move(box.x + box.width * 0.35, y - 40, { steps: 4 });
  await expect(b.getByTestId('wl-overview-tip')).toContainText(/^FINE · 2:0\d · T2 ID – ID$/);
  await bshot(page, info, '11-booth-fine-scrub');
  await page.mouse.up();
  await near(page, 123, 3); // window [60, 240]; x = 35 % of the strip → 60 + 0.35 × 180
  await expect(b.locator('.undo.on')).toContainText(/Back to 5:0\d/);

  await ovw.focus();
  const k0 = await time(page);
  await page.keyboard.press('ArrowRight');
  await near(page, k0 + 10, 1.5);

  // Jog: half a turn clockwise ≈ +15.25 s (1 revolution = 30.5 s).
  const platter = b.getByTestId('wl-platter');
  const pb = (await platter.boundingBox())!;
  const cx = pb.x + pb.width / 2, cy = pb.y + pb.height / 2, r = pb.width * 0.42;
  const j0 = await time(page);
  await page.mouse.move(cx, cy - r);
  await page.mouse.down();
  for (let i = 1; i <= 18; i++) {
    const a = -Math.PI / 2 + (Math.PI * i) / 18;
    await page.mouse.move(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
  }
  await expect(b.locator('.jogread.on')).toContainText(/JOG \+0:1[45]/);
  await bshot(page, info, '12-booth-jog');
  await page.mouse.up();
  await near(page, j0 + 15.25, 1.5);
  const arm = Number(await b.getByTestId('wl-tonearm').getAttribute('data-angle'));
  expect(Math.abs(arm - (7 + 22 * (await time(page)) / 600))).toBeLessThan(1.2);

  // Double-tap right half = +30 s, left half = −15 s.
  const d0 = await time(page);
  await page.mouse.click(cx + r * 0.8, cy); await page.mouse.click(cx + r * 0.8, cy);
  await near(page, d0 + 30, 1.5);
  await page.waitForTimeout(400);
  const d1 = await time(page);
  await page.mouse.click(cx - r * 0.8, cy); await page.mouse.click(cx - r * 0.8, cy);
  await near(page, d1 - 15, 1.5);
  expect((await audio(page)).paused, 'skips do not start playback').toBe(true);

  // Single tap on the centre label toggles play/pause (after the double-tap window).
  await page.waitForTimeout(400);
  await page.mouse.click(cx + 4, cy + 4);
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
  await page.waitForTimeout(400);
  await page.mouse.click(cx + 4, cy + 4);
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
  await clean(watch, page);
});

test('booth filters show only All and IDs', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await playSet(page, LONG.id, 'fx-song-long');
  await openBooth(page);
  const b = booth(page);
  await b.getByRole('button', { name: 'Open tracklist, 24 tracks' }).click();
  const sheet = b.getByTestId('wl-booth-sheet');
  await expect(sheet.getByRole('group', { name: 'Filter tracklist' }).getByRole('button')).toHaveText(['All', 'IDs']);
  await clean(watch, page);
});

test('booth: tracklist sheet half/full, select tracks, IDs chip, sync to now, placeholders, Esc order', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await playSet(page, LONG.id, 'fx-song-long');
  await openBooth(page);
  const b = booth(page);
  const sheet = b.getByTestId('wl-booth-sheet');
  await expect(sheet).toHaveAttribute('data-state', 'closed');
  await b.getByRole('button', { name: 'Open tracklist, 24 tracks' }).click();
  await expect(sheet).toHaveAttribute('data-state', 'half');
  await expect(sheet.getByRole('list', { name: 'Booth tracklist, 24 of 24 tracks' })).toBeVisible();
  await expect(sheet.locator('.mw')).toBeVisible();
  await page.waitForTimeout(450);
  await bshot(page, info, '13-booth-sheet-half');
  await sheet.getByRole('button', { name: 'Expand tracklist' }).click();
  await expect(sheet).toHaveAttribute('data-state', 'full');

  await sheet.getByRole('button', { name: /^Play from 7:55: track 20, / }).click();
  await near(page, 475);
  await expect(sheet.getByRole('button', { name: /^Play from 7:55: track 20, / })).toHaveAttribute('aria-current', 'true');
  await expect(b.getByTestId('wl-booth-now')).toContainText('NOW · TRACK 20/24');
  await page.waitForTimeout(450);
  await bshot(page, info, '14-booth-sheet-full');

  const body = sheet.locator('.body');
  await body.evaluate(el => { el.scrollTop = 0; el.dispatchEvent(new Event('scroll')); });
  const sync = sheet.getByRole('button', { name: '↓ Sync to now' });
  await expect(sync).toBeVisible();
  await sync.click();
  await expect(sync).toHaveCount(0);
  await expect(sheet.getByRole('button', { name: /^Play from 7:55: track 20, / })).toBeInViewport();

  await sheet.getByRole('button', { name: 'IDs', exact: true }).click();
  await expect(sheet.getByRole('list', { name: 'Booth tracklist, 4 of 24 tracks' })).toBeVisible();
  await sheet.getByRole('button', { name: /^Play from 4:35: track 12, ID – ID$/ }).click();
  await near(page, 275);
  await expect(b.getByTestId('wl-booth-now')).toContainText('ID – ID');
  await expect(sheet.getByRole('group', { name: 'Filter tracklist' }).getByRole('button')).toHaveText(['All', 'IDs']);
  await sheet.getByRole('button', { name: 'All', exact: true }).click();

  await page.keyboard.press('Escape'); // closes the sheet first …
  await expect(sheet).toHaveAttribute('data-state', 'closed');
  await expect(b).toBeVisible();
  await b.getByRole('button', { name: 'Open tracklist sheet' }).click(); // the peek bar
  await expect(sheet).toHaveAttribute('data-state', 'half');
  await sheet.getByRole('button', { name: 'Close tracklist' }).click();
  await expect(sheet).toHaveAttribute('data-state', 'closed');
  await page.keyboard.press('Escape'); // … then the booth
  await expect(booth(page)).toHaveCount(0);
  await clean(watch, page);
});

test('booth: restored play queue opens paused at the saved position, resumes from it; sign-out removes deck and booth', async ({ page, context }, info) => {
  const watch = await fixtures(context, page, { restoreAt: 200 });
  await context.addInitScript(() => { try { localStorage.setItem('wl-dev:theme', 'midnight-crate'); } catch { /* */ } });
  await login(page);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck.locator('.t1')).toHaveText('Fixture Artist B – Second Fixture Tune');
  await openBooth(page);
  const b = booth(page);
  await expect(b.getByTestId('wl-booth-pos')).toHaveText('3:20');
  await expect(b.getByTestId('wl-booth-now')).toContainText('NOW · TRACK 3/5');
  await expect(b.getByRole('button', { name: 'Play', exact: true })).toBeVisible();
  expect((await audio(page)).paused).toBe(true);
  const arm = Number(await b.getByTestId('wl-tonearm').getAttribute('data-angle'));
  expect(Math.abs(arm - (7 + 22 * 200 / 600))).toBeLessThan(0.3);
  await page.waitForTimeout(450);
  await bshot(page, info, '15-booth-restored-midnight');

  await b.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
  expect(await time(page)).toBeGreaterThanOrEqual(199.5);
  await b.getByRole('button', { name: 'Close player' }).click();
  await tab(page, 'Studio').click();
  await page.getByRole('button', { name: /^Sign out/ }).click();
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();
  await expect(booth(page)).toHaveCount(0);
  await expect(page.getByTestId('wl-minideck')).toHaveCount(0);
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
  await clean(watch, page);
});

test('booth: set without tracklist, no artwork — explicit empty states and placeholders; seek/prev still work', async ({ page, context }, info) => {
  const watch = await fixtures(context, page);
  const shareRecordingId = 'bm_0123456789abcdef0123456789abcdef';
  const shareBodies: unknown[] = [];
  await context.route('**/api/share/recordings', async route => {
    shareBodies.push(route.request().postDataJSON());
    await route.fulfill({
      status: 200,
      headers: { 'Access-Control-Allow-Origin': '*', 'x-fixture': '1' },
      contentType: 'application/json',
      body: JSON.stringify({ recording_id: shareRecordingId }),
    });
  });
  await login(page);
  await playSet(page, 'fx-album-02', 'fx-song-02');
  await openBooth(page);
  const b = booth(page);
  const now = b.getByTestId('wl-booth-now');
  await expect(now).toContainText('NO TRACKLIST');
  await expect(now).toContainText('Fixture DJ 02');
  await expect(b.getByRole('button', { name: 'Next track in set' })).toBeDisabled();
  await expect(now.getByRole('button', { name: '+ Add tracklist', exact: true })).toBeVisible();
  await expect(b.getByTestId('wl-booth-upnext')).toHaveCount(0);
  await expect(b.getByRole('button', { name: 'Open tracklist (none yet)' })).toHaveText(/TRACKLIST \+/);
  const ovw = b.getByTestId('wl-overview');
  const box = (await ovw.boundingBox())!;
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height / 2);
  await near(page, 300, 3);
  await b.getByRole('button', { name: 'Previous track in set' }).click(); // no tracklist → back to 0:00
  await near(page, 0, 1);
  await page.waitForTimeout(400);
  await bshot(page, info, '16-booth-no-tracklist');

  await b.getByRole('button', { name: 'Open tracklist (none yet)' }).click();
  const empty = b.getByTestId('wl-booth-no-tracklist');
  await expect(empty).toContainText('no tracklist yet');
  await expect(empty.getByRole('button', { name: 'Add tracklist' })).toBeVisible();
  await page.waitForTimeout(450);
  await bshot(page, info, '17-booth-sheet-empty');
  await b.getByRole('button', { name: 'Close tracklist' }).click();

  // Cast button: feature-detected via HTMLMediaElement.prototype.remote (canCast()).
  // The web booth must never advertise Sonos any more. The real cast flow is covered by wl-cast.spec.ts.
  const canCastRemote = await page.evaluate(
    () => typeof HTMLMediaElement !== 'undefined' && 'remote' in HTMLMediaElement.prototype,
  );
  const castBtn = b.getByRole('button', { name: 'Cast to a TV', exact: true });
  if (canCastRemote) {
    await expect(castBtn).toBeVisible();
  } else {
    await expect(castBtn).toHaveCount(0);
  }
  await expect(page.locator('.wl-app')).not.toContainText('Sonos');
  await expect(page.locator('.wl-app')).not.toContainText('not available in the web booth');
  await b.getByRole('button', { name: 'Open audio visualiser', exact: true }).click();
  await expect(b.getByTestId('wl-booth-viz')).toBeVisible();
  await b.getByRole('button', { name: 'Close visualiser', exact: true }).click();
  await expect(b.getByTestId('wl-booth-viz')).toHaveCount(0);
  await b.getByRole('button', { name: 'Add to record bag', exact: true }).click();
  await expect(b.getByRole('button', { name: 'In your record bag', exact: true })).toHaveAttribute('aria-pressed', 'true');

  await b.getByRole('button', { name: 'More options', exact: true }).click();
  const menu = page.getByTestId('wl-recording-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-label', 'Fixture DJ 02');
  await expect(menu.getByTestId('wl-menu-heart')).toHaveAttribute('aria-label', 'Remove from record bag');
  await expect(menu.getByTestId('wl-menu-heart')).toHaveAttribute('aria-pressed', 'true');
  await expect(menu.getByRole('button', { name: 'Artist biography', exact: true })).toBeEnabled();
  // Layout guard: an open action sheet overlays the booth and never reflows it.
  await menu.evaluate(async el => {
    const finiteAnimations = el.getAnimations().filter(a => {
      const endTime = a.effect?.getComputedTiming().endTime;
      return typeof endTime === 'number' && Number.isFinite(endTime);
    });
    await Promise.allSettled(finiteAnimations.map(a => a.finished));
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
  });
  const sheetBox = (await menu.boundingBox())!;
  const viewport = page.viewportSize()!;
  expect(Math.abs(sheetBox.y + sheetBox.height - viewport.height), 'action sheet docks at the bottom').toBeLessThanOrEqual(2);
  expect((await b.getByTestId('wl-platter').boundingBox())!.height).toBeGreaterThan(140);
  await bshot(page, info, '18-booth-menu');
  await menu.getByRole('button', { name: 'Share entire set', exact: true }).click();
  await expect.poll(() => shareBodies.length).toBe(1);
  expect(shareBodies[0]).toEqual({ kind: 'song', id: 'fx-song-02' });
  await expect.poll(() => page.evaluate(() => (window as any).__shared.at(-1)?.text ?? '')).toContain(`/listen/${shareRecordingId}?t=0`);
  await expect(b).toBeVisible();
  await clean(watch, page);
});

test('booth: failing tracklist endpoints (500) degrade to the explicit no-tracklist state', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    tracklist: 'error',
    allowConsole: [/Failed to load resource: the server responded with a status of 500.*\/api\/(tracklists\/|tracklist\/)/],
  });
  await login(page);
  await playSet(page, PLAY.id, 'fx-song-01');
  await openBooth(page);
  const b = booth(page);
  await expect(b.getByTestId('wl-booth-now')).toContainText('NO TRACKLIST');
  await expect(b.getByRole('button', { name: 'Next track in set' })).toBeDisabled();
  await b.getByRole('button', { name: 'Forward 30 seconds' }).click();
  await expect.poll(() => time(page)).toBeGreaterThanOrEqual(29);
  await clean(watch, page);
});
