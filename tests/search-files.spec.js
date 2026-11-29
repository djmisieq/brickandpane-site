// The search finds emails, their files and documents, and answers while typing (0062; comprehensive test 29.11.2026, BP-K-08).
import { test, expect } from './fixtures.js';

test('search: hits under the app-bar box while typing; email files and documents found; Enter still opens the full page', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  const box = page.locator('#crm-gq'), pop = page.locator('#gs-pop');
  await box.pressSequentially('Okna-off');
  await expect(pop).toBeVisible();
  await expect(pop.locator('a', { hasText: 'Okna-offer-114.pdf' })).toContainText('Email attachment');
  await box.fill('specification notes');
  await expect(pop.locator('a', { hasText: 'Hartley Rd — specification notes.docx' })).toBeVisible();
  await box.press('ArrowDown');
  await expect(pop.locator('a').first()).toBeFocused();
  await pop.locator('a', { hasText: 'specification notes.docx' }).click();
  await expect(page.locator('[data-tab="documents"][aria-selected="true"]')).toBeVisible();
  await expect(pop).toHaveCount(0);
  await box.fill('frames');
  await box.press('Enter');
  await expect(page).toHaveURL(/#\/search\/frames/);
  await expect(page.locator('#search-results')).toContainText('Offer for frames');
  // The Ctrl+K finder finds the same files.
  await page.keyboard.press('Control+k');
  await page.locator('#pal-q').fill('Okna-off');
  await expect(page.locator('dialog.qd-pal .pal-i', { hasText: 'Email attachment: Okna-offer-114.pdf' })).toBeVisible();
});
