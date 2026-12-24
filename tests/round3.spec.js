// Round 3 of the live audit (30.11.2026, docs/FEEDBACK-RUNDA3-2026-11-30.md), in demo mode: the client's acceptance
// moves the project (BP-R3-01), openings go into the client's own project (BP-R3-03), a project with work on it is
// archived rather than deleted (BP-R3-04), and single letters typed outside a field open nothing (BP-R3-18).
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';

test('acceptance: the quotation accepted in the portal moves the project to Order confirmed, the client is no longer asked', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    const p = s.projects.find((x) => /Hartley/.test(x.name));
    p.stage = 'quote_issued';
    s.documents = s.documents.filter((d) => !(d.project_id === p.id && d.kind === 'quote'));
    s.documents.push({ id: 'qt-r3', project_id: p.id, kind: 'quote', title: 'Quotation BP-2026-121', version: 'rev 01', amount: 1000, vat_rate: 0, approval: 'pending', visible_to_client: true, uploaded_by: 'u-tom', created_at: new Date().toISOString() });
    s.members = s.members.map((m) => (m.project_id === p.id && m.user_id === 'u-anna' ? { ...m, role: 'client' } : m));
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.reload();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="documents"]').click();
  const staff = await page.context().newPage(); await staff.goto('/admin.html'); await staff.locator('[data-demo-login="staff"]').click();
  await expect(staff.locator('.side-nav')).toBeVisible();
  const pid = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects.find((x) => /Hartley/.test(x.name)).id, KEY);
  await staff.goto(`/admin.html#/p/${pid}?tab=documents`); await staff.locator('[data-record]').first().click();
  await staff.selectOption('[data-record-form] [name="how"]', 'contract'); await staff.locator('[data-record-form] [type="submit"]').click();
  await expect(page.locator('.badge-ok', { hasText: 'Accepted' }).first()).toBeVisible();
  await page.goto('/portal.html#/');
  const card = page.locator('.pcard', { hasText: 'Hartley Road' });
  await expect(card).not.toContainText('Waiting on you');
  await expect(card).toContainText(/Order confirmed|With Brick & Pane/);
});

test('openings: from a project the client adds them to that project, no new project is made', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  const before = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects.length, KEY);
  await page.locator('.appbar a[href^="#/new/"]').click();
  await expect(page.locator('#np-into')).toBeVisible();
  await expect(page.locator('#np-name')).toBeHidden();
  await page.locator('[data-rows] input[name="width_mm"]').first().fill('2400');
  await page.locator('[data-rows] input[name="height_mm"]').first().fill('2100');
  await page.locator('.newp button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Added to the project');
  const after = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects.length, KEY);
  expect(after).toBe(before);
  await expect(page.locator('h1')).toContainText('Hartley Road');
});

test('delete: a project with work on it offers the archive instead', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('h1')).toContainText('Hartley Road');
  await expect(async () => { await page.locator('details.ph-more').first().evaluate((d) => { d.open = true; }); await page.locator('[data-life="delete"]').click({ timeout: 2000 }); }).toPass({ timeout: 15000 });
  await expect(page.locator('dialog.ask-text h2')).toContainText('is not empty');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Archived');
});

test('keys: a single letter outside a field opens nothing; N then T opens a new task', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toBeVisible();
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.type('motyw', { delay: 30 });
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await page.keyboard.press('n');
  await page.keyboard.press('t');
  await expect(page.locator('dialog[open]')).toHaveCount(1);
});
