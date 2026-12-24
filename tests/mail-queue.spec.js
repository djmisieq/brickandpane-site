// "Waiting for us" (migration 0078): the queues of the Email view, in demo mode. The rules themselves are tested against
// Postgres in tests/db; here: what the team sees and what a click does.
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

test('mail queue: opens on who waits for us, the longest first, across mailboxes; the overdue ones are said', async ({ page }) => {
  await start(page, [
    { h: 1, who: 'new@example.com', subject: 'Fresh question' },
    { h: 24 * 9, who: 'old@example.com', subject: 'Old question', account: 'kate@brickandpane.co.uk' },
    { h: 24 * 10, who: 'done@example.com', subject: 'Answered' }, { h: 24 * 9, out: true, who: 'done@example.com', subject: 'Re: Answered', full_reply: true },
    { h: 24 * 70, who: 'jan@okna.example', subject: 'Order 7', out: true }, // from before the queue: it stays with the supplier
    { h: 3, who: 'news@shop.example', subject: 'Sale' },
  ], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: 'Okna', project_id: null }] });
  await expect(q(page, 'us')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.mx-row-subj')).toHaveText(['Old question', 'Fresh question']);
  await expect(q(page, 'us').locator('.mx-tn')).toHaveText('2');
  await expect(row(page, 'Old question').locator('.mx-wait')).toHaveClass(/is-late/);
  await expect(row(page, 'Fresh question').locator('.mx-wait')).toContainText('Answer by');
  await expect(page.locator('.mx-late-n')).toHaveText('1 overdue');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/queue-list-${page.viewportSize().width}.png` });
  await q(page, 'client').click(); await expect(page.locator('.mx-row-subj')).toHaveText(['Answered']);
  await q(page, 'supplier').click(); await expect(page.locator('.mx-row-subj')).toHaveText(['Order 7']);
  await expect(row(page, 'Order 7').locator('.mx-wait')).toHaveClass(/is-late/);
  await q(page, 'all').click(); await expect(row(page, 'Sale')).toBeVisible();
  // A search looks everywhere, whichever queue is open.
  await q(page, 'us').click();
  await page.locator('#mx-q').fill('order 7');
  await expect(page.locator('.mx-row-subj')).toHaveText(['Order 7']);
});

test('mail queue: an acknowledgement keeps the client in the queue; the tick or a file hands it over', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@example.com', subject: 'Sliding doors' }], { hash: '#/mail/q-0' });
  const send = async (text, tick) => {
    await page.locator('.mx-acts [data-mx-act="reply"]').click();
    await page.locator('#mx-c-text').press('Control+Home');
    await page.locator('#mx-c-text').pressSequentially(text);
    await page.locator('[data-mx-review]').click();
    const cb = page.locator('[data-mx-fullreply]');
    await expect(cb).not.toBeChecked();
    if (tick) await cb.check();
    await page.locator('[data-mx-send]').click();
    await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  };
  await send('Thank you, we will send the quotation.', false);
  await expect(page.locator('.toast').last()).toContainText('The client stays in “Waiting for us”.');
  await expect(page.locator('[data-mx-state]')).toContainText('An answer was promised');
  await back(page);
  await expect(row(page, 'Sliding doors')).toContainText('an answer was promised');
  await row(page, 'Sliding doors').click();
  await send('The opening is 3 m wide?', true);
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client');
  await expect(page.locator('[data-mx-handled]')).toHaveCount(0);
  await back(page);
  await expect(page.locator('.mx-none')).toHaveText('Nobody is waiting for us.');
});

test('mail queue: an answer sent from Zimbra can be called the full one; a template with a question ticks it', async ({ page }) => {
  await start(page, [{ h: 30, who: 'jo@example.com', subject: 'Doors' }, { h: 29, out: true, who: 'jo@example.com', subject: 'Re: Doors' }, { h: 2, who: 'eva@example.com', subject: 'Windows' }], { hash: '#/mail/q-0' });
  await page.locator('[data-mx-full]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client');
  await page.locator('[data-mx-log] summary').click();
  await expect(page.locator('[data-mx-log] li').first()).toContainText('Marked as the full answer · Tom Reid');
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mailSettings = { 'u-tom': { signature: '', templates: [{ name: 'Photos', text: 'Could you send us photos of the opening?' }] } }; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail/q-2');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await page.locator('[data-mx-tpl]').selectOption({ label: 'Photos' });
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('[data-mx-fullreply]')).toBeChecked();
});

test('mail queue: put off until a day, brought back by hand or by a new email; no reply needed and back', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@example.com', subject: 'Doors' }], { hash: '#/mail/q-0' });
  await page.locator('.mx-later > summary').click();
  await page.locator('[data-mx-later="3"]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Put off until');
  await back(page);
  await expect(page.locator('.mx-none')).toHaveText('Nobody is waiting for us.');
  await q(page, 'later').click();
  await row(page, 'Doors').click();
  await page.locator('[data-mx-wake]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  await page.locator('.mx-later > summary').click();
  await page.locator('[data-mx-later="1"]').click();
  await expect(page.locator('[data-mx-wake]')).toBeVisible();
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mail.push({ ...s.mail[0], id: 'q-9', message_id: '<q-9@demo>', subject: 'Re: Doors', sent_at: new Date().toISOString() }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail');
  await expect(row(page, 'Doors')).toBeVisible();
  await row(page, 'Doors').click();
  await page.locator('[data-mx-handled]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('No reply needed');
  await page.locator('[data-mx-handled]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
});

test('mail queue: mine, nobody’s and everyone’s; the project, its stage and who looks after it; Today agrees', async ({ page }) => {
  await start(page, [{ h: 3, who: 'x@example.com', subject: 'On my project' }, { h: 2, who: 'y@example.com', subject: 'On nobody’s' }]);
  const ref = await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); const p = s.projects.find((x) => !['completed', 'closed', 'on_hold'].includes(x.stage)); p.assignee_id = 'u-kate'; s.additionalProjectOwners = { [p.id]: 'u-tom' }; s.mail[0].project_id = p.id; localStorage.setItem(k, JSON.stringify(s)); return p.ref; }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail');
  await expect(row(page, 'On my project').locator('.mx-ptag')).toContainText(`${ref} · `);
  await expect(row(page, 'On my project').locator('.mx-who .avatar')).toHaveCount(2);
  await page.locator('[data-mx-who="mine"]').click();
  await expect(page.locator('.mx-row-subj')).toHaveText(['On my project']);
  await page.locator('[data-mx-who="free"]').click();
  await expect(page.locator('.mx-row-subj')).toHaveText(['On nobody’s']);
  await page.goto('/admin.html#/today');
  await expect(page.locator('.today-row', { hasText: 'On my project' })).toContainText(ref);
});

test('mail queue: Polish labels, no sideways scroll', async ({ page }) => {
  await start(page, [{ h: 24 * 9, who: 'jo@example.com', subject: 'Drzwi' }], { path: '/pl/admin.html' });
  await expect(q(page, 'us')).toContainText('Czeka na nas');
  await expect(row(page, 'Drzwi').locator('.mx-wait')).toContainText('Po terminie');
  const over = () => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(await over()).toBeLessThanOrEqual(0);
  await row(page, 'Drzwi').click();
  await expect(page.locator('[data-mx-handled]')).toHaveAttribute('aria-label', 'Nie wymaga odpowiedzi');
  await page.locator('.mx-later > summary').click();
  expect(await over()).toBeLessThanOrEqual(0);
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/queue-open-${page.viewportSize().width}.png` });
});

test('mail queue: a refresh while I am pressing a button does not swallow the click', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@example.com', subject: 'Doors' }], { hash: '#/mail/q-0' });
  const log = page.locator('[data-mx-log] summary');
  await log.scrollIntoViewIfNeeded();
  await page.waitForTimeout(600); // the redraws of opening the email are over
  const b = await log.boundingBox();
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await page.mouse.down();
  await page.evaluate((k) => dispatchEvent(new StorageEvent('storage', { key: k })), KEY); // a colleague changed something
  await page.waitForTimeout(500);
  await page.mouse.up();
  await expect(page.locator('[data-mx-log]')).toHaveAttribute('open', '');
  await expect(page.locator('[data-mx-log] li').first()).toBeVisible();
});

test('mail queue: a silent supplier comes back to us; the reminder goes to them, "no reply needed" closes it', async ({ page }) => {
  await start(page, [
    { h: 24 * 12, who: 'jan@okna.example', subject: 'Order 8', out: true },
    { h: 24 * 12, who: 'eva@okna.example', subject: 'Thank you', out: true },
    { h: 1, who: 'ola@okna.example', subject: 'Order 9', out: true },
  ], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: 'Okna', project_id: null }] });
  await expect(page.locator('.mx-row')).toHaveCount(2);
  await expect(row(page, 'Order 8')).toContainText('the supplier is silent');
  await expect(row(page, 'Order 8').locator('.mx-wait')).toHaveClass(/is-late/);
  await q(page, 'supplier').click();
  await expect(page.locator('.mx-row-subj')).toHaveText(['Order 9']);
  await expect(row(page, 'Order 9').locator('.mx-wait')).toContainText('Expected by');
  // Nothing to come back: closed while it still waits for the supplier.
  await row(page, 'Order 9').click();
  await page.locator('[data-mx-handled]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('No reply needed');
  await back(page);
  await expect(page.locator('.mx-none')).toHaveText('We are not waiting for any supplier.');
  await q(page, 'us').click();
  await row(page, 'Thank you').click();
  await page.locator('[data-mx-handled]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('No reply needed');
  await page.locator('[data-mx-handled]').click(); // a slip: back where it was
  await expect(page.locator('[data-mx-state]')).toContainText('has not replied by');
  await page.locator('[data-mx-handled]').click();
  await back(page);
  // The reminder is a reply to our own email, addressed to the supplier; the 3 days start again.
  await row(page, 'Order 8').click();
  await expect(page.locator('[data-mx-state]')).toContainText('The supplier has not replied by');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/silent-${page.viewportSize().width}.png` });
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('[data-mx-compose]')).toContainText('jan@okna.example');
  await page.locator('#mx-c-text').press('Control+Home');
  await page.locator('#mx-c-text').pressSequentially('Any news?');
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('[data-mx-fullreply]')).toHaveCount(0);
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the supplier');
});
