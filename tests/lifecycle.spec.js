// The life of a record (0068; final comprehensive test 29.11.2026, BP-K-50/52/55/16/45): documents shown or hidden,
// deleted with a way back; quotations withdrawn with a reason; projects archived, restored, duplicated and deleted.
import { test, expect } from './fixtures.js';

const open = async (page) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('h1')).toContainText('Hartley Road');
};

test('documents: the client sees it or not, a document goes with a way back, a quotation is withdrawn with a reason', async ({ page }) => {
  await open(page);
  await page.locator('[data-tab="documents"]').click();
  const vis = page.locator('[data-doc-vis]').first();
  const was = await vis.isChecked();
  await vis.click();
  await expect(page.locator('.toast').last()).toContainText(was ? 'Hidden from the client' : 'The client sees this document now');
  const docs = page.locator('.doc');
  const n = await docs.count();
  await page.locator('[data-doc-del]').first().click();
  await expect(page.locator('.toast').last()).toContainText('Document deleted');
  await page.locator('.toast [data-undo], .toast button').last().click();
  await expect(docs.filter({ visible: true })).toHaveCount(n);
  const w = page.locator('[data-doc-withdraw]').first();
  await w.click();
  await page.locator('dialog.ask-text input').fill('Wrong price');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Quotation withdrawn');
  await expect(page.locator('.doc', { hasText: 'Withdrawn: Wrong price' })).toBeVisible();
});

test('projects: archive and restore, duplicate with the openings, delete only with the reference typed', async ({ page }) => {
  await open(page);
  // Open the More menu for sure (a redraw may have closed it), then the action.
  const menu = (k) => expect(async () => { await page.locator('details.ph-more').first().evaluate((d) => { d.open = true; }); await page.locator(`[data-life="${k}"]`).click({ timeout: 2000 }); }).toPass({ timeout: 15000 });
  await menu('archive');
  await expect(page.locator('.toast').last()).toContainText('Archived');
  await page.goto('/admin.html#/board');
  await expect(page.locator('.kcard', { hasText: 'Hartley Road' })).toHaveCount(0);
  await page.locator('a[href="#/board?archive=1"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await menu('archive');
  await expect(page.locator('.toast').last()).toContainText('Back on the board');
  await menu('duplicate');
  await page.locator('dialog.ask-text button[type="submit"]').click(); // what goes with the copy (BP-R3-28)
  await expect(page.locator('.toast').last()).toContainText('Copy made');
  await expect(page.locator('h1')).toContainText('(copy)');
  const ref = (await page.locator('.ph-ref').textContent()).trim();
  await menu('delete');
  await page.locator('dialog.ask-text input').fill('BP-0000-0000');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Type the reference');
  await menu('delete');
  await page.locator('dialog.ask-text input').fill(ref);
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Project deleted');
});
