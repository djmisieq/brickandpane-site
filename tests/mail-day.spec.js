// A whole day on a laptop (round 5): Email behaves as one product. A redraw changes nothing under the reader, giving an
// email away finishes it, one Undo everywhere (also from the keyboard), and what a colleague cannot open is said before.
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
const MIA = { h: 5, who: 'mia@lodge.example', name: 'Mia Lodge', subject: 'Parking on the day', on: 'p5' };
// Something changed on the server: the screen is drawn again.
const redraw = async (page) => { await page.evaluate(async () => { document.querySelector('.mx-body').dataset.old = '1'; const { store } = await import('/js/portal/store.js'); await store.markMailRead(['q-9'], true); }); await expect(page.locator('.mx-body[data-old]')).toHaveCount(0); };
const as = (page, id) => page.addInitScript((x) => { if (sessionStorage.getItem('bp-portal-demo-session')) sessionStorage.setItem('bp-portal-demo-session', x); }, id);
const long = [0, 1, 2, 3].map((i) => ({ h: 40 - i * 10, who: 'sam@green.example', name: 'Sam Green', subject: 'Sill', on: 'p5', body: `Letter ${i}`, in_reply_to: i ? `<q-${i - 1}@demo>` : null }));

test('day: a redraw does not unfold the oldest email of a long conversation; a link to one email still does', async ({ page }) => {
  await start(page, long); await open(page, 'Sill');
  const opened = page.locator('.mx-msg[open]'); await expect(opened).toHaveCount(1); await expect(opened).toContainText('Letter 3');
  await redraw(page); await expect(opened).toHaveCount(1); await expect(opened).toContainText('Letter 3');
  await page.goto('about:blank'); await page.goto('/admin.html#/mail/q-1');
  await expect(opened).toHaveCount(2); await expect(opened.first()).toContainText('Letter 1');
  await opened.first().locator('summary').click(); await redraw(page); await expect(opened).toHaveCount(1); // folded by hand it stays folded
});

test('day: given to a colleague it is finished for me: the next one opens, one Undo brings it back', async ({ page }) => {
  await start(page, [SAM, MIA]); await open(page, 'Parking on the day'); await follow(page, 'give');
  await page.locator('dialog [data-mxp-who="u-kate"]').click();
  await expect(page.locator('#mx-subj')).toHaveText('What is included?');
  await expect(page.locator('[data-mn]')).toContainText('“Parking on the day”: Kate answers it.');
  expect((await state(page)).mail[1].assignee_id).toBe('u-kate');
  await page.locator('.toast.is-on').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('#mx-subj')).toHaveText('Parking on the day'); expect((await state(page)).mail[1].assignee_id).toBe(null);
});

test('day: filed from "Not on a project" the next one opens; anywhere else it stays under the reader', async ({ page }) => {
  await start(page, [{ ...SAM, on: '' }, { ...MIA, on: '' }], { hash: '#/mail?queue=loose' }); await open(page, 'Parking on the day');
  const file = async () => { await page.locator('[data-mc-proj]').click(); await page.locator('[data-mc-q]').fill('0004'); await page.locator('.mc-list [role="option"]').first().click(); };
  await file(); await expect(page.locator('#mx-subj')).toHaveText('What is included?'); await expect(page.locator('[data-mn]')).toContainText('“Parking on the day”: filed on BP-2026-0004.');
  await undo(page, 'Filed on'); await expect(page.locator('#mx-subj')).toHaveText('Parking on the day'); await expect(page.locator('[data-mc-proj]')).toContainText('Not on a project');
  await page.goto('about:blank'); await page.goto('/admin.html#/mail/q-1'); await file();
  await expect(page.locator('[data-mc-proj]')).toContainText('BP-2026-0004'); await expect(page.locator('#mx-subj')).toHaveText('Parking on the day');
});

test('day: taking it myself moves nothing', async ({ page }) => {
  await start(page, [SAM, MIA]); await open(page, 'Parking on the day'); await page.locator('[data-mx-owner]').click(); await page.locator('[data-mc-who="u-tom"]').click();
  await expect(toast(page, 'yours to answer')).toBeVisible(); await expect(page.locator('#mx-subj')).toHaveText('Parking on the day'); await expect(page.locator('[data-mn]')).toHaveCount(0);
});

test('day: an email only in my own mailbox and on no project: said before it is given away, not once it is on a project', async ({ page }) => {
  await as(page, 'u-kate');
  const own = { account: 'kate@brickandpane.co.uk', to_addrs: ['kate@brickandpane.co.uk'] };
  await start(page, [{ ...MIA, on: '', ...own }, { ...SAM, on: '' }, { h: 9, who: 'leo@fold.example', name: 'Leo', subject: 'Rev C', on: 'p5', ...own }]);
  const shut = page.locator('.mf-shut');
  await open(page, 'Parking on the day'); await page.locator('[data-mx-owner]').click(); await expect(page.locator('.mc-person .mf-shut')).toContainText('a colleague cannot open it');
  await page.locator('.mc-person [data-mf-do="give"]').click(); await expect(page.locator('dialog .mf-shut')).toContainText('File it on a project first'); await page.keyboard.press('Escape');
  for (const s of ['What is included?', 'Rev C']) { if (!wide(page)) await page.locator('[data-mx-back]').click(); await open(page, s); await expect(shut).toHaveCount(0); }
  if (!wide(page)) return;
  await page.locator('[data-mx-all]').check(); await page.keyboard.press('h'); await expect(page.locator('dialog .mf-shut')).toContainText('1 of these is only in your own mailbox');
});

test('day: whose move it is stands over Send, however long the email, on a small laptop', async ({ page }) => {
  test.skip(!wide(page), 'a laptop'); await page.setViewportSize({ width: 1280, height: 720 });
  await start(page, [SAM]); await open(page, 'What is included?'); await page.keyboard.press('r');
  await page.locator('#mx-c-text').fill('A long line of the answer.\n'.repeat(40)); await page.keyboard.press('Control+Enter');
  await expect(page.locator('[data-mx-review-step]')).toBeVisible();
  for (const s of ['[data-mx-fullreply]', '[data-ma-us]', '[data-mx-send]']) await expect(page.locator(s)).toBeInViewport({ ratio: 1 });
  const seen = await page.evaluate(() => document.querySelector('.mx-review .ma').getBoundingClientRect().top - document.querySelector('.mx-rv-text').getBoundingClientRect().top);
  expect(seen).toBeGreaterThan(80); // the letter itself is read there too, not hidden under the decision
});

test('day: Ctrl Z and U press the Undo that is on the screen, never while typing', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, [SAM, MIA]); const closed = async () => (await state(page)).mail.map((m) => !!m.handled_at);
  for (const k of ['Control+z', 'u']) {
    await open(page, 'Parking on the day'); await page.keyboard.press('e'); await expect(toast(page, 'No reply needed')).toBeVisible(); expect(await closed()).toEqual([false, true]);
    await page.locator('#mx-q').focus(); await page.keyboard.press(k === 'u' ? 'Home' : k); expect(await closed()).toEqual([false, true]);
    await page.locator('#mx-subj').focus(); await page.keyboard.press(k); await expect(toast(page, 'Undone.')).toBeVisible(); await expect.poll(closed).toEqual([false, false]);
    await expect(page.locator('#mx-subj')).toHaveText('Parking on the day');
  }
});

test('day: Undo waits under the pointer', async ({ page }) => {
  test.skip(!wide(page), 'a pointer'); test.setTimeout(60000);
  await start(page, [SAM, MIA]); await open(page, 'Parking on the day'); await page.keyboard.press('e');
  await page.locator('.toast.is-on .toast-btn').hover(); await page.waitForTimeout(12000); // longer than it stays by itself
  await expect(page.locator('.toast')).toHaveClass(/is-on/); await page.locator('.toast .toast-btn').click(); await expect(toast(page, 'Undone.')).toBeVisible();
});

test('day: another queue does not keep a conversation that is not in it', async ({ page }) => {
  test.skip(!wide(page), 'the list and the email side by side');
  await start(page, [SAM, { ...MIA, on: '' }]); await open(page, 'What is included?');
  await page.locator('[data-mx-queue="loose"]').click(); await expect(page.locator('#mx-subj')).toHaveCount(0);
  await open(page, 'Parking on the day'); await page.locator('[data-mx-queue="us"]').click(); await expect(row(page, 'What is included?')).toBeVisible(); await expect(page.locator('#mx-subj')).toHaveText('Parking on the day');
});

test('day: I join a project as the second person and leave it, both with Undo', async ({ page }) => {
  await as(page, 'u-kate'); await start(page, [SAM]); await open(page, 'What is included?'); await panel(page);
  const own = () => part(page, 'head').locator('[data-ms="owner"]').click(), says = (t) => expect(part(page, 'head').locator('.ms-own')).toHaveText(t);
  await own(); await page.getByRole('button', { name: 'I look after it too' }).click(); await says('Looks after the project: Tom Reid, Kate Nowak');
  await undo(page, 'You look after'); await says('Looks after the project: Tom Reid');
  await own(); await page.getByRole('button', { name: 'I look after it too' }).click(); await says('Looks after the project: Tom Reid, Kate Nowak');
  await own(); await page.getByRole('button', { name: 'I no longer look after it' }).click(); await says('Looks after the project: Tom Reid');
  await undo(page, 'You no longer look after'); await says('Looks after the project: Tom Reid, Kate Nowak');
});

test('day: a contact removed in the settings comes back with Undo', async ({ page }) => {
  await start(page, [SAM], { contacts: [{ id: 'c1', match: '@okna.example', label: 'Okna', kind: 'supplier', project_id: null }] });
  await page.locator('[data-mx-settings]').click(); await page.locator('[data-contact-del]').click();
  await expect(page.locator('[data-contact]')).toHaveCount(0); await undo(page, 'Contact removed: @okna.example.');
  await expect(page.locator('[data-contact]')).toContainText('@okna.example'); expect((await state(page)).mailContacts[0]).toMatchObject({ match: '@okna.example', label: 'Okna', kind: 'supplier' });
});

for (const [theme, path] of [['light', '/admin.html'], ['dark', '/pl/admin.html']]) test(`day: the shortcuts in groups, readable, no accessibility faults (${theme})`, async ({ page }) => {
  await page.goto('/login.html'); await start(page, [{ ...MIA, on: '' }], { path }); await page.evaluate((t) => localStorage.setItem('bp-crm-theme', t), theme); await page.reload();
  await open(page, 'Parking on the day');
  const faults = async (what) => { await page.waitForTimeout(350); const { violations } = await new AxeBuilder({ page }).include(what).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map((v) => [v.id, v.nodes.map((n) => n.target.join(' '))])).toEqual([]); };
  await faults('[data-mx-read]');
  await page.keyboard.press('?'); const d = page.locator('dialog.qd-keys'); await expect(d.locator('section')).toHaveCount(5);
  await expect(d).toContainText(path.startsWith('/pl') ? 'Przekaż komuś z zespołu' : 'Give it to a colleague'); await faults('dialog.qd-keys');
  expect(await d.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  const box = await d.locator('[data-keys-off]').boundingBox(), at = await d.boundingBox(); expect(box.x).toBeGreaterThan(at.x + 8);
});
