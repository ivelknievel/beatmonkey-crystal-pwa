import { test, expect } from '@playwright/test';
import { fixtures, login, clean, tab, PLAY } from '../wl-browser/fixtures';

test('WebKit synthetic UI: login, catalogue, set and studio theme; no media', async ({page, context}) => {
  const watch = await fixtures(context, page);
  await login(page);
  await tab(page, 'Catalogue').click();
  await expect(page.getByRole('navigation', {name:'Main'})).toBeVisible();
  await page.goto(`/wl-dev/dig/set/${PLAY.id}`);
  await expect(page.getByRole('button', {name:'Play set', exact:true})).toBeVisible();
  await expect(page.getByText('Opening Fixture Groove')).toBeVisible();
  await tab(page, 'Studio').click();
  await expect(page.getByText('White Label booth · shared player engine')).toBeVisible();
  await expect(page.getByText('Midnight Crate', {exact:true})).toBeVisible();
  await page.getByText('Midnight Crate', {exact:true}).click();
  await expect(page.locator('.wl-app')).toHaveAttribute('data-theme', 'midnight-crate');
  await page.screenshot({path:'docs/wl-booth/screens/wl-webkit-studio-fixture.png'});
  await clean(watch, page);
});
