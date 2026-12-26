// Gaps closed after the audit of 24.12.2026 (migration 0085), in demo mode: the screen never says "nobody waits" when it
// could not look, an answer goes where it was asked for, a person with several projects is asked about, one Send is one email.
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
const reopen = async (page, hash = '#/mail') => { await page.goto('about:blank'); await page.goto(`/admin.html${hash}`); };
const sent = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mail.filter((m) => m.folder === 'CRM'), KEY);
const review = async (page, text = 'Thank you.') => { await page.locator('#mx-c-text').fill(text); await page.locator('[data-mx-review]').click(); };

for (const screen of ['mail', 'today']) {
  test(`queue failure: ${screen} warns when the portal queue is unavailable`, async ({ page }) => {
    await start(page);
    await page.route('**/js/portal/store.js', async (route) => {
      const response = await route.fetch();
      await route.fulfill({ response, body: await response.text() + '\nstore.portalWaiting = async () => { throw new Error("Portal offline"); };' });
    });
    await reopen(page, `#/${screen}`);
    await expect(page.locator('[role=alert]:not(.seg-count)').filter({ hasText: 'The portal queue could not be loaded.' }).first()).toBeVisible();
    await expect(page.locator('body')).not.toContainText('Nobody is waiting for us');
  });
}

test('queue failure: a failed refresh with zero saved emails does not report success', async ({ page }) => {
  await start(page);
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    store.syncMailNow = async () => ({ failed: 1, saved: 0 });
  });
  await page.locator('[data-mx-sync]').click();
  await expect(page.locator('.toast')).toContainText('Some mailboxes could not be refreshed.');
  await expect(page.locator('body')).not.toContainText('The mailboxes are up to date.');
});

test('mail gaps: emails that could not be loaded are never shown as "nobody is waiting"', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await put(page, 's.mailBroken = true');
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await reopen(page);
  await expect(page.locator('[data-mail-failed]')).toBeVisible();
  await expect(page.locator('.mx-none')).toHaveText('The emails could not be loaded.');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/failed-${page.viewportSize().width}.png` });
  await reopen(page, '#/today');
  await expect(page.locator('[data-mail-failed]')).toBeVisible();
  await expect(page.locator('.today')).not.toContainText('No email waiting for a reply.');
  await put(page, 's.mailBroken = false');
  await page.locator('[data-mail-retry]').click();
  await expect(page.locator('[data-mail-failed]')).toHaveCount(0);
  await expect(page.locator('.today-head')).toBeVisible();
});

test('mail gaps: a mailbox that has not been read for a quarter of an hour is said on Email and Today', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await expect(page.locator('[data-mail-down]')).toHaveCount(0);
  await put(page, "s.mailHealth = [{ address: 'contact@brickandpane.co.uk', last_ok_at: new Date(Date.now() - 40 * 60e3).toISOString(), failing: true }, { address: 'kate@brickandpane.co.uk', last_ok_at: new Date(Date.now() - 5 * 60e3).toISOString(), failing: true }]");
  await reopen(page);
  await expect(page.locator('[data-mail-down]')).toContainText('New emails are not coming in from: contact@brickandpane.co.uk.');
  await expect(row(page, 'Six windows')).toBeVisible();
  await reopen(page, '#/today');
  await expect(page.locator('[data-mail-down]')).toContainText('contact@brickandpane.co.uk');
});

test('mail gaps: the answer goes to the Reply-To address, and the check screen says so', async ({ page }) => {
  await start(page, [{ h: 3, who: 'no-reply@forms.example', subject: 'Tender 12', reply_to_addrs: ['buyer@council.example'] }]);
  await q(page, 'all').click();
  await row(page, 'Tender 12').click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('[data-rcpt="to"] .mx-rchip')).toHaveText(/buyer@council\.example/);
  await review(page);
  await expect(page.locator('.mx-warn')).toContainText('The answer goes to buyer@council.example: the sender, no-reply@forms.example, asked for answers there.');
  await page.locator('[data-mx-send]').click();
  await expect.poll(async () => (await sent(page))[0]?.to_addrs).toEqual(['buyer@council.example']);
});

const TWO = `const ps = s.projects.slice(0, 2); ps.forEach((p) => { p.stage = 'in_review'; p.archived_at = null; }); s.mailContacts = ps.map((p, i) => ({ id: 'c' + i, match: 'arch@studio.example', kind: 'client', project_id: p.id }));`;
test('mail gaps: a person with several projects: the list says so and nothing is filed until somebody chooses', async ({ page }) => {
  await start(page, [{ h: 3, who: 'arch@studio.example', subject: 'Quick question' }]);
  await put(page, TWO); await reopen(page);
  await expect(row(page, 'Quick question').locator('.mx-ptag')).toHaveText('Fits 2 projects');
  await row(page, 'Quick question').click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('[data-mx-askp] input:checked')).toHaveCount(0);
  await review(page);
  await expect(page.locator('[data-mx-askp]')).toHaveClass(/is-invalid/);
  await expect(page.locator('[data-mx-review-step]')).toHaveCount(0);
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/ask-${page.viewportSize().width}.png` });
  const second = page.locator('[data-mx-askp] label').nth(1), label = await second.innerText();
  await second.click();
  await expect(page.locator('#mx-c-text')).toHaveValue('Thank you.');
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('.mx-rv')).toContainText(label.trim());
  await page.locator('[data-mx-send]').click();
  await expect.poll(async () => (await sent(page))[0]?.project_id).toBe(await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).projects[1].id, KEY));
});

test('mail gaps: quotations on two projects: which one goes is asked, not guessed', async ({ page }) => {
  await start(page, [{ h: 3, who: 'arch@studio.example', subject: 'The price, please' }]);
  await put(page, `${TWO} s.documents = s.documents.filter((d) => d.kind !== 'quote'); ps.forEach((p, i) => s.documents.push({ id: 'dq' + i, project_id: p.id, kind: 'quote', title: 'Quotation ' + (i + 1), amount: 1000 * (i + 1), approval: 'pending', superseded_at: null, visible_to_client: true, storage_path: p.id + '/q.pdf', size_bytes: 1000, created_at: new Date().toISOString() }));`);
  await reopen(page);
  await row(page, 'The price, please').click();
  await page.locator('.mx-more > summary').click();
  await page.locator('[data-mx-offer-reply]').click();
  await expect(page.locator('[data-mx-offer-pick] button')).toHaveCount(2);
  await page.locator('[data-mx-offer-pick] button', { hasText: 'Quotation 2' }).click();
  await expect(page.locator('[data-pick="doc:dq1"]')).toBeChecked();
  await expect(page.locator('[data-mx-askp]')).toHaveCount(0);
});

test('mail gaps: the mail server did not confirm: said on the screen, and nothing goes twice by itself', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await row(page, 'Six windows').click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await review(page);
  await put(page, 's.mailUnclear = true');
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-held-note]')).toContainText('may already have gone');
  await expect(page.locator('[data-mx-send]')).toHaveText('Send again');
  expect(await sent(page)).toHaveLength(0);
  await page.locator('[data-mx-send]').click();
  await expect.poll(async () => (await sent(page)).length).toBe(1);
});

test('mail gaps: a very long history is cut under an answer, so it can be sent', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Long story', body_text: Array.from({ length: 1500 }, (_, i) => `Line ${i} of a very long conversation about windows.`).join('\n') }]);
  await row(page, 'Long story').click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('#mx-c-text')).toHaveValue(''); await page.locator('[data-mw-quote]').click(); // the history is folded under the answer
  const v = await page.locator('#mx-c-text').inputValue();
  expect(v.length).toBeLessThan(25000);
  expect(v).toContain('[… earlier text left out]');
});

test('sync monitor: fresh login does not hide a download backlog or stale monitor', async ({ page }) => {
  await start(page);
  await put(page, "s.mailHealth = [{address:'box@example.test',checked_at:new Date().toISOString(),last_ok_at:new Date().toISOString(),pending:2,mode:'known'}]");
  await reopen(page);
  await expect(page.locator('[data-mail-down]')).toContainText('Pending downloads: 2');
  await expect(page.locator('[data-mail-down]')).toContainText('Monitor overdue');
  await page.locator('[data-sync-details] summary').click();
  await expect(page.locator('[data-sync-details] li')).toContainText('Known contacts');
});
