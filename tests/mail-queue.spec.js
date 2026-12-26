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
// What is checked here is the finished conversation itself, so it stays open ("Stay on it from now on"); going on to the
// next one, which is how it starts, has its own tests in mail-side.spec.js.
// On a phone the rarer actions stand behind "More" in the bar at the bottom (round 4).
const more = async (page) => { if (page.viewportSize().width < 768) await page.locator('.mx-acts .mx-more > summary').click(); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('bp-mail-after', 'stay'); }); });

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
  await expect(row(page, 'Old question').locator('.mx-wait')).toContainText('Overdue');
  await expect(page.locator('.mx-list .mx-wait.is-late')).toHaveCount(1); // the overdue one, and only that one
  await expect(q(page, 'us').locator('.mx-tn')).toHaveClass(/is-hot/);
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
  await page.locator('[data-mc="state"] > summary').click(); await page.locator('[data-mx-full]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client');
  await page.locator('[data-mc="state"] > summary').click();
  await page.locator('[data-mx-log] summary').click();
  await expect(page.locator('[data-mx-log] li').first()).toContainText('Marked as the full answer · Tom Reid');
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mailSettings = { 'u-tom': { signature: '', templates: [{ name: 'Photos', text: 'Could you send us photos of the opening?' }] } }; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail/q-2');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await page.locator('[data-mw-insert] > summary').click(); await page.locator('[data-mx-tpl]').selectOption({ label: 'Photos' });
  await page.locator('[data-mx-review]').click();
  await expect(page.locator('[data-mx-fullreply]')).toBeChecked();
});

test('mail queue: put off until a day, brought back by hand or by a new email; no reply needed and back', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@example.com', subject: 'Doors' }], { hash: '#/mail/q-0' });
  await page.locator('[data-mc="state"] > summary').click();
  await page.locator('[data-mx-later="3"]').click();
  await expect(page.locator('[data-mx-state] > summary')).toContainText('Put off until');
  await back(page);
  await expect(page.locator('.mx-none')).toHaveText('Nobody is waiting for us.');
  await q(page, 'later').click();
  await row(page, 'Doors').click();
  await page.locator('[data-mx-wake]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  await page.locator('[data-mc="state"] > summary').click();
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
  await expect(row(page, 'On my project').locator('.mx-who .avatar')).toHaveCount(1); // Kate
  await expect(row(page, 'On my project').locator('.mx-who .mx-me')).toHaveText('me'); // and me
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
  await expect(page.locator('[data-mx-handled]')).toHaveAttribute('aria-label', /Nie wymaga odpowiedzi$/);
  await page.locator('[data-mc="state"] > summary').click();
  expect(await over()).toBeLessThanOrEqual(0);
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/queue-open-${page.viewportSize().width}.png` });
});

test('mail queue: a refresh while I am pressing a button does not swallow the click', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@example.com', subject: 'Doors' }], { hash: '#/mail/q-0' });
  const log = page.locator('[data-mx-log] summary');
  await page.locator('[data-mc="state"] > summary').click(); await log.scrollIntoViewIfNeeded();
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

test('mail spam: one click moves the sender’s emails out of the queue; undo, "Not spam" and the settings bring them back', async ({ page }) => {
  await start(page, [
    { h: 30, who: 'ann@ads.example', subject: 'Batteries' }, { h: 5, who: 'ann@ads.example', subject: 'More batteries' },
    { h: 4, who: 'jo@example.com', subject: 'Sliding doors' },
  ]);
  const settle = (n) => expect(page.locator('.mx-row')).toHaveCount(n);
  const mark = async (subject) => { await page.locator('.mx-row').filter({ has: page.getByText(subject, { exact: true }) }).click(); await more(page); await page.locator('[data-mx-spam]').click(); };
  await settle(3);
  await mark('Batteries');
  await expect(page.locator('.toast')).toContainText('Moved to Spam, with every other email from ann@ads.example');
  await settle(1);
  await expect(row(page, 'Sliding doors')).toBeVisible();
  await page.locator('.toast-btn', { hasText: 'Undo' }).click();
  await settle(3);
  await mark('More batteries');
  await settle(1);
  // "All" leaves Spam out, a search finds it.
  await q(page, 'all').click(); await expect(row(page, 'batteries')).toHaveCount(0);
  await page.locator('#mx-q').fill('batteries'); await settle(2);
  await expect(row(page, 'More batteries').locator('.mx-pill')).toHaveText('Spam');
  await q(page, 'spam').click(); await settle(2);
  await expect(page.locator('.mx-spam-hint')).toContainText('30 days');
  await expect(q(page, 'spam').locator('.mx-tn')).toHaveText('2');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/spam-list-${page.viewportSize().width}.png` });
  await row(page, 'More batteries').click();
  await expect(page.locator('[data-mx-state]')).toContainText('every email from ann@ads.example goes here');
  await expect(page.locator('[data-mx-pin], [data-mx-spam]')).toHaveCount(0);
  await page.locator('[data-mx-log] summary').click();
  await expect(page.locator('[data-mx-log] li').first()).toContainText('Moved to Spam');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/spam-open-${page.viewportSize().width}.png` });
  await page.locator('[data-mx-not-spam]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  await back(page);
  await expect(page.locator('.mx-none')).toHaveText('No spam from the last 30 days.');
  await q(page, 'us').click(); await settle(3);
  // The same from the settings.
  await mark('Batteries'); await settle(1);
  await page.locator('[data-mx-settings]').click();
  await expect(page.locator('[data-spam-sender]')).toContainText('ann@ads.example');
  await expect(page.locator('[data-spam-sender]')).toContainText('emails: 2');
  await page.locator('[data-spam-off]').click();
  await expect(page.locator('[data-spam-sender]')).toHaveCount(0);
  await settle(3);
});

test('mail spam: the next email of a marked sender goes there by itself; people we know can not be marked', async ({ page }) => {
  await start(page, [
    { h: 30, who: 'ann@ads.example', subject: 'Batteries' }, { h: 3, who: 'jan@okna.example', subject: 'Price list' },
    { h: 2, who: 'pat@studio.example', subject: 'Question' }, { h: 9, who: 'jo@example.com', subject: 'Answered' }, { h: 8, out: true, who: 'jo@example.com', subject: 'Re: Answered' },
  ], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: 'Okna', project_id: null }, { id: 'c2', match: 'pat@studio.example', kind: 'client', label: 'Pat', project_id: null }] });
  // Not offered for a supplier or a conversation we have answered.
  for (const s of ['Price list', 'Answered']) { await row(page, s).click(); await expect(page.locator('#mx-subj')).toHaveText(s); await expect(page.locator('[data-mx-spam]')).toHaveCount(0); await back(page); }
  await row(page, 'Question').click();
  // The bar of actions fits, down to the narrowest phone.
  if (!wide(page)) { const size = page.viewportSize(); await page.setViewportSize({ width: 320, height: 640 }); expect(await page.locator('.mx-acts .mx-more').evaluate((e) => e.getBoundingClientRect().right)).toBeLessThanOrEqual(320); if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/spam-bar-320-${size.width}.png` }); await page.setViewportSize(size); }
  await more(page); await page.locator('[data-mx-spam]').click();
  await expect(page.locator('.toast')).toContainText('We know this sender');
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  await back(page);
  await row(page, 'Batteries').click(); await more(page); await page.locator('[data-mx-spam]').click();
  await expect(row(page, 'Batteries')).toHaveCount(0);
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), old = s.mail.find((m) => m.subject === 'Batteries');
    s.mail.push({ ...old, id: 'late', subject: 'New batteries', sent_at: at(0.1), dismissed: false, spam_at: null });
    old.spam_at = at(24 * 31); // out of the queue after 30 days, still found by a search
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await page.reload();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await expect(row(page, 'atteries')).toHaveCount(0);
  await q(page, 'spam').click();
  await expect(page.locator('.mx-row-subj')).toHaveText(['New batteries']);
  await page.locator('#mx-q').fill('batteries');
  await expect(page.locator('.mx-row')).toHaveCount(2);
});

test('mail spam: in Polish', async ({ page }) => {
  await start(page, [{ h: 30, who: 'ann@ads.example', subject: 'Batteries' }], { path: '/pl/admin.html' });
  await row(page, 'Batteries').click(); await more(page); await page.locator('[data-mx-spam]').click();
  await expect(page.locator('.toast')).toContainText('Przeniesione do spamu razem z innymi mailami od ann@ads.example');
  await q(page, 'spam').click(); await row(page, 'Batteries').click();
  await expect(page.locator('[data-mx-state]')).toContainText('trafiają tu wszystkie maile od ann@ads.example');
  await expect(page.locator('[data-mx-not-spam]')).toHaveText('To nie spam');
});
