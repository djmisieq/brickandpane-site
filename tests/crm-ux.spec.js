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

test('Calendar owner is readable and a task can be added by touch', async ({page}) => {
  await page.goto('/pl/admin.html#/calendar');
  await page.locator('[data-demo-login="staff"]').click();
  const who = page.locator('#cal-who');
  await expect(who).toBeVisible();
  expect((await who.boundingBox()).width).toBeGreaterThan(100);
  await page.evaluate(() => location.hash = '#/my');
  await page.locator('#qt-mw').fill('Telefon do klienta');
  await page.locator('[data-quick-task] button[type=submit]').click();
  await expect(page.locator('#qt-mw')).toHaveValue('');
});
