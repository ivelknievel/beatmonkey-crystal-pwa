import { test, expect } from '@playwright/test';
import { fixtures, login, clean, tab } from '../wl-browser/fixtures';

test('interactive synthetic-only preview', async ({ browser, context, page }) => {
  const watch = await fixtures(context, page);
  await page.addInitScript(() => {
    document.addEventListener('DOMContentLoaded', () => {
      const marker = document.createElement('div');
      marker.textContent = 'SYNTHETIC FIXTURE PREVIEW · NO REAL DATA';
      Object.assign(marker.style, { position:'fixed', zIndex:'2147483647', bottom:'0', left:'0',
        background:'#ffdf00', color:'#111', font:'bold 10px sans-serif', padding:'2px 6px', pointerEvents:'none' });
      document.body.appendChild(marker);
    });
  });
  await login(page); // synthetic credentials in fixtures.ts, never real credentials
  await expect(page.getByText('SYNTHETIC FIXTURE PREVIEW · NO REAL DATA')).toBeVisible();
  if (process.env.WL_PREVIEW_SMOKE === '1') {
    await tab(page, 'Catalogue').click();
    await expect(page.getByRole('navigation', {name:'Main'})).toBeVisible();
    await page.screenshot({path:'test-results/wl-preview-smoke.png'});
    await clean(watch, page);
    // Independently probe the browser proxy without Playwright request routing.
    // TEST-NET-1 is reserved for documentation, never a production endpoint.
    const probe = await browser.newContext({ proxy: {server:'http://wl-preview-proxy.invalid:9', bypass:'127.0.0.1'} });
    const probePage = await probe.newPage();
    await expect(probePage.goto('http://192.0.2.1/', {timeout: 5000})).rejects.toThrow(/ERR_PROXY_CONNECTION_FAILED|ERR_NAME_NOT_RESOLVED|ERR_PROXY_CERTIFICATE_INVALID/);
    await probe.close();
  } else {
    console.log('SYNTHETIC FIXTURE PREVIEW: close the browser window to stop. Never enter real credentials.');
    await page.waitForEvent('close', { timeout: 0 });
  }
});
