// The rest of the final comprehensive test (29.11.2026): an enquiry taken down by the team (BP-K-30), a schedule
// pasted without a header (BP-K-46), no demo sign-in on the live page (BP-K-29, demo mode keeps it).
import { test, expect } from './fixtures.js';

test('an enquiry taken down by the team joins Enquiries', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.crm-new').first().click();
  await page.locator('[data-new-kind="enquiry"]').click();
  const f = page.locator('[data-new="enquiry"]');
  await f.locator('[name="name"]').fill('(TEST) Jan Telefon');
  await f.locator('[name="email"]').fill('jan@example.com');
  await f.locator('[name="message"]').fill('Bifold, 4 m');
  await f.locator('button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Enquiry added');
  await expect(page).toHaveURL(/#\/enquiries\//);
  await expect(page.locator('#app')).toContainText('(TEST) Jan Telefon');
});
