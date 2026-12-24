// Two people on one email (migration 0084), in demo mode: another tab of the same browser is the colleague.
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

// Kate, in another tab: opens or closes a reply, or sends one.
const kate = async (page, fn, arg) => {
  const other = await page.context().newPage(); await other.goto('/robots.txt');
  await other.evaluate(([k, body, a]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'a', body)(s, a); localStorage.setItem(k, JSON.stringify(s)); }, [KEY, fn, arg]);
  await other.close();
};
const WRITES = "const m = s.mail.find((x) => x.subject === a); (s.mailReplying ||= []).push({ thread_key: m.id, user_id: 'u-kate', at: new Date().toISOString() });";
const STOPS = "s.mailReplying = s.mailReplying.filter((r) => r.user_id !== 'u-kate');";
const ANSWERS = "const m = s.mail.find((x) => x.subject === a); s.mail.unshift({ ...m, id: 'kate-1', account: 'contact@brickandpane.co.uk', folder: 'CRM', direction: 'out', from_addr: 'contact@brickandpane.co.uk', from_name: 'Kate Nowak', to_addrs: [m.from_addr], cc_addrs: [], subject: 'Re: ' + a, sent_at: new Date().toISOString(), message_id: '<kate-1@x>', in_reply_to: m.message_id, attachments: [] });";
const sentBack = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mail.filter((m) => m.folder === 'CRM' && m.id !== 'kate-1').length, KEY);

test('mail lock: a colleague’s open reply shows within two seconds, on the list, the conversation and in my reply', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }, { h: 4, who: 'jo@example.com', subject: 'Sliding doors' }]);
  await kate(page, WRITES, 'Six windows');
  await expect(row(page, 'Six windows').locator('.mx-pill.is-wait', { hasText: 'Kate is writing' })).toBeVisible({ timeout: 2000 });
  await row(page, 'Six windows').click();
  await expect(page.locator('[data-mx-replying]')).toContainText('Kate Nowak is writing a reply', { timeout: 2000 });
  await kate(page, STOPS);
  await expect(page.locator('[data-mx-replying]')).toBeHidden({ timeout: 2000 });
  // I start mine; she opens hers after me: said at the top of my reply while it lasts, my text stays.
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await page.locator('#mx-c-text').fill('Thank you, Ola.');
  await expect(page.locator('[data-mx-pens]')).toHaveCount(0);
  await kate(page, WRITES, 'Six windows');
  await expect(page.locator('[data-mx-pens]')).toContainText('Kate Nowak is writing a reply', { timeout: 2000 });
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/lock-${page.viewportSize().width}.png` });
  await expect(page.locator('#mx-c-text')).toHaveValue('Thank you, Ola.');
  await kate(page, STOPS);
  await expect(page.locator('[data-mx-pens]')).toHaveCount(0, { timeout: 2000 });
});

test('mail lock: an answer that went out meanwhile stops the first Send; the second sends anyway', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await row(page, 'Six windows').click();
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await page.locator('#mx-c-text').fill('Thank you, Ola.');
  await page.locator('[data-mx-review]').click();
  await kate(page, ANSWERS, 'Six windows'); await kate(page, WRITES, 'Six windows');
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-held-note]')).toContainText('Kate Nowak has already answered this email');
  await expect(page.locator('[data-mx-held-note]')).toContainText('Nothing of yours has gone yet');
  await expect(page.locator('[data-mx-held-note]')).toContainText('Kate Nowak is writing a reply');
  expect(await sentBack(page)).toBe(0);
  await expect(page.locator('[data-mx-send]')).toHaveText('Send anyway');
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  expect(await sentBack(page)).toBe(1);
});

test('mail lock: nobody else, no question; a check that fails is said', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await row(page, 'Six windows').click();
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); window.real = store.listMailReplying; store.listMailReplying = async () => { throw new Error('down'); }; });
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('[data-mx-pens]')).toContainText('We can’t check whether a colleague is answering');
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); store.listMailReplying = window.real; });
  await page.locator('#mx-c-text').fill('Thank you, Ola.');
  await page.locator('[data-mx-review]').click();
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  expect(await sentBack(page)).toBe(1);
});
