// The panel beside an open conversation (mail-side.js) and going on to the next one (mail-next.js), in demo mode.
import AxeBuilder from '@axe-core/playwright';
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const width = (page) => page.viewportSize()?.width || 0;
const wide = (page) => width(page) >= 1100;
const q = (page, k) => page.locator(`[data-mx-queue="${k}"]`);
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const side = (page) => page.locator('#mail-side');
const part = (page, s) => side(page).locator(`[data-s="${s}"]`);
const toggle = (page) => page.locator('[data-ms-toggle]');
const state = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const toast = (page, text) => page.locator('.toast', { hasText: text });
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

// p5 (Kitchen extension doors) with a client, an order, two tasks and a note; emails: hours ago, who, subject.
const start = async (page, mails, { contacts = [], hash = '#/mail', path = '/admin.html', after = '' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, cs, d, how]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), me = s.users.find((u) => u.role === 'staff').id;
    const p5 = s.projects.find((p) => p.name === 'Kitchen extension doors').id;
    s.mailQueueFrom = at(24 * 60); s.mailContacts = cs;
    s.companies = [{ id: 'co1', name: 'Okna Demo', kind: 'supplier', email: 'biuro@okna.example', phone: '+48 600 100 200' }];
    s.people = [{ id: 'pe1', full_name: 'Sam Green', email: 'sam@green.example', phone: '07700 900123', company_id: null }];
    s.projectPeople = [{ project_id: p5, person_id: 'pe1', role: 'contact', is_main: true }];
    s.costs = [{ id: 'c1', project_id: p5, supplier: 'Okna Demo', amount: 9000, currency: 'GBP', category: 'production', status: 'accepted', po_number: 'PO-0007', ordered_at: at(200), sent_on: d[0], confirmed_on: d[0], eta: d[2], created_at: at(220) }];
    s.tasks = [{ id: 't1', title: 'Confirm access', kind: 'call', due_on: d[0], assignee_id: me, project_id: p5, created_at: at(50) }, { id: 't2', title: 'Send the revised drawings', kind: 'task', due_on: d[1], assignee_id: null, project_id: p5, created_at: at(50) }];
    s.messages.push({ id: 'n1', project_id: p5, author_id: me, body: 'Client prefers calls after 4 pm.', internal: true, created_at: at(30) });
    s.mail = list.map(({ h, out, who, on, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: on ? p5 : null, sent_at: at(h), ...m }));
    localStorage.setItem(k, JSON.stringify(s)); if (how) localStorage.setItem('bp-mail-after', how);
  }, [KEY, mails, contacts, [day(-3), day(2), day(9)], after]);
  await page.goto('about:blank');
  await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mx]')).toBeVisible();
};
// With room beside the conversation it is open by itself; over the list and on a phone it is asked for.
const open = async (page, text) => { await row(page, text).first().click(); await expect(toggle(page)).toBeVisible(); if (await toggle(page).getAttribute('aria-expanded') === 'false') await toggle(page).click(); await expect(side(page)).toBeVisible(); await expect(side(page).locator('[aria-busy]')).toHaveCount(0); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

const colleague = async (page) => { const other = await page.context().newPage(); await other.goto('/admin.html#/mail'); await other.locator('[data-demo-login="staff"]').click(); await expect(other.locator('[data-mx]')).toBeVisible(); return other; };

const SAM = { h: 3, who: 'sam@green.example', subject: 'What is included?', on: true };
// Waiting for us: the one that has waited longest is on top.
const THREE = [{ h: 3, who: 'a@one.example', subject: 'First' }, { h: 2, who: 'b@two.example', subject: 'Second' }, { h: 1, who: 'c@three.example', subject: 'Third' }];

test('side panel: the project beside the email, with the money as the project page says it', async ({ page }) => {
  await start(page, [SAM, { h: 60, who: 'sam@green.example', subject: 'Parking on the day', on: true }]);
  await open(page, 'What is included?');
  await expect(side(page).locator('#ms-h')).toHaveText('Kitchen extension doors');
  await expect(part(page, 'head')).toContainText('Confirm access');
  await expect(part(page, 'people').locator('a[href="tel:07700900123"]')).toBeVisible();
  await expect(part(page, 'people')).toContainText('in this conversation');
  await expect(part(page, 'offer')).toContainText('£19,400');
  await expect(part(page, 'offer')).toContainText('Accepted');
  await expect(part(page, 'money')).toContainText('£16,296');
  await expect(part(page, 'dates')).toContainText('PO-0007');
  await expect(part(page, 'orders')).toContainText('Promised for');
  await expect(part(page, 'docs')).toContainText('Final drawings');
  await expect(part(page, 'docs').locator('[data-k="docs"]')).toHaveAttribute('href', /\?fromMail=q-0&tab=documents$/);
  await expect(part(page, 'mails').locator('a')).toHaveText(/Parking on the day/);
  await expect(part(page, 'notes')).toContainText('after 4 pm');
  const paid = await part(page, 'money').locator('strong').first().innerText();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  await part(page, 'head').locator('.ms-ref a').click();
  await expect(page).toHaveURL(/#\/p\//);
  await expect(page.locator('[data-back-to-mail]')).toHaveAttribute('href', '#/mail/q-0');
  await expect(page.locator('#mail-side, .ms-wrap')).toHaveCount(0);
  await page.goto(`${page.url().split('?')[0]}?tab=overview`);
  await expect(page.locator('main')).toContainText(paid);
});

test('side panel: the key I and the button; closed is remembered beside the email, a sheet gives the keyboard back', async ({ page }) => {
  if (wide(page)) await page.setViewportSize({ width: 1720, height: 900 });
  await start(page, [SAM]);
  await row(page, 'What is included?').click();
  if (wide(page)) {
    await expect(side(page)).toBeVisible(); await expect(toggle(page)).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('i'); await expect(side(page)).toHaveCount(0); await expect(toggle(page)).toHaveAttribute('aria-expanded', 'false');
    await page.reload(); await expect(page.locator('#mx-subj')).toBeVisible(); await expect(side(page)).toHaveCount(0);
    await toggle(page).click(); await expect(side(page)).toBeVisible();
    await page.reload(); await expect(side(page)).toBeVisible();
    return;
  }
  await expect(side(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(page.locator('.ms-wrap[aria-modal="true"]')).toBeVisible();
  await expect(side(page).locator('#ms-h')).toBeFocused();
  expect(await page.evaluate(() => document.querySelector('main').closest('[inert]') !== null)).toBe(true);
  await page.keyboard.press('Escape');
  await expect(side(page)).toHaveCount(0); await expect(toggle(page)).toBeFocused();
  expect(await page.evaluate(() => document.querySelectorAll('[inert]').length)).toBe(0);
});

test('side panel: on a laptop it fits beside the list and the email; with the names in the menu it lies over the list', async ({ page }) => {
  test.skip(!wide(page), 'a phone has the sheet');
  await page.setViewportSize({ width: 1280, height: 720 });
  await start(page, [SAM]);
  await row(page, 'What is included?').click();
  // Round 4: the menu is folded to icons here, so the four columns stand side by side.
  await expect(side(page)).toHaveAttribute('data-mode', 'beside');
  const [l, m, s] = [await page.locator('.mx-list').boundingBox(), await page.locator('.mx-thread').boundingBox(), await side(page).boundingBox()];
  expect(l.x + l.width).toBeLessThanOrEqual(m.x + 1); expect(m.x + m.width).toBeLessThanOrEqual(s.x + 1); expect(s.x + s.width).toBeLessThanOrEqual(1280);
  expect(m.width).toBeGreaterThanOrEqual(470);
  // A long letter scrolls to its end beside the panel, and a short one still fills the pane.
  const tall = () => page.evaluate(() => { const t = document.querySelector('.mx-thread'); return { cut: t.scrollHeight - t.clientHeight, fills: t.clientHeight >= document.querySelector('.mx-read').clientHeight }; });
  expect(await tall()).toEqual({ cut: 0, fills: true });
  await page.locator('.mx-text').first().evaluate((el) => { el.append(Object.assign(document.createElement('div'), { style: 'height:3000px' })); });
  expect(await tall()).toEqual({ cut: 0, fills: true });
  await page.locator('[data-menu-fold]').click();
  await expect(side(page)).toHaveCount(0);
  await toggle(page).click();
  await expect(side(page)).toHaveAttribute('data-mode', 'over');
  const [a, b] = [await side(page).boundingBox(), await page.locator('.mx-thread').boundingBox()];
  expect(a.x + a.width).toBeLessThanOrEqual(b.x);
  await page.keyboard.press('Escape'); await expect(side(page)).toHaveCount(0);
  await expect(toggle(page)).toBeFocused();
});

test('side panel: the quotation goes into a reply in one click; a supplier is never offered the client’s prices', async ({ page }) => {
  await start(page, [SAM, { h: 5, who: 'biuro@okna.example', subject: 'Which drawing?', on: true }], { contacts: [{ id: 'mc1', match: '@okna.example', kind: 'supplier', label: 'Okna Demo', project_id: null }] });
  await open(page, 'What is included?');
  await part(page, 'offer').locator('[data-ms="attach"]').click();
  await expect(page.locator('.mx-compose')).toBeVisible();
  await expect(page.locator('.mx-compose')).toContainText(/kitchen extension doors/i);
  await expect(side(page).locator('visible=true')).toHaveCount(wide(page) ? 1 : 0); // the sheet makes way, the panel stays beside the letter
  await page.goto('about:blank'); await page.goto('/admin.html#/mail');
  await q(page, 'all').click();
  await open(page, 'Which drawing?');
  await expect(part(page, 'docs').locator('[data-ms="attach"]')).toHaveCount(1); // the drawing
  await expect(part(page, 'offer').locator('[data-ms="open"]')).toBeVisible();
  await expect(part(page, 'offer').locator('[data-ms="attach"]')).toHaveCount(0);
});

test('side panel: a task from the email with Undo, a task ticked off, a note for the team only', async ({ page }) => {
  await start(page, [SAM]);
  await open(page, 'What is included?');
  await part(page, 'tasks').locator('[data-ms="task"]').click();
  await expect(page.locator('#ms-task')).toBeFocused();
  await expect(page.locator('#ms-task')).toHaveValue(/What is included\?/);
  await page.locator('#ms-task').fill(''); await page.locator('#ms-task').press('Enter');
  await expect(page.locator('#ms-task')).toHaveAttribute('aria-invalid', 'true');
  await page.locator('#ms-task').fill('Answer Sam about the threshold'); await page.locator('#ms-due').fill(day(1)); await page.locator('#ms-task').press('Enter');
  await expect(part(page, 'tasks')).toContainText('Answer Sam about the threshold');
  const made = (await state(page)).tasks.find((t) => t.title === 'Answer Sam about the threshold');
  expect(made.due_on).toBe(day(1)); expect(made.note).toContain('What is included?');
  await toast(page, 'Task added').getByRole('button', { name: 'Undo' }).click();
  await expect(part(page, 'tasks')).not.toContainText('Answer Sam about the threshold');
  await part(page, 'tasks').locator('[data-task="t2"] input').check();
  await expect(part(page, 'tasks').locator('[data-task="t2"]')).toHaveCount(0);
  await page.locator('#ms-note').fill('He wants the low threshold.'); await page.locator('#ms-note').press('Control+Enter');
  await expect(part(page, 'notes')).toContainText('He wants the low threshold.');
  await expect(page.locator('#ms-note')).toHaveValue('');
  expect((await state(page)).messages.find((m) => m.body === 'He wants the low threshold.').internal).toBe(true);
});

test('side panel: a queued task or note offers no success message or Undo', async ({ page }) => {
  await start(page, [SAM]);
  await open(page, 'What is included?');
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    store.addTask = async () => null;
    store.addMessage = async () => null;
  });
  await part(page, 'tasks').locator('[data-ms="task"]').click();
  await page.locator('#ms-task').fill('Review the threshold');
  await page.locator('#ms-task').press('Enter');
  await expect(page.locator('[data-ms-task]')).toBeHidden();
  await expect(toast(page, 'Task added.')).toHaveCount(0);
  await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toHaveCount(0);

  await page.locator('#ms-note').fill('Follow up tomorrow.');
  await page.locator('[data-ms-note]').getByRole('button', { name: 'Add note' }).click();
  await expect(page.locator('#ms-note')).toHaveValue('');
  await expect(toast(page, 'Note added.')).toHaveCount(0);
  await expect(page.locator('.toast').getByRole('button', { name: 'Undo' })).toHaveCount(0);
});

test('side panel: what is typed and where it is scrolled survive a refresh of the screen', async ({ page }) => {
  await start(page, [SAM]);
  await open(page, 'What is included?');
  await page.locator('#ms-note').fill('Half a sentence'); await page.locator('#ms-note').focus();
  const at = await side(page).evaluate((e) => e.scrollTop); expect(at).toBeGreaterThan(0);
  // A colleague adds a note in another window.
  const other = await colleague(page);
  await other.evaluate(async () => { const { store } = await import('/js/portal/store.js'); const p = (await store.listProjects()).find((x) => x.name === 'Kitchen extension doors'); await store.addMessage(p.id, 'From the other window', true); });
  await other.close();
  await expect(part(page, 'notes')).toContainText('From the other window');
  await expect(page.locator('#ms-note')).toHaveValue('Half a sentence'); await expect(page.locator('#ms-note')).toBeFocused();
  expect(Math.abs(await side(page).evaluate((e) => e.scrollTop) - at)).toBeLessThan(120);
});

test('side panel: an unknown sender is named and put where they belong, each with Undo', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }]);
  await open(page, 'Six windows');
  await expect(part(page, 'head')).toContainText('New person'); await expect(part(page, 'head')).toContainText('@home.example');
  await side(page).locator('[data-ms="person"]').click();
  await expect(toast(page, 'Companies and people')).toBeVisible();
  await expect(part(page, 'head')).toContainText('In our contacts');
  expect((await state(page)).people.find((p) => p.email === 'ola@home.example').full_name).toBe('ola');
  await toast(page, 'Companies and people').getByRole('button', { name: 'Undo' }).click();
  await expect(part(page, 'head')).toContainText('New person');
  await side(page).locator('[data-kind="supplier"]').click();
  await expect(toast(page, 'Marked as a supplier')).toBeVisible();
  await expect.poll(async () => (await state(page)).mailContacts.map((c) => [c.match, c.kind])).toEqual([['@home.example', 'supplier']]);
  await toast(page, 'Marked as a supplier').getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await state(page)).mailContacts).toEqual([]);
  expect((await state(page)).projects.some((p) => p.name === 'Six windows')).toBe(false);
  // One button for it, over the email; where the panel is a sheet and covers that one, it is in the panel.
  const sheet = await page.locator('.ms-wrap').count() > 0;
  await expect(side(page).locator('[data-ms="start"]')).toHaveCount(sheet ? 1 : 0);
  await page.locator(sheet ? '[data-ms="start"]' : '[data-mx-project]').click();
  await expect(page.locator('[data-mc-proj]')).toContainText('Six windows');
});

test('side panel: a free mailbox is marked by its address, never by its domain', async ({ page }) => {
  await start(page, [{ h: 3, who: 'okna.jan@gmail.com', subject: 'Prices' }]);
  await open(page, 'Prices');
  await side(page).locator('[data-kind="supplier"]').click();
  await expect.poll(async () => (await state(page)).mailContacts.map((c) => c.match)).toEqual(['okna.jan@gmail.com']);
});

test('side panel: when the project cannot be read it says so, and trying again works', async ({ page }) => {
  if (wide(page)) await page.setViewportSize({ width: 1720, height: 900 });
  await start(page, [SAM]);
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'), was = store.getProject; store.getProject = async (id) => { if (!window.__ok) throw new Error('Something went wrong. Please try again.'); return was.call(store, id); }; });
  await row(page, 'What is included?').click(); if (!wide(page)) await toggle(page).click();
  await expect(side(page).locator('[role="alert"]')).toContainText('Something went wrong');
  await expect(page.locator('#mx-subj')).toHaveText('What is included?');
  await page.evaluate(() => { window.__ok = true; });
  await side(page).locator('[data-ms="again"]').click();
  await expect(part(page, 'offer')).toContainText('£19,400');
});

test('next: closing opens the next one, Undo brings the closed one back, the last one says the list has ended', async ({ page }) => {
  await start(page, THREE);
  await row(page, 'Second').click();
  await page.locator('[data-mx-handled]').first().click();
  await expect(page.locator('#mx-subj')).toHaveText('Third');
  await expect(page.locator('[data-mn]')).toContainText('“Second”: no reply needed.');
  await expect(page.locator('#mx-subj')).toBeFocused();
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  for (const left of ['Third', 'First']) { await page.waitForTimeout(500); await page.locator('[data-mx-handled]').first().click(); await expect(page.locator('#mx-subj')).toHaveText(left); }
  await page.waitForTimeout(500); await page.locator('[data-mx-handled]').first().click();
  await expect(page.locator('#mx-subj')).toHaveCount(0);
  if (wide(page)) await expect(page.locator('[data-mn]')).toContainText('That was the last one');
  await expect(page.locator('.mx-list')).toBeVisible();
});

test('next: a double click closes one conversation, not two', async ({ page }) => {
  await start(page, THREE);
  await row(page, 'First').click();
  await page.locator('[data-mx-handled]').first().dblclick();
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await page.waitForTimeout(600);
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  expect((await state(page)).mail.find((m) => m.subject === 'Second').dismissed).toBe(false);
});

test('next: a person can choose to stay, and then the next one is one click away', async ({ page }) => {
  await start(page, THREE);
  await row(page, 'First').click();
  await page.locator('[data-mx-handled]').first().click();
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await page.locator('[data-mn-how="stay"]').click();
  await expect(page.locator('[data-mn]')).toContainText('From now on it stays open.');
  await page.waitForTimeout(500); // a click right after going on is held back (the test above)
  await page.locator('[data-mx-handled]').first().click();
  await expect(page.locator('[data-mn-next]')).toContainText('Third');
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await page.reload(); await expect(page.locator('#mx-subj')).toHaveText('Second');
  expect(await page.evaluate(() => localStorage.getItem('bp-mail-after'))).toBe('stay');
});

test('next: put off goes on too; a conversation that left the list by itself stays under the reader', async ({ page }) => {
  await start(page, THREE);
  await row(page, 'First').click();
  await page.locator('[data-mc="state"] > summary').click();
  await page.locator('[data-mx-later]').first().click();
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await expect(page.locator('[data-mn]')).toContainText('put off until');
  // A colleague closes the one being read.
  const other = await colleague(page);
  await row(other, 'Second').click(); await other.locator('[data-mx-handled]').first().click(); await expect(other.locator('#mx-subj')).toHaveText('Third'); await other.close();
  await expect(page.locator('[data-mn]')).toContainText('No longer in this list.');
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await page.locator('[data-mn-next]').click();
  await expect(page.locator('#mx-subj')).toHaveText('Third');
});

test('next: an answer sent goes on, also when it only acknowledges and the client still waits', async ({ page }) => {
  await start(page, THREE);
  const send = async (full) => {
    await page.locator('[data-mx-act="reply"]').first().click();
    await page.locator('#mx-c-text').press('Control+Home'); await page.locator('#mx-c-text').pressSequentially('Thank you.');
    await page.locator('[data-mx-review]').click(); if (full) await page.locator('[data-mx-fullreply]').check();
    await page.locator('[data-mx-send]').click(); await expect(page.locator('[data-mx-compose]')).toHaveCount(0);
  };
  await row(page, 'First').click();
  await send(false);
  // Round 3: it stays in the queue, and the person goes on all the same; the line says so and leads back.
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await expect(page.locator('[data-mn]')).toContainText('“First”: sent, still waiting for us.');
  if (!wide(page)) await page.locator('[data-mx-back]').click();
  await expect(row(page, 'First')).toContainText('an answer was promised');
  await row(page, 'First').click(); await expect(page.locator('[data-mx-state]')).toContainText('An answer was promised');
  await send(true);
  await expect(page.locator('#mx-subj')).toHaveText('Second');
  await expect(page.locator('[data-mn]')).toContainText('“First”: sent.');
});

for (const theme of ['light', 'dark']) test(`side panel: no accessibility faults, ${theme}`, async ({ page }) => {
  await page.evaluate((t) => localStorage.setItem('bp-crm-theme', t), theme);
  await start(page, [SAM, { h: 4, who: 'ola@home.example', subject: 'Six windows' }]);
  const check = async () => { await page.waitForTimeout(350); const { violations } = await new AxeBuilder({ page }).include('#mail-side').withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa']).analyze(); expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]); };
  await open(page, 'What is included?'); await part(page, 'tasks').locator('[data-ms="task"]').click(); await check();
  if (!wide(page)) { await page.keyboard.press('Escape'); await page.locator('[data-mx-back]').click(); } else if (await side(page).getAttribute('data-mode') === 'over') await page.keyboard.press('Escape');
  await open(page, 'Six windows'); await check();
});

test('next and side panel in Polish', async ({ page }) => {
  await start(page, [SAM, ...THREE], { path: '/pl/admin.html' });
  await open(page, 'What is included?');
  await expect(part(page, 'offer')).toContainText('Aktualna oferta'); await expect(part(page, 'notes')).toContainText('Widzi je tylko zespół.');
  expect(await side(page).innerText()).not.toMatch(/Quotation|Payments|Team notes|Supplier orders|Next move/);
  if (!wide(page)) await page.keyboard.press('Escape');
  await page.locator('[data-mx-handled]').first().click();
  await expect(page.locator('[data-mn]')).toContainText(/nie wymaga odpowiedzi/);
});
