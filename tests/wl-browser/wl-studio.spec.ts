import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('Studio: media import recognises provider as you type, polls to terminal status, and bug report submits without auth', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);

  await tab(page, 'Studio').click();
  await expect(page.getByRole('heading', { name: 'Studio' })).toBeVisible();

  const urlInput = page.getByLabel('Media URL', { exact: true });
  const providerLine = page.getByTestId('wl-import-provider');
  const importBtn = page.getByRole('button', { name: 'Import', exact: true });
  const importStatus = page.getByTestId('wl-import-status');

  // Initial state: prompt copy, button disabled
  await expect(providerLine).toHaveText('Paste a YouTube or SoundCloud link');
  await expect(importBtn).toBeDisabled();

  // Provider line updates as you type
  await urlInput.fill('https://youtu.be/fixtureSet01');
  await expect(providerLine).toHaveText('Recognised: YouTube');
  await expect(importBtn).toBeEnabled();

  await urlInput.fill('https://m.soundcloud.com/fixture-dj/live-set');
  await expect(providerLine).toHaveText('Recognised: SoundCloud');
  await expect(importBtn).toBeEnabled();

  await urlInput.fill('https://example.com/not-supported');
  await expect(providerLine).toHaveText('Paste a YouTube or SoundCloud link');
  await expect(importBtn).toBeDisabled();

  // YouTube import: accepted -> next poll -> terminal completed
  await urlInput.fill('https://www.youtube.com/watch?v=fixtureSet01');
  await expect(providerLine).toHaveText('Recognised: YouTube');
  await importBtn.click();

  await expect(importStatus).toHaveText('Import accepted · queued');
  await expect(importBtn).toBeDisabled();

  // Next poll (3 s interval) completes the job
  await expect(importStatus).toHaveText('Import finished · completed', { timeout: 8000 });
  await expect(importBtn).toBeEnabled();

  // SoundCloud import: accepted -> next poll -> terminal completed
  await urlInput.fill('https://m.soundcloud.com/fixture-dj/live-set');
  await expect(providerLine).toHaveText('Recognised: SoundCloud');
  await importBtn.click();

  await expect(importStatus).toHaveText('Import accepted · queued');
  await expect(importStatus).toHaveText('Import finished · completed', { timeout: 8000 });

  // Verify import payloads and poll endpoints
  expect(watch.importRequests).toEqual([
    {
      method: 'POST',
      pathname: '/api/youtube/download',
      body: { url: 'https://www.youtube.com/watch?v=fixtureSet01', fmt: 'mp3', quality: '192k' },
    },
    {
      method: 'GET',
      pathname: '/api/youtube/download/job/fx-yt-job-1',
      body: null,
    },
    {
      method: 'POST',
      pathname: '/api/soundcloud/jobs',
      body: { url: 'https://m.soundcloud.com/fixture-dj/live-set', fmt: 'mp3', quality: '192k' },
    },
    {
      method: 'GET',
      pathname: '/api/soundcloud/jobs/fx-sc-job-1',
      body: null,
    },
  ]);

  // Bug report: submit and verify confirmation + payload hygiene
  const bugInput = page.getByLabel('What went wrong?', { exact: true });
  const bugBtn = page.getByRole('button', { name: 'Send report', exact: true });
  const bugStatus = page.getByTestId('wl-bug-status');

  await expect(bugBtn).toBeDisabled();
  await bugInput.fill('Artwork flickered when switching tabs.');
  await expect(bugBtn).toBeEnabled();
  await bugBtn.click();

  await expect(bugStatus).toHaveText('Thanks — your report is on its way.');
  await expect(bugInput).toHaveValue('');

  expect(watch.bugReportRequests).toHaveLength(1);
  const bugReq = watch.bugReportRequests[0];
  expect(bugReq.hasAuth).toBe(false);
  const payload = bugReq.body as Record<string, unknown>;
  expect(Object.keys(payload).sort()).toEqual([
    'app_version',
    'device_info',
    'diagnostics_json',
    'user_description',
  ]);
  expect(payload.app_version).toBe('web-wl');
  expect(payload.user_description).toBe('Artwork flickered when switching tabs.');
  expect(typeof payload.device_info).toBe('string');
  const diag = JSON.parse(String(payload.diagnostics_json));
  expect(Object.keys(diag).sort()).toEqual(['route', 'standalone', 'theme']);
  expect(diag.route).toBe('/studio');
  expect(typeof diag.standalone).toBe('boolean');

  await clean(watch, page);
});
