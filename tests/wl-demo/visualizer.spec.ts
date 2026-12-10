import { test, expect, type Page } from '@playwright/test';

// Synthetic demo only. Requires the running loopback demo server (WL_DEMO.md).
const URL0 = 'http://127.0.0.1:4186/wl-demo/';
const SHOTS = 'docs/wl-demo/screens';
type S = { open: boolean; running: boolean; preset: string; presets: string[]; frames: number; rms: number; vizLevel: number; error: string | null };
const viz = (p: Page) => p.evaluate(() => (window as unknown as { __wlViz: S }).__wlViz);
const audio = (p: Page) => p.evaluate(() => { const a = (window as any).__demoAudio as HTMLAudioElement | undefined; if (!a) return { paused: true, t: 0, muted: true, volume: 0 }; return { paused: a.paused, t: a.currentTime, muted: a.muted, volume: a.volume }; });

test('butterchurn proof: real player audio drives presets; pause, resume, on/off, booth still works', async ({ page }) => {
  test.setTimeout(120_000);
  const external: string[] = [], errors: string[] = [], consoleErr: string[] = [];
  page.on('request', r => { if (!r.url().startsWith('http://127.0.0.1:4186/')) external.push(new URL(r.url()).origin); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') consoleErr.push(m.text()); });
  await page.addInitScript(() => { const O = window.Audio; const W = function (...a: ConstructorParameters<typeof Audio>) { const x = new O(...a); (window as any).__demoAudio = x; return x; }; W.prototype = O.prototype; window.Audio = W as typeof Audio; });

  await page.goto(URL0 + 'dig/set/fx-album-01');
  await expect(page.getByText('SYNTHETIC DEMO · SYNTHETIC TEST AUDIO · NO REAL DATA')).toBeVisible();
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
  await page.getByTestId('wl-minideck').getByRole('button', { name: /^Open player:/ }).click();
  const booth = page.getByTestId('wl-booth');
  await expect(page.getByRole('dialog', { name: /^Booth player:/ })).toBeVisible();

  // Open the visualiser from the booth's existing Visualiser button (demo build rewires the placeholder).
  await booth.getByRole('button', { name: 'Visualiser (Butterchurn demo)' }).click();
  const dlg = page.getByRole('dialog', { name: 'Butterchurn visualiser (synthetic demo)' });
  await expect(dlg).toBeVisible();
  await expect.poll(async () => (await viz(page)).running, { timeout: 20_000 }).toBe(true);
  const s0 = await viz(page);
  expect(s0.error).toBeNull();
  expect(s0.presets.length).toBeGreaterThanOrEqual(3);
  // Signal proof: analyser on the player's own media source AND Butterchurn's own sampled waveform carry audio.
  await expect.poll(async () => (await viz(page)).rms, { timeout: 10_000 }).toBeGreaterThan(0.02);
  await expect.poll(async () => (await viz(page)).vizLevel).toBeGreaterThan(2);
  const a0 = await audio(page); expect(a0.muted).toBe(false); expect(a0.volume).toBeGreaterThan(0);
  const f0 = (await viz(page)).frames; await page.waitForTimeout(1000);
  expect((await viz(page)).frames).toBeGreaterThan(f0 + 10);

  // Multiple presets, screenshot each.
  const seen: string[] = [];
  for (let i = 0; i < 3; i++) {
    if (i) await dlg.getByRole('button', { name: 'Next preset' }).click();
    await page.waitForTimeout(2500);
    const s = await viz(page); seen.push(s.preset);
    await expect(dlg.getByText(`Preset ${i + 1}/${s.presets.length}: ${s.preset}`)).toBeVisible();
    await page.screenshot({ path: `${SHOTS}/viz-preset-${i + 1}.png` });
  }
  expect(new Set(seen).size).toBe(3);
  await dlg.getByRole('button', { name: 'Previous preset' }).click();
  expect((await viz(page)).preset).toBe(seen[1]);

  // Pause → audio stops and the signal fed to Butterchurn goes silent; render loop keeps idling.
  await dlg.getByRole('button', { name: 'Play or pause audio' }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
  await expect.poll(async () => (await viz(page)).rms).toBeLessThan(0.002);
  await expect.poll(async () => (await viz(page)).vizLevel).toBeLessThan(0.5);
  await expect(dlg.getByTestId('wl-demo-viz-signal')).toContainText('SILENT');
  const tPaused = (await audio(page)).t;
  await page.screenshot({ path: `${SHOTS}/viz-paused-silent.png` });
  // Resume → signal returns, playhead advances.
  await dlg.getByRole('button', { name: 'Play or pause audio' }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
  await expect.poll(async () => (await viz(page)).rms).toBeGreaterThan(0.02);
  await expect.poll(async () => (await viz(page)).vizLevel).toBeGreaterThan(2);
  await expect.poll(async () => (await audio(page)).t).toBeGreaterThan(tPaused + 0.5);
  await expect(dlg.getByTestId('wl-demo-viz-signal')).toContainText('AUDIO IN');

  // Visual off: render loop stops, audio keeps playing. On again: frames resume.
  await dlg.getByRole('button', { name: 'Turn visualisation off' }).click();
  const fOff = (await viz(page)).frames; await page.waitForTimeout(800);
  expect((await viz(page)).running).toBe(false);
  expect((await viz(page)).frames).toBe(fOff);
  expect((await audio(page)).paused).toBe(false);
  await dlg.getByRole('button', { name: 'Turn visualisation on' }).click();
  await page.waitForTimeout(800);
  expect((await viz(page)).frames).toBeGreaterThan(fOff + 5);

  // Close with Escape → booth is back, audio continues, existing booth controls still work (audio graph stays attached).
  await page.keyboard.press('Escape');
  await expect(dlg).toBeHidden();
  expect((await viz(page)).running).toBe(false);
  await expect(page.getByRole('dialog', { name: /^Booth player:/ })).toBeVisible();
  expect((await audio(page)).paused).toBe(false);
  await booth.getByRole('button', { name: 'Pause', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(true);
  await booth.getByRole('button', { name: 'Play', exact: true }).click();
  await expect.poll(async () => (await audio(page)).paused).toBe(false);
  const before = (await audio(page)).t;
  await booth.getByRole('button', { name: 'Forward 30 seconds' }).click();
  await expect.poll(async () => (await audio(page)).t).toBeGreaterThan(before + 25);
  await booth.getByRole('button', { name: 'Next track in set' }).click();
  await expect.poll(async () => (await audio(page)).t).toBeGreaterThanOrEqual(180);

  // Reopen: same graph reused (a media element can only be captured once), still fed with audio.
  await booth.getByRole('button', { name: 'Visualiser (Butterchurn demo)' }).click();
  await expect.poll(async () => (await viz(page)).running).toBe(true);
  await expect.poll(async () => (await viz(page)).rms).toBeGreaterThan(0.02);
  expect((await viz(page)).error).toBeNull();
  await page.screenshot({ path: `${SHOTS}/viz-reopened-track2.png` });
  await dlg.getByRole('button', { name: 'Close visualiser' }).click();
  await expect(dlg).toBeHidden();

  expect(external).toEqual([]);
  expect(errors).toEqual([]);
  expect(consoleErr).toEqual([]);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
});
