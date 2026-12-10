import { chromium } from 'playwright';
import fs from 'fs';
const cred = JSON.parse(fs.readFileSync('/root/.config/beatmonkey/pwa-test-user.json', 'utf8'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const bad = [];
page.on('response', r => { if (r.status() >= 400) bad.push(`${r.status()} ${r.url().slice(0, 80)}`); });

await page.goto('https://music.cyberspeeze.online/app/', { waitUntil: 'domcontentloaded' });
await page.getByLabel('Gebruikersnaam', { exact: true }).fill(cred.username);
await page.getByLabel('Wachtwoord', { exact: true }).fill(cred.password);
await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
await page.waitForSelector('button:has-text("Instellingen")', { timeout: 25000 });

await page.getByRole('button', { name: 'Bibliotheek', exact: true }).click();
await page.waitForTimeout(2500);
const libText = (await page.locator('main').innerText()).replace(/\n+/g, ' | ');
console.log('library:', libText.slice(0, 200));
console.log('dj cards:', await page.locator('main img').count());
await page.screenshot({ path: '/tmp/pwa-live-library.png' });

await page.getByRole('button', { name: 'Ontdekken', exact: true }).click();
await page.waitForTimeout(2000);
const play = page.getByRole('button', { name: 'Speel Top Set' });
if (await play.count()) { await play.first().click(); console.log('clicked Speel Top Set'); }
await page.waitForTimeout(6000);
const read = () => page.evaluate(() => { const a = document.querySelector('audio'); return a ? { src: (a.currentSrc || a.src || '').slice(-60), paused: a.paused, t: +a.currentTime.toFixed(1), ready: a.readyState } : null; });
console.log('audio:', JSON.stringify(await read()));
await page.waitForTimeout(6000);
console.log('audio+6s:', JSON.stringify(await read()));
await page.screenshot({ path: '/tmp/pwa-live-player.png' });
console.log('4xx/5xx:', bad.slice(0, 5));
await browser.close();
