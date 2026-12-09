import { test, expect, type BrowserContext, type Page } from '@playwright/test';

const ALBUM = 'fixture-album';
const album = {
  id: ALBUM,
  name: 'Audit Fixture Liveset',
  title: 'Audit Fixture Liveset',
  artist: 'Audit Fixture Artist',
  duration: 180,
  coverArt: '/app/icon-192.png',
  song: [
    { id: 'fixture-song-one', albumId: ALBUM, title: 'First fixture song', duration: 180 },
  ],
};

interface MockJob {
  id: string;
  url: string;
  status: string;
  created_at?: string;
  error?: string | null;
  error_code?: string;
  message?: string;
}

let ytJobs: MockJob[] = [];
let scJobs: MockJob[] = [];
let ytPostBodies: any[] = [];
let scPostBodies: any[] = [];
let jobSeq = 1;
let return401OnScPost = false;
let return500OnScGet = false;
let return500OnScPost = false;

async function setupSoundcloudFixtures(context: BrowserContext, page: Page) {
  const leaks: string[] = [];
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.hostname === 'music.cyberspeeze.online' && response.headers()['x-fixture'] !== '1') {
      leaks.push(response.url());
    }
  });

  await context.addInitScript(() => {
    try {
      void navigator.serviceWorker?.getRegistrations?.().then((regs) => regs.forEach((r) => r.unregister()));
      if (navigator.serviceWorker) {
        navigator.serviceWorker.register = () => Promise.reject(new Error('service worker disabled in tests'));
      }
    } catch {
      /* no worker */
    }
  });

  await context.route('**/*', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    if (url.hostname === '127.0.0.1' && !url.pathname.startsWith('/api/')) {
      await route.continue();
      return;
    }
    if (url.hostname !== 'music.cyberspeeze.online' && url.hostname !== '127.0.0.1') {
      await route.abort();
      return;
    }

    const headers = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Headers': '*',
      'Cache-Control': 'no-store',
      'x-fixture': '1',
    };

    if (request.method() === 'OPTIONS') {
      await route.fulfill({ status: 204, headers });
      return;
    }

    const json = async (value: unknown, status = 200) =>
      route.fulfill({ status, headers, contentType: 'application/json', body: JSON.stringify(value) });
    const sub = async (value: object) =>
      json({ 'subsonic-response': { status: 'ok', version: '1.16.1', ...value } });

    if (url.pathname === '/api/youtube/jobs') {
      if (request.method() === 'GET') {
        await json(ytJobs);
        return;
      }
      if (request.method() === 'POST') {
        const postData = JSON.parse(request.postData() || '{}');
        ytPostBodies.push(postData);
        const newJob: MockJob = {
          id: `yt-job-${jobSeq++}`,
          url: postData.url,
          status: 'pending',
          created_at: new Date().toISOString(),
        };
        ytJobs.push(newJob);
        await json(newJob, 202);
        return;
      }
    }

    if (url.pathname === '/api/soundcloud/jobs') {
      if (request.method() === 'GET') {
        if (return500OnScGet) {
          await json({ detail: 'SoundCloud upstream unavailable' }, 500);
          return;
        }
        await json(scJobs);
        return;
      }
      if (request.method() === 'POST') {
        if (return401OnScPost) {
          await json({ detail: 'Unauthorized' }, 401);
          return;
        }
        if (return500OnScPost) {
          await json(
            {
              detail:
                'POST failed https%253A%252F%252Fon.soundcloud.com%252FBrowserPostLeak Bearer xy',
            },
            500
          );
          return;
        }
        const postData = JSON.parse(request.postData() || '{}');
        scPostBodies.push(postData);
        const newJob: MockJob = {
          id: `sc-job-${jobSeq++}`,
          url: postData.url,
          status: 'pending',
          created_at: new Date().toISOString(),
        };
        scJobs.push(newJob);
        await json(newJob, 202);
        return;
      }
    }

    const method = url.pathname.split('/').at(-1)?.replace(/\.view$/, '');
    if (url.pathname.startsWith('/rest/')) {
      if (method === 'ping') { await sub({}); return; }
      if (method === 'getAlbum') { await sub({ album }); return; }
      if (method === 'getAlbumList2') { await sub({ albumList2: { album: [album] } }); return; }
      if (method === 'getPlayQueue') { await sub({}); return; }
      if (method === 'getStarred2') { await sub({ starred2: { album: [], song: [] } }); return; }
      if (method === 'getArtists') { await sub({ artists: { index: [] } }); return; }
      if (method === 'getArtist') { await sub({ artist: { id: 'fixture-artist', name: 'Audit Fixture Artist', album: [album] } }); return; }
      if (method === 'search3') { await sub({ searchResult3: { album: [album], artist: [], song: [] } }); return; }
      await sub({});
      return;
    }

    if (url.pathname === '/api/navidrome/recent-albums') { await json({ albums: [album] }); return; }
    if (url.pathname === '/api/festivals') { await json([]); return; }
    if (url.pathname === '/api/discover/djs') { await json({ djs: [] }); return; }
    if (url.pathname === '/api/spotlight') { await route.fulfill({ status: 204, headers }); return; }

    await json({ detail: 'No synthetic fixture for this endpoint' }, 404);
  });

  return leaks;
}

async function login(page: Page, user = 'sc-audit-user') {
  await page.goto('/app/');
  await page.getByLabel('Gebruikersnaam', { exact: true }).fill(user);
  await page.getByLabel('Wachtwoord', { exact: true }).fill('synthetic-fixture-only');
  await page.getByRole('button', { name: 'Inloggen', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Instellingen', exact: true })).toBeVisible();
}

test.describe('SoundCloud Track Validation and UI Flow', () => {
  test.beforeEach(() => {
    ytJobs = [];
    scJobs = [];
    ytPostBodies = [];
    scPostBodies = [];
    jobSeq = 1;
    return401OnScPost = false;
    return500OnScGet = false;
    return500OnScPost = false;
  });

  test('download buttons have no format selector and both sources submit MP3', async ({ page, context }) => {
    const leaks = await setupSoundcloudFixtures(context, page);
    await login(page, 'user-mp3');
    await page.goto('/app/library');
    await page.getByRole('button', { name: 'YouTube-set toevoegen', exact: true }).click();
    await expect(page.locator('#yt-format')).toHaveCount(0);
    await page.getByLabel('YouTube URL', { exact: true }).fill('https://www.youtube.com/watch?v=abcdefghijk');
    await page.getByRole('button', { name: 'Download starten' }).click();
    await expect.poll(() => ytPostBodies.length).toBe(1);
    expect(ytPostBodies[0].fmt).toBe('mp3');

    await page.getByRole('tab', { name: 'SoundCloud' }).click();
    await expect(page.locator('#yt-format')).toHaveCount(0);
    await page.getByLabel('SoundCloud track-URL', { exact: true }).fill('https://soundcloud.com/solomun/customer-is-king');
    await page.getByRole('button', { name: 'Download starten' }).click();
    await expect.poll(() => scPostBodies.length).toBe(1);
    expect(scPostBodies[0].fmt).toBe('mp3');
    expect(leaks).toEqual([]);
  });

  test('strips screenshot tracking query params before submit and polls pending -> completed alongside YouTube', async ({
    page,
    context,
  }) => {
    const leaks = await setupSoundcloudFixtures(context, page);
    await login(page, 'user-sc-1');

    await page.goto('/app/library');
    await expect(page.getByRole('button', { name: 'YouTube-set toevoegen', exact: true })).toBeVisible();
    const scOpenBtn = page.getByRole('button', { name: 'SoundCloud-track toevoegen', exact: true });
    await expect(scOpenBtn).toBeVisible();
    await scOpenBtn.click();

    const input = page.getByLabel('SoundCloud track-URL', { exact: true });
    await expect(input).toBeVisible();

    const trackedUrl =
      'https://m.soundcloud.com/solomun/customer-is-king?ref=clipboard&p=i&c=0&si=3f8a9c12b4d54e6f90123456789abcde&utm_source=clipboard&utm_medium=text&utm_campaign=social_sharing';
    await input.fill(trackedUrl);

    const preview = page.getByTestId('sc-canonical-preview');
    await expect(preview).toBeVisible();
    await expect(preview).toContainText('https://soundcloud.com/solomun/customer-is-king');

    await page.getByRole('button', { name: 'Download starten', exact: false }).click();

    await expect(page.getByText('In wachtrij')).toBeVisible();
    expect(scPostBodies).toHaveLength(1);
    expect(scPostBodies[0].url).toBe('https://soundcloud.com/solomun/customer-is-king');

    scJobs[0].status = 'completed';
    await expect(page.getByText('Voltooid')).toBeVisible({ timeout: 10000 });
    expect(leaks).toEqual([]);
  });

  test('rejects SoundCloud shortlinks, secret tokens, playlists, and unsafe links without network POST', async ({
    page,
    context,
  }) => {
    const leaks = await setupSoundcloudFixtures(context, page);
    await login(page, 'user-sc-2');

    await page.goto('/app/library');
    await page.getByRole('button', { name: 'SoundCloud-track toevoegen', exact: true }).click();

    const input = page.getByLabel('SoundCloud track-URL', { exact: true });
    const submitBtn = page.getByRole('button', { name: 'Download starten', exact: false });

    // Shortlinks (on.soundcloud.com & snd.sc)
    await input.fill('https://on.soundcloud.com/AbCdEf123');
    await submitBtn.click();
    await expect(page.getByRole('alert')).toContainText('shortlinks');
    await expect(page.getByRole('alert')).toContainText('soundcloud.com');

    await input.fill('https://snd.sc/AbCdEf');
    await submitBtn.click();
    await expect(page.getByRole('alert')).toContainText('shortlinks');

    // Secret-token link
    await input.fill('https://soundcloud.com/solomun/unreleased/s-AbCd123?si=abc');
    await submitBtn.click();
    await expect(page.getByRole('alert')).toContainText('secret token');

    // Playlist/set link
    await input.fill('https://soundcloud.com/solomun/sets/tulum-2026');
    await submitBtn.click();
    await expect(page.getByRole('alert')).toContainText('playlists');

    // Unsafe links
    for (const unsafeUrl of [
      'http://soundcloud.com/solomun/customer-is-king',
      'https://user:pass@soundcloud.com/solomun/customer-is-king',
      'javascript:alert(1)',
    ]) {
      await input.fill(unsafeUrl);
      await submitBtn.click();
      await expect(page.getByRole('alert')).toBeVisible();
    }

    expect(scPostBodies).toEqual([]);
    expect(leaks).toEqual([]);
  });

  test('preserves per-source drafts, 401 recovery, cross-account isolation, and YouTube flow', async ({
    page,
    context,
  }) => {
    const leaks = await setupSoundcloudFixtures(context, page);
    await login(page, 'user-sc-3');

    await page.goto('/app/library');
    await page.getByRole('button', { name: 'SoundCloud-track toevoegen', exact: true }).click();

    const scInput = page.getByLabel('SoundCloud track-URL', { exact: true });
    const draftScUrl = 'https://soundcloud.com/solomun/customer-is-king?si=abc123';
    await scInput.fill(draftScUrl);

    // Switch to YouTube tab and submit a YouTube job cleanly
    await page.getByRole('tab', { name: 'YouTube', exact: true }).click();
    const ytInput = page.getByLabel('YouTube URL', { exact: false });
    await ytInput.fill('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
    await page.getByRole('button', { name: 'Download starten', exact: false }).click();
    await expect(page.getByText('In wachtrij')).toBeVisible();

    // Switch back to SoundCloud tab: draft is still preserved
    await page.getByRole('tab', { name: 'SoundCloud', exact: true }).click();
    await expect(page.getByLabel('SoundCloud track-URL', { exact: true })).toHaveValue(draftScUrl);

    // 401 on SoundCloud submit preserves draft
    return401OnScPost = true;
    await page.getByRole('button', { name: 'Download starten', exact: false }).click();
    await expect(page.getByRole('alert')).toContainText('Sessie verlopen');
    await expect(page.getByLabel('SoundCloud track-URL', { exact: true })).toHaveValue(draftScUrl);

    // Logout & login as another user: cross-account isolation clears drafts and jobs
    await page.getByRole('button', { name: 'Instellingen', exact: true }).click();
    await page.getByRole('button', { name: 'Uitloggen', exact: true }).click();
    await login(page, 'user-sc-4');

    await page.goto('/app/library');
    await page.getByRole('button', { name: 'SoundCloud-track toevoegen', exact: true }).click();
    await expect(page.getByLabel('SoundCloud track-URL', { exact: true })).toHaveValue('');
    expect(leaks).toEqual([]);
  });

  test('regression: never persists private SoundCloud URLs, blocks unsafe server URLs, rejects non-track routes, and isolates SoundCloud errors from YouTube', async ({
    page,
    context,
  }) => {
    ytJobs = [
      {
        id: 'yt-isolated-1',
        url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        status: 'running',
        created_at: new Date().toISOString(),
      },
    ];
    return500OnScGet = true;

    const leaks = await setupSoundcloudFixtures(context, page);
    await login(page, 'user-sc-isolation');

    await page.goto('/app/library');
    await page.getByRole('button', { name: 'YouTube-set toevoegen', exact: true }).click();

    await expect(page.getByText('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeVisible();
    await expect(page.getByText('Bezig')).toBeVisible();
    await expect(page.getByRole('alert')).toHaveCount(0);

    await page.getByRole('tab', { name: 'SoundCloud', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText(/soundcloud/i);
    await expect(page.getByText('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBeVisible();

    const scInput = page.getByLabel('SoundCloud track-URL', { exact: true });
    await scInput.fill('https://soundcloud.com/solomun/unreleased/s-Private123');
    await scInput.fill('https%253A%252F%252Fon.soundcloud.com%252FBrowserDoubleEnc1');
    await scInput.fill('Bearer abc');
    const persisted = await page.evaluate(() => ({
      session: Object.entries(sessionStorage),
      local: Object.entries(localStorage),
    }));
    expect(JSON.stringify(persisted)).not.toContain('s-Private123');
    expect(JSON.stringify(persisted)).not.toContain('BrowserDoubleEnc1');
    expect(JSON.stringify(persisted)).not.toContain('Bearer abc');

    await scInput.fill('https://soundcloud.com/tracks/123456');
    await page.getByRole('button', { name: 'Download starten', exact: false }).click();
    await expect(page.getByRole('alert')).toBeVisible();

    return500OnScGet = false;
    scJobs = [
      {
        id: 'sc-unsafe-1',
        url: 'javascript:alert(1)',
        status: 'completed',
        created_at: new Date().toISOString(),
      },
      {
        id: 'sc-safe-1',
        url: 'https://m.soundcloud.com/solomun/customer-is-king?si=track123',
        status: 'completed',
        created_at: new Date().toISOString(),
      },
      {
        id: 'sc-leak-err-1',
        url: 'https://soundcloud.com/solomun/customer-is-king',
        status: 'failed',
        error:
          'Failed resolving https%3A%2F%2Fon.soundcloud.com%2FBrowserEnc1 and https%253A%252F%252Fsnd.sc%252FBrowserDouble2 with Authorization: Bearer abc',
        message: 'RawBrowserMessageLeak',
        created_at: new Date().toISOString(),
      },
      {
        id: 'sc-code-err-1',
        url: 'https://soundcloud.com/solomun/customer-is-king',
        status: 'failed',
        error_code: 'track_not_found',
        error: 'https://on.soundcloud.com/BrowserCodeLeak3',
        created_at: new Date().toISOString(),
      },
    ];
    await page.getByRole('button', { name: 'Status vernieuwen', exact: true }).click();
    await expect(page.getByText('https://soundcloud.com/solomun/customer-is-king').first()).toBeVisible();
    await expect(page.getByText('javascript:alert(1)')).toHaveCount(0);
    await expect(
      page.getByText(/BrowserEnc1|BrowserDouble2|Bearer abc|RawBrowserMessageLeak|BrowserCodeLeak3|\[redacted\]/)
    ).toHaveCount(0);
    await expect(page.getByText('SoundCloud-download mislukt. Probeer het later opnieuw.')).toBeVisible();
    await expect(page.getByText('SoundCloud-track niet gevonden.')).toBeVisible();

    return500OnScPost = true;
    await scInput.fill('https://soundcloud.com/solomun/customer-is-king');
    await page.getByRole('button', { name: 'Download starten', exact: false }).click();
    await expect(page.getByRole('alert')).toContainText(/soundcloud/i);
    await expect(page.getByText(/BrowserPostLeak|Bearer xy/)).toHaveCount(0);
    expect(scPostBodies).toEqual([]);
    expect(leaks).toEqual([]);
  });
});
