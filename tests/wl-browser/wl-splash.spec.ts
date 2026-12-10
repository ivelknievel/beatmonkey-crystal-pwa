import { test, expect, type Page } from '@playwright/test';

// Startup splash parity with the Android reference (SplashScreen.kt / WhiteLabelSplashSpec):
// dark booth screen, vinyl platter that drops in, spins, tonearm swing, wordmark, 4.2s
// hand-over, tap to skip.
import { fixtures, login, skipSplash, clean } from './fixtures';

const SPLASH = 'wl-splash';

async function style(page: Page, selector: string, props: string[]): Promise<Record<string, string>> {
  return page.evaluate(({ selector, props }) => {
    const el = document.querySelector(selector) as HTMLElement | null;
    if (!el) return {};
    const cs = getComputedStyle(el);
    return Object.fromEntries(props.map(p => [p, cs.getPropertyValue(p)]));
  }, { selector, props });
}

test('startup splash: dark booth screen, seal, wordmark, tap to skip', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await page.goto('/wl-dev/');

  const splash = page.getByTestId(SPLASH);
  await expect(splash).toBeVisible();
  await expect(splash.locator('img.sp-seal')).toHaveAttribute('src', /ape-seal/);
  await expect(splash.getByText('BEATMONKEY', { exact: true })).toBeVisible();
  await expect(splash.getByText('TAP TO SKIP', { exact: true })).toBeVisible();

  // Reference background is the theme booth colour, not paper.
  const bg = await splash.evaluate(el => getComputedStyle(el).backgroundColor);
  expect(bg).toBe('rgb(13, 12, 11)');

  // Reference timings, straight from the spec object.
  const disc = await style(page, '.wl-splash .sp-disc', ['animation-name', 'animation-duration', 'animation-timing-function']);
  expect(disc['animation-name']).toBe('sp-spin');
  expect(disc['animation-duration']).toBe('2.6s');
  expect(disc['animation-timing-function']).toBe('linear');

  const drop = await style(page, '.wl-splash .sp-drop', ['animation-name', 'animation-duration']);
  expect(drop['animation-name']).toBe('sp-drop');
  expect(drop['animation-duration']).toBe('0.75s');

  const arm = await style(page, '.wl-splash .sp-arm', ['animation-name', 'animation-delay', 'animation-duration']);
  expect(arm['animation-name']).toBe('sp-arm');
  expect(arm['animation-delay']).toBe('1s');
  expect(arm['animation-duration']).toBe('1s');

  const wordmark = await style(page, '.wl-splash .sp-wordmark', ['animation-delay', 'animation-duration']);
  expect(wordmark['animation-delay']).toBe('1.6s');
  expect(wordmark['animation-duration']).toBe('0.42s');

  // The reference centres the label inside the platter (Alignment.Center) — no nudge.
  // Regression guard: an absolutely positioned label without offsets sat 73px right and
  // 37px low on production before this was pinned.
  const centres = await page.evaluate(() => {
    const c = (s: string) => {
      const el = document.querySelector(s) as HTMLElement | null;
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return { x: r.x + r.width / 2, y: r.y + r.height / 2 };
    };
    return { disc: c('.wl-splash .sp-disc'), label: c('.wl-splash .sp-label'), seal: c('.wl-splash .sp-seal'), spindle: c('.wl-splash .sp-spindle') };
  });
  for (const part of ['label', 'seal', 'spindle'] as const) {
    expect(centres[part], `${part} exists`).not.toBeNull();
    expect(Math.abs(centres[part]!.x - centres.disc!.x), `${part} centred horizontally`).toBeLessThan(1.5);
    expect(Math.abs(centres[part]!.y - centres.disc!.y), `${part} centred vertically`).toBeLessThan(1.5);
  }

  // Tap to skip is the Android behaviour and must land on the login screen.
  await splash.click();
  await expect(splash).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();

  await clean(watch, page);
});

test('startup splash advances on its own after the reference 4.2s', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await page.goto('/wl-dev/');

  const splash = page.getByTestId(SPLASH);
  await expect(splash).toBeVisible();
  await page.waitForTimeout(2500);
  await expect(splash, 'still up halfway through, like the reference').toBeVisible();
  await expect(splash).toHaveCount(0, { timeout: 4000 });
  await expect(page.getByRole('button', { name: 'Sign in', exact: true })).toBeVisible();

  await clean(watch, page);
});

test('startup splash does not block the app after skipping it once', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);
  await expect(page.getByTestId(SPLASH)).toHaveCount(0);
  // A reload is a new app start: the splash returns, exactly like a new Android launch.
  await page.reload();
  await expect(page.getByTestId(SPLASH)).toBeVisible();
  await skipSplash(page);
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeVisible();

  await clean(watch, page);
});