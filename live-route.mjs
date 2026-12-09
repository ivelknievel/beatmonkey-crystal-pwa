import { chromium } from 'playwright';
import fs from 'fs';
const cred = JSON.parse(fs.readFileSync('/root/.config/beatmonkey/pwa-test-user.json', 'utf8'));
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const reqs = [], errs = [];
page.on('response', r => { if (r.url().includes('/rest/')) reqs.push(r.status() + ' ' + r.url().replace(/^.*\/rest\//, '').split('?')[0]); });
page.on('console', m => { if (m.type() === 'error') errs.push(m.text().slice(0, 120)); });

await page.goto('https://music.cyberspeeze.online/app/', { waitUntil: 'domcontentloaded' });
await page.getByLabel('Gebruikersnaam', { exact: true }).fill(cred.username);
await page.getByLabel('Wachtwoord', { exact: true }).fill(cred.password);
await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
await page.waitForSelector('button:has-text("Instellingen")', { timeout: 25000 });

await page.goto('https://music.cyberspeeze.online/app/set/2tm2CHSBGk6EWeOPPr66Bj?t=30', { waitUntil: 'domcontentloaded' });
await page.waitForTimeout(9000);
console.log('rest calls:', reqs.slice(-8));
console.log('text:', (await page.locator('body').innerText()).replace(/\n+/g, ' | ').slice(-200));
const st = await page.evaluate(() => ({ audios: document.querySelectorAll('audio').length, media: navigator.mediaSession?.metadata?.title || null, state: navigator.mediaSession?.playbackState || null }));
console.log('state:', JSON.stringify(st));
console.log('errors:', errs.slice(0, 4));
await page.screenshot({ path: '/tmp/pwa-share-route.png' });
await browser.close();
