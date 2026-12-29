import { test, expect } from '@playwright/test';
import { fakeLive } from './fake-live.js';

test('a queued change retries even when the connectivity check succeeds', async ({ page }) => {
  await fakeLive(page);
  await page.goto('/admin.html#/mail', { waitUntil: 'domcontentloaded' });
  await expect(page.locator('[data-mx]')).toBeVisible();
  const saved = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    fake.tables.project_internal = [{ project_id: 'p0', waiting_on: null }];
    let writes = 0;
    fake.on = ({ kind, name }) => {
      if (kind !== 'update' || name !== 'project_internal') return null;
      if (++writes === 1) return { error: fake.drop };
      return new Promise((resolve) => { window.finishRetry = () => resolve(null); });
    };
    return store.updateInternal('p0', { waiting_on: 'client' });
  });
  expect(saved).toBeNull();
  const status = page.locator('.offline-bar');
  await expect(status).toContainText('1 change(s) wait on this device.');
  await expect(status).not.toContainText('You are offline');
  await expect.poll(() => page.evaluate(() => typeof window.finishRetry)).toBe('function');
  await page.evaluate(() => window.finishRetry());
  await expect(status).toBeHidden();
  await expect.poll(() => page.evaluate(() => fake.tables.project_internal[0].waiting_on)).toBe('client');
});
