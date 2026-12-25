// Projects around the email and the portal (audit of 24.12.2026, migration 0086), in demo mode.
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
const q = (page, k) => page.locator(`[data-mx-queue="${k}"]`);
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const back = async (page) => { if (!wide(page)) await page.locator('[data-mx-back]').click(); };
// Emails on top of the demo's own: hours ago, who, subject; "out" is ours.
const start = async (page, mails = [], { contacts = [], hash = '#/mail', path = '/admin.html' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, cs]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    s.mailQueueFrom = at(24 * 60);
    s.mailContacts = cs;
    s.mail = list.map(({ h, out, who, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: null, sent_at: at(h), ...m }));
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, mails, contacts]);
  await page.goto('about:blank');
  await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mx]')).toBeVisible();
};
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });
const put = (page, fn, arg) => page.evaluate(([k, body, a]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'a', body)(s, a); localStorage.setItem(k, JSON.stringify(s)); }, [KEY, fn, arg]);
const get = (page, fn) => page.evaluate(([k, body]) => new Function('s', `return ${body}`)(JSON.parse(localStorage.getItem(k))), [KEY, fn]);
const open = async (page, hash) => { await page.goto('about:blank'); await page.goto(`/admin.html${hash}`); };
const shot = async (page, name) => { if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/${name}-${page.viewportSize().width}.png` }); };
// The client of the first project writes in the portal two days ago; nothing else waits.
const ASKS = `const p = s.projects[0], c = s.users.find((u) => u.role !== 'staff'), at = new Date(Date.now() - 2 * 864e5).toISOString(); s.messages = s.messages.filter((m) => m.project_id === p.id); s.messages.forEach((m) => { m.created_at = '2026-01-01T10:00:00Z'; }); s.documents = s.documents.filter((d) => d.kind !== 'client_upload'); s.changes = []; s.messages.push({ id: 'pm1', project_id: p.id, author_id: c.id, body: 'Can the frames be black?', internal: false, created_at: at });`;

test('portal queue: a client’s message waits in Email, on Today, the board and the project, and the answer goes to the client', async ({ page }) => {
  await start(page, []); await put(page, ASKS); await open(page, '#/mail');
  const item = page.locator('[data-portal]');
  await expect(item).toHaveCount(1);
  await expect(item).toContainText('Can the frames be black?');
  await expect(item.locator('.mx-wait')).toHaveClass(/is-late/);
  await expect(q(page, 'us')).toContainText('1');
  await expect(page.locator('.side-list a[href="#/mail"] .seg-count')).toHaveText('1');
  await shot(page, 'portal');
  const pid = await get(page, 's.projects[0].id');
  await open(page, '#/today');
  await expect(page.locator('#t-answer .today-row')).toHaveCount(1);
  await expect(page.locator('#t-answer')).toContainText('Can the frames be black?');
  await open(page, '#/board');
  await expect(page.locator(`.kcard[data-pid="${pid}"] .kcard-mail`)).toContainText('Email waiting since');
  await open(page, `#/p/${pid}`);
  await shot(page, 'project');
  await page.locator('[data-ph-waits]').click();
  await expect(page.locator('.composer-mode input[value="client"]')).toBeChecked();
  await expect(page.locator('#msg-body')).toBeFocused();
  await page.locator('#msg-body').fill('Yes, black is possible.');
  await page.locator('form[data-message] button[type="submit"]').click();
  await expect.poll(() => get(page, 's.messages.filter((m) => m.body.startsWith("Yes, black") && !m.internal).length')).toBe(1);
  await open(page, '#/mail');
  await expect(page.locator('[data-portal]')).toHaveCount(0);
});

test('portal queue: "No reply needed" clears it; Today lists people who are on no project too', async ({ page }) => {
  await start(page, [{ h: 30, who: 'new@home.example', subject: 'Six windows' }]); await put(page, ASKS); await open(page, '#/today');
  await expect(page.locator('#t-answer .today-row')).toHaveCount(2);
  await expect(page.locator('#t-answer')).toContainText('Not on a project');
  await page.locator('#t-answer .today-row', { hasText: 'Six windows' }).click();
  await expect(page.locator('#mx-subj')).toHaveText('Six windows');
  await open(page, '#/mail');
  await page.locator('[data-portal-done]').click();
  await expect(page.locator('[data-portal]')).toHaveCount(0);
  await expect(row(page, 'Six windows')).toBeVisible();
});

test('portal queue: an acceptance that came by email is recorded from that email', async ({ page }) => {
  await start(page, [{ h: 3, who: 'arch@studio.example', subject: 'Yes, please go ahead' }]);
  await put(page, `const p = s.projects[1]; p.stage = 'quote_issued'; p.archived_at = null; s.mailContacts = [{ id: 'c1', match: 'arch@studio.example', kind: 'client', project_id: p.id }]; s.documents = s.documents.filter((d) => d.project_id !== p.id); s.documents.push({ id: 'dq1', project_id: p.id, kind: 'quote', title: 'Quotation 7', amount: 1000, approval: 'pending', superseded_at: null, visible_to_client: true, storage_path: p.id + '/q.pdf', size_bytes: 1000, created_at: new Date().toISOString() });`);
  await open(page, '#/mail');
  await row(page, 'Yes, please go ahead').click();
  await page.locator('.mx-more > summary').click();
  await page.locator('[data-mx-accept]').click();
  const dlg = page.locator('dialog[open]');
  await expect(dlg).toContainText('accepts the quotation?');
  await expect(dlg.locator('select')).toContainText('Quotation 7');
  await dlg.locator('button[type="submit"], button[value="ok"]').first().click();
  await dlg.locator('[name=mid]').selectOption('q-0');
  await dlg.locator('button[type=submit]').click();
  await expect(dlg).toContainText('arch@studio.example');
  await dlg.locator('button[type=submit]').click();
  await expect.poll(() => get(page, 's.projects[1].stage')).toBe('accepted');
  expect(await get(page, 's.approvals.find((a) => a.document_id === "dq1").comment')).toContain('arch@studio.example');
});

test('projects: closing asks why it was lost, putting on hold makes a task for the day to come back', async ({ page }) => {
  await start(page, []); await open(page, '#/today');
  const ask = (to) => page.evaluate(async (t) => { const { stageDialog } = await import('/js/portal/crm-quick.js'); const { store } = await import('/js/portal/store.js'); stageDialog((await store.listProjects())[0], t); }, to);
  const dlg = page.locator('dialog[open]');
  await ask('closed');
  await dlg.locator('button[type="submit"]').click();
  await expect(dlg.locator('[name="lost_reason"]')).toBeFocused();
  await dlg.locator('[name="lost_reason"]').fill('Price');
  await dlg.locator('button[type="submit"]').click();
  await expect(dlg).toHaveCount(0);
  await expect.poll(() => get(page, 's.projects.filter((p) => p.stage === "closed" && s.internal[p.id].lost_reason === "Price").length')).toBe(1);
  await page.waitForTimeout(300);
  await ask('on_hold');
  await dlg.locator('[name="back_on"]').fill('2027-03-01');
  await dlg.locator('button[type="submit"]').click();
  await expect.poll(() => get(page, 's.tasks.filter((t) => t.due_on === "2027-03-01" && t.title.startsWith("Come back")).length')).toBe(1);
});

test('orders: the amounts are the supplier’s own, with the discount, delivery, VAT and pence', async ({ page }) => {
  await start(page, []);
  const lines = await page.evaluate(async () => { const { orderAmounts } = await import('/js/portal/costs.js'); const T = (s, v) => s.replace(/\{(\w+)\}/g, (_, k) => v[k]); return [
    { amount: 1200, vat_in_pct: 20, discount_pct: 10, delivery_gbp: 50.5, currency: 'GBP' }, { amount: 999.99, currency: 'GBP' }, { amount: 5000, vat_in_pct: 0, delivery_gbp: 200, currency: 'PLN', fx_to_gbp: 0.2 }].map((c) => orderAmounts(c, T).map((r) => r.join(' '))); });
  expect(lines[0]).toEqual(['As quoted, net £1,000.00', 'Less 10% -£100.00', 'Delivery £50.50', 'Net £950.50', 'VAT 20% £190.10', 'Gross £1,140.60']);
  expect(lines[1]).toEqual(['Net £999.99']);
  expect(lines[2]).toEqual(['Net 5,000.00 zł', 'Delivery, on top £200.00 net']);
});
