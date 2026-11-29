// The search finds emails, their files and documents, and answers while typing (0062; comprehensive test 29.11.2026, BP-K-08).
import { test, expect } from './fixtures.js';

test('search: the app bar opens the finder as you type; it finds an email file and a document; the full page lists them', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('#crm-gq').pressSequentially('Okna-off');
  const pal = page.locator('dialog.qd-pal');
  await expect(pal).toBeVisible();
  await expect(page.locator('#pal-q')).toHaveValue('Okna-off');
  await expect(pal.locator('.pal-i', { hasText: 'Email attachment: Okna-offer-114.pdf' })).toBeVisible();
  await page.locator('#pal-q').fill('specification notes');
  await expect(pal.locator('.pal-i', { hasText: 'Document: Hartley Rd — specification notes.docx' })).toBeVisible();
  await pal.locator('.pal-i', { hasText: 'Document:' }).click();
  await expect(page.locator('[data-tab="documents"][aria-selected="true"]')).toBeVisible();
  await page.goto('/admin.html#/search/frames');
  await expect(page.locator('#search-results')).toContainText('Offer for frames');
});
