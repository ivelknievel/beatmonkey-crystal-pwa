import { test, expect } from '@playwright/test';
import { fixtures, login, clean, PLAY } from './fixtures';

test('undo stays in its own row and does not obscure the microbar or waveform', async ({page, context}, info) => {
  const watch = await fixtures(context, page);
  await login(page);
  await page.goto(`/wl-dev/dig/set/${PLAY.id}`);
  await page.getByRole('button', { name: 'Play set', exact: true }).click();
  await page.getByTestId('wl-minideck').getByRole('button', {name: /^Open player:/}).click();
  const booth = page.getByTestId('wl-booth');
  await booth.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await booth.getByRole('button', {name: 'Forward 30 seconds'}).click();
  const undo = booth.locator('.undo.on');
  await expect(undo).toBeVisible();
  await undo.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const [u,m,w] = await Promise.all([undo, booth.locator('.micro'), booth.getByTestId('wl-overview')].map(e => e.boundingBox()));
  expect(u && m && w).toBeTruthy();
  expect(u!.y).toBeGreaterThanOrEqual(m!.y + m!.height - 1);
  expect(u!.y + u!.height).toBeLessThanOrEqual(w!.y + 1);
  await page.screenshot({path: `docs/wl-booth/screens/${info.project.name}-undo-layout.png`});
  await undo.click();
  await expect(undo).toHaveCount(0);
  await clean(watch, page);
});
