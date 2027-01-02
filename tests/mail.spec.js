// Mail client in the CRM (agent B, 29.11.2026): js/portal/mail.js + js/portal/mail-compose.js, demo mode.
// Nothing here reaches a mailbox: the demo store files a "sent" email in the browser only.
import { test, expect } from './fixtures.js';

const staffOn = async (page, hash = '#/mail') => { await page.goto(`/admin.html${hash}`); await page.locator('[data-demo-login="staff"]').click(); await expect(page.locator('#app :is(h1, .mx-thread h2):visible').first()).toBeVisible(); };
// The plain mail client: every conversation, by mailbox and folder (the view opens on the queue "Waiting for us").
const allMail = (page) => page.locator('[data-mx-queue="all"]').click();
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
const demoMail = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5') || '{}').mail || []);
const SHOTS = process.env.MAIL_SHOTS || '';

// On a phone the rarer actions stand behind "More" in the bar at the bottom (round 4).
const more = async (page) => { if (page.viewportSize().width < 768) await page.locator('.mx-acts .mx-more > summary').click(); };
test.beforeEach(async ({ page }) => {
  await page.goto('/login.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
});

test('mail client: conversations on the left, the open one reads in full, no "reply in Zimbra"', async ({ page }) => {
  await staffOn(page);
  await expect(page.locator('[data-mx]')).not.toContainText(/Zimbra: reply|reply in Zimbra|put the email on its project/i);
  const rows = page.locator('.mx-row');
  await expect(rows.first()).toBeVisible();
  // The supplier's offer: two files, waiting for an answer.
  const offer = rows.filter({ hasText: 'Offer for frames' });
  await expect(offer).toHaveClass(/is-waiting/);
  await expect(offer.locator('.mx-av')).toHaveText(/^[A-Z]{1,2}$/);
  await offer.click();
  await expect(page).toHaveURL(/#\/mail\/mail-3$/);
  const th = page.locator('.mx-thread');
  await expect(th.locator('h2')).toHaveText('Offer for frames');
  await expect(th.locator('.mx-msg[open] .mx-msg-from')).toContainText('Jan (Okna demo)');
  await expect(th.locator('.mx-msg[open] .mx-msg-to')).toContainText('contact@brickandpane.co.uk');
  const chips = th.locator('.mx-chip');
  await expect(chips).toHaveCount(2);
  await expect(chips.first().locator('.mx-fb')).toHaveText('PDF');
  await expect(chips.first()).toContainText('1.8 MB');
  await expect(chips.nth(1).locator('.mx-fb')).toHaveText('JPG');
  await more(page);
  for (const name of ['Reply', 'Reply all', 'Forward', 'No reply needed']) await expect(th.locator('.mx-acts, .mc').getByRole('button', { name, exact: true })).toBeAttached();
  await expect(th.locator('[data-mx-pin]')).toContainText('Not on a project');
  if (wide(page)) {
    const l = await page.locator('.mx-list').boundingBox(), r = await th.boundingBox();
    expect(r.x).toBeGreaterThan(l.x + l.width - 1);
  } else {
    await expect(page.locator('.mx-list')).toBeHidden();
    await th.locator('[data-mx-back]').click();
    await expect(page.locator('.mx-list')).toBeVisible();
    await expect(page).toHaveURL(/#\/mail$/);
  }
});

test('mail client: a thread shows its emails one under another, the quoted history folded', async ({ page }) => {
  await staffOn(page);
  await allMail(page);
  await page.locator('.mx-row', { hasText: 'threshold detail' }).click();
  const msgs = page.locator('.mx-thread .mx-msg');
  await expect(msgs).toHaveCount(2);
  await expect(msgs.first()).not.toHaveAttribute('open', '');
  await expect(msgs.last()).toHaveAttribute('open', '');
  await msgs.first().locator('summary').first().click();
  await expect(msgs.first().locator('.mx-text')).toContainText('Could the threshold be flush');
  await expect(msgs.first().locator('.mx-chip')).toContainText('threshold-detail.pdf');
});

test('mail client: queue, mailbox, folder and search narrow the list', async ({ page }) => {
  await staffOn(page);
  await allMail(page);
  const rows = page.locator('.mx-row');
  await expect(rows).toHaveCount(2);
  await page.locator('[data-mx-queue="loose"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Offer for frames');
  await allMail(page);
  await page.locator('[data-mx-folder="sent"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('threshold detail');
  await expect(rows.first()).toContainText('Kate:'); // Kate wrote it, Tom is signed in: not "You" (BP-R3-05)
  await page.locator('[data-mx-folder="in"]').click();
  await page.locator('[data-mx-account="kate@brickandpane.co.uk"]').click();
  await expect(rows).toHaveCount(0);
  await page.locator('[data-mx-account=""]').click();
  await page.locator('#mx-q').fill('frame-section');
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText('Offer for frames');
  await page.locator('#mx-q').fill('nothing like this');
  await expect(page.locator('.mx-none')).toContainText('Nothing found');
  await page.locator('#mx-q').fill('');
  // No reply needed: off the queue.
  await page.locator('[data-mx-queue="us"]').click();
  await expect(rows).toHaveCount(1); // the thread with Anna ends with our reply
  await rows.filter({ hasText: 'Offer for frames' }).click();
  await page.locator('[data-mx-handled]').click();
  await expect(page.locator('.toast').last()).toContainText('No reply needed. A new email brings it back.');
  // It was the last one: the list is back by itself, on a phone too (mail-next.js).
  await expect(page.locator('#mx-subj')).toHaveCount(0);
  await expect(page.locator('.mx-none')).toContainText('Nobody is waiting for us.');
});

test('mail client: forwarding takes the email’s files by reference and goes only from the check screen', async ({ page }) => {
  await staffOn(page, '#/mail/mail-3');
  const sentFwd = async () => (await demoMail(page)).filter((m) => m.subject === 'Fwd: Offer for frames');
  await more(page); await page.locator('.mx-acts [data-mx-act="forward"]').click();
  const c = page.locator('[data-mx-compose]');
  await expect(c.locator('h2')).toHaveText('Forward');
  await expect(c.locator('#mx-c-subj')).toHaveValue('Fwd: Offer for frames');
  await expect(c.locator('[data-mw-quote]')).toBeVisible();
  await expect(c.locator('#mx-c-text')).toHaveValue('');
  // Both files of the email are ticked; the total says how much goes.
  await expect(c.locator('[data-pick^="mail:mail-3:"]')).toHaveCount(2);
  for (const cb of await c.locator('[data-pick^="mail:mail-3:"]').all()) await expect(cb).toBeChecked();
  await expect(c.locator('.mx-atts legend')).toContainText('2 files · 2.5 MB'); // sizes as everywhere in the CRM: 1 MB = 1 000 000 bytes
  // No file from the computer here.
  await expect(c.locator('input[type="file"][data-mx-upload]')).toHaveCount(1); // from the computer: into the project's Documents first, then by reference (BP-K-08)
  // A recipient is needed; a wrong address is said at the field.
  await c.locator('[data-mx-review]').click();
  await expect(c.locator('#mx-c-to')).toHaveAttribute('aria-invalid', 'true');
  await c.locator('#mx-c-to').fill('not an address');
  await c.locator('#mx-c-to').press('Enter');
  await expect(c.locator('.field-err')).toContainText('is not an email address');
  await c.locator('#mx-c-to').fill('chris@brickandpane.co.uk');
  await c.locator('#mx-c-to').press('Enter');
  await expect(c.locator('.mx-rchip')).toHaveText(['chris@brickandpane.co.uk×']);
  await c.locator('#mx-c-text').press('Control+Home');
  await c.locator('#mx-c-text').pressSequentially('Chris, their offer below. ');
  await c.locator('[data-mx-review]').click();
  // The check screen: who, what, which files; still nothing sent.
  const rv = page.locator('[data-mx-review-step]');
  await expect(rv.locator('h2')).toHaveText('Check and send');
  await expect(rv).toContainText('chris@brickandpane.co.uk');
  await expect(rv).toContainText('Fwd: Offer for frames');
  await expect(rv.locator('.mx-rv-files li')).toHaveCount(2);
  await expect(rv).toContainText('Every recipient is at Brick & Pane.');
  expect(await sentFwd()).toHaveLength(0);
  await rv.locator('[data-mx-edit]').click();
  await expect(c.locator('#mx-c-text')).toHaveValue(/^Chris, their offer below\./);
  await c.locator('[data-mx-review]').click();
  await rv.locator('[data-mx-send]').click();
  await expect(page.locator('.toast').last()).toContainText('Sent.');
  await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  const [sent] = await sentFwd();
  expect(sent.to_addrs).toEqual(['chris@brickandpane.co.uk']);
  expect(sent.body_text).toMatch(/^Chris, their offer below\./);
});

test('mail client: reply all, recipients from the CRM, a project’s documents, a warning over 10 MB', async ({ page }) => {
  await staffOn(page, '#/companies');
  // A person in the CRM to suggest.
  await page.evaluate(() => { const k = 'bp-portal-demo-v5'; const s = JSON.parse(localStorage.getItem(k)); s.people = [...(s.people || []), { id: 'pe-x', full_name: 'Priya Shah', email: 'priya@example-eng.co.uk', job_title: 'Engineer', company_id: null, phone: '', notes: '' }]; s.documents.find((d) => d.title.startsWith('Hartley Rd')).size_bytes = 12000000; localStorage.setItem(k, JSON.stringify(s)); });
  await page.goto('/admin.html#/mail/mail-1');
  await more(page); await page.locator('.mx-acts [data-mx-act="replyAll"]').click();
  const c = page.locator('[data-mx-compose]');
  await expect(c.locator('#mx-c-subj')).toHaveValue('Re: Hartley Road: threshold detail');
  await expect(c.locator('[data-rcpt="to"] .mx-rchip')).toHaveText([/anna@example-studio\.co\.uk/]);
  await c.locator('[data-mw-quote]').click(); await expect(c.locator('#mx-c-text')).toHaveValue(/> Hi Kate,/); // the quoted email is folded until asked for
  // The reply comes from the mailbox the email came to and is filed on the project chosen.
  await expect(c.locator('#mx-c-from')).toHaveValue('contact@brickandpane.co.uk');
  // Anna has two projects: which one is chosen by the person (0085), not guessed.
  await c.locator('[data-mx-askp] label', { hasText: 'Hartley Road' }).click();
  await expect(c.locator('#mx-c-project')).toHaveValue(/Hartley Road/);
  await c.locator('[data-mx-cc]').click();
  await c.locator('#mx-c-cc').fill('priya');
  await c.locator('#mx-c-cc-list [role="option"]', { hasText: 'Priya Shah' }).click();
  await expect(c.locator('[data-rcpt="cc"] .mx-rchip')).toHaveText([/priya@example-eng\.co\.uk/]);
  // The original's file is offered, not ticked; the project's documents are listed.
  await c.locator('[data-mw-files]').click();
  await expect(c.locator('[data-pick="mail:mail-1:0"]')).not.toBeChecked();
  const docs = c.locator('[data-pick^="doc:"]');
  await expect(docs).toHaveCount(3);
  for (const d of await docs.all()) await d.check(); // every document of the project: the total is over 10 MB whatever the order
  await c.locator('[data-pick="mail:mail-1:0"]').check();
  await expect(c.locator('.mx-warn')).toContainText('Over 10 MB');
  await c.locator('[data-mx-review]').click();
  const rv = page.locator('[data-mx-review-step]');
  await expect(rv.locator('.mx-rv-files li')).toHaveCount(4);
  await expect(rv.locator('.mx-warn', { hasText: 'Over 10 MB' })).toBeVisible();
  await expect(rv).toContainText('Hartley Road');
});

test('mail client: the draft stays in this browser until it is sent or discarded', async ({ page }) => {
  await staffOn(page);
  await page.locator('[data-mx-new]').click();
  const c = page.locator('[data-mx-compose]');
  await c.locator('#mx-c-to').fill('jo@example.com,');
  await c.locator('#mx-c-subj').fill('Survey date');
  await c.locator('#mx-c-text').fill('Hi Jo, would Tuesday suit?');
  await page.keyboard.press('Escape');
  await expect(c).toHaveCount(0);
  await page.reload();
  // Opened from the list of drafts (0090).
  await page.locator('[data-mx-resume]').click();
  await page.locator('dialog.mx-drafts [data-draft-open]', { hasText: 'Survey date' }).click();
  await expect(c.locator('#mx-c-subj')).toHaveValue('Survey date');
  await expect(c.locator('#mx-c-text')).toHaveValue('Hi Jo, would Tuesday suit?');
  await expect(c.locator('.mx-rchip')).toHaveText([/jo@example\.com/]);
  // A new email leaves the draft where it is, without a question (0090).
  await page.keyboard.press('Escape');
  await page.locator('[data-mx-new]').click();
  await expect(c.locator('#mx-c-subj')).toHaveValue('');
  await page.keyboard.press('Escape');
  await page.locator('[data-mx-resume]').click();
  await expect(page.locator('dialog.mx-drafts [data-draft]')).toHaveCount(1);
  await page.locator('dialog.mx-drafts [data-draft-open]').click();
  await expect(c.locator('#mx-c-subj')).toHaveValue('Survey date');
  // Discard asks once more before the typed text is gone.
  await c.locator('[data-mx-discard]').click();
  await expect(c.locator('[data-mx-discard]')).toHaveText('Discard for good?');
  await expect(c).toHaveCount(1);
  await c.locator('[data-mx-discard]').click();
  await expect(page.locator('.toast').last()).toContainText('Draft discarded.');
  await expect(page.locator('[data-mx-resume]')).toBeHidden();
});

test('mail client: a file chip saves the file when there is no viewer', async ({ page }) => {
  await page.route('**/js/portal/viewer.js', (r) => r.fulfill({ status: 404, body: '' }));
  await staffOn(page, '#/mail/mail-3');
  const dl = page.waitForEvent('download');
  await page.locator('.mx-thread .mx-chip').first().click();
  expect((await dl).suggestedFilename()).toBe('Okna-offer-114.pdf');
});

test('mail client: a file chip hands every file of the email to the viewer', async ({ page }) => {
  await page.route('**/js/portal/viewer.js', (r) => r.fulfill({ contentType: 'text/javascript', body: 'export function openViewer(items, i) { window.__viewer = { names: items.map((x) => x.name), i, load: typeof items[i].load }; }' }));
  await staffOn(page, '#/mail/mail-3');
  await page.locator('.mx-thread .mx-chip').nth(1).click();
  await expect.poll(() => page.evaluate(() => window.__viewer)).toEqual({ names: ['Okna-offer-114.pdf', 'frame-section.jpg'], i: 1, load: 'function' });
  const type = await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); return (await store.mailAttachment('mail-3', 0)).type; });
  expect(type).toBe('application/pdf');
});

test('mail client: an email in a project’s Activity opens that email; a reply from the project is checked first', async ({ page }) => {
  await staffOn(page, '#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-feed-mail] a', { hasText: 'Re: Hartley Road: threshold detail' }).first().click();
  await expect(page).toHaveURL(/#\/mail\/mail-2$/);
  await expect(page.locator('.mx-thread h2')).toContainText('threshold detail');
  await expect(page.locator('.mx-msg[data-mail="mail-2"]')).toHaveAttribute('open', '');
  await page.goBack();
  await page.locator('[data-tab="mail"]').click();
  const panel = page.locator('[data-mail-panel]');
  const first = panel.locator('details.mail:not(.is-out)', { hasText: 'threshold detail' }).first();
  await first.locator(':scope > summary').click();
  await first.locator('[data-mail-reply]').click();
  const c = page.locator('[data-mx-compose]');
  await expect(c.locator('#mx-c-subj')).toHaveValue('Re: Hartley Road: threshold detail');
  await c.locator('#mx-c-text').press('Control+Home');
  await c.locator('#mx-c-text').pressSequentially('The flush threshold is in the revised quote.');
  await c.locator('[data-mx-review]').click();
  await page.locator('[data-mx-send]').click();
  await expect(page.locator('.toast').last()).toContainText('Sent.');
  await expect(panel.locator('details.mail.is-out').first()).toContainText('Re: Hartley Road: threshold detail');
});

test('mail client: Polish labels', async ({ page }) => {
  await page.goto('/pl/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx-queue="us"]')).toContainText('Czeka na nas');
  await allMail(page);
  await expect(page.locator('[data-mx-folder="in"] .mx-it')).toHaveText('Odebrane');
  await page.locator('.mx-row', { hasText: 'Offer for frames' }).click();
  await expect(page.locator('.mx-acts [data-mx-act="forward"]')).toContainText('Przekaż dalej');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('[data-mx-review]')).toHaveText('Sprawdź i wyślij');
});

test('mail client: screenshots for review', async ({ page }) => {
  test.skip(!SHOTS, 'MAIL_SHOTS=<folder> takes them');
  const w = page.viewportSize().width;
  await staffOn(page, '#/mail');
  await page.screenshot({ path: `${SHOTS}/mail-${w}-list.png` });
  await page.locator('.mx-row', { hasText: 'Offer for frames' }).click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mail-${w}-thread.png`, fullPage: w < 1100 });
  await more(page); await page.locator('.mx-acts [data-mx-act="forward"]').click();
  await page.locator('#mx-c-to').fill('chris@brickandpane.co.uk,');
  await page.locator('#mx-c-project').fill('Mews');
  await page.locator('#mx-c-project-list [role="option"]', { hasText: 'Mews' }).first().click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mail-${w}-compose.png` });
  await page.locator('[data-mx-review]').click();
  await page.waitForTimeout(300);
  await page.screenshot({ path: `${SHOTS}/mail-${w}-review.png` });
});

test('emails that did not come in from Zimbra are listed until someone ticks them off', async ({ page }) => {
  await staffOn(page);
  await expect(page.locator('.mx-held')).toHaveCount(0);
  await page.evaluate(() => {
    const k = 'bp-portal-demo-v5', s = JSON.parse(localStorage.getItem(k)), at = new Date().toISOString();
    s.mailUnfetched = [
      { id: 'u1', account: 'contact@brickandpane.co.uk', folder: 'INBOX', from_addr: 'new@example.test', from_name: 'New client', subject: 'Sash windows', sent_at: at, first_at: at, retrying: true },
      { id: 'u2', account: 'contact@brickandpane.co.uk', folder: 'INBOX', from_addr: '', from_name: '', subject: '', sent_at: null, first_at: at, retrying: false }];
    localStorage.setItem(k, JSON.stringify(s));
  });
  await page.reload();
  const items = page.locator('.mx-held li');
  await expect(items).toHaveCount(2);
  await expect(items.first()).toContainText('New client');
  await expect(items.first()).toContainText('Sash windows');
  await expect(items.nth(1)).toContainText('Sender not known');
  await items.first().locator('[data-mx-held]').click();
  await expect(items).toHaveCount(1);
  await expect(items.first()).toContainText('no longer tried');
});
