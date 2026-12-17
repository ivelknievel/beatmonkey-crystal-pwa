import { test, expect } from '@playwright/test';

test('standalone demo: synthetic navigation, audio and isolation', async ({ page }) => {
  const external: string[] = [], errors: string[] = [];
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4186/')) external.push(new URL(r.url()).origin); });
  page.on('pageerror', e => errors.push(e.message));
  await page.addInitScript(() => { const Original = window.Audio; const Wrapped = function(...args: ConstructorParameters<typeof Audio>) { const a = new Original(...args); (window as any).__demoAudio = a; return a; }; Wrapped.prototype = Original.prototype; window.Audio = Wrapped as typeof Audio; });
  await page.goto('http://127.0.0.1:4186/wl-demo/');
  await expect(page.getByText('SYNTHETIC DEMO · SYNTHETIC TEST AUDIO · NO REAL DATA')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Festival crates' })).toBeVisible();
  await expect(page.getByRole('heading', { name: "DJ's" })).toBeVisible();
  await expect(page.getByRole('button', { name: /festival spotlight|recent sets loaded/i })).toHaveCount(0);
  for (const tab of ['Catalogue', 'Record bag', 'Studio', 'Dig']) {
    await page.getByRole('navigation', {name:'Main'}).getByRole('button',{name:tab,exact:true}).click();
    await expect(page.getByRole('navigation', {name:'Main'})).toBeVisible();
  }
  await page.goto('http://127.0.0.1:4186/wl-demo/dig/set/fx-album-01');
  await expect(page.getByRole('list',{name:'Tracklist, 3 tracks'})).toBeVisible();
  await page.getByRole('button',{name:'Play set',exact:true}).click();
  await expect.poll(() => page.evaluate(() => (window as any).__demoAudio?.readyState ?? 0)).toBeGreaterThan(0);
  await expect.poll(() => page.evaluate(() => (window as any).__demoAudio?.paused)).toBe(false);
  await expect(page.getByTestId('wl-minideck')).toBeVisible();
  await page.getByTestId('wl-minideck').getByRole('button',{name:/^Open player:/}).click();
  await expect(page.getByRole('dialog',{name:/^Booth player:/})).toBeVisible();
  await page.getByTestId('wl-booth').getByRole('button',{name:'Pause',exact:true}).click();
  await expect.poll(() => page.evaluate(() => (window as any).__demoAudio?.paused)).toBe(true);
  expect(external).toEqual([]); expect(errors).toEqual([]);
  const result = await page.evaluate(async () => { try { await fetch('https://example.com/'); return 'unexpected'; } catch { return 'blocked'; } });
  expect(result).toBe('blocked');
  expect(await page.evaluate(() => window.open('https://example.com/'))).toBeNull();
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
