import { test, expect } from '@playwright/test';
import { fixtures, login, clean, PLAY } from './fixtures';

test('notifications centre: badge count on Dig header, sheet marks all read, second open shows zero unread, item href navigates', async ({ page, context }) => {
  const watch = await fixtures(context, page);

  const now = Date.now();
  const seeded = [
    {
      id: `download:${PLAY.id}`,
      kind: 'download',
      title: 'Offline download ready',
      body: PLAY.name,
      at: now - 5 * 60_000,
      read: false,
      href: `/dig/set/${PLAY.id}`,
    },
    {
      id: 'update:1.2.0',
      kind: 'update',
      title: 'New version ready',
      body: 'Reload the app to switch to the latest version.',
      at: now - 20_000,
      read: false,
    },
  ];

  await context.addInitScript(items => {
    try {
      if (localStorage.getItem('wl-notifications-v1') === null) {
        localStorage.setItem('wl-notifications-v1', JSON.stringify(items));
      }
    } catch { /* ignore */ }
  }, seeded);

  await login(page);

  // Bell button in Dig header shows unread count badge and accessible label.
  const bell = page.getByTestId('wl-notifications-btn');
  await expect(bell).toBeVisible();
  await expect(bell).toHaveAttribute('aria-label', 'Notifications (2 unread)');
  const badge = page.getByTestId('wl-notifications-badge');
  await expect(badge).toHaveText('2');

  // Open the modal sheet: items appear newest first with Dutch relative timestamps.
  await bell.click();
  const sheet = page.getByRole('dialog', { name: 'Notifications' });
  await expect(sheet).toBeVisible();

  const items = sheet.getByTestId('wl-notification-item');
  await expect(items).toHaveCount(2);
  await expect(items.nth(0)).toContainText('New version ready');
  await expect(items.nth(0)).toContainText('zojuist');
  await expect(items.nth(1)).toContainText('Offline download ready');
  await expect(items.nth(1)).toContainText(PLAY.name);
  await expect(items.nth(1)).toContainText('5 min geleden');

  // Opening the sheet marks all notifications as read.
  await expect(sheet).toHaveAttribute('data-unread', '0');

  // Esc closes the sheet and returns focus to the bell button; badge is gone.
  await page.keyboard.press('Escape');
  await expect(sheet).toHaveCount(0);
  await expect(bell).toBeFocused();
  await expect(badge).toHaveCount(0);
  await expect(bell).toHaveAttribute('aria-label', 'Notifications');

  // Second open confirms zero unread and items remain visible until cleared.
  await bell.click();
  await expect(sheet).toBeVisible();
  await expect(sheet).toHaveAttribute('data-unread', '0');
  await expect(sheet.getByRole('button', { name: 'Mark all read' })).toBeDisabled();
  await expect(items).toHaveCount(2);

  // Clicking an item with href navigates with the shell router and closes the sheet.
  await items.nth(1).getByRole('button').click();
  await expect(sheet).toHaveCount(0);
  await expect(page).toHaveURL(new RegExp(`/dig/set/${PLAY.id}$`));

  await clean(watch, page);
});
