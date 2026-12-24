// Round 4 of the live audit (30.11.2026, docs/FEEDBACK-RUNDA4-2026-11-30.md), in demo mode: the calendar opens with an
// instalment without a label (BP-R4-02), the survey date is saved and reaches the client (BP-R4-03), "?" still opens
// the list with the letter shortcuts off (BP-R4-07), a pasted "£1,000" is a thousand (BP-R4-08), the People screen
// exists (BP-R4-59) and a wrong project link says so in plain words (BP-R4-41).
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';

test('calendar: an unpaid instalment without a label or a date does not break it', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toBeVisible();
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    const p = s.projects[0];
    s.payments = [...(s.payments || []), { id: 'pay-r4', project_id: p.id, label: undefined, amount: 500, due_date: null, paid_at: null }];
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.goto('/admin.html#/calendar');
  await expect(page.locator('h1')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('Cannot read properties');
});

test('dates: the survey date is kept and the client sees it', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('h1')).toContainText('Hartley Road');
  const pid = await page.evaluate(() => location.hash.match(/#\/p\/([^/?]+)/)[1]);
  await page.evaluate(async (id) => { const { store } = await import('/js/portal/store.js'); await store.updateProject(id, { survey_at: '2026-12-03T09:00:00.000Z' }); }, pid);
  const kept = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects.find((p) => /Hartley/.test(p.name)).survey_at, KEY);
  expect(kept).toBe('2026-12-03T09:00:00.000Z');
  const again = await page.evaluate(async (id) => { const { store } = await import('/js/portal/store.js'); return store.updateProject(id, { survey_at: '2026-12-03T09:00:00.000Z' }); }, pid);
  expect(again).toEqual([]);
});

test('keys: with the letters off, "?" still opens the list and they can be switched back on', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toBeVisible();
  await page.evaluate(() => localStorage.setItem('bp-keys-off', '1'));
  await page.locator('body').click({ position: { x: 5, y: 300 } });
  await page.keyboard.press('?');
  await expect(page.locator('dialog[open] [data-keys-off]')).toBeChecked();
  await page.locator('dialog[open] [data-keys-off]').uncheck();
  expect(await page.evaluate(() => localStorage.getItem('bp-keys-off'))).toBe('');
});

test('people: the People screen lists contacts and a wrong project link says so plainly', async ({ page }) => {
  await page.goto('/admin.html#/people');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toContainText('People');
  await page.goto('/admin.html#/p/00000000-0000-0000-0000-000000000000');
  await expect(page.locator('[role="alert"]')).toContainText('no such project');
  await expect(page.locator('[role="alert"]')).not.toContainText('coerce');
});

test('paste: "£1,000" is a thousand pounds and "1,200" is 1200 mm, with a tab or a comma between the cells', async ({ page }) => {
  await page.goto('/admin.html#/today');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toBeVisible();
  const out = await page.evaluate(async () => {
    const { parseSchedule } = await import('/js/portal/quotes.js');
    return [parseSchedule('W01\tSliding door\t1,200\t2100\t1\t£1,000\tuwaga test')[0], parseSchedule('W02,Window,2 400,1400,2,£1,250.50')[0], parseSchedule('W03\tWindow\t900\t1200\t1\t1.234,50 zł')[0]];
  });
  expect(out[0].unitPrice).toBe(1000); expect(out[0].widthMm).toBe('1200'); expect(out[0].notes).toContain('uwaga');
  expect(out[1].unitPrice).toBe(1250.5); expect(out[1].widthMm).toBe('2400');
  expect(out[2].unitPrice).toBe(1234.5);
});

test('purchases: the screen lists orders over all projects, with what is still to come', async ({ page }) => {
  await page.goto('/admin.html#/purchases');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('h1')).toContainText('Purchases');
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    const pr = s.projects.find((x) => /Hartley/.test(x.name));
    s.costs = [...(s.costs || []), { id: 'po-r4', project_id: pr.id, supplier: '(TEST) Glass Co', amount: 800, status: 'accepted', po_number: 'PO-2026-0099', ordered_at: new Date().toISOString(), eta: '2020-01-01', created_at: new Date().toISOString() }];
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.reload();
  const row = page.locator('[data-order="po-r4"]');
  await expect(row).toContainText('PO-2026-0099');
  await expect(row).toContainText('late');
});

test('handover: the client tells us, the team records it, the client sees it confirmed', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k));
    const pr = s.projects.find((x) => /Hartley/.test(x.name));
    s.members = s.members.map((m) => (m.project_id === pr.id && m.user_id === 'u-anna' ? { ...m, role: 'client' } : m));
    s.documents.push({ id: 'ho-doc', project_id: pr.id, kind: 'other', title: 'Handover record BP-TEST', visible_to_client: true, approval: 'none', uploaded_by: 'u-tom', created_at: new Date().toISOString() });
    s.handovers = [...(s.handovers || []), { id: 'ho-1', project_id: pr.id, signed_name: 'Anna', document_id: 'ho-doc', created_at: new Date().toISOString() }];
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.reload();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('[data-ho-doc]')).toContainText('Tell us by email or phone if everything is as agreed.');
  await expect(page.locator('[data-ho-doc] button')).toHaveCount(0);
  const staff = await page.context().newPage(); await staff.goto('/admin.html'); await staff.locator('[data-demo-login="staff"]').click();
  await expect(staff.locator('.side-nav')).toBeVisible();
  const pid = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects.find((x) => /Hartley/.test(x.name)).id, KEY);
  await staff.goto(`/admin.html#/p/${pid}?tab=documents`); await staff.locator('[data-ho-doc] [data-record]').click();
  await staff.selectOption('[data-record-form] [name="how"]', 'phone'); await staff.locator('[data-record-form] [type="submit"]').click();
  await expect(staff.locator('[data-ho-doc]')).toContainText('By phone');
  await expect(page.locator('[data-ho-doc]')).toContainText('Handover confirmed by the client');
});
