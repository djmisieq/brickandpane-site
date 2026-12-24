// The owner's decisions about the portal (24.12.2026, migration 0092), in demo mode: the client approves nothing and sees
// no dates, no email goes by itself, Email comes first in the menu, and Zimbra's Junk folder shows under Spam.
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const DATE = /\b\d{1,2} (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec|sty|lut|mar|kwi|maj|cze|lip|sie|wrz|paź|lis|gru)\b|\b\d+ (min|h|d|days?) ago\b/i;
const idOf = (page, re) => page.evaluate(([k, r]) => JSON.parse(localStorage.getItem(k)).projects.find((x) => new RegExp(r).test(x.name)).id, [KEY, re]);
const staffIn = async (page, hash = '#/today', path = '/admin.html') => {
  await page.goto(`${path}#/today`); await page.locator('[data-demo-login="staff"]').click(); await expect(page.locator('.side-nav')).toBeVisible();
  if (hash !== '#/today') { await page.goto('about:blank'); await page.goto(`${path}${hash}`); await expect(page.locator('.side-nav')).toBeVisible(); }
};
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

for (const [who, name] of [['client', 'Hartley Road'], ['homeowner', 'Kitchen extension doors']]) {
  test(`portal: no dates and nothing to approve for the ${who}`, async ({ page }) => {
    await page.goto('/portal.html'); await page.locator(`[data-demo-login="${who}"]`).click();
    await expect(page.locator('.pcard').first()).toBeVisible();
    for (const text of await page.locator('.pcard').allInnerTexts()) expect(text).not.toMatch(DATE);
    await page.locator('.pcard', { hasText: name }).click();
    for (const part of ['.now-card', '.pipeline']) { await expect(page.locator(part)).toBeVisible(); expect(await page.locator(part).innerText()).not.toMatch(DATE); }
    for (const tab of ['documents', 'changes', 'timeline']) {
      await page.locator(`[data-tab="${tab}"]`).click(); const panel = page.locator(`#panel-${tab}`); await expect(panel).toBeVisible();
      expect(await panel.innerText()).not.toMatch(DATE);
      await expect(panel.locator('.approve-form, [data-record]')).toHaveCount(0);
    }
    if (process.env.MAIL_SHOTS) { await page.locator('[data-tab="documents"]').click(); await page.screenshot({ path: `${process.env.MAIL_SHOTS}/portal-${who}-${page.viewportSize().width}.png`, fullPage: true }); }
    await page.goto('/portal.html#/settings'); await expect(page.locator('#s-name')).toBeVisible(); await expect(page.locator('[name="notify_email"]')).toHaveCount(0);
  });
}

test('decision: the window asks who, how and on what day, and the team reads it on the document', async ({ page }) => {
  await staffIn(page); const id = await idOf(page, 'Hartley');
  await page.goto(`/admin.html#/p/${id}?tab=documents`);
  await page.locator('.doc', { hasText: 'Awaiting client' }).locator('[data-record]').click();
  const f = page.locator('[data-record-form]'); await expect(f).toBeVisible();
  await f.locator('[name="who"]').fill(''); await f.locator('[type="submit"]').click(); await expect(f.locator('[name="who"]')).toBeFocused();
  await f.locator('[name="who"]').fill('Jo Smith'); await f.locator('[name="how"]').selectOption('contract'); await f.locator('[name="decision"]').selectOption('refused');
  await f.locator('[type="submit"]').click(); await expect(f.locator('[name="note"]')).toBeFocused();
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/decision-${page.viewportSize().width}.png` });
  await f.locator('[name="decision"]').selectOption('approved'); await f.locator('[name="on"]').fill('2026-06-01'); await f.locator('[type="submit"]').click();
  await expect(f).toHaveCount(0);
  await expect(page.locator('#panel-documents')).toContainText('Jo Smith · Signed contract');
  await expect(page.locator('#panel-documents')).toContainText('recorded by');
});

test('emails to clients: the CRM prepares one, a person sends it or says none is needed; Today lists it', async ({ page }) => {
  await staffIn(page); const id = await idOf(page, 'Hartley');
  await page.evaluate(([k, pid]) => { const s = JSON.parse(localStorage.getItem(k)); s.notifications = [{ id: 'n1', user_id: 'u-anna', project_id: pid, type: 'document', title: 'New document: Rev B', body: '', created_at: new Date(Date.now() - 6e4).toISOString(), read_at: null }]; s.mail = []; localStorage.setItem(k, JSON.stringify(s)); }, [KEY, id]);
  await page.reload(); await expect(page.locator('#t-tell')).toContainText('New document: Rev B');
  await page.goto(`/admin.html#/p/${id}`);
  const box = page.locator('[data-untold]'); await expect(box).toContainText('New document: Rev B');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/untold-${page.viewportSize().width}.png` });
  await box.locator('[data-untold-write]').click();
  const mail = page.locator('.mx-compose'); await expect(mail).toBeVisible();
  await expect(mail).toContainText('anna@example-studio.co.uk');
  const text = await mail.locator('textarea').first().inputValue();
  expect(text).toContain('Hello Anna,'); expect(text).toContain('A new document: Rev B.'); expect(text).toContain(`portal.html#/p/${id}`); expect(text).not.toMatch(DATE);
  await page.reload(); await box.locator('[data-untold-skip]').click();
  await expect(box).toHaveCount(0);
});

test('menu: Email first, five at the top, no Inbox; notifications stay under the bell', async ({ page }) => {
  await staffIn(page);
  await expect(page.locator('.side-list > li.is-main .side-t')).toHaveText(['Email', 'Today', 'Projects', 'Calendar', 'My work']);
  await expect(page.locator('.side-list a[href="#/inbox"]')).toHaveCount(0);
  const rest = page.locator('.side-list a[href="#/quotes"]'), more = page.locator('.side-nav [data-more]');
  await expect(rest).toBeHidden(); await more.click(); await expect(rest).toBeVisible();
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/menu-${page.viewportSize().width}.png` });
  if (page.viewportSize().width >= 768) { await page.reload(); await expect(rest).toBeVisible(); } // a computer keeps it as left
  await more.click(); await expect(rest).toBeHidden();
  await page.locator('.usermenu summary').click(); await page.locator('.usermenu a[href="#/inbox"]').click();
  await expect(page).toHaveURL(/#\/inbox/);
});

test('mail Junk: shows under Spam, is not waiting for us, and one click brings it back', async ({ page }) => {
  await staffIn(page);
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(); s.mailQueueFrom = at(24 * 60); s.mailContacts = [];
    const one = (id, who, subject, h, more = {}) => ({ id, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: who, from_name: who.split('@')[0], to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], subject, sent_at: at(h), body_text: 'Hello', attachments: [], message_id: `<${id}@x>`, ...more });
    const junk = (h) => ({ folder: 'Junk', dismissed: true, spam_at: at(h) });
    s.mail = [one('j1', 'new@client.example', 'Quote please', 3, junk(3)), one('a1', 'sam@home.example', 'Bay window', 9), one('a2', 'sam@home.example', 'Re: Bay window', 2, { ...junk(2), in_reply_to: '<a1@x>' })];
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await expect(page.locator('[data-mx]')).toBeVisible();
  const row = (t) => page.locator('.mx-row', { hasText: t });
  await expect(row('Quote please')).toHaveCount(0); await expect(row('Bay window')).toHaveCount(1);
  await page.locator('[data-mx-queue="spam"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(2); // a client's reply hidden in Junk is here too, though its conversation is a normal one
  await row('Quote please').click(); await expect(page.locator('[data-mx-state]')).toContainText('from new@client.example in the Junk folder');
  await page.locator('[data-mx-not-spam]').click();
  if (await page.locator('[data-mx-back]').isVisible()) await page.locator('[data-mx-back]').click();
  await page.locator('[data-mx-queue="us"]').click(); await expect(row('Quote please')).toHaveCount(1);
});

test('the sign-in screen promises only what the portal does: nothing approved online, no automatic emails, no scrollbar', async ({ page }) => {
  for (const url of ['/login.html', '/pl/login.html']) {
    await page.goto(url);
    const list = page.locator('#auth .checklist');
    await expect(list.locator('li')).toHaveCount(6);
    await expect(list).not.toContainText(/approve|accept|get an email|akceptuj|zatwierd|dostajesz e-mail/i);
    const tabs = page.locator('.auth-card .tabs');
    expect(await tabs.evaluate((el) => getComputedStyle(el).overflowY)).toBe('hidden'); // was auto: 1px of overflow drew a scrollbar
    expect(await tabs.evaluate((el) => el.offsetWidth - el.clientWidth)).toBe(0);
  }
});
