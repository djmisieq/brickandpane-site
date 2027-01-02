// Writing and answering (10 rounds of the mail, round 3), in demo mode: the answer under the conversation, the check
// before sending, what happens after it, recipients, facts of the project, the keys and the phone.
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const width = (page) => page.viewportSize()?.width || 0;
const wide = (page) => width(page) >= 1100;
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const c = (page) => page.locator('[data-mx-compose]');
const text = (page) => page.locator('#mx-c-text');
const chips = (page, kind) => page.locator(`[data-rcpt="${kind}"] .mx-rchip`);
const state = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const sent = async (page) => (await state(page)).mail.filter((m) => m.direction === 'out' && !m.id.startsWith('q-'));
const p5of = (s) => s.projects.find((p) => p.name === 'Kitchen extension doors');
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// p5 (Kitchen extension doors): Sam is the client, Lena the architect; Okna is a supplier. Emails: hours ago, who, subject.
const start = async (page, mails, { hash = '#/mail', path = '/admin.html', after = 'stay', put = '' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, how, more]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), p5 = s.projects.find((p) => p.name === 'Kitchen extension doors').id;
    s.mailQueueFrom = at(24 * 60); s.mailContacts = [{ id: 'mc1', match: '@okna.example', kind: 'supplier', label: 'Okna Demo', project_id: null }];
    s.people = [{ id: 'pe1', full_name: 'Sam Green', email: 'sam@green.example', company_id: null }, { id: 'pe2', full_name: 'Lena Park', email: 'lena@studio.example', job_title: 'Architect', company_id: null }];
    s.projectPeople = [{ project_id: p5, person_id: 'pe1', role: 'contact', is_main: true }, { project_id: p5, person_id: 'pe2', role: 'architect' }]; s.tasks = [];
    s.mail = list.map(({ h, out, who, on, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Could you tell me what is included?', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: on ? p5 : null, sent_at: at(h), ...m }));
    if (more) new Function('s', 'p5', 'at', more)(s, p5, at);
    localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem('bp-mail-after', how);
  }, [KEY, mails, after, put]);
  await page.goto('about:blank'); await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mx]')).toBeVisible();
};
const reply = async (page, subject, act = 'reply') => { await row(page, subject).first().click(); if (act !== 'reply') await more(page); await page.locator(`.mx-acts [data-mx-act="${act}"]`).click(); await expect(c(page)).toBeVisible(); };
const review = async (page) => { await page.locator('[data-mx-review]').click(); await expect(page.locator('[data-mx-review-step]')).toBeVisible(); };
// Something changes in the CRM while a person writes: the screen is drawn again under their hands.
const stir = async (page) => {
  await page.locator('[data-mx-thread]').evaluate((el) => { el.dataset.old = '1'; });
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); await store.addTask({ title: `stir ${Date.now()}` }); });
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mail[0].dismissed = !s.mail[0].dismissed; s.mail[0].dismissed = false; s.mail.push({ ...s.mail[0], id: `q-new${Date.now()}`, message_id: `<n${Date.now()}@demo>`, from_addr: 'new@home.example', from_name: 'new', subject: 'Something new', body_text: 'A new email.', sent_at: new Date().toISOString() }); localStorage.setItem(k, JSON.stringify(s)); dispatchEvent(new StorageEvent('storage', { key: k })); }, KEY);
  await expect(page.locator('[data-mx-thread][data-old]')).toHaveCount(0);
};
// On a phone the rarer actions stand behind "More" in the bar at the bottom (round 4).
const more = async (page) => { if (page.viewportSize().width < 768) await page.locator('.mx-acts .mx-more > summary').click(); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

const SAM = { h: 3, who: 'sam@green.example', subject: 'What is included?', on: true };
const OLA = { h: 5, who: 'ola@home.example', subject: 'Six windows', body_text: 'We need six windows.' };
const OKNA = { h: 6, who: 'biuro@okna.example', subject: 'Which drawing?', on: true };

test('write: the selected mailbox signature is a separate preview in compose and review', async ({ page }) => {
  await start(page, [SAM], { put: 's.users.find(u => u.id === "u-tom").email = "kate@brickandpane.co.uk";' });
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    store.mailSignature = async (from) => `<div data-bp-signature="1">Kind regards, <strong>${from}</strong></div>`;
  });
  await reply(page, SAM.subject);
  const draft = c(page);
  await draft.locator('#mx-c-text').fill('Review the opening dimensions.');
  await expect(draft.locator('[data-mx-signature]')).toContainText('contact@brickandpane.co.uk');
  if (await draft.locator('[data-mw-det]').isVisible()) await draft.locator('[data-mw-det]').click();
  await draft.locator('#mx-c-from').selectOption('kate@brickandpane.co.uk');
  await expect(draft.locator('[data-mx-signature]')).toContainText('kate@brickandpane.co.uk');
  await expect(draft.locator('#mx-c-text')).toHaveValue('Review the opening dimensions.');
  await review(page);
  const step = page.locator('[data-mx-review-step]');
  await expect(step.locator('[data-bp-signature]')).toHaveCount(1);
  await expect(step.locator('[data-bp-signature]')).toContainText('Kind regards,');
  await expect(step.locator('[data-bp-signature]')).toContainText('kate@brickandpane.co.uk');
  await expect(step.locator('.mw-rest')).toHaveCount(1);
  expect(await sent(page)).toHaveLength(0);
});

test('write: a new email shows the mailbox signature before any text is typed', async ({ page }) => {
  await start(page, [SAM], { put: 's.users.find(u => u.id === "u-tom").email = "kate@brickandpane.co.uk";' });
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    store.mailSignature = async (from) => `<div data-bp-signature="1">Kind regards, <strong>${from}</strong></div>`;
  });
  await page.locator('[data-mx-new]').click();
  await expect(c(page).locator('#mx-c-text')).toHaveValue('');
  await expect(c(page).locator('[data-bp-signature]')).toBeVisible();
  await expect(c(page).locator('[data-bp-signature]')).toContainText('kate@brickandpane.co.uk');
});

test('write: the answer opens under the email; the list and the panel stay in use; large and back', async ({ page }) => {
  await start(page, [{ ...SAM, body_text: `Hi Kate,\n\nThank you for the quotation. The old doors go too, I hope.\n\nCould you tell me what is included?` }, OLA]);
  await reply(page, 'What is included?'); await expect(text(page)).toBeFocused();
  if (!wide(page)) {
    // A phone: the email being answered is one tap away, the buttons end at the bottom edge.
    await expect(c(page)).toHaveAttribute('role', 'dialog');
    await page.locator('.mw-src > summary').click(); await expect(page.locator('.mw-src')).toContainText('Could you tell me what is included?');
    const foot = await page.locator('.mx-c-foot').boundingBox(); expect(Math.abs(foot.y + foot.height - page.viewportSize().height)).toBeLessThan(2);
    return;
  }
  await expect(page.locator('[data-mx-thread] .is-docked [data-mx-compose]')).toBeVisible();
  await expect(page.locator('.mx-msgs')).toContainText('Could you tell me what is included?'); expect(await page.locator('[inert]').count()).toBe(0);
  await text(page).pressSequentially('Doors and fitting.');
  // On a laptop too the email being answered can be read above the answer.
  await page.setViewportSize({ width: 1280, height: 720 }); await page.locator('[data-mx-x]').click(); await page.locator('.mx-acts [data-mx-act="reply"]').click(); await expect(text(page)).toHaveValue('Doors and fitting.');
  await expect.poll(async () => { const [says, form] = await Promise.all([page.getByText('Could you tell me what is included?').last().boundingBox(), page.locator('.is-docked').boundingBox()]); return says.y > 100 && says.y + says.height < form.y; }).toBe(true);
  await stir(page); { const [says, form] = await Promise.all([page.getByText('Could you tell me what is included?').last().boundingBox(), page.locator('.is-docked').boundingBox()]); expect(says.y + says.height).toBeLessThan(form.y); } // and after the screen is drawn again
  await page.locator('[data-mw-big]').click();
  await expect(c(page)).toHaveAttribute('role', 'dialog'); await expect(text(page)).toHaveValue('Doors and fitting.'); await expect(text(page)).toBeFocused();
  await page.locator('[data-mw-big]').click();
  await expect(page.locator('.is-docked')).toBeVisible(); await expect(text(page)).toHaveValue('Doors and fitting.');
  // Another conversation: this answer waits as a draft, and the line under its email leads back to it.
  await row(page, 'Six windows').click(); await expect(c(page)).toHaveCount(0);
  await row(page, 'What is included?').click(); await expect(page.locator('[data-mw-draft]')).toContainText('Doors and fitting.');
  await page.locator('[data-mw-go]').click(); await expect(text(page)).toHaveValue('Doors and fitting.'); await expect(page.locator('[data-mw-draft]')).toBeHidden();
});

test('write: text, cursor and focus survive the screen being drawn again, and typing goes on', async ({ page }) => {
  await start(page, [SAM, OLA]);
  await reply(page, 'What is included?');
  await text(page).pressSequentially('Dear Sam, yes.'); for (let i = 0; i < 5; i += 1) await page.keyboard.press('ArrowLeft');
  await stir(page);
  await expect(text(page)).toBeFocused(); await page.keyboard.type(' of course,');
  await expect(text(page)).toHaveValue('Dear Sam, of course, yes.');
  await page.locator('[data-mw-insert] > summary').click(); await expect(page.locator('.mw-fact').first()).toBeVisible();
  await stir(page); await expect(page.locator('.mw-fact').first()).toBeVisible();
});

test('write: the panel and Reply all go into the open answer, not into a new one', async ({ page }) => {
  test.skip(!wide(page), 'beside each other: the wide screen');
  await start(page, [{ ...SAM, cc_addrs: ['lena@studio.example'] }]);
  await reply(page, 'What is included?'); await text(page).pressSequentially('As agreed.');
  if (await page.locator('[data-ms-toggle]').getAttribute('aria-expanded') === 'false') await page.locator('[data-ms-toggle]').click();
  await page.locator('#mail-side [data-s="offer"] [data-ms="attach"]').click();
  await expect(page.locator('.mw-picked li')).toHaveCount(1); await expect(page.locator('.mw-picked')).toContainText(/kitchen extension doors/i);
  await expect(text(page)).toHaveValue('As agreed.'); await expect(c(page)).toHaveCount(1);
  await expect(page.locator('[data-mw-others]')).toContainText('1'); await page.locator('.mx-acts [data-mx-act="replyAll"]').click();
  await expect(chips(page, 'cc')).toHaveCount(1); await expect(chips(page, 'cc')).toContainText('Lena Park'); await expect(text(page)).toHaveValue('As agreed.');
  await page.locator('[data-unpick]').click(); await expect(page.locator('.mw-picked li')).toHaveCount(0);
});

test('write: Ctrl Enter checks, Ctrl Enter sends; holding it or a double click never skips the check; Esc goes back', async ({ page }) => {
  await start(page, [OLA]);
  await reply(page, 'Six windows'); await text(page).pressSequentially('Thank you, we will write tomorrow.');
  await page.keyboard.down('Control'); await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.down('Enter'); await page.keyboard.up('Enter'); await page.keyboard.up('Control');
  await expect(page.locator('[data-mx-review-step]')).toBeVisible(); expect(await sent(page)).toHaveLength(0);
  await expect(page.locator('.mx-rv-text')).toContainText('Thank you, we will write tomorrow.'); await expect(page.locator('[data-ma-us]')).toBeFocused();
  await page.keyboard.press('Escape'); await expect(text(page)).toBeFocused();
  await page.locator('[data-mx-review]').dblclick(); await expect(page.locator('[data-mx-review-step]')).toBeVisible(); await page.waitForTimeout(700); /* the keys send only after half a second on the check screen */ expect(await sent(page)).toHaveLength(0);
  await page.locator('[data-ma-us]').focus(); await page.keyboard.press('ArrowLeft'); await expect(page.locator('[data-mx-fullreply]')).toBeChecked();
  await page.keyboard.press('Control+Enter'); await expect(c(page)).toHaveCount(0);
  const [m, ...rest] = await sent(page); expect(rest).toHaveLength(0);
  expect(m.body_text).toMatch(/^Thank you, we will write tomorrow\.\s+(-- \n[\s\S]*)?On .* wrote:\n> We need six windows/); // a blank line before the quoted email
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client');
});

test('write: the check names what matters, and says nothing when all is well', async ({ page }) => {
  await start(page, [SAM, OLA, OKNA]);
  await reply(page, 'What is included?'); await text(page).fill('Yes, all of it.'); await review(page);
  await expect(page.locator('.mx-review .mx-warn')).toHaveCount(0); await expect(page.locator('.mx-rv')).toContainText('on this project');
  await page.locator('[data-mx-edit]').click(); await text(page).fill('Please find the drawing attached.'); await review(page);
  await expect(page.locator('#mx-rv-warn')).toContainText('mentions an attachment, and there is none');
  // The supplier's address in copy of the client's answer, with the client's quotation.
  await page.locator('[data-mx-edit]').click(); await page.locator('[data-mw-files]').click(); await page.locator('.mx-att-opt', { hasText: 'Quote — kitchen' }).locator('input').check();
  await page.locator('[data-mx-cc]').click(); await page.locator('#mx-c-cc').fill('biuro@okna.example,'); await review(page);
  const warn = page.locator('#mx-rv-warn'); await expect(warn).toContainText('is a supplier and'); await expect(warn).toContainText('client’s prices to the supplier'); await expect(warn).not.toContainText('mentions an attachment');
  await page.locator('[data-mx-x]').click(); if (!wide(page)) await page.locator('[data-mx-back]').click();
  // A quotation of a project the recipient has nothing to do with.
  await reply(page, 'Six windows'); await text(page).fill('Here it is.');
  await page.locator('[data-mw-det]').click(); await page.locator('#mx-c-project').fill('Kitchen extension'); await page.locator('.mx-c-project [role="option"]', { hasText: 'Kitchen extension' }).click();
  await page.locator('[data-mw-files]').click(); await page.locator('.mx-att-opt', { hasText: 'Quote — kitchen' }).locator('input').check(); await review(page);
  await expect(warn).toContainText('is not on that project');
});

test('write: an empty subject and more than ten people are said before Send', async ({ page }) => {
  await start(page, [OLA]);
  await reply(page, 'Six windows'); await text(page).fill('Hello.'); await page.locator('[data-mw-det]').click(); await page.locator('#mx-c-subj').fill(''); await page.locator('[data-mw-det]').click();
  await page.locator('[data-mx-review]').click(); await expect(page.locator('#mx-c-subj')).toBeFocused(); await expect(c(page)).toContainText('Write a subject.');
  await page.locator('#mx-c-subj').fill('Re: Six windows');
  await page.locator('#mx-c-to').fill(Array.from({ length: 10 }, (_, i) => `person${i}@many.example`).join(', ')); await review(page);
  await expect(page.locator('#mx-rv-warn')).toContainText('Up to 10 recipients'); await expect(page.locator('[data-mx-send]')).toBeDisabled();
});

test('write: send and set a reminder, the stage and a task in one step; Undo takes these back, the email stays', async ({ page }) => {
  await start(page, [SAM]);
  const before = p5of(await state(page));
  await reply(page, 'What is included?'); await text(page).fill('All included.'); await review(page);
  await expect(page.locator('[data-ma-remind]')).toBeHidden(); await page.locator('[data-mx-fullreply]').check();
  await page.locator('#ma-remind').selectOption('3');
  await expect(page.locator('#ma-stage')).toBeHidden(); await page.locator('.ma-also > summary').click();
  const to = await page.locator('#ma-stage option').nth(1).getAttribute('value'); expect(to).not.toBe(before.stage); await page.locator('#ma-stage').selectOption(to);
  await expect(page.locator('[data-stage-preview]')).not.toBeEmpty(); await expect(page.locator('[data-ma-stage] [name="visible"]')).not.toBeChecked();
  await page.locator('#ma-task').check(); await expect(page.locator('#ma-title')).toHaveValue(/What is included\?/); await page.locator('#ma-title').fill('Ring Sam');
  // Enter in the task's title is not "send".
  await page.keyboard.press('Enter'); await expect(page.locator('[data-mx-review-step]')).toBeVisible();
  await page.locator('[data-mx-send]').click(); await expect(c(page)).toHaveCount(0);
  const done = page.locator('.toast', { hasText: 'Also done' }); await expect(done).toContainText('task added'); await expect(done).toContainText('reminder:'); await expect(done).toContainText('stage:');
  let s = await state(page); expect(p5of(s).stage).toBe(to); expect(s.tasks.filter((x) => x.title === 'Ring Sam')).toHaveLength(1); expect(s.events.at(-1).visible_to_client).toBe(false);
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client');
  await done.getByRole('button', { name: 'Undo these (not the email)' }).click(); await expect(page.locator('.toast', { hasText: 'Undone' })).toBeVisible();
  s = await state(page); expect(p5of(s).stage).toBe(before.stage); expect(s.tasks.filter((x) => !x.done_at)).toHaveLength(0); expect(await sent(page)).toHaveLength(1);
  // The last reminder is offered again, on the screen.
  await page.locator('.mx-acts [data-mx-act="reply"]').click(); await text(page).fill('One more thing.'); await review(page); await expect(page.locator('#ma-remind')).toHaveValue('3');
});

test('write: nothing after the email is done when the email did not go', async ({ page }) => {
  await start(page, [SAM], { put: 's.mailFail = true;' });
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); store.sendMail = async () => { throw new Error('The mailbox refused the email.'); }; });
  await reply(page, 'What is included?'); await text(page).fill('All included.'); await review(page); await page.locator('.ma-also > summary').click();
  await page.locator('#ma-task').check(); await page.locator('#ma-title').fill('Ring Sam'); await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-send]')).toBeEnabled(); expect((await state(page)).tasks).toHaveLength(0); expect(await sent(page)).toHaveLength(0);
});

test('write: recipients: suggestions before a letter is typed, a pasted list, a slip noticed, To and Cc changed', async ({ page }) => {
  await start(page, [SAM, OKNA]);
  await reply(page, 'What is included?');
  await expect(chips(page, 'to')).toContainText('Sam Green');
  await page.locator('[data-mx-cc]').click(); await expect(page.locator('#mx-c-cc-list [role="option"]', { hasText: 'Lena Park' })).toContainText('on this project');
  await page.locator('#mx-c-cc').evaluate((el) => { const d = new DataTransfer(); d.setData('text/plain', 'Lena Park <lena@studio.example>; "Smith, Bo" <bo@gmial.com>, biuro@okna.example'); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: d, bubbles: true, cancelable: true })); });
  await expect(chips(page, 'cc')).toHaveCount(3);
  await expect(page.locator('[data-odd="cc"]')).toContainText('Did you mean bo@gmail.com?'); await page.locator('[data-fix]').click();
  await expect(chips(page, 'cc').nth(1)).toContainText('bo@gmail.com'); await expect(page.locator('[data-odd="cc"]')).toBeHidden();
  // By key: Enter on the name moves it.
  const lena = page.locator('[data-rcpt="cc"] [data-addr="lena@studio.example"] [data-rcpt-chip]'); await lena.focus(); await page.keyboard.press('Enter');
  await expect(chips(page, 'to')).toHaveCount(2); await expect(page.locator('[data-rcpt="to"] [data-addr="lena@studio.example"] [data-rcpt-chip]')).toBeFocused();
  if (wide(page)) { await page.locator('[data-rcpt="to"] [data-addr="lena@studio.example"]').dragTo(page.locator('[data-rcpt="cc"]')); await expect(chips(page, 'to')).toHaveCount(1); }
  await page.locator('#mx-c-to').fill('not-an-address'); await page.locator('[data-mx-review]').click(); await expect(c(page)).toContainText('“not-an-address” is not an email address.');
});

test('write: an address that did not take our email before is named', async ({ page }) => {
  await start(page, [{ h: 30, out: true, who: 'bo@old.example', subject: 'Your windows' }, OLA]);
  // The database joins the returned email with ours (0079); the demo does not, so its answer is given here.
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'), read = store.listMail.bind(store); store.listMail = async (o) => (await read(o)).map((m) => (m.id === 'q-0' ? { ...m, queue: { ...m.queue, thread_id: 'th-lost', reason: 'bounced' } } : m)); });
  await reply(page, 'Six windows'); await page.locator('#mx-c-to').fill('bo@old.example,');
  await expect(page.locator('[data-odd="to"]')).toContainText('was not delivered');
});

test('write: facts of the project go in with one click; a supplier gets no money; Polish to a Polish email', async ({ page }) => {
  await start(page, [SAM, OKNA, { ...SAM, h: 8, subject: 'Pytanie o montaż', body_text: 'Dzień dobry, kiedy będzie montaż?' }]);
  await reply(page, 'What is included?'); await text(page).pressSequentially('Dear Sam,');
  await page.locator('[data-mw-insert] > summary').click();
  const fact = (label) => page.locator('.mw-fact', { has: page.locator(`strong:text-is("${label}")`) });
  await expect(fact('Estimate')).toContainText('Quote — kitchen extension doors (Q1): £19,400.'); await expect(fact('Payments')).toContainText('Paid so far: £6,984 of £23,280. Next: On delivery, £13,968, due');
  const says = await fact('Fitting').locator('span').innerText(); expect(says).toContain(String(new Date(`${day(13)}T12:00:00`).getFullYear())); await fact('Fitting').click();
  await expect(text(page)).toHaveValue(`Dear Sam, ${says}`); await expect(text(page)).toBeFocused();
  await page.locator('[data-mx-x]').click(); if (!wide(page)) await page.locator('[data-mx-back]').click();
  await page.locator('[data-mx-queue="all"]').click();
  await reply(page, 'Which drawing?'); await page.locator('[data-mw-insert] > summary').click();
  await expect(fact('Our reference')).toBeVisible(); await expect(page.locator('[data-mw-facts]')).not.toContainText('£'); await expect(fact('Estimate')).toHaveCount(0);
  await page.locator('[data-mx-x]').click(); if (!wide(page)) await page.locator('[data-mx-back]').click();
  await reply(page, 'Pytanie o montaż'); await page.locator('[data-mw-insert] > summary').click(); await expect(fact('Estimate')).toContainText('£19,400'); await expect(fact('Estimate')).not.toContainText(/VAT|netto/); await expect(fact('Fitting')).toContainText('Montaż:');
});

test('write: dropped files go to the project and into the answer; without a project it says so', async ({ page }) => {
  await start(page, [SAM, OLA]);
  const drop = () => c(page).evaluate((el) => { const d = new DataTransfer(); d.items.add(new File(['a'], 'Section A.pdf', { type: 'application/pdf' })); for (const t of ['dragover', 'drop']) el.dispatchEvent(new DragEvent(t, { dataTransfer: d, bubbles: true, cancelable: true })); });
  await reply(page, 'What is included?'); await drop();
  await expect(page.locator('.mw-picked li')).toContainText('Section A'); await page.locator('[data-mx-x]').click(); if (!wide(page)) await page.locator('[data-mx-back]').click();
  const d = (await state(page)).documents.find((x) => x.title.startsWith('Section A')); expect(d.visible_to_client).toBe(false);
  await reply(page, 'Six windows'); await drop();
  await expect(page.locator('.toast')).toContainText('Choose the project first'); await expect(page.locator('#mx-c-project')).toBeFocused(); await expect(page.locator('.mw-picked li')).toHaveCount(0);
});

test('write: twenty answers without a mouse: R, the text, Ctrl Enter twice, and the next one is there', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, ['One', 'Two', 'Three'].map((x, i) => ({ h: 9 - i, who: `p${i}@home.example`, subject: `Subject ${x}` })), { after: 'next' });
  await row(page, 'Subject One').focus();
  for (const [i, x] of ['One', 'Two', 'Three'].entries()) {
    await page.keyboard.press('r'); await expect(text(page)).toBeFocused(); await expect(page.locator('#mx-subj')).toContainText(`Subject ${x}`);
    await page.keyboard.type(`Thank you ${i}.`); await page.keyboard.press('Control+Enter');
    await expect(page.locator('[data-ma-us]')).toBeFocused(); if (i !== 1) await page.keyboard.press('ArrowLeft'); // the second is only an acknowledgement
    await page.waitForTimeout(550); await page.keyboard.press('Control+Enter'); await expect(c(page)).toHaveCount(0);
    if (i < 2) await expect(page.locator('#mx-subj')).toContainText(`Subject ${['Two', 'Three'][i]}`);
  }
  expect(await sent(page)).toHaveLength(3);
  await expect(row(page, 'Subject Two')).toBeVisible(); await expect(row(page, 'Subject One')).toHaveCount(0);
});

// The double click guard of mail-next.js (450 ms after going on) lets through whatever opens the answer: here the click
// comes in the very moment the next conversation appears.
for (const [name, sel] of [['Reply', '.mx-acts [data-mx-act="reply"]'], ['Reply all', '.mx-acts [data-mx-act="replyAll"]'], ['Reply under one email', '[data-mx-do="reply"]'], ['the draft line', '[data-mw-go]'], ['Back', '[data-mx-back]']]) test(`write: ${name} works at once after going on to the next conversation`, async ({ page }) => {
  test.skip(name === 'Back' && wide(page), 'the narrow screens have a Back button');
  await start(page, [{ h: 9, who: 'first@home.example', subject: 'First of all', body_text: 'Hello.' }, { ...SAM, h: 4, subject: 'An older email', cc_addrs: ['lena@studio.example'] }], { after: 'next' });
  await reply(page, 'An older email'); await text(page).fill('A beginning.'); await page.locator('[data-mx-x]').click(); await expect(c(page)).toHaveCount(0);
  if (!wide(page)) await page.locator('[data-mx-back]').click();
  await row(page, 'First of all').first().click(); await expect(page.locator('#mx-subj')).toContainText('First of all'); await expect(page.locator('[data-mx-read] [data-mx-handled]')).toBeVisible();
  await page.evaluate((s) => new Promise((go) => {
    const at = () => { const b = document.querySelector(s); if (!document.querySelector('#mx-subj')?.textContent.includes('An older email') || !b) return; seen.disconnect(); b.click(); go(); };
    const seen = new MutationObserver(at); seen.observe(document.body, { childList: true, subtree: true }); document.querySelector('[data-mx-read] [data-mx-handled]').click();
  }), sel);
  if (name === 'Back') { await expect(page.locator('.mx-list')).toBeVisible(); await expect(page.locator('#mx-subj')).toBeHidden(); return; }
  await expect(c(page)).toBeVisible(); await expect(text(page)).toHaveValue('A beginning.');
});

test('write: a narrow screen holds the form and the check; targets fit a thumb', async ({ page }) => {
  test.skip(wide(page), 'the phone');
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page, [{ ...SAM, cc_addrs: ['lena@studio.example'] }]); await reply(page, 'What is included?', 'replyAll'); await text(page).fill('All included.');
  const fits = async () => {
    const wideOnes = await page.evaluate(() => [...document.querySelectorAll('.mx-compose *')].filter((e) => e.getClientRects().length && !e.closest('.visually-hidden, .mw-det > span') && e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName)); expect(wideOnes).toEqual([]); // the line in the head cuts its own text
    const small = await page.evaluate(() => [...document.querySelectorAll('.mx-compose :is(button, summary, select)')].filter((e) => e.getClientRects().length && getComputedStyle(e).visibility !== 'hidden').map((e) => [e.className || e.id, Math.round(e.getBoundingClientRect().height)]).filter(([, h]) => h < 44)); expect(small).toEqual([]);
  };
  await fits(); await review(page); await page.locator('[data-mx-fullreply]').check(); await page.locator('.ma-also > summary').click(); await page.locator('#ma-task').check(); await fits();
});

for (const theme of ['light', 'dark']) test(`write: no accessibility faults, ${theme}`, async ({ page }) => {
  await page.evaluate((t) => localStorage.setItem('bp-crm-theme', t), theme);
  await start(page, [{ ...SAM, cc_addrs: ['lena@studio.example'] }]);
  const check = async () => { await page.waitForTimeout(350); await page.evaluate(() => Promise.all(document.getAnimations().map((a) => a.finished.catch(() => {})))); const { violations } = await new AxeBuilder({ page }).include('.mx-compose').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 160)}`)).toEqual([]); };
  await reply(page, 'What is included?', 'replyAll'); await text(page).fill('Attached.'); await page.locator('[data-mw-det]').click(); await page.locator('[data-mw-files]').click(); await page.locator('[data-mw-insert] > summary').click(); await expect(page.locator('.mw-fact').first()).toBeVisible(); await check();
  await review(page); await page.locator('[data-mx-fullreply]').check(); await page.locator('.ma-also > summary').click(); await page.locator('#ma-task').check(); await page.locator('#ma-stage').selectOption({ index: 1 }); await check();
});

test('write: in Polish', async ({ page }) => {
  await start(page, [SAM], { path: '/pl/admin.html' });
  await reply(page, 'What is included?'); await text(page).fill('Yes, attached.'); await review(page);
  const box = page.locator('[data-mx-review-step]'); await expect(box).toContainText('Nic jeszcze nie wyszło.'); await expect(box).toContainText('W tekście jest mowa o załączniku'); await expect(box).toContainText('Nadal nasz ruch'); await expect(box).toContainText('Bez zmian:');
});
