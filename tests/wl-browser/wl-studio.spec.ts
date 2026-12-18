import { test, expect } from '@playwright/test';
import { fixtures, login, tab, clean } from './fixtures';

test('Studio: no longer contains set import, and bug report submits without auth', async ({ page, context }) => {
  const watch = await fixtures(context, page);
  await login(page);

  await tab(page, 'Studio').click();
  await expect(page.getByRole('heading', { name: 'Studio' })).toBeVisible();

  // Set import moved to Shelf
  await expect(page.getByLabel('Media URL', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Import', exact: true })).toHaveCount(0);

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
