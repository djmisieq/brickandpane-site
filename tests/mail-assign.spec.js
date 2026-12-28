// The CRM strip over an open email (js/portal/mail-crm.js, 26.12.2026): project, person, stage and status changed in
// place, each with a way back. Demo mode; nothing here reaches a mailbox or a client.
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
const db = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const mail = async (page, i = 0) => (await db(page)).mail.find((m) => m.id === `q-${i}`);
const chip = (page, k) => page.locator(`[data-mc="${k}"] > summary`);
const opts = (page) => page.locator('.mc-list [role="option"]');
const undo = (page) => page.locator('.toast .toast-btn', { hasText: /Undo|Cofnij/ });
// The demo's own projects, and these emails: hours ago, who, subject; "out" is ours.
const start = async (page, mails, { hash = '#/mail/q-0', path = '/admin.html', contacts = [], edit = '' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, cs, change]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    s.mailQueueFrom = at(24 * 60); s.mailContacts = cs;
    s.mail = list.map(({ h, out, who, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: null, sent_at: at(h), ...m }));
    const p = (ref) => s.projects.find((x) => x.ref === ref);
    if (change === 'filed') s.mail.forEach((m) => { m.project_id = p('BP-2026-0004').id; });
    if (change === 'nobody') { s.mail.forEach((m) => { m.project_id = p('BP-2026-0004').id; }); p('BP-2026-0004').assignee_id = null; s.additionalProjectOwners = {}; }
    if (change === 'earlier') s.mail[1].project_id = p('BP-2026-0005').id;
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, mails, contacts, edit]);
  await page.goto('about:blank');
  await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mc-strip]')).toBeVisible();
};
const pid = async (page, ref) => (await db(page)).projects.find((p) => p.ref === ref).id;
// What is checked here is the finished conversation itself, so it stays open ("Stay on it from now on"); going on to the
// next one, which is how it starts, has its own tests in mail-side.spec.js.
// On a phone the rarer actions stand behind "More" in the bar at the bottom (round 4).
const more = async (page) => { if (page.viewportSize().width < 768) await page.locator('.mx-acts .mx-more > summary').click(); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('bp-mail-after', 'stay'); }); });

test('strip: a reference in the subject is offered in one click, says why, files the whole conversation and undoes it', async ({ page }) => {
  await start(page, [{ h: 5, who: 'new@studio.test', subject: 'BP-2026-0004 access' }, { h: 2, who: 'new@studio.test', subject: 'Re: BP-2026-0004 access', in_reply_to: '<q-0@demo>' }]);
  await expect(chip(page, 'project')).toContainText('Not on a project');
  const guess = page.locator('[data-mc-file]');
  await expect(guess).toContainText('BP-2026-0004'); await expect(guess).toContainText('reference in the subject');
  expect((await mail(page)).project_id).toBeNull(); // a suggestion files nothing
  await guess.click();
  await expect(chip(page, 'project')).toContainText('BP-2026-0004');
  const id = await pid(page, 'BP-2026-0004');
  expect([(await mail(page, 0)).project_id, (await mail(page, 1)).project_id]).toEqual([id, id]);
  await undo(page).click();
  await expect(chip(page, 'project')).toContainText('Not on a project');
  expect([(await mail(page, 0)).project_id, (await mail(page, 0)).auto_off]).toEqual([null, false]);
});

test('strip: P opens the picker, the arrows and Enter choose; it finds by number, client and address', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, [{ h: 2, who: 'someone@nowhere.test', subject: 'Hello' }]);
  await page.locator('.mx-read').click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('p');
  const q = page.locator('[data-mc-q]');
  await expect(q).toBeFocused(); await expect(q).toHaveValue('');
  // No reason, no choice made for me: Enter does nothing yet.
  await expect(opts(page).first()).toHaveAttribute('aria-selected', 'false');
  await page.keyboard.press('Enter'); expect((await mail(page)).project_id).toBeNull();
  await q.fill('anna clarke'); await expect(opts(page).filter({ hasText: 'Hartley Road' })).toHaveCount(1);
  await q.fill('walthamstow'); await expect(opts(page).first()).toContainText('BP-2026-0005');
  await q.fill('BP/2026/5'); await expect(opts(page).first()).toContainText('BP-2026-0005');
  await q.fill('4'); await expect(opts(page).first()).toContainText('BP-2026-0004');
  await expect(opts(page).first()).toHaveAttribute('aria-selected', 'true');
  await page.keyboard.press('Enter');
  await expect(chip(page, 'project')).toContainText('BP-2026-0004');
  await expect(chip(page, 'project')).toBeFocused();
  await page.keyboard.press('Enter'); await expect(q).toBeFocused();
  await page.keyboard.press('Escape'); await expect(q).toBeHidden(); await expect(chip(page, 'project')).toBeFocused();
});

test('strip: reopening the picker files on the displayed project rather than the previous search', async ({ page }) => {
  await start(page, [{ h: 2, who: 'new@studio.test', subject: 'BP-2026-0004 access' }]);
  await chip(page, 'project').click();
  const q = page.locator('[data-mc-q]');
  await q.fill('0005');
  await expect(opts(page).first()).toContainText('BP-2026-0005');
  await page.keyboard.press('Escape');
  await expect(q).toBeHidden();
  await chip(page, 'project').click();
  await expect(q).toHaveValue('');
  await expect(opts(page).first()).toContainText('BP-2026-0004');
  await opts(page).first().click();
  await expect(chip(page, 'project')).toContainText('BP-2026-0004');
  expect((await mail(page)).project_id).toBe(await pid(page, 'BP-2026-0004'));
});

test('strip: an earlier email with the same person and the same company are reasons; a public mailbox is not', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Glass thickness' }, { h: 90, who: 'jo@builders.test', subject: 'Delivery day' }, { h: 1, who: 'max@builders.test', subject: 'Handles' }, { h: 1, who: 'a@gmail.com', subject: 'Sills' }, { h: 95, who: 'b@gmail.com', subject: 'Vents' }], { edit: 'earlier' });
  await expect(page.locator('[data-mc-file]')).toContainText('an earlier email with them is there');
  await expect(page.locator('[data-mc-file]')).toContainText('BP-2026-0005');
  await page.goto('/admin.html#/mail/q-2'); await expect(page.locator('#mx-subj')).toHaveText('Handles');
  await expect(page.locator('[data-mc-file]')).toHaveCount(0); // the company alone is not enough for one click
  await chip(page, 'project').click();
  await expect(opts(page).first()).toContainText('the same company: @builders.test');
  await page.evaluate(([k]) => { const s = JSON.parse(localStorage.getItem(k)); s.mail[4].project_id = s.projects[0].id; localStorage.setItem(k, JSON.stringify(s)); }, [KEY]);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail/q-3'); await expect(page.locator('#mx-subj')).toHaveText('Sills');
  await chip(page, 'project').click();
  await expect(page.locator('.mc-o-w')).toHaveCount(0);
});

test('strip: moved to another project and taken off it, both undone', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed' });
  const four = await pid(page, 'BP-2026-0004'), five = await pid(page, 'BP-2026-0005');
  await chip(page, 'project').click(); await expect(page.locator('.mc-links a').first()).toHaveAttribute('href', `#/p/${four}?fromMail=q-0`); await page.locator('[data-mc-q]').fill('0005'); await opts(page).first().click();
  await expect(chip(page, 'project')).toContainText('BP-2026-0005'); expect((await mail(page)).project_id).toBe(five);
  await undo(page).click();
  await expect(chip(page, 'project')).toContainText('BP-2026-0004');
  await chip(page, 'project').click(); await opts(page).filter({ hasText: 'Take it off the project' }).click();
  await expect(chip(page, 'project')).toContainText('Not on a project'); expect((await mail(page)).auto_off).toBe(true);
  await undo(page).click();
  await expect(chip(page, 'project')).toContainText('BP-2026-0004'); expect((await mail(page)).project_id).toBe(four);
});

test('strip: opening a project from the mail gives a way back to the same conversation', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles and trims' }], { edit: 'filed' });
  const id = await pid(page, 'BP-2026-0004');
  await chip(page, 'project').click();
  const documents = page.locator('.mc-links a', { hasText: 'Documents' });
  await expect(documents).toHaveAttribute('href', `#/p/${id}?fromMail=q-0&tab=documents`);
  await documents.click();
  await expect(page.locator('#tab-documents')).toHaveAttribute('aria-selected', 'true');
  const back = page.locator('[data-back-to-mail]');
  await expect(back).toHaveAttribute('href', '#/mail/q-0');
  await page.reload();
  await back.click();
  await expect(page.locator('#mx-subj')).toHaveText('Handles and trims');
  await expect(chip(page, 'project')).toContainText('BP-2026-0004');
});

test('strip: a new project can be started directly beside a strong suggestion and survives reload', async ({ page }) => {
  await start(page, [
    { h: 5, who: 'new@studio.test', subject: 'BP-2026-0004 and another house' },
    { h: 3, out: true, who: 'new@studio.test', subject: 'Re: Another house', in_reply_to: '<q-0@demo>' },
  ]);
  const original = (await db(page)).projects.length;
  await expect(page.locator('[data-mc-file]')).toContainText('BP-2026-0004');
  await page.locator('[data-mx-project]').click();
  await expect(chip(page, 'project')).toContainText('another house');
  await expect(page.locator('#mx-made-name')).toBeVisible();
  const project = (await mail(page)).project_id;
  expect(project).toBeTruthy();
  expect((await mail(page, 1)).project_id).toBe(project);
  await page.reload();
  await expect(chip(page, 'project')).toContainText('another house');
  await expect(page.locator('[data-mx-project]')).toHaveCount(0);
  expect((await mail(page)).project_id).toBe(project);
  expect((await db(page)).projects.length).toBe(original + 1);
});

test('strip: a supplier reply does not hide project creation from the client’s email', async ({ page }) => {
  await start(page, [
    { h: 5, who: 'new@studio.test', subject: 'Roof at Orchard House' },
    { h: 2, who: 'jan@okna.test', subject: 'Re: Roof at Orchard House', in_reply_to: '<q-0@demo>' },
  ], { contacts: [{ id: 'c1', match: '@okna.test', kind: 'supplier', label: '', project_id: null }] });
  await page.locator('[data-mx-project]').click();
  await expect(chip(page, 'project')).toContainText('Roof at Orchard House');
  const state = await db(page), project = (await mail(page)).project_id;
  expect(state.invites.find((i) => i.project_id === project)?.email).toBe('new@studio.test');
  expect((await mail(page, 1)).project_id).toBe(project);
});

test('strip: a project starts from the end of the picker, and is not offered where it is not allowed', async ({ page }) => {
  await start(page, [{ h: 2, who: 'new@studio.test', subject: 'BP-2026-0004 and another house' }, { h: 1, who: 'jan@okna.test', subject: 'Price list' }], { contacts: [{ id: 'c1', match: '@okna.test', kind: 'supplier', label: '', project_id: null }] });
  await chip(page, 'project').click();
  await expect(opts(page).last()).toContainText('Start a project');
  await opts(page).last().click();
  await expect(chip(page, 'project')).toContainText('another house');
  await expect(page.locator('#mx-made-name')).toBeVisible();
  await page.goto('/admin.html#/mail/q-1'); await expect(page.locator('#mx-subj')).toHaveText('Price list');
  await chip(page, 'project').click();
  await expect(opts(page).filter({ hasText: 'Start a project' })).toHaveCount(0);
});

test('strip: "Take it" in one click, a colleague in two, undone; who looks after the project is a separate thing', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'nobody' });
  await page.locator('[data-mc-take]').click();
  await expect(chip(page, 'person')).toContainText('Tom'); await expect(page.locator('[data-mc-take]')).toHaveCount(0);
  await chip(page, 'person').click(); await page.locator('[data-mc-who="u-kate"]').click();
  await expect(chip(page, 'person')).toContainText('Kate'); await expect(page.locator('.toast')).toContainText('has been told');
  await undo(page).click(); await expect(chip(page, 'person')).toContainText('Tom'); expect((await mail(page)).assignee_id).toBe('u-tom');
  // Answering did not make anybody the owner of the project.
  expect((await db(page)).projects.find((p) => p.ref === 'BP-2026-0004').assignee_id).toBeNull();
  await chip(page, 'person').click();
  await expect(page.locator('.mc-own')).toContainText('Nobody looks after the project yet');
  await page.locator('[data-mc-own]').click();
  await expect(page.locator('.toast')).toContainText('You look after BP-2026-0004 now');
  await chip(page, 'person').click(); await expect(page.locator('.mc-own')).toContainText('Looks after the project: Tom Reid'); await expect(page.locator('[data-mc-own]')).toHaveCount(0);
});

test('strip: the next stage is one click and one confirmation; the client is not told unless ticked', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed' });
  await expect(chip(page, 'stage')).toContainText('Technical review');
  // Beside the email on a computer, under More on a phone; a tablet has it first in the menu of stages.
  const w = page.viewportSize().width;
  if (w < 768) { await more(page); await page.locator('[data-mc-next]').click(); } else if (w >= 1100) await page.locator('[data-ms="next"]').click(); else { await chip(page, 'stage').click(); await page.keyboard.press('Enter'); }
  const d = page.locator('dialog.qd-stage');
  await expect(d.locator('#qs-stage')).toHaveValue('clarification'); await expect(d.locator('[name="visible"]')).not.toBeChecked();
  await expect(d.locator('[data-stage-preview]')).toContainText('The stage and next step are visible in the portal. The note stays internal.');
  await expect(d.locator('button[type="submit"]')).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(d).toHaveCount(0); await expect(chip(page, 'stage')).toContainText('Questions to client');
  const s = await db(page), p = s.projects.find((x) => x.ref === 'BP-2026-0004'), ev = s.events.filter((e) => e.project_id === p.id).pop();
  expect([p.stage, ev.visible_to_client, s.internal[p.id].waiting_on]).toEqual(['clarification', false, 'client']); // as on the project page
});

test('strip: closing a project from an email asks what the project page asks', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed' });
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); const p = (await store.listProjects()).find((x) => x.ref === 'BP-2026-0004'); await store.addTask({ title: 'Call them', project_id: p.id, assignee_id: 'u-tom' }); });
  await chip(page, 'stage').click(); await page.locator('[data-mc-stage="closed"]').click();
  const d = page.locator('dialog.qd-stage'), go = d.locator('button[type="submit"]');
  await go.click(); await expect(d.locator('#qs-lost')).toBeFocused(); // a reason is needed
  await d.locator('#qs-lost').fill('price');
  await go.click(); await expect(d.locator('[data-close-check]')).toContainText('open task');
  await expect(chip(page, 'stage')).toContainText('Technical review');
  await go.click(); await expect(d).toHaveCount(0);
  await expect(chip(page, 'stage')).toContainText('Closed'); await expect(page.locator('[data-mc-next]')).toHaveCount(0);
  const s = await db(page), p = s.projects.find((x) => x.ref === 'BP-2026-0004'); expect(s.internal[p.id].lost_reason).toBe('price');
});

test('strip: the status says whose move it is and until when; put off, closed and undone in place', async ({ page }) => {
  await start(page, [{ h: 1, who: 'jo@builders.test', subject: 'Handles' }]);
  await expect(chip(page, 'state')).toContainText(/Waiting for us · (by|Overdue)/);
  await chip(page, 'state').click(); await page.locator('[data-mx-later="3"]').click();
  await expect(chip(page, 'state')).toContainText('Put off until');
  await undo(page).click(); await expect(chip(page, 'state')).toContainText('Waiting for us');
  await page.locator('[data-mx-handled]').click(); await expect(chip(page, 'state')).toContainText('No reply needed');
  await undo(page).click(); await expect(chip(page, 'state')).toContainText('Waiting for us');
  // A click elsewhere closes the menu.
  await chip(page, 'state').click(); await expect(page.locator('.mc-say')).toBeVisible();
  await page.locator('#mx-subj').click(); await expect(page.locator('.mc-say')).toBeHidden();
});

test('strip: T takes it, S then Enter opens the next stage, W the status', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed' });
  await page.locator('.mx-read').click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('t'); await expect(chip(page, 'person')).toContainText('Tom'); await expect(chip(page, 'person')).toBeFocused();
  await page.keyboard.press('s'); await expect(page.locator('[data-mc-stage="clarification"]')).toBeFocused();
  await page.keyboard.press('Enter'); await expect(page.locator('dialog.qd-stage #qs-stage')).toHaveValue('clarification');
  await page.keyboard.press('Escape'); await expect(page.locator('dialog.qd-stage')).toHaveCount(0);
  await page.keyboard.press('w'); await expect(page.locator('[data-mx-later="1"]')).toBeFocused();
});

test('strip: a menu opened right after another action stays open when the screen redraws under it', async ({ page }) => {
  test.skip(!wide(page), 'keyboard: the wide screen');
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed' });
  await page.keyboard.press('t'); await expect(chip(page, 'person')).toBeFocused();
  await page.keyboard.press('s'); await expect(page.locator('[data-mc-stage="clarification"]')).toBeFocused();
  await page.evaluate(() => { document.querySelector('[data-mc-strip]').dataset.old = '1'; });
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); await store.markMailRead(['q-0'], true); });
  await expect(page.locator('[data-mc-strip][data-old]')).toHaveCount(0); // drawn again
  await expect(page.locator('[data-mc-stage="clarification"]')).toBeFocused();
});

test('strip: what is typed in the picker stays when a new email redraws the screen', async ({ page }) => {
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }]);
  await chip(page, 'project').click(); await page.locator('[data-mc-q]').fill('north');
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); await store.markMailRead(['q-0'], true); });
  await page.waitForTimeout(600);
  await expect(page.locator('[data-mc-q]')).toHaveValue('north'); await expect(page.locator('[data-mc-q]')).toBeFocused();
  await expect(opts(page).first()).toContainText('Northfield');
});

test('strip: two lines on a 1280 laptop, inside the screen at 320, in Polish', async ({ page }, info) => {
  const size = info.project.name === 'mobile' ? { width: 320, height: 700 } : { width: 1280, height: 720 };
  await page.setViewportSize(size);
  await start(page, [{ h: 2, who: 'jo@builders.test', subject: 'Handles' }], { edit: 'filed', path: '/pl/admin.html' });
  await expect(page.locator('[data-mc-take]')).toHaveText('Biorę');
  if (size.width === 1280) expect((await page.locator('[data-mc-strip]').boundingBox()).height).toBeLessThanOrEqual(info.project.use.hasTouch ? 96 : 80); // two lines; 44 px each for a finger
  for (const k of ['project', 'person', 'stage', 'state']) {
    await chip(page, k).click();
    const m = await page.locator(`[data-mc="${k}"] > .mc-m`).boundingBox();
    expect(m.x).toBeGreaterThanOrEqual(0); expect(m.x + m.width).toBeLessThanOrEqual(size.width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(size.width);
    await page.keyboard.press('Escape');
  }
  const small = await page.locator('[data-mc-strip] :is(summary, button, a):visible').evaluateAll((els, min) => els.map((e) => [e.textContent.trim(), Math.round(e.getBoundingClientRect().height), Math.round(e.getBoundingClientRect().width)]).filter((x) => x[1] < min || x[2] < min), size.width === 320 ? 44 : 24);
  expect(small).toEqual([]);
});
