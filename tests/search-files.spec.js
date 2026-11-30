// The search finds emails, their files and documents, and answers while typing (0062; comprehensive test 29.11.2026, BP-K-08).
import { test, expect } from './fixtures.js';

// Round 4 (BP-R4-35): one search — what is typed in the app-bar box goes on in the Ctrl+K finder, the same list.
test('search: the app-bar box opens the one finder; email files and documents found; Enter still opens the full page', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  const box = page.locator('#crm-gq'), q = page.locator('#pal-q');
  await box.pressSequentially('Okna-off');
  await expect(q).toBeVisible();
  await expect(q).toHaveValue(/Okna-off/);
  await expect(page.locator('dialog.qd-pal .pal-i', { hasText: 'Okna-offer-114.pdf' })).toContainText('Email attachment');
  await q.fill('specification notes');
  await expect(page.locator('dialog.qd-pal .pal-i', { hasText: 'specification notes.docx' })).toBeVisible();
  await page.locator('dialog.qd-pal .pal-i', { hasText: 'specification notes.docx' }).click();
  await expect(page.locator('[data-tab="documents"][aria-selected="true"]')).toBeVisible();
  await box.pressSequentially('frames');
  await expect(q).toHaveValue('frames');
  await q.press('Enter');
  await expect(page).toHaveURL(/#\/search\/frames/);
  await expect(page.locator('#search-results')).toContainText('Offer for frames');
  // The Ctrl+K finder finds the same files.
  await page.keyboard.press('Control+k');
  await page.locator('#pal-q').fill('Okna-off');
  await expect(page.locator('dialog.qd-pal .pal-i', { hasText: 'Email attachment: Okna-offer-114.pdf' })).toBeVisible();
});
