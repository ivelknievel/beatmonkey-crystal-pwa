import { test, expect, type Page } from '@playwright/test';
import { fixtures, login, clean, PLAY } from './fixtures';

// White Label booth: "cast to a TV" through the browser Remote Playback API.
// Chromium only, synthetic fixtures only. A fake `HTMLMediaElement.remote` stands in for a
// Chromecast/AirPlay target, so this proves the wiring (token → signed <audio> src → restore),
// not the behaviour of a physical TV.

const audioState = (page: Page) => page.evaluate(() => {
  const a = (window as any).__fixtureAudio as HTMLAudioElement | undefined;
  return { src: a?.src ?? '', t: a?.currentTime ?? -1, paused: a?.paused ?? true, ready: a?.readyState ?? 0 };
});

test('booth: cast mints a signed stream url and restores the normal stream on disconnect', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: true });
  await page.addInitScript(() => {
    const perElement = new WeakMap<HTMLMediaElement, Record<string, unknown>>();
    const make = (el: HTMLMediaElement) => {
      const listeners = new Set<() => void>();
      const fake: Record<string, unknown> = {
        state: 'disconnected',
        // A reachable target, so the app takes the prompt path instead of the no-device path.
        watchAvailability: async (cb: (available: boolean) => void) => {
          (window as any).__castAvailable = true;
          cb(true);
          return 1;
        },
        cancelWatchAvailability: async () => undefined,
        addEventListener: (type: string, fn: () => void) => { if (type === 'statechange') listeners.add(fn); },
        removeEventListener: (type: string, fn: () => void) => { if (type === 'statechange') listeners.delete(fn); },
        prompt: async () => {
          // Record what the element was playing when the picker opened: it must still be the
          // normal stream, because prompt() has to run inside the click's user activation
          // before any await touches the element.
          (window as any).__castPromptSrc = el.src;
          fake.state = 'connected';
          listeners.forEach(fn => fn());
        },
        __disconnect: () => {
          fake.state = 'disconnected';
          listeners.forEach(fn => fn());
        },
      };
      return fake;
    };
    Object.defineProperty(HTMLMediaElement.prototype, 'remote', {
      configurable: true,
      get(this: HTMLMediaElement) {
        if (!perElement.has(this)) perElement.set(this, make(this));
        return perElement.get(this);
      },
    });
  });

  await login(page);
  await page.goto(`/wl-dev/dig/set/${PLAY.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).src).toContain('id=fx-song-01');
  const deck = page.getByTestId('wl-minideck');
  await expect(deck).toBeVisible();
  if ((await audioState(page)).paused) await deck.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);

  await deck.getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

  const castButton = booth.getByRole('button', { name: 'Cast to a TV' });
  await expect(castButton).toBeVisible();
  await expect(castButton).toHaveAttribute('aria-label', 'Cast to a TV');
  // The button keeps the shared icon markup and gains no visible text.
  await expect(castButton).toHaveText('');

  await castButton.click();

  // The picker opened on the normal stream: no token mint / source swap burned the activation.
  const promptSrc = await page.evaluate(() => (window as any).__castPromptSrc as string);
  expect(promptSrc, 'picker opens before the source swap').not.toContain('/api/cast/stream');
  expect(promptSrc).toContain('id=fx-song-01');

  // The engine swaps the element to the short-lived signed url, not to the credentialed stream.
  await expect.poll(async () => (await audioState(page)).src, { message: 'signed cast url in <audio>' })
    .toContain('/api/cast/stream?t=fixture-token');
  expect(watch.external, 'cast never sends the browser to a third-party host').toEqual([]);
  await expect.poll(async () => (await audioState(page)).ready).toBeGreaterThan(0);

  // Local audition of the signed url keeps the deck playing; the id stays the same recording.
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);

  // A TV that drops the connection must restore the normal authenticated stream at the same spot.
  await page.evaluate(() => {
    const a = (window as any).__fixtureAudio as HTMLAudioElement & { remote?: { __disconnect?: () => void } };
    a.remote?.__disconnect?.();
  });
  await expect.poll(async () => (await audioState(page)).src, { message: 'restored stream url' })
    .toContain('id=fx-song-01');
  await expect.poll(async () => (await audioState(page)).src).not.toContain('/api/cast/stream');
  await expect.poll(async () => (await audioState(page)).ready).toBeGreaterThan(0);

  await expect(booth.getByRole('button', { name: 'Cast to a TV' })).toBeEnabled();
  await clean(watch, page);
});

test('booth: with no reachable cast target the click explains it instead of silently cancelling', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: true });
  await page.addInitScript(() => {
    const perElement = new WeakMap<HTMLMediaElement, Record<string, unknown>>();
    const make = () => {
      const fake: Record<string, unknown> = {
        state: 'disconnected',
        watchAvailability: async (cb: (available: boolean) => void) => {
          cb(false); // nothing on this network
          return 1;
        },
        cancelWatchAvailability: async () => undefined,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        prompt: async () => {
          (window as any).__castPromptCalled = true;
        },
      };
      return fake;
    };
    Object.defineProperty(HTMLMediaElement.prototype, 'remote', {
      configurable: true,
      get(this: HTMLMediaElement) {
        if (!perElement.has(this)) perElement.set(this, make());
        return perElement.get(this);
      },
    });
  });

  await login(page);
  await page.goto(`/wl-dev/dig/set/${PLAY.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).src).toContain('id=fx-song-01');
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

  const castButton = booth.getByRole('button', { name: 'Cast to a TV' });
  await expect(castButton).toBeVisible();
  await castButton.click();

  await expect(page.getByRole('status').filter({ hasText: 'Geen cast-apparaat gevonden' })).toBeVisible({ timeout: 5000 });
  expect(await page.evaluate(() => (window as any).__castPromptCalled ?? false)).toBe(false);
  // Playback keeps running on the normal stream: a failed cast never interrupts the music.
  await expect.poll(async () => (await audioState(page)).src).not.toContain('/api/cast/stream');
  await expect.poll(async () => (await audioState(page)).paused).toBe(false);
  await clean(watch, page);
});

test('booth: the cast button is absent when the browser has no Remote Playback', async ({ page, context }) => {
  const watch = await fixtures(context, page, { toneAudio: true });
  await page.addInitScript(() => {
    delete (HTMLMediaElement.prototype as unknown as Record<string, unknown>).remote;
  });

  await login(page);
  await page.goto(`/wl-dev/dig/set/${PLAY.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audioState(page)).src).toContain('id=fx-song-01');
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(booth).toBeVisible();
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));

  await expect(booth.getByRole('button', { name: 'Cast to a TV' })).toHaveCount(0);
  await expect(booth.getByRole('button', { name: 'More options' })).toBeVisible();
  await clean(watch, page);
});
