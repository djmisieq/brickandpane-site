// The price rule (migration 0083), in demo mode: only an email with a quotation moves a project to "Quote issued".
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

// One project before the quotation, with three documents: the quotation in force, one replaced, one without an amount.
const project = (page, docs) => page.evaluate(([k, list]) => {
  const s = JSON.parse(localStorage.getItem(k)), p = s.projects[0], t = new Date().toISOString();
  p.stage = 'in_review'; s.documents = s.documents.filter((d) => d.project_id !== p.id);
  list.forEach((d, i) => s.documents.push({ id: `doc-${i}`, project_id: p.id, kind: 'quote', version: '', size_bytes: 1200, visible_to_client: true, approval: 'pending', uploaded_by: 'u-staff', created_at: t, ...d }));
  s.mail.forEach((m) => { m.project_id = p.id; });
  localStorage.setItem(k, JSON.stringify(s)); return { id: p.id, name: p.name };
}, [KEY, docs]);
const stage = (page, id) => page.evaluate(([k, pid]) => JSON.parse(localStorage.getItem(k)).projects.find((x) => x.id === pid).stage, [KEY, id]);

test('mail offer: reply with the quotation attaches the one in force and moves the project when it goes', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  const p = await project(page, [{ title: 'Quotation Q-9', version: 'rev 01', amount: 1000 }, { title: 'Quotation Q-9', amount: 900, superseded_at: '2026-01-01T00:00:00Z' }, { title: 'Sizes', amount: null }]);
  await page.reload();
  await row(page, 'Six windows').click();
  await page.locator('.mx-more > summary').click(); await page.locator('[data-mx-offer-reply]').click();
  const c = page.locator('[data-mx-compose]');
  await expect(c.locator('#mx-c-subj')).toHaveValue('Re: Six windows');
  await expect(c.locator('#mx-c-text')).toHaveValue(/^Hello,\n\nPlease find attached our quotation: Quotation Q-9 \(rev 01\)/);
  await expect(c.locator('[data-pick="doc:doc-0"]')).toBeChecked();
  await expect(c.locator('[data-pick="doc:doc-1"]')).not.toBeChecked();
  await c.locator('[data-mx-review]').click();
  await expect(c.locator('.mx-rv')).toContainText('£1,000 net');
  await expect(c.locator('[data-mx-offer]')).toContainText('the project moves to “Quote issued”');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/offer-${page.viewportSize().width}.png` });
  expect(await stage(page, p.id)).toBe('in_review');
  await c.locator('[data-mx-send]').click();
  await expect(c).toHaveCount(0);
  expect(await stage(page, p.id)).toBe('quote_issued');
});

test('mail offer: a replaced revision or a PDF without an amount says so and leaves the stage', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  const p = await project(page, [{ title: 'Old quotation', amount: 900, superseded_at: '2026-01-01T00:00:00Z' }, { title: 'Sizes and questions', amount: null }]);
  await page.reload();
  await row(page, 'Six windows').click();
  await page.locator('.mx-more > summary').click(); await page.locator('[data-mx-offer-reply]').click();
  await expect(page.locator('.toast').last()).toContainText('no current quotation with an amount');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  const c = page.locator('[data-mx-compose]');
  await c.locator('#mx-c-text').fill('Our questions are attached.');
  await c.locator('[data-mw-files]').click(); await c.locator('[data-pick="doc:doc-0"]').check(); await c.locator('[data-pick="doc:doc-1"]').check();
  await c.locator('[data-mx-review]').click();
  await expect(c.locator('.mx-warn')).toContainText('“Old quotation” was replaced or withdrawn');
  await expect(c.locator('.mx-warn')).toContainText('“Sizes and questions” has no amount');
  await expect(c.locator('[data-mx-offer]')).toHaveCount(0);
  await c.locator('[data-mx-send]').click();
  await expect(c).toHaveCount(0);
  expect(await stage(page, p.id)).toBe('in_review');
});
