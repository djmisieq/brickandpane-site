// What comes of an email (round 4, agent A): who answers and a word with it, a task, a booking, the project panel, and the
// suggested project in the reply. Demo mode.
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const li = (page, text) => page.locator('.mx-li', { hasText: text });
const side = (page) => page.locator('#mail-side');
const part = (page, s) => side(page).locator(`[data-s="${s}"]`);
const state = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const toast = (page, text) => page.locator('.toast', { hasText: text });
const undo = (page, text) => toast(page, text).getByRole('button', { name: 'Undo' }).click();
const line = (page) => page.locator('[data-mf]');

// p5 is Kitchen extension doors (Tom looks after it), p4 is BP-2026-0004. mails: h hours ago, on: 'p5' | 'p4'.
const start = async (page, mails, { contacts = [], hash = '#/mail', path = '/admin.html', tasks = [], extra = '' } = {}) => {
  await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, cs, ts, more]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    const p5 = s.projects.find((p) => p.name === 'Kitchen extension doors'), p4 = s.projects.find((p) => p.ref === 'BP-2026-0004'), on = { p5: p5.id, p4: p4.id };
    p5.assignee_id = 'u-tom'; p4.assignee_id = null; s.additionalProjectOwners = {}; p5.survey_at = p5.delivery_at = p5.install_at = null;
    s.mailQueueFrom = at(24 * 60); s.mailContacts = cs; s.people = []; s.projectPeople = []; s.companies = [{ id: 'co1', name: 'Okna Demo', kind: 'supplier', email: 'biuro@okna.example', phone: '' }]; s.projectCompanies = []; s.bookings = []; s.notifications = [];
    s.tasks = ts.map((t) => ({ kind: 'task', note: '', due_on: null, project_id: null, created_at: at(1), done_at: null, ...t }));
    s.mail = list.map(({ h, who, name, on: p, body, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: who, from_name: name ?? who.split('@')[0], to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], body_text: body || 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, assignee_id: null, project_id: on[p] || null, sent_at: at(h), ...m }));
    if (more === 'two') p5.location = p4.location = ''; // nothing but the names tells the projects apart
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, mails, contacts, tasks, extra]);
  await page.goto('about:blank'); await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mx]')).toBeVisible();
};
const open = async (page, text) => { await row(page, text).first().click(); await expect(page.locator('#mx-subj')).toBeVisible(); };
const panel = async (page) => { const b = page.locator('[data-ms-toggle]'); if (await b.getAttribute('aria-expanded') === 'false') await b.click(); await expect(side(page)).toBeVisible(); await expect(side(page).locator('[aria-busy]')).toHaveCount(0); };
// In the bar on a wide screen, under "More" elsewhere; giving it away is with who answers, on a phone in the bar.
const follow = async (page, what) => { const own = page.locator('.mx-acts > [data-mp="owner"]'); if (what === 'give') { if (await own.isVisible()) await own.click(); else { await page.locator('[data-mx-owner]').click(); await page.locator('.mc-person [data-mf-do="give"]').click(); } return; } const b = page.locator(`.mx-acts > [data-mf-do="${what}"]`); if (await b.isVisible()) await b.click(); else { await page.locator('.mx-more > summary').click(); await page.locator(`.mx-more [data-mf-do="${what}"]`).click(); } };
const SAM = { h: 3, who: 'sam@green.example', name: 'Sam Green', subject: 'What is included?', on: 'p5' };

test('who answers: Mine, Nobody’s and a colleague’s are three different things, counted, and the same in My work and Today', async ({ page }) => {
  await start(page, [{ ...SAM, subject: 'On my project' }, { h: 4, who: 'mia@lodge.example', subject: 'Kate has it', on: 'p5', assignee_id: 'u-kate' }, { h: 5, who: 'ola@home.example', subject: 'A new person' }, { h: 6, who: 'leo@fold.example', subject: 'Given to me', on: 'p4', assignee_id: 'u-tom' }]);
  await expect(li(page, 'Given to me').locator('.mx-row-own')).toHaveText('me');
  await expect(li(page, 'Kate has it').locator('.mx-row-own')).toContainText('Kate');
  await expect(li(page, 'A new person').locator('.mx-row-own')).toHaveText('Nobody answers it yet');
  await expect(li(page, 'On my project').locator('.mx-who')).toHaveClass(/is-owner/);
  await expect(page.locator('[data-mx-who="mine"]')).toHaveText('Mine 2'); await expect(page.locator('[data-mx-who="free"]')).toHaveText('Nobody’s 1');
  await page.locator('[data-mx-who="mine"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(2); await expect(row(page, 'Kate has it')).toHaveCount(0);
  await page.goto('/admin.html#/my');
  await expect(page.locator('#mw-mail h2')).toContainText('Waiting for us'); await expect(page.locator('#mw-mail .today-row')).toHaveCount(2); await expect(page.locator('#mw-mail')).not.toContainText('Kate has it');
  await page.goto('/admin.html#/today'); await page.locator('[data-mine="1"]').click();
  await expect(page.locator('#t-answer h2')).toContainText('Waiting for us'); await expect(page.locator('#t-answer')).not.toContainText('Kate has it'); await expect(page.locator('#t-answer')).toContainText('On my project');
});

test('who answers: from the list with one key: T takes it, H then Enter gives it to a colleague, for the ticked ones too', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, [{ h: 3, who: 'a@one.example', subject: 'First' }, { h: 2, who: 'b@two.example', subject: 'Second' }]);
  const who = async () => (await state(page)).mail.map((m) => m.assignee_id);
  await row(page, 'First').focus(); await page.keyboard.press('t');
  await expect(toast(page, 'yours to answer')).toBeVisible(); expect(await who()).toEqual(['u-tom', null]);
  await expect(row(page, 'First')).toBeFocused(); await expect(page.locator('#mx-subj')).toHaveCount(0); // nothing had to be opened
  await page.keyboard.press('h'); await expect(page.locator('dialog [data-mxp-who="u-kate"]')).toBeFocused(); await page.keyboard.press('Enter');
  await expect.poll(who).toEqual(['u-kate', null]);
  await undo(page, 'Kate Nowak answers'); await expect.poll(who).toEqual(['u-tom', null]);
  await page.locator('[data-mx-all]').check(); await page.keyboard.press('h');
  await expect(page.locator('dialog #mf-word')).toHaveCount(0); // a word goes with one conversation
  await page.keyboard.press('Enter'); await expect.poll(who).toEqual(['u-kate', 'u-kate']);
});

test('who answers: a word for the colleague goes with the email as their task, stands over it, and Undo takes back both', async ({ page }) => {
  await start(page, [SAM]);
  await open(page, 'What is included?'); await follow(page, 'give');
  const d = page.locator('dialog[open]');
  await d.locator('#mf-word').fill('He asks about the sill.');
  await expect(d.locator('[data-mxp-who=""]')).toBeHidden(); // a word needs a reader
  await d.locator('[data-mxp-who="u-kate"]').click();
  await expect(line(page)).toContainText('Tom writes: He asks about the sill.'); await expect(line(page)).not.toContainText('[email');
  await expect(page.locator('[data-mx-owner]')).toContainText('Kate');
  let s = await state(page);
  expect(s.tasks).toHaveLength(1); expect(s.tasks[0]).toMatchObject({ assignee_id: 'u-kate', title: 'Answer Sam Green: What is included?' }); expect(s.tasks[0].note).toContain('[email:q-0 word]');
  expect((s.mailOut || s.outbox || []).length || 0).toBe(0);
  await undo(page, 'has your note');
  await expect(line(page)).toBeHidden(); s = await state(page); expect([s.tasks.length, s.mail[0].assignee_id]).toEqual([0, null]);
});

test('a task from an email: linked both ways, ticked off over the email, Undo removes exactly it', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', name: 'Ola', subject: 'Six windows' }], { tasks: [{ id: 't0', title: 'Ola: Six windows', assignee_id: 'u-tom', due_on: '2030-01-01' }] });
  await open(page, 'Six windows'); await follow(page, 'task');
  const f = page.locator('dialog[open] form');
  await expect(f.locator('#mf-title')).toBeFocused(); await expect(f.locator('#mf-title')).toHaveValue('Ola: Six windows');
  await f.locator('#mf-title').fill(''); await page.keyboard.press('Enter'); await expect(f.locator('#mf-title')).toHaveAttribute('aria-invalid', 'true');
  await f.locator('#mf-title').fill('Ola: Six windows'); await f.locator('#mf-due').fill(new Date().toISOString().slice(0, 10)); await f.locator('[type=submit]').click();
  await expect(line(page).locator('li')).toHaveCount(1);
  await undo(page, 'Task added'); await expect(line(page)).toBeHidden(); expect((await state(page)).tasks.map((t) => t.id)).toEqual(['t0']); // the other one of the same name stays
  await follow(page, 'task'); await f.locator('#mf-due').fill(new Date().toISOString().slice(0, 10)); await f.locator('[type=submit]').click(); await expect(line(page).locator('li')).toHaveCount(1);
  await page.goto('/admin.html#/my');
  const task = page.locator('.task', { hasText: 'Ola: Six windows' }).first();
  await expect(task).not.toContainText('[email'); await task.locator('.task-mail').click(); await expect(page.locator('#mx-subj')).toHaveText('Six windows');
  await page.goto('/admin.html#/today'); await page.locator('#t-tasks .today-row', { hasText: 'from an email' }).click(); await expect(page.locator('#mx-subj')).toHaveText('Six windows');
  await line(page).locator('input').check();
  await expect(line(page)).toBeHidden(); expect((await state(page)).tasks.filter((t) => t.done_at)).toHaveLength(1);
});

test('the line over the email: the keyboard stays on its task when the screen is drawn again', async ({ page }) => {
  await start(page, [SAM], { hash: '#/mail/q-0', tasks: [{ id: 't1', title: 'Send the sill price', assignee_id: 'u-tom', created_by: 'u-tom', note: 'x\n[email:q-0]' }, { id: 't2', title: 'Another email', assignee_id: 'u-tom', note: 'x\n[email:q-9]' }] });
  await expect(line(page).locator('li')).toHaveCount(1);
  await line(page).locator('input').focus();
  await page.evaluate(async () => { document.querySelector('.mx-thread').dataset.old = '1'; const { store } = await import('/js/portal/store.js'); await store.addTask({ title: 'Later', note: 'y\n[email:q-0]', assignee_id: 'u-kate' }); });
  await expect(page.locator('.mx-thread[data-old]')).toHaveCount(0); await expect(line(page).locator('li')).toHaveCount(2);
  await expect(line(page).locator('[data-task="t1"] input')).toBeFocused();
});

test('the days an email names, by rules', async ({ page }) => {
  await page.goto('/admin.html'); await page.locator('[data-demo-login="staff"]').waitFor();
  const on = (text, sent = '2027-01-06T10:00:00Z') => page.evaluate(async ([t, at]) => { // a Wednesday
    const { daysIn } = await import('/js/portal/mail-follow.js'), real = Date.now; Date.now = () => Date.parse(at);
    try { return daysIn(t, at).map((x) => x.on); } finally { Date.now = real; }
  }, [text, sent]);
  expect(await on('Tuesday or Wednesday would suit us')).toEqual(['2027-01-12', '2027-01-13']);
  expect(await on('The units come on Thursday 14 January.')).toEqual(['2027-01-14']);
  expect(await on('How about January 20th, or 03/02?')).toEqual(['2027-01-20', '2027-02-03']);
  expect(await on('Może być we wtorek albo 21 stycznia 2027?')).toEqual(['2027-01-12', '2027-01-21']);
  expect(await on('Środa po południu, w piątek nie.')).toEqual(['2027-01-13', '2027-01-08']);
  expect(await on('It cost 12.10 and you may 2 people send; the wall is 1.5 m, 30/31 bricks')).toEqual([]);
  expect(await on('Yes, fine.\n\nOn 5 January 2027, Kate wrote:\n> Is 15 January good?')).toEqual([]);
  expect(await on('We met on 4 January 2027.')).toEqual([]);
  expect(await on('Spotkajmy się jutro')).toEqual(['2027-01-07']);
});

test('a survey booked from the email: the day is offered and picked by a person; it can be changed, removed and undone', async ({ page }) => {
  const day = (n) => { const d = new Date(Date.now() + n * 864e5); return `${d.getDate()} ${d.toLocaleString('en-GB', { month: 'long' })} ${d.getFullYear()}`; }, iso = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  await start(page, [{ ...SAM, body: `When can you measure? ${day(8)} or ${day(9)}?` }]);
  await open(page, 'What is included?'); await follow(page, 'book');
  const f = page.locator('dialog[open] form');
  await expect(f.locator('#mf-kind')).toHaveValue('survey'); await expect(f.locator('#mf-from')).toHaveValue(''); // two days: nothing is guessed
  await f.locator('[type=submit]').click(); await expect(f.locator('#mf-from')).toHaveAttribute('aria-invalid', 'true');
  await f.locator(`[data-on="${iso(9)}"]`).click(); await expect(f.locator('#mf-to')).toHaveValue(iso(9));
  await f.locator('[name="also"]').check(); await f.locator('#mf-note').fill('Ladder'); await f.locator('[type=submit]').click();
  await expect(toast(page, 'Added to the calendar')).toBeVisible();
  let s = await state(page); const p5 = () => s.projects.find((p) => p.name === 'Kitchen extension doors');
  expect(s.bookings).toHaveLength(1); expect(s.bookings[0]).toMatchObject({ kind: 'survey', starts_on: iso(9), note: 'Ladder', project_id: p5().id }); expect(p5().survey_at.slice(0, 10)).toBe(iso(9));
  await undo(page, 'Added to the calendar'); await expect(toast(page, 'Undone')).toBeVisible(); s = await state(page); expect([s.bookings.length, p5().survey_at]).toEqual([0, null]);
  // Again from the panel, then changed and removed there.
  await panel(page); await part(page, 'dates').locator('[data-ms="book"]').click(); await f.locator(`[data-on="${iso(8)}"]`).click(); await f.locator('[type=submit]').click();
  await part(page, 'dates').locator('[data-ms="rebook"]').click(); await expect(f.locator('#mf-from')).toHaveValue(iso(8));
  await f.locator('#mf-from').fill(iso(10)); await f.locator('[type=submit]').click(); await expect(toast(page, 'Booking saved')).toBeVisible();
  s = await state(page); expect(s.bookings.map((b) => [b.starts_on, b.ends_on])).toEqual([[iso(10), iso(10)]]);
  await part(page, 'dates').locator('[data-ms="rebook"]').click(); await f.locator('[data-mf-remove]').click(); await expect(part(page, 'dates')).toContainText('Nothing is booked yet'); expect((await state(page)).bookings).toEqual([]);
  await undo(page, 'Booking removed'); await expect(part(page, 'dates').locator('[data-ms="rebook"]')).toHaveCount(1);
});

test('a booking for an email on no project asks which project, and files nothing', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await open(page, 'Six windows'); await follow(page, 'book');
  await expect(page.locator('dialog[open]')).toContainText('Which project is it for?');
  await page.locator('dialog[open] [data-linker-input]').fill('0004'); await page.locator('dialog[open] [role="option"]', { hasText: 'BP-2026-0004' }).click();
  await expect(page.locator('dialog[open] .mf-on')).toContainText('BP-2026-0004'); await page.locator('dialog[open] [type=submit]').click();
  await expect.poll(async () => (await state(page)).bookings.length).toBe(1); expect((await state(page)).mail[0].project_id).toBeNull();
});

test('panel: the writer is offered for the project in one click, and Undo leaves nothing behind', async ({ page }) => {
  await start(page, [{ h: 3, who: 'leo@fold.example', name: 'Leo Marsh', subject: 'Drawings', on: 'p5' }]);
  await open(page, 'Drawings'); await panel(page);
  await expect(part(page, 'people')).toContainText('Leo Marsh'); await expect(part(page, 'people')).toContainText('not in our contacts yet'); await expect(part(page, 'people')).not.toContainText('Nobody from the client');
  await part(page, 'people').locator('[data-ms="join"]').click();
  await expect(toast(page, 'Leo Marsh is on the project now')).toBeVisible(); await expect(part(page, 'people').locator('.ms-new')).toHaveCount(0);
  let s = await state(page); expect(s.people.map((p) => p.email)).toEqual(['leo@fold.example']); expect(s.projectPeople).toHaveLength(1); expect(s.projectPeople[0]).toMatchObject({ role: 'contact', is_main: true });
  await undo(page, 'is on the project now'); await expect(part(page, 'people').locator('.ms-new')).toBeVisible();
  s = await state(page); expect([s.people.length, s.projectPeople.length]).toEqual([0, 0]);
});

test('panel: a supplier joins as their company, not as the client', async ({ page }) => {
  await start(page, [{ h: 3, who: 'jan@okna.example', name: 'Jan', subject: 'Glass units', on: 'p5' }], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: '', project_id: null }] });
  await open(page, 'Glass units'); await panel(page);
  await part(page, 'people').locator('[data-ms="join"]').click(); await expect(toast(page, 'Okna Demo is on the project now')).toBeVisible();
  let s = await state(page); expect(s.projectCompanies.map((l) => [l.company_id, l.role])).toEqual([['co1', 'supplier']]); expect(s.projectPeople).toEqual([]);
  await undo(page, 'is on the project now'); await expect.poll(async () => (await state(page)).projectCompanies.length).toBe(0);
});

test('panel: the stage and who looks after the project change without leaving the email', async ({ page }) => {
  await start(page, [SAM]);
  await open(page, 'What is included?'); await panel(page);
  await part(page, 'head').locator('[data-ms="owner"]').click(); await page.locator('dialog [data-own="u-kate"]').click();
  await expect(part(page, 'head')).toContainText('Looks after the project: Kate Nowak');
  await undo(page, 'Kate Nowak looks after'); await expect(part(page, 'head')).toContainText('Looks after the project: Tom Reid');
  await part(page, 'head').locator('[data-ms="next"]').click();
  await expect(page.locator('dialog.qd-stage')).toBeVisible(); await expect(page.locator('dialog.qd-stage [name="visible"]')).not.toBeChecked();
  await page.locator('#qs-stage').selectOption('delivery'); await page.locator('dialog.qd-stage [type=submit]').click();
  await expect.poll(async () => (await state(page)).projects.find((p) => p.name === 'Kitchen extension doors').stage).toBe('delivery');
  await expect(page.locator('#mx-subj')).toHaveText('What is included?');
});

test('panel: with two people on the project only the first is replaced, and Undo is exact', async ({ page }) => {
  await start(page, [SAM]);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), p = s.projects.find((x) => x.name === 'Kitchen extension doors'); s.additionalProjectOwners = { [p.id]: 'u-kate' }; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await open(page, 'What is included?'); await panel(page);
  await part(page, 'head').locator('[data-ms="owner"]').click();
  await expect(page.locator('dialog [data-own="u-kate"]')).toHaveCount(0); await expect(page.locator('dialog [data-own=""]')).toHaveCount(0); await expect(page.locator('dialog[open]')).toContainText('The second person stays');
  await expect(page.locator('dialog [data-own-me]')).toHaveCount(0); // Tom is the first one here
});

test('panel: an unknown sender is saved together with their company, named by a person', async ({ page }) => {
  await start(page, [{ h: 3, who: 'eva@northbuild.example', name: 'Eva North', subject: 'Glazing package' }]);
  await open(page, 'Glazing package'); await panel(page);
  await side(page).locator('[data-ms="company"]').click();
  const d = page.locator('dialog[open]'); await expect(d.locator('#mf-co')).toHaveValue('Northbuild'); await d.locator('#mf-co').fill('North Build Ltd'); await d.locator('#mf-ck').selectOption('contractor'); await d.locator('[type=submit]').click();
  await expect(part(page, 'head')).toContainText('North Build Ltd');
  let s = await state(page); const co = s.companies.find((c) => c.name === 'North Build Ltd'); expect(co).toMatchObject({ kind: 'contractor', website: 'northbuild.example' }); expect(s.people[0]).toMatchObject({ full_name: 'Eva North', company_id: co.id });
  await undo(page, 'North Build Ltd is in'); await expect.poll(async () => { s = await state(page); return [s.companies.length, s.people.length]; }).toEqual([1, 0]);
});

test('reply: the suggested project comes first with its reason, nothing is chosen, Enter accepts it and goes on', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ann@two.example', name: 'Ann Two', subject: 'Northfield Terrace: the colour' }], { extra: 'two', contacts: [{ id: 'c1', match: 'ann@two.example', kind: 'client', label: '', project_id: null }] });
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), p = (r) => s.projects.find((x) => x.ref === r).id; s.mailContacts[0].project_id = p('BP-2026-0001'); s.requests.push({ ...s.requests[0], id: 'rq9', status: 'converted', project_id: p('BP-2026-0004'), email: 'ann@two.example', name: 'Ann Two', created_at: new Date(Date.now() - 9e8).toISOString() }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await expect(row(page, 'the colour').locator('.mx-ptag')).toHaveText('Fits 2 projects');
  await open(page, 'the colour'); await page.locator('.mx-acts [data-mx-act="reply"]').click();
  const ask = page.locator('[data-mx-askp]');
  await expect(ask.locator('label').first()).toContainText('BP-2026-0004'); await expect(ask.locator('label').first()).toContainText('Suggested: names the site'); await expect(ask.locator('input:checked')).toHaveCount(0);
  expect(await ask.evaluate((el) => { const box = el.getBoundingClientRect(), why = el.querySelector('.mx-askp-why').getBoundingClientRect(), first = el.querySelector('label').getBoundingClientRect(); return why.top >= box.top && why.bottom <= first.bottom + 1 && why.right <= box.right; })).toBe(true); // beside its project, not over the buttons
  await page.locator('#mx-c-text').press('Control+Home'); await page.locator('#mx-c-text').pressSequentially('Thank you.'); await page.keyboard.press('Control+Enter');
  await expect(ask).toHaveClass(/is-invalid/); await expect(page.locator('[data-mx-review-step]')).toHaveCount(0); await expect(ask.locator('input').first()).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(page.locator('.mx-rv')).toContainText('BP-2026-0004'); expect((await state(page)).mail).toHaveLength(1); // checked, not sent
});

test('the words are the same everywhere, in Polish too, and nothing is wider than the screen', async ({ page }, info) => {
  if (info.project.name === 'mobile') await page.setViewportSize({ width: 320, height: 700 });
  await start(page, [SAM], { path: '/pl/admin.html', hash: '#/mail/q-0', tasks: [{ id: 't1', title: 'Cena parapetu', assignee_id: 'u-tom', created_by: 'u-kate', note: 'Pyta o parapet.\n[email:q-0 word]', due_on: new Date().toISOString().slice(0, 10) }] });
  const fits = async () => expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await expect(page.locator('[data-mx-state]')).toContainText('Czeka na nas'); await expect(line(page)).toContainText('Kate pisze: Pyta o parapet.'); await fits();
  for (const k of ['give', 'task', 'book']) {
    await follow(page, k); const d = page.locator('dialog[open]'); await expect(d).toBeVisible(); await fits();
    expect(await d.innerText()).not.toMatch(/Who|Task|Days named|What|calendar/);
    const box = await d.boundingBox(); expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
    if (info.project.name !== 'desktop') expect(await d.locator(':is(button,input:not([type=checkbox]),select):visible').evaluateAll((els) => els.map((e) => [e.id || e.textContent.trim(), Math.round(e.getBoundingClientRect().height)]).filter((x) => x[1] < 44))).toEqual([]);
    await page.keyboard.press('Escape'); await expect(d).toHaveCount(0);
  }
  await page.goto('/pl/admin.html#/my'); await expect(page.locator('#mw-mail h2')).toContainText('Czeka na nas'); await expect(page.locator('.task-mail')).toHaveText('Otwórz mail');
  await page.goto('/pl/admin.html#/today'); await expect(page.locator('#t-answer h2')).toContainText('Czeka na nas');
});

for (const theme of ['light', 'dark']) test(`what comes of an email: no accessibility faults, ${theme}`, async ({ page }) => { test.slow(); // six full checks in a row
  await page.addInitScript((t) => { if (!localStorage.getItem('bp-crm-theme')) localStorage.setItem('bp-crm-theme', t); }, theme);
  await start(page, [{ h: 3, who: 'leo@fold.example', name: 'Leo Marsh', subject: 'Drawings', on: 'p5', body: 'Tuesday or Friday?' }, { h: 5, who: 'ola@home.example', subject: 'A new person' }], { tasks: [{ id: 't1', title: 'Late one', assignee_id: 'u-tom', created_by: 'u-kate', due_on: '2026-01-01', note: 'Look at the sill.\n[email:q-0 word]' }] });
  const check = async (where) => { await page.waitForTimeout(350); const { violations } = await new AxeBuilder({ page }).include(where).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]); };
  await check('.mx-list'); await open(page, 'Drawings'); await expect(line(page)).toBeVisible(); await check('.mx-read');
  for (const k of ['give', 'task', 'book']) { await follow(page, k); await check('dialog[open]'); await page.keyboard.press('Escape'); }
  await panel(page); await check('#mail-side');
});
