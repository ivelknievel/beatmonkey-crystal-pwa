import { expect, test } from '@playwright/test';
import { clean, fixtures, login } from './fixtures';

test('Surprise me changes the front sleeve on every tap and the sleeve opens that set', async ({ context, page }) => {
  const watch = await fixtures(context, page);
  await login(page);
  const surprise = page.getByRole('button', { name: /Surprise me/ });
  const front = page.getByRole('button', { name: /^Open set:/ });
  await expect(front).toBeVisible();
  let previous = await front.getAttribute('aria-label');
  for (let tap = 0; tap < 5; tap++) {
    await surprise.click();
    await expect(surprise).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('group', { name: /^Crate Surprise me:/ })).toBeVisible();
    await expect(front).not.toHaveAttribute('aria-label', previous!);
    previous = await front.getAttribute('aria-label');
  }
  const artist = previous!.match(/^Open set: (Fixture DJ \d+) – /)?.[1];
  expect(artist).toBeTruthy();
  await front.click();
  await expect(page.getByRole('heading', { name: artist, exact: true })).toBeVisible();
  await clean(watch, page);
});
