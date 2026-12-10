import { test, expect } from '@playwright/test';

// Per-track row menu parity with the Android reference:
// Play from <time>, Hear the transition, Share track, Identify this ID (IDs only),
// Search on Spotify, Search on YouTube.
import { fixtures, login, clean } from './fixtures';

const SET_PAGE = '/wl-dev/dig/set/fx-album-01';

test('track row menu: Android action order, Hear the transition seeks & plays, Identify this ID, Search on YouTube', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto(SET_PAGE);

  // Track 1 (0:00, mix = 0, non-ID): 4 actions (no Hear the transition, no Identify this ID).
  await page.getByRole('button', { name: 'More actions: Fixture Artist A – Opening Fixture Groove' }).click();
  let menu = page.getByRole('dialog', { name: 'Opening Fixture Groove' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('button.listbtn')).toHaveCount(4);
  const firstTrackLabels = await menu.locator('button.listbtn').allTextContents();
  expect(firstTrackLabels.map(t => t.trim())).toEqual([
    expect.stringMatching(/^Play from 0:00/),
    expect.stringMatching(/^Share track/),
    expect.stringMatching(/^Search on Spotify/),
    expect.stringMatching(/^Search on YouTube/),
  ]);
  await expect(menu.getByRole('button', { name: /Hear the transition/ })).toHaveCount(0);
  await expect(menu.getByRole('button', { name: /Identify this ID/ })).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(menu).not.toBeVisible();

  // Track 4 (5:00 = 300 s, mix = 45 s, non-ID): 5 actions including Hear the transition (Starts 55 s before this track).
  await page.getByRole('button', { name: 'More actions: Fixture Artist C – Third Fixture Tune' }).click();
  menu = page.getByRole('dialog', { name: 'Third Fixture Tune' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('button.listbtn')).toHaveCount(5);
  const midTrackLabels = await menu.locator('button.listbtn').allTextContents();
  expect(midTrackLabels.map(t => t.trim())).toEqual([
    expect.stringMatching(/^Play from 5:00/),
    expect.stringMatching(/^Hear the transitionStarts 55 s before this track$/),
    expect.stringMatching(/^Share track/),
    expect.stringMatching(/^Search on Spotify/),
    expect.stringMatching(/^Search on YouTube/),
  ]);

  // Clicking "Hear the transition" seeks to 300 - (45 + 10) = 245 s and starts playback.
  await menu.getByRole('button', { name: /Hear the transition/ }).click();
  await expect(menu).not.toBeVisible();
  await expect.poll(async () => page.evaluate(() => {
    const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
    return a ? { hasSrc: Boolean(a.src), time: a.currentTime, paused: a.paused } : null;
  })).toEqual(expect.objectContaining({ hasSrc: true, paused: false }));
  const seekedTime = await page.evaluate(() => (window as any).__fixtureAudio?.currentTime ?? -1);
  expect(seekedTime).toBeGreaterThanOrEqual(244);
  expect(seekedTime).toBeLessThanOrEqual(250);

  // "Search on YouTube" opens the verified video at the track's timestamp (300 s).
  await page.getByRole('button', { name: 'More actions: Fixture Artist C – Third Fixture Tune' }).click();
  menu = page.getByRole('dialog', { name: 'Third Fixture Tune' });
  await menu.getByRole('button', { name: /Search on YouTube/ }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__opened.at(-1)))
    .toBe('https://www.youtube.com/watch?v=fixtureVideo&t=300s');

  // Track 2 (1:30 = 90 s, mix = 40.5 s, ID track): includes Identify this ID, Spotify disabled.
  await page.getByRole('button', { name: 'More actions: ID – ID' }).click();
  menu = page.getByRole('dialog', { name: 'ID – ID' });
  await expect(menu).toBeVisible();
  await expect(menu.locator('button.listbtn')).toHaveCount(6);
  const idTrackLabels = await menu.locator('button.listbtn').allTextContents();
  expect(idTrackLabels.map(t => t.trim())).toEqual([
    expect.stringMatching(/^Play from 1:30/),
    expect.stringMatching(/^Hear the transitionStarts 51 s before this track$/),
    expect.stringMatching(/^Share track/),
    expect.stringMatching(/^Identify this ID/),
    expect.stringMatching(/^Search on Spotify/),
    expect.stringMatching(/^Search on YouTube/),
  ]);
  await expect(menu.getByRole('button', { name: /Search on Spotify/ })).toBeDisabled();

  // Clicking "Identify this ID" opens IdentifySheet at the ID row's timestamp (1:30), not the playhead (~4:05).
  await menu.getByRole('button', { name: /Identify this ID/ }).click();
  const identifySheet = page.getByTestId('wl-identify-sheet');
  await expect(identifySheet).toBeVisible();
  await expect(identifySheet.getByRole('heading', { name: 'Identify at 1:30' })).toBeVisible();
  await expect(identifySheet.getByTestId('wl-identify-result')).toContainText('Fixture Identified Artist – Fixture Identified Track');
  await page.keyboard.press('Escape');
  await expect(identifySheet).not.toBeVisible();

  await clean(watch, page);
});
