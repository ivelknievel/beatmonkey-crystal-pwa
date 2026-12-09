import { chromium } from 'playwright';
import fs from 'fs';
const cred = JSON.parse(fs.readFileSync('/root/.config/beatmonkey/pwa-test-user.json', 'utf8'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const streams = [];
page.on('response', async r => {
  if (r.url().includes('/rest/stream')) {
    let size = 0; try { size = (await r.body()).length; } catch {}
    streams.push(`${r.status()} ${size}B ${r.url().slice(-40)}`);
  }
});
await page.goto('https://music.cyberspeeze.online/app/', { waitUntil: 'domcontentloaded' });
await page.getByLabel('Gebruikersnaam', { exact: true }).fill(cred.username);
await page.getByLabel('Wachtwoord', { exact: true }).fill(cred.password);
await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
await page.waitForSelector('button:has-text("Instellingen")', { timeout: 25000 });
await page.getByRole('button', { name: 'Ontdekken', exact: true }).click();
await page.waitForTimeout(2500);
const play = page.getByRole('button', { name: 'Speel Top Set' });
console.log('play buttons:', await play.count());
await play.first().click();
await page.waitForTimeout(8000);
console.log('miniplayer:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(-160));
console.log('streams:', streams.slice(0, 4));
const state = await page.evaluate(() => ({
  mediaSession: navigator.mediaSession?.metadata?.title || null,
  audios: document.querySelectorAll('audio').length,
  playState: navigator.mediaSession?.playbackState || null,
}));
console.log('state:', JSON.stringify(state));
await page.screenshot({ path: '/tmp/pwa-live-player.png' });
await browser.close();
