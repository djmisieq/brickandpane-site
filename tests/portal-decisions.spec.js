// The owner's decisions about the portal (24.12.2026, migration 0092), in demo mode: the client approves nothing and sees
// no dates, no email goes by itself, Email comes first in the menu, and Zimbra's Junk folder shows under Spam.
import { readdirSync, readFileSync } from 'node:fs';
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
    await expect(page.locator('.pipeline .ps')).toHaveCount(8);
    for (const tab of ['documents', 'changes', 'timeline']) {
      await page.locator(`[data-tab="${tab}"]`).click(); const panel = page.locator(`#panel-${tab}`); await expect(panel).toBeVisible();
      expect(await panel.innerText()).not.toMatch(DATE);
      await expect(panel.locator('.approve-form, [data-record]')).toHaveCount(0);
    }
    if (process.env.MAIL_SHOTS) { await page.locator('[data-tab="documents"]').click(); await page.screenshot({ path: `${process.env.MAIL_SHOTS}/portal-${who}-${page.viewportSize().width}.png`, fullPage: true }); }
    await page.goto('/portal.html#/settings'); await expect(page.locator('#s-name')).toBeVisible(); await expect(page.locator('[name="notify_email"]')).toHaveCount(0);
  });
}

test('portal: closing a project keeps its visited stages without marking handover complete', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard', { hasText: 'Hartley Road' })).toBeVisible();
  const id = await page.evaluate((key) => {
    const data = JSON.parse(localStorage.getItem(key));
    const project = data.projects.find((p) => p.name.includes('Hartley Road'));
    project.stage = 'closed';
    localStorage.setItem(key, JSON.stringify(data));
    return project.id;
  }, KEY);
  await page.goto('about:blank');
  await page.goto(`/portal.html#/p/${id}`);
  const steps = page.locator('.pipeline .ps');
  await expect(steps).toHaveCount(8);
  await expect(page.locator('.pipeline-side')).toContainText('Closed');
  await expect(page.locator('.pipeline [aria-current="step"]')).toHaveCount(0);
  await expect(steps.last()).not.toHaveClass(/ps-done/);
});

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

test('the compact CRM menu closes on navigation from outside the menu', async ({ page }) => {
  test.skip(page.viewportSize().width >= 1100, 'desktop keeps the expanded sidebar');
  await staffIn(page);
  const more = page.locator('.side-nav [data-more]');
  await more.click();
  await expect(more).toHaveAttribute('aria-expanded', 'true');
  await page.evaluate(() => { location.hash = '#/calendar'; });
  await expect(page.locator('.side-nav [aria-current="page"]')).toHaveAttribute('href', '#/calendar');
  await expect(more).toHaveAttribute('aria-expanded', 'false');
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

// ---------- the review of the live CRM (25.12.2026) ----------
// A project with nothing in Documents, at the stage where the client's answer is awaited, as in the live CRM.
const awaiting = async (page, name, stage) => {
  const id = await idOf(page, name);
  await page.evaluate(([k, pid, to]) => {
    const s = JSON.parse(localStorage.getItem(k)), x = s.projects.find((y) => y.id === pid);
    s.documents = s.documents.filter((d) => d.project_id !== pid); s.approvals = []; x.stage = to; x.stage_changed_at = new Date(Date.now() - 6e4).toISOString();
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, id, stage]);
  await page.goto('about:blank'); await page.goto(`/admin.html#/p/${id}`); await expect(page.locator('.now-card')).toBeVisible();
  return id;
};
const stageOf = (page, id) => page.evaluate(([k, pid]) => JSON.parse(localStorage.getItem(k)).projects.find((x) => x.id === pid).stage, [KEY, id]);
const answer = async (page, { decision = 'approved', how = 'phone', note = '' } = {}) => {
  await page.locator('.now-card [data-record]').click(); const f = page.locator('[data-record-form]'); await expect(f).toBeVisible();
  await expect(f).toContainText('Only the team sees this note.');
  await f.locator('[name="who"]').fill('Jo Smith'); await f.locator('[name="how"]').selectOption(how); await f.locator('[name="decision"]').selectOption(decision); await f.locator('[name="note"]').fill(note);
  await f.locator('[type="submit"]').click(); await expect(f).toHaveCount(0);
};

test('decision without a document: the answer to an emailed quotation is recorded on the project, for the team only', async ({ page }) => {
  await staffIn(page); const id = await awaiting(page, 'Garden room', 'quote_issued');
  await expect(page.locator('.now-card')).toContainText('record it here');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/answer-${page.viewportSize().width}.png` });
  await answer(page, { how: 'email', note: 'Agreed to the price without the canopy' });
  await expect.poll(() => stageOf(page, id)).toBe('accepted');
  await expect(page.locator('.now-card [data-record]')).toHaveCount(0);
  await expect(page.locator('#app')).toContainText('Confirm the order with the client');
  await page.locator('[data-tab="activity"]').click();
  await expect(page.locator('#app')).toContainText('The client accepted the quotation: Jo Smith · By email');
  // The client's view: that it is accepted, never who said so or the team's note.
  await page.goto(`/portal.html#/p/${id}`); await expect(page.locator('.now-card')).toBeVisible();
  for (const tab of ['overview', 'timeline', 'messages']) { await page.locator(`[data-tab="${tab}"]`).click(); await expect(page.locator('#app')).not.toContainText(/Jo Smith|canopy/); }
});

test('decision without a document: a refusal goes back to us, drawings stay at their stage, and a document in Documents comes first', async ({ page }) => {
  await staffIn(page); const id = await awaiting(page, 'Garden room', 'quote_issued');
  await answer(page, { decision: 'refused', note: 'Wants a slimmer frame' });
  await expect.poll(() => stageOf(page, id)).toBe('in_review');
  await awaiting(page, 'Garden room', 'drawings');
  await answer(page, { decision: 'refused', note: 'Wider cill' });
  await expect(page.locator('[data-answer]')).toContainText('The client asked for changes to the shop drawings: Jo Smith · By phone');
  await answer(page); // the corrected drawings are approved: nothing more to record
  await expect(page.locator('[data-answer]')).toContainText('The client approved the shop drawings: Jo Smith');
  await expect(page.locator('.now-card [data-record]')).toHaveCount(0); expect(await stageOf(page, id)).toBe('drawings');
  // With a quotation waiting in Documents, the card sends the team there.
  const h = await idOf(page, 'Hartley'); await page.goto(`/admin.html#/p/${h}`);
  await expect(page.locator('[data-answer-in-docs]')).toBeVisible(); await expect(page.locator('.now-card [data-record]')).toHaveCount(0);
});

// The store answers late for one screen, as a slow network does; another screen is opened meanwhile.
const slowOnce = (page, name, ms) => page.evaluate(async ([fn, wait]) => {
  const { store } = await import('/js/portal/store.js'); const was = store[fn];
  store[fn] = async function (...a) { store[fn] = was; const v = await was.apply(this, a); await new Promise((r) => { setTimeout(r, wait); }); window.lateDone = true; return v; };
}, [name, ms]);

test('a slow screen never covers the one opened after it, in the CRM', async ({ page }) => {
  await staffIn(page); const id = await idOf(page, 'Hartley');
  await slowOnce(page, 'getProject', 1200);
  await page.evaluate((pid) => { location.hash = `#/p/${pid}`; }, id); await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = '#/companies'; });
  await expect(page.locator('h1')).toHaveText('Companies');
  await page.waitForFunction(() => window.lateDone); await page.waitForTimeout(400);
  await expect(page.locator('h1')).toHaveCount(1); await expect(page.locator('h1')).toHaveText('Companies');
  await expect(page.locator('#app')).toHaveCount(1); await expect(page.locator('.now-card')).toHaveCount(0);
});

test('a slow screen never covers the one opened after it, in the portal', async ({ page }) => {
  await page.goto('/portal.html'); await page.locator('[data-demo-login="client"]').click(); await expect(page.locator('.pcard').first()).toBeVisible();
  const id = await idOf(page, 'Hartley');
  await slowOnce(page, 'getProject', 1200);
  await page.evaluate((pid) => { location.hash = `#/p/${pid}`; }, id); await page.waitForTimeout(150);
  await page.evaluate(() => { location.hash = '#/settings'; });
  await expect(page.locator('#s-name')).toBeVisible();
  await page.waitForFunction(() => window.lateDone); await page.waitForTimeout(400);
  await expect(page.locator('#s-name')).toBeVisible(); await expect(page.locator('.now-card')).toHaveCount(0); await expect(page.locator('#app')).toHaveCount(1);
});

test('the client view opened by the team shows what the client sees: no dates', async ({ page }) => {
  await staffIn(page); const id = await idOf(page, 'Hartley');
  await page.goto(`/portal.html#/p/${id}`);
  for (const part of ['.now-card', '.pipeline']) { await expect(page.locator(part)).toBeVisible(); expect(await page.locator(part).innerText()).not.toMatch(DATE); }
});

test('HubSpot is gone: no code of the CRM uses it, and what the import wrote is shown nowhere and kept in the row', async ({ page }) => {
  for (const f of readdirSync('js/portal')) if (f !== 'core.js') expect(readFileSync(`js/portal/${f}`, 'utf8'), f).not.toMatch(/hubspot/i);
  expect(readdirSync('supabase/functions').join()).not.toMatch(/hubspot/i);
  await staffIn(page); const id = await idOf(page, 'Garden room');
  await page.evaluate(([k, pid]) => { const s = JSON.parse(localStorage.getItem(k)); s.projects.find((x) => x.id === pid).brief = 'From HubSpot deal 123456 (import 25.11.2026).'; s.events.push({ id: 'e-imp', project_id: pid, from_stage: 'submitted', to_stage: 'quote_issued', note: 'Quote sent (from HubSpot).', visible_to_client: true, actor_id: null, created_at: new Date().toISOString() }); s.companies = [{ id: 'co-imp', name: 'Old Import Ltd', kind: 'client', website: '', email: '', phone: '', address: '', notes: 'From HubSpot company 987 (import 25.11.2026).', created_at: new Date().toISOString(), updated_at: new Date().toISOString() }]; localStorage.setItem(k, JSON.stringify(s)); }, [KEY, id]);
  for (const path of ['/portal.html', '/admin.html']) {
    await page.goto('about:blank'); await page.goto(`${path}#/p/${id}?tab=overview`); await expect(page.locator('.now-card')).toBeVisible();
    await expect(page.locator('#app')).not.toContainText('HubSpot');
    await page.locator(`[data-tab="${path === '/admin.html' ? 'activity' : 'timeline'}"]`).click(); await expect(page.locator('#app')).not.toContainText('HubSpot');
  }
  const first = () => page.evaluate((k) => { const x = JSON.parse(localStorage.getItem(k)).companies[0]; return { id: x.id, notes: x.notes }; }, KEY);
  await page.goto(`/admin.html#/company/${(await first()).id}`);
  const notes = page.locator('#co-notes'); await expect(notes).toHaveValue('');
  if (!(await notes.isVisible())) await page.locator('details', { has: notes }).first().locator('summary').first().click();
  await notes.fill('Pays on time'); await notes.locator('xpath=ancestor::form').locator('[type="submit"]').click();
  await expect.poll(async () => (await first()).notes).toBe('From HubSpot company 987 (import 25.11.2026).\nPays on time');
});
