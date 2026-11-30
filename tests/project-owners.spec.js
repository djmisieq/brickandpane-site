import { test, expect } from './fixtures.js';

test('staff can join and leave a project in the CRM preview', async ({ page }) => {
  await page.goto('/admin.html?mail-crm-preview=1#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const control = page.locator('[data-head-my-owner]');
  await expect(control).toBeVisible();
  const startingAction = await control.getAttribute('data-head-my-owner');
  await control.click();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction === 'join' ? 'leave' : 'join');
  await page.reload();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction === 'join' ? 'leave' : 'join');
  await control.click();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction);
});
