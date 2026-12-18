import { test, expect, type Locator, type Page } from '@playwright/test';
import { fixtures, login, tab, clean, PLAY, ALBUMS, SEARCH_ONLY_ALBUM } from './fixtures';

// Hermetic browser regressions for the White Label Go PWA features:
// (1) Booth Butterchurn 2.6.7 WebGL2 visualiser on AudioEngine's single graph
//     - Zero runtime new Function() (precompiled local presets, no CDN)
//     - Same-origin whitelist + verified redirect/CORS probe BEFORE createMediaElementSource
//     - Measurable output graph (analyser RMS + Butterchurn timeByteArray + frame count)
//     - Open / close / reopen + in-set track jump + full set/URL change
//     - Graceful unsupported fallback (cross-origin, unverified redirect, no WebGL2, reduced-motion, silent)
// (2) Artist biography (read-only GET /api/discover/dj/{name}, loading/empty/error)
// (3) Whole Shelf paging (getAlbumList2) & debounced search3 + pagination beyond page 1 + stale rejection
//
// Chromium mobile (390×844) + desktop (1440×900) only. Never claims physical iOS WebAudio proof.

const audioState = (page: Page) => page.evaluate(() => {
  const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
  return {
    t: a?.currentTime ?? -1,
    paused: a?.paused ?? true,
    muted: a?.muted ?? true,
    volume: a?.volume ?? 0,
    src: a?.src ?? '',
    ready: a?.readyState ?? 0,
    mediaSourceCount: (window as any).__mediaSourceCount ?? 0,
    audioContextCount: (window as any).__audioContextCount ?? 0,
    newFunctionCount: (window as any).__newFunctionCount ?? 0,
  };
});

async function readVizTelemetry(viz: Locator) {
  return viz.evaluate((el: HTMLElement) => ({
    renderer: el.dataset.renderer || '',
    state: el.dataset.state || '',
    preset: el.dataset.preset || '',
    visualOn: el.dataset.visualOn === 'true',
    reason: el.dataset.ineligibleReason || '',
    frames: Number(el.dataset.frames || 0),
    rms: Number(el.dataset.rms || 0),
    vizLevel: Number(el.dataset.vizLevel || 0),
  }));
}

async function playAndOpenBooth(page: Page, setId = PLAY.id, expectedSongId = PLAY.song[0].id) {
  await page.goto(`/wl-dev/dig/set/${setId}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).src).toContain(`id=${expectedSongId}`);
  await expect.poll(async () => (await audioState(page)).ready).toBeGreaterThan(0);
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if ((await audioState(page)).paused) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await deck.getByRole('button', { name: /^Open player:/ }).click();
  const b = page.getByTestId('wl-booth');
  await expect(b).toBeVisible();
  await b.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  return b;
}

test('booth Butterchurn visualiser: real audio drives presets on single AudioEngine graph, zero runtime eval, open-close-reopen and track change', async ({ page, context }) => {
  test.setTimeout(90_000);
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: true });
  await login(page);
  const b = await playAndOpenBooth(page);

  // Before opening visualiser, WebAudio is NOT attached (HTML audio baseline preserved).
  expect((await audioState(page)).mediaSourceCount).toBe(0);
  expect((await audioState(page)).audioContextCount).toBe(0);

  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toBeVisible();
  await expect(viz).toHaveAttribute('data-renderer', 'butterchurn');
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
  await expect(b.getByTestId('wl-viz-status')).toContainText('LIVE AUDIO');

  // Measurable output graph: analyser RMS > 0.02 AND Butterchurn's own timeByteArray > 2 AND frames advancing.
  await expect.poll(async () => (await readVizTelemetry(viz)).rms, { timeout: 10_000 }).toBeGreaterThan(0.02);
  await expect.poll(async () => (await readVizTelemetry(viz)).vizLevel, { timeout: 10_000 }).toBeGreaterThan(2);
  const t0 = await readVizTelemetry(viz);
  await page.waitForTimeout(800);
  const t1 = await readVizTelemetry(viz);
  expect(t1.frames, 'Butterchurn WebGL2 frames advance continuously').toBeGreaterThan(t0.frames + 5);

  // Single AudioContext + single MediaElementAudioSourceNode + ZERO runtime new Function() (strict CSP safe).
  const a0 = await audioState(page);
  expect(a0.audioContextCount, 'exactly one AudioContext').toBe(1);
  expect(a0.mediaSourceCount, 'exactly one MediaElementAudioSourceNode').toBe(1);
  expect(a0.newFunctionCount, 'zero runtime new Function() calls with precompiled presets').toBe(0);
  expect(a0.muted).toBe(false);
  expect(a0.volume).toBeGreaterThan(0);

  // Preset switching (Next / Prev) changes presets cleanly without runtime eval.
  const firstPreset = t1.preset;
  expect(firstPreset).toBeTruthy();
  await viz.getByRole('button', { name: 'Next preset' }).click();
  const secondPreset = (await readVizTelemetry(viz)).preset;
  expect(secondPreset).not.toBe(firstPreset);
  await viz.getByRole('button', { name: 'Next preset' }).click();
  const thirdPreset = (await readVizTelemetry(viz)).preset;
  expect(new Set([firstPreset, secondPreset, thirdPreset]).size).toBe(3);
  await viz.getByRole('button', { name: 'Previous preset' }).click();
  expect((await readVizTelemetry(viz)).preset).toBe(secondPreset);
  expect((await audioState(page)).newFunctionCount, 'switching presets never invokes new Function()').toBe(0);

  // Visual off stops rAF rendering while audio keeps playing; Visual on resumes rendering.
  await viz.getByRole('button', { name: 'Turn visualisation off' }).click();
  const fOff = (await readVizTelemetry(viz)).frames;
  await page.waitForTimeout(600);
  expect((await readVizTelemetry(viz)).frames).toBe(fOff);
  expect((await audioState(page)).paused).toBe(false);
  await viz.getByRole('button', { name: 'Turn visualisation on' }).click();
  await page.waitForTimeout(600);
  expect((await readVizTelemetry(viz)).frames).toBeGreaterThan(fOff + 3);

  // Pause inside visualiser -> signal drops cleanly to silent/paused; Resume -> signal returns.
  await viz.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(true);
  await expect(viz).toHaveAttribute('data-state', 'paused');
  await expect.poll(async () => (await readVizTelemetry(viz)).rms).toBeLessThan(0.005);
  await expect.poll(async () => (await readVizTelemetry(viz)).vizLevel).toBeLessThan(0.5);

  await viz.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 10_000 });
  await expect.poll(async () => (await readVizTelemetry(viz)).rms).toBeGreaterThan(0.02);

  // Seek inside visualiser preserves playback.
  const posBeforeSeek = (await audioState(page)).t;
  await viz.getByRole('button', { name: 'Forward 30 seconds' }).click();
  await expect.poll(async () => (await audioState(page)).t).toBeGreaterThanOrEqual(posBeforeSeek + 25);
  expect((await audioState(page)).paused).toBe(false);

  // Close with Escape -> booth stays open, audio keeps playing, booth track jump works.
  await page.keyboard.press('Escape');
  await expect(viz).toHaveCount(0);
  await expect(b).toBeVisible();
  expect((await audioState(page)).paused).toBe(false);
  await b.getByRole('button', { name: 'Next track in set' }).click();
  await expect.poll(async () => (await audioState(page)).t).toBeGreaterThanOrEqual(89);

  // Reopen visualiser -> reuses the SAME single AudioContext + MediaElementAudioSourceNode with live signal.
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 12_000 });
  await expect.poll(async () => (await readVizTelemetry(viz)).rms).toBeGreaterThan(0.02);
  await expect.poll(async () => (await readVizTelemetry(viz)).vizLevel).toBeGreaterThan(2);
  expect((await audioState(page)).audioContextCount).toBe(1);
  expect((await audioState(page)).mediaSourceCount).toBe(1);

  // Close visualiser + booth, switch to a DIFFERENT set/track URL (fx-album-02), reopen visualiser ->
  // still reuses the SAME single graph and receives live audio from the new track!
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await expect(viz).toHaveCount(0);
  await b.getByRole('button', { name: 'Close player' }).click();
  await expect(b).toHaveCount(0);

  const secondSet = ALBUMS[1];
  const b2 = await playAndOpenBooth(page, secondSet.id, secondSet.song[0].id);
  await b2.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz2 = b2.getByTestId('wl-booth-viz');
  await expect(viz2).toHaveAttribute('data-state', 'active', { timeout: 12_000 });
  await expect.poll(async () => (await readVizTelemetry(viz2)).rms).toBeGreaterThan(0.02);
  await expect.poll(async () => (await readVizTelemetry(viz2)).vizLevel).toBeGreaterThan(2);
  const aAfterTrackChange = await audioState(page);
  expect(aAfterTrackChange.audioContextCount, 'track change never creates a second AudioContext').toBe(1);
  expect(aAfterTrackChange.mediaSourceCount, 'track change never creates a second MediaElementAudioSourceNode').toBe(1);
  expect(aAfterTrackChange.newFunctionCount, 'still zero runtime new Function()').toBe(0);
  expect(aAfterTrackChange.paused).toBe(false);

  await viz2.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: native fullscreen keeps the same renderer, preset and audio', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: true });
  await login(page);
  const booth = await playAndOpenBooth(page);
  await booth.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = booth.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
  await viz.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await expect(viz).toHaveAttribute('data-screen-mode', 'native');
  expect(await viz.evaluate(el => document.fullscreenElement === el)).toBe(true);
  await expect.poll(() => viz.getByTestId('wl-viz-canvas').evaluate(el =>
    Math.abs(el.clientWidth - innerWidth) + Math.abs(el.clientHeight - innerHeight))).toBeLessThan(3);

  const surface = viz.getByRole('button', { name: 'Show visualiser controls' });
  const exit = viz.getByRole('button', { name: 'Exit fullscreen' });
  await expect(exit).toBeHidden();
  await expect(viz.getByTestId('wl-viz-status')).toBeHidden();
  if (await page.evaluate(() => navigator.maxTouchPoints > 0)) await surface.tap();
  else await surface.click();
  await expect(exit).toBeVisible();
  await expect(viz.getByTestId('wl-viz-status')).toBeVisible();
  await expect(exit).toBeHidden({ timeout: 8000 });
  await surface.press('Enter');
  await expect(exit).toBeFocused();

  const picker = viz.getByRole('combobox', { name: 'Visualisation preset' });
  await expect(picker.locator('option')).toHaveCount(16);
  for (const [index, name] of (await picker.locator('option').allTextContents()).entries()) {
    await picker.selectOption(String(index));
    await expect(viz).toHaveAttribute('data-preset', name);
    const frames = (await readVizTelemetry(viz)).frames;
    await expect.poll(async () => (await readVizTelemetry(viz)).frames).toBeGreaterThan(frames);
  }

  await viz.getByRole('button', { name: 'Exit fullscreen' }).click();
  await expect(viz).toHaveAttribute('data-screen-mode', 'normal');
  await expect(viz).toHaveAttribute('data-preset', 'Zylot - Paint Spill (Music Reactive Paint Mix)');
  expect(await audioState(page)).toMatchObject({ paused: false, mediaSourceCount: 1, newFunctionCount: 0 });
  await clean(watch, page);
});

test('booth visualiser: viewport fallback works when native fullscreen is unavailable', async ({ page, context }) => {
  await page.addInitScript(() => Object.defineProperty(Document.prototype, 'fullscreenEnabled', { get: () => false }));
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: true });
  await login(page);
  const booth = await playAndOpenBooth(page);
  await booth.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = booth.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
  await viz.getByRole('button', { name: 'Fullscreen', exact: true }).click();
  await expect(viz).toHaveAttribute('data-screen-mode', 'viewport');
  await expect.poll(() => viz.getByTestId('wl-viz-canvas').evaluate(el =>
    Math.abs(el.clientWidth - innerWidth) + Math.abs(el.clientHeight - innerHeight))).toBeLessThan(3);
  await expect(viz.getByRole('button', { name: 'Exit fullscreen' })).toBeHidden();
  await viz.getByRole('button', { name: 'Show visualiser controls' }).click();
  await expect(viz.getByRole('button', { name: 'Exit fullscreen' })).toBeVisible();
  await viz.getByRole('button', { name: 'Hide visualiser controls' }).click();
  await expect(viz.getByRole('button', { name: 'Exit fullscreen' })).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(viz).toHaveAttribute('data-screen-mode', 'normal');
  expect((await audioState(page)).paused).toBe(false);
  await clean(watch, page);
});

test('booth visualiser: auto-switch waits for a bass beat and respects playback and Off', async ({ page, context }) => {
  test.setTimeout(60_000);
  const watch = await fixtures(context, page, { pulseAudio: true, sameOriginAudio: true });
  await login(page);
  const booth = await playAndOpenBooth(page);
  await booth.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = booth.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 15_000 });
  const interval = viz.getByRole('combobox', { name: 'Auto-switch visuals' });
  const picker = viz.getByRole('combobox', { name: 'Visualisation preset' });
  await expect(interval).toHaveValue('0');
  await interval.selectOption('15');
  await expect(picker).toHaveValue('0');
  await expect(viz).toHaveAttribute('data-rotation-trigger', 'beat', { timeout: 24000 });
  await expect(picker).toHaveValue('1');
  expect(await audioState(page)).toMatchObject({ paused: false, mediaSourceCount: 1, audioContextCount: 1 });
  await interval.selectOption('0');
  await viz.getByRole('button', { name: 'Next preset' }).click();
  await expect(picker).toHaveValue('2');
  await viz.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(true);
  await clean(watch, page);
});

test('booth visualiser: HEAD 405 probe falls back to GET Range bytes=0-0 and activates Butterchurn', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    toneAudio: true,
    sameOriginAudio: true,
    streamHead405: true,
    allowConsole: [/Failed to load resource: the server responded with a status of 405.*\/rest\/stream\.view/],
  });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'active', { timeout: 12_000 });
  await expect.poll(async () => (await readVizTelemetry(viz)).rms).toBeGreaterThan(0.02);
  expect((await audioState(page)).mediaSourceCount).toBe(1);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: cross-origin stream is rejected BEFORE createMediaElementSource so playback stays audible', async ({ page, context }) => {
  // Default fixture routes audio cross-origin (music.cyberspeeze.online from 127.0.0.1:4185).
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: false });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'unsupported');
  await expect(viz).toHaveAttribute('data-ineligible-reason', 'cross-origin');
  await expect(b.getByTestId('wl-viz-notice')).toContainText('cross-origin');
  expect((await audioState(page)).mediaSourceCount, 'never hijacks cross-origin <audio>').toBe(0);
  expect((await audioState(page)).audioContextCount).toBe(0);
  // HTML audio playback keeps advancing unmuted.
  const tBefore = (await audioState(page)).t;
  await page.waitForTimeout(500);
  expect((await audioState(page)).paused).toBe(false);
  expect((await audioState(page)).t).toBeGreaterThan(tBefore + 0.1);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: unverified cross-origin redirect fails closed BEFORE createMediaElementSource', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    toneAudio: true,
    sameOriginAudio: true,
    streamHeadRedirectCrossOrigin: true,
    allowConsole: [/Access to fetch at .*unverified-cdn\.invalid.*blocked by CORS|Failed to load resource/],
  });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'unsupported', { timeout: 8000 });
  const reason = (await readVizTelemetry(viz)).reason;
  expect(['cors-blocked', 'redirect-blocked']).toContain(reason);
  expect((await audioState(page)).mediaSourceCount, 'redirect failure never creates MediaElementAudioSourceNode').toBe(0);
  expect((await audioState(page)).paused).toBe(false);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: WebGL2 unavailable falls back gracefully BEFORE createMediaElementSource', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: true });
  await page.addInitScript(() => {
    const orig = HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext = function (type: string, ...args: unknown[]) {
      if (type === 'webgl2') return null;
      return orig.apply(this, [type, ...args] as Parameters<typeof orig>);
    } as typeof orig;
  });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'unsupported');
  await expect(viz).toHaveAttribute('data-ineligible-reason', 'no-webgl2');
  await expect(b.getByTestId('wl-viz-notice')).toContainText('WebGL2');
  expect((await audioState(page)).mediaSourceCount, 'no-webgl2 never creates MediaElementAudioSourceNode').toBe(0);
  expect((await audioState(page)).paused).toBe(false);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: same-origin silent stream degrades honestly to NO SIGNAL without fake active state', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: false, sameOriginAudio: true });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'silent', { timeout: 8000 });
  await expect(b.getByTestId('wl-viz-status')).toContainText('NO SIGNAL');
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await clean(watch, page);
});

test('booth visualiser: prefers-reduced-motion skips WebAudio and WebGL2 cleanly', async ({ page, context }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  const watch = await fixtures(context, page, { toneAudio: true, sameOriginAudio: true });
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toHaveAttribute('data-state', 'reduced-motion');
  expect((await audioState(page)).mediaSourceCount, 'reduced motion never attaches WebAudio').toBe(0);
  expect((await audioState(page)).audioContextCount).toBe(0);
  expect((await audioState(page)).paused).toBe(false);
  await clean(watch, page);
});

test('booth visualiser: lazy Butterchurn chunk load failure falls back safely without touching audio', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    toneAudio: true,
    sameOriginAudio: true,
    allowConsole: [/Failed to load resource: net::ERR_FAILED.*butterchurn/i],
  });
  await page.route('**/assets/butterchurn-*.js', route => route.abort('failed'));
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toBeVisible();
  await expect(viz).toHaveAttribute('data-state', 'error', { timeout: 8000 });
  await expect(b.getByTestId('wl-viz-notice')).toContainText('Audio playback is unaffected');
  expect((await audioState(page)).mediaSourceCount, 'failed butterchurn import never attaches WebAudio').toBe(0);
  expect((await audioState(page)).audioContextCount).toBe(0);
  const tBefore = (await audioState(page)).t;
  await page.waitForTimeout(400);
  expect((await audioState(page)).paused).toBe(false);
  expect((await audioState(page)).t).toBeGreaterThan(tBefore + 0.1);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await expect(viz).toHaveCount(0);
  await expect(b).toBeVisible();
  await clean(watch, page);
});

test('booth visualiser: lazy BoothVisualizer chunk load failure renders safe fallback without crashing booth', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    toneAudio: true,
    sameOriginAudio: true,
    allowConsole: [/Failed to load resource: net::ERR_FAILED.*BoothVisualizer/i],
  });
  await page.route('**/assets/BoothVisualizer-*.js', route => route.abort('failed'));
  await login(page);
  const b = await playAndOpenBooth(page);
  await b.getByRole('button', { name: 'Open audio visualiser' }).click();
  const viz = b.getByTestId('wl-booth-viz');
  await expect(viz).toBeVisible();
  await expect(viz).toHaveAttribute('data-renderer', 'fallback');
  await expect(viz).toHaveAttribute('data-state', 'error');
  await expect(b.getByTestId('wl-viz-notice')).toContainText('Audio playback is unaffected');
  expect((await audioState(page)).mediaSourceCount, 'failed chunk import never attaches WebAudio').toBe(0);
  expect((await audioState(page)).paused).toBe(false);
  await viz.getByRole('button', { name: 'Close visualiser' }).click();
  await expect(viz).toHaveCount(0);
  await expect(b).toBeVisible();
  await clean(watch, page);
});

test('artist biography: read-only populated bio from /api/discover/dj/{name}, Esc closes bio before booth, playback uninterrupted', async ({ page, context }) => {
  const watch = await fixtures(context, page, { artistBio: 'ok' });
  await login(page);
  const b = await playAndOpenBooth(page);

  await b.getByRole('button', { name: 'More options' }).click();
  const menu = page.getByTestId('wl-recording-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-label', PLAY.artist);
  await menu.getByRole('button', { name: 'Artist biography', exact: true }).click();

  const bio = b.getByTestId('wl-artist-bio');
  await expect(bio).toBeVisible();
  await expect(b.getByTestId('wl-artist-bio-content')).toBeVisible();
  await expect(bio).toContainText(`${PLAY.artist} Real`);
  await expect(bio).toContainText('synthetic fixture artist');
  await expect(bio).toContainText('Techno');
  await expect(bio).toContainText('Awakenings');

  // Verify read-only request: no refresh=true parameter.
  expect(watch.bioRequests.length).toBe(1);
  expect(watch.bioRequests[0]).toContain('/api/discover/dj/Fixture%20DJ%2001');
  expect(watch.bioRequests[0]).not.toContain('refresh=');

  // Playback continues while bio is open; Esc closes bio sheet first, keeping booth open.
  expect((await audioState(page)).paused).toBe(false);
  await page.keyboard.press('Escape');
  await expect(bio).toHaveCount(0);
  await expect(b).toBeVisible();
  expect((await audioState(page)).paused).toBe(false);
  await clean(watch, page);
});

test('artist biography: empty state and error state with retry', async ({ page, context }) => {
  const watch = await fixtures(context, page, { artistBio: 'empty' });
  await login(page);
  const b = await playAndOpenBooth(page);

  await b.getByRole('button', { name: 'More options' }).click();
  const menu = page.getByTestId('wl-recording-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-label', PLAY.artist);
  await menu.getByRole('button', { name: 'Artist biography', exact: true }).click();
  await expect(b.getByTestId('wl-artist-bio-empty')).toContainText('no biography yet');
  await b.getByRole('button', { name: 'Close artist biography' }).click();
  await clean(watch, page);
});

test('artist biography: server error shows explicit alert and retry button', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    artistBio: 'error',
    allowConsole: [/Failed to load resource: the server responded with a status of 500.*\/api\/discover\/dj\//],
  });
  await login(page);
  const b = await playAndOpenBooth(page);

  await b.getByRole('button', { name: 'More options' }).click();
  const menu = page.getByTestId('wl-recording-menu');
  await expect(menu).toBeVisible();
  await expect(menu).toHaveAttribute('aria-label', PLAY.artist);
  await menu.getByRole('button', { name: 'Artist biography', exact: true }).click();
  const err = b.getByTestId('wl-artist-bio-error');
  await expect(err).toContainText('biography unavailable');
  await err.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => watch.bioRequests.length).toBeGreaterThanOrEqual(2);
  await clean(watch, page);
});

test('whole shelf: getAlbumList2 paging, search3 pagination beyond page 1, stale-response rejection, honest filter/sort, Dig copy cleaned', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    // Make earlier query "fixture dj 01" much slower than later query "vault" to prove stale rejection.
    searchDelayByQuery: { 'fixture dj 01': 600, vault: 20 },
  });
  await login(page);

  // Dig's obsolete recent-sets card was removed; pagination belongs to Catalogue.
  await expect(page.getByRole('button', { name: /recent sets loaded/i })).toHaveCount(0);

  await tab(page, 'Catalogue').click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 of 20 loaded');

  // Test search3 pagination beyond initial result BEFORE loading browse page 2 (so local shelf still has only 20):
  // Searching "Fixture" matches 33 server albums -> page 1 returns 20 + "Load more results" button -> page 2 returns 13 more (33 total).
  const search = page.getByRole('searchbox');
  await search.fill('Fixture');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 matches');
  const loadMoreSearch = page.getByTestId('wl-cat-search-more');
  await expect(loadMoreSearch).toBeVisible();
  await loadMoreSearch.click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('33 matches');
  await expect(page.getByText('— END OF SEARCH RESULTS —')).toBeVisible();
  expect(watch.searchRequests.some(u => u.includes('albumOffset=20') && u.includes('songCount=0'))).toBe(true);

  // Clear search -> back to browse mode -> load page 2 via getAlbumList2 offset=20 (20 -> 32).
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 of 20 loaded');
  await page.getByTestId('wl-cat-load-more').click();
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('32 of 32 loaded');
  await expect(page.getByText('— END OF THE SHELF —')).toBeVisible();
  expect(watch.albumListRequests.some(u => u.includes('offset=20'))).toBe(true);

  // Debounced server search + stale-response rejection:
  // Type slow query first, wait past debounce so request #1 is in flight, then switch to fast query #2.
  await search.fill('Fixture DJ 01');
  await page.waitForTimeout(320); // request #1 in flight (600ms server delay)
  await search.fill('Vault');
  await expect(page.getByRole('button', { name: new RegExp(SEARCH_ONLY_ALBUM.artist) })).toBeVisible();
  // Wait long enough for slow request #1 to finish and confirm it did NOT overwrite "Vault" results.
  await page.waitForTimeout(750);
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('1 match');
  await expect(page.getByRole('button', { name: new RegExp(SEARCH_ONLY_ALBUM.artist) })).toBeVisible();
  await expect(page.getByRole('button', { name: /^Fixture DJ 01 – / })).toHaveCount(0);

  // Filter honesty on server search result (duration 2700s = < 1 hour, not 2 hours+).
  await page.getByRole('button', { name: '2 hours+', exact: true }).click();
  await expect(page.getByText('nothing on this shelf')).toBeVisible();
  await page.getByRole('button', { name: '< 1 hour', exact: true }).click();
  await expect(page.getByRole('button', { name: new RegExp(SEARCH_ONLY_ALBUM.artist) })).toBeVisible();

  // Clicking the server-only search result opens its set page cleanly via getAlbum.
  await page.getByRole('button', { name: new RegExp(SEARCH_ONLY_ALBUM.artist) }).click();
  await expect(page).toHaveURL(new RegExp(`/wl-dev/catalogue/set/${SEARCH_ONLY_ALBUM.id}$`));
  await expect(page.getByRole('heading', { name: SEARCH_ONLY_ALBUM.artist })).toBeVisible();
  await clean(watch, page);
});

test('whole shelf: search3 page 2 failure displays explicit alert with retry', async ({ page, context }) => {
  const watch = await fixtures(context, page, {
    searchPage2Error: true,
    allowConsole: [/Failed to load resource: the server responded with a status of 500.*\/rest\/search3\.view/],
  });
  await login(page);
  await tab(page, 'Catalogue').click();
  await page.getByRole('searchbox').fill('Fixture');
  await expect(page.getByTestId('wl-cat-meta')).toHaveText('20 matches');
  await page.getByTestId('wl-cat-search-more').click();
  const err = page.getByTestId('wl-cat-search-more-error');
  await expect(err).toBeVisible();
  await expect(err).toContainText('Could not load more search results');
  await err.getByRole('button', { name: 'Try again' }).click();
  await expect.poll(() => watch.searchRequests.filter(u => u.includes('albumOffset=20')).length).toBeGreaterThanOrEqual(2);
  await clean(watch, page);
});
