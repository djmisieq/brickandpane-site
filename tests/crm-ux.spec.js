import { test, expect } from './fixtures.js';

test('CRM keyboard navigation and inbox stay usable across layouts', async ({page}) => {
  await page.goto('/pl/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.mx-row').first()).toBeVisible();
  const more = page.locator('.side-more');
  await more.focus();
  await page.keyboard.press('Enter');
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.keyboard.press('Tab');
  await expect(page.locator('.side-list a[href="#/enquiries"]')).toBeFocused();
  await more.click();
  await expect(page.locator('#crm-gq')).toHaveAttribute('placeholder','Szukaj w CRM');
  await page.locator('.mx-row').first().click();
  await expect(page.locator('.mx-thread h2').first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});
