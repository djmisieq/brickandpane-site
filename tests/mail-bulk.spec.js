// Many conversations at once in the list of Email (js/portal/mail-bulk.js), in demo mode: ticking like in a mail client,
// the bar over the ticked ones, one Undo for all of it, and the same actions on a single row.
import { test, expect } from './fixtures.js';
import AxeBuilder from '@axe-core/playwright';

const KEY = 'bp-portal-demo-v5', AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const touch = (page) => page.evaluate(() => matchMedia('(hover:none)').matches);
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const li = (page, text) => page.locator('.mx-li', { hasText: text });
const bar = (page) => page.locator('[data-mx-bulkbar]');
const act = (page, k) => page.locator(`[data-mx-bulk="${k}"]`);
const toast = (page) => page.locator('.toast.is-on');
const picked = (page) => page.locator('.mx-li.is-picked .mx-row-subj');
const db = (page, fn, arg) => page.evaluate(([k, f, a]) => { const s = JSON.parse(localStorage.getItem(k)), out = new Function('s', 'a', f)(s, a); localStorage.setItem(k, JSON.stringify(s)); return out; }, [KEY, fn, arg]);
// n emails, the oldest first on "Waiting for us": One, Two, Three…; more by hand in "mails".
const NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const start = async (page, mails = NAMES.map((subject) => ({ subject })), { path = '/admin.html', edit = '' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await db(page, `const at = (h) => new Date(Date.now() - h * 3600e3).toISOString(); s.mailQueueFrom = at(9999); s.mailContacts = [];
    s.mail = a.map(({ h, out, who, ...m }, i) => ({ id: 'q-' + i, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who || 'p' + i + '@example.com', from_name: out ? 'Kate' : 'Person ' + i, to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: '<q-' + i + '@demo>', in_reply_to: null, dismissed: false, project_id: null, fresh: true, sent_at: at(h || 40 - i), ...m })); ${edit}`, mails);
  await page.goto('about:blank');
  await page.goto(`${path}#/mail`);
  await expect(page.locator('.mx-row').first()).toBeVisible();
};
// Ticks as a person would: the box on a computer, "Select" and a tap on the row on a phone.
const tick = async (page, ...names) => {
  const onTouch = await touch(page);
  if (onTouch && await page.locator('[data-mx-pick][aria-pressed="false"]').count()) await page.locator('[data-mx-pick]').click();
  for (const n of names) { if (onTouch) await row(page, n).click(); else { await row(page, n).hover(); await li(page, n).locator('[data-mx-ck]').click(); } }
};
// The store of the page itself: to slow a call down or make it fail.
const patch = (page, { ms = 0, fail = '' }) => page.evaluate(async ([wait, bad]) => {
  const { store } = await import('/js/portal/store.js'), was = store.markMailHandled.bind(store); window.calls = []; window.unpatch = () => { store.markMailHandled = was; };
  store.markMailHandled = async (id, on) => { window.calls.push(id); if (wait) await new Promise((go) => { setTimeout(go, wait); }); if (id === bad) throw new Error('We can’t reach the portal right now. Check your connection and try again.'); return was(id, on); };
}, [ms, fail]);
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('mail bulk: tick, Shift for a range, Ctrl for one more, all, X and Escape', async ({ page }) => {
  await start(page);
  test.skip(await touch(page), 'a mouse and a keyboard');
  await expect(bar(page)).toBeHidden();
  const top = (await row(page, 'Four').boundingBox()).y;
  await tick(page, 'Two');
  await expect(picked(page)).toHaveText(['Two']);
  await expect(bar(page)).toContainText('Selected: 1');
  expect((await row(page, 'Four').boundingBox()).y).toBe(top); // nothing moves under the mouse
  await expect(page).toHaveURL(/#\/mail$/); // ticking does not open
  await row(page, 'Four').click({ modifiers: ['Shift'] });
  await expect(picked(page)).toHaveText(['Two', 'Three', 'Four']);
  await row(page, 'Six').click({ modifiers: ['Control'] });
  await expect(picked(page)).toHaveText(['Two', 'Three', 'Four', 'Six']);
  await row(page, 'Three').click({ modifiers: ['Control'] });
  await expect(picked(page)).toHaveText(['Two', 'Four', 'Six']);
  await expect(page.locator('[data-mx-said]')).toHaveText('Selected: 3');
  expect(await page.locator('[data-mx-all]').evaluate((x) => x.indeterminate)).toBe(true);
  await page.locator('[data-mx-all]').check();
  await expect(bar(page)).toContainText('Selected: 6');
  await page.keyboard.press('Escape');
  await expect(picked(page)).toHaveCount(0);
  await expect(bar(page)).toBeHidden();
  // A click on the row still opens it, and X ticks the open one.
  await row(page, 'Two').click();
  await expect(page.locator('#mx-subj')).toHaveText('Two');
  await page.keyboard.press('x');
  await expect(picked(page)).toHaveText(['Two']);
  await page.keyboard.press('Shift+ArrowDown');
  await expect(picked(page)).toHaveText(['Two', 'Three']);
  await page.keyboard.press('x');
  await expect(picked(page)).toHaveText(['Two']);
  await page.keyboard.press('Control+a');
  await expect(picked(page)).toHaveCount(6);
});

test('mail bulk: the ticks survive a refresh and go with the queue, a filter or a search', async ({ page }) => {
  await start(page);
  await tick(page, 'Two', 'Five');
  // A new email comes in; a colleague closes one of the ticked ones.
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); document.querySelector('.mx-rows').dataset.old = '1'; await store.markMailHandled('q-4', true); });
  await expect(page.locator('.mx-rows[data-old]')).toHaveCount(0);
  await expect(picked(page)).toHaveText(['Two']);
  await expect(bar(page)).toContainText('Selected: 1');
  await page.locator('[data-mx-queue="loose"]').click();
  await expect(page.locator('[data-mx-queue="loose"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(picked(page)).toHaveCount(0);
  await expect(bar(page)).toBeHidden();
  await tick(page, 'One');
  await page.locator('#mx-q').fill('o');
  await expect(bar(page)).toBeHidden();
});

test('mail bulk: no reply needed for several, and one Undo brings all of them back', async ({ page }) => {
  await start(page);
  await tick(page, 'One', 'Three', 'Four');
  await act(page, 'done').click();
  await expect(toast(page)).toContainText('3 conversations: no reply needed.');
  await expect(page.locator('.mx-row-subj')).toHaveText(['Two', 'Five', 'Six']);
  await expect(bar(page)).toBeHidden();
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('Undone.');
  await expect(page.locator('.mx-row-subj')).toHaveText(NAMES);
  expect(await db(page, 'return s.mail.filter((m) => m.handled_at).length')).toBe(0);
});

test('mail bulk: on a project by typing; Undo gives back each email’s own place', async ({ page }) => {
  await start(page, [{ subject: 'Loose' }, { subject: 'Unpinned' }, { subject: 'Filed' }, { subject: 'Stays' }], { edit: `const [p, q] = s.projects; s.mail[2].project_id = q.id; s.mail[1].auto_off = true; s.mailKeywords = [{ id: 'k', project_id: q.id, keyword: 'Unpinned' }];` });
  const before = await db(page, 'return s.mail.map((m) => [m.id, m.project_id, !!m.auto_off])');
  const p = await db(page, 'return { id: s.projects[0].id, ref: s.projects[0].ref, name: s.projects[0].name }');
  await tick(page, 'Loose', 'Unpinned', 'Filed');
  await act(page, 'project').click();
  await expect(page.locator('#mxp-project')).toBeFocused();
  await page.keyboard.type(p.name.slice(0, 9));
  await page.keyboard.press('Enter'); // at once, before the list for it is drawn
  await expect(toast(page)).toContainText(`3 conversations filed on ${p.ref}.`);
  await expect(li(page, 'Loose').locator('.mx-ptag')).toContainText(p.ref);
  expect(await db(page, 'return s.mail.filter((m) => m.project_id === a).length', p.id)).toBe(3);
  // Still on the list, so still ticked: the next action needs no new ticking.
  await expect(picked(page)).toHaveCount(3);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('Undone.');
  expect(await db(page, 'return s.mail.map((m) => [m.id, m.project_id, !!m.auto_off])')).toEqual(before);
});

test('mail bulk: files the unseen part of a conversation, reports partial failure and respects a later move on Undo', async ({ page }) => {
  await start(page, [{ subject: 'Garden' }, { subject: 'Kitchen' }, { subject: 'Office' }]);
  await tick(page, 'Garden', 'Kitchen', 'Office');
  // The earlier message is in the store but outside the loaded inbox page.
  const [p, q] = await db(page, `
    s.mail.push({ ...s.mail[0], id: 'older', message_id: '<older@demo>', sent_at: new Date(Date.now() - 70 * 3600e3).toISOString(), project_id: s.projects[1].id });
    s.mail[0].in_reply_to = '<older@demo>';
    return s.projects.slice(0, 2).map(({ id, ref, name }) => ({ id, ref, name }));`);
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), file = store.fileMailConversation.bind(store);
    store.fileMailConversation = async (id, ...args) => {
      if (id === 'q-1') throw new Error('That conversation is not on your list.');
      return file(id, ...args);
    };
  });
  const places = () => db(page, 'return s.mail.map((m) => m.project_id)');
  await act(page, 'project').click();
  await expect(page.locator('#mxp-project')).toBeFocused();
  await page.keyboard.type(p.name.slice(0, 9));
  await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText(`2 conversations filed on ${p.ref}. Not changed: 1`);
  await expect(picked(page)).toHaveText(['Kitchen']);
  expect(await places()).toEqual([p.id, null, p.id, p.id]);
  // Another team member moves Office. Undo should restore only Garden, including its older message.
  await db(page, 's.mail[2].project_id = a', q.id);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('Not everything could be undone: 1 of 2 changes stayed.');
  expect(await places()).toEqual([null, null, q.id, q.id]);
});

test('mail bulk: handed to a person, colleagues first; they hear once about a conversation; Undo', async ({ page }) => {
  await start(page, [{ subject: 'Doors', who: 'a@example.com', h: 30 }, { subject: 'Re: Doors', who: 'a@example.com', h: 29, assignee_id: 'u-tom', in_reply_to: '<q-0@demo>' }, { subject: 'Re: Doors', who: 'a@example.com', h: 28, in_reply_to: '<q-1@demo>' }, { subject: 'Windows', h: 27 }]);
  await tick(page, 'Doors', 'Windows');
  await act(page, 'owner').click();
  await expect(page.locator('dialog.mxp .mxp-o').first()).toContainText('Kate Nowak'); await expect(page.locator('dialog.mxp .mxp-o').nth(1)).toContainText('(me)'); // for oneself there is "Take it" (T)
  await page.locator('dialog.mxp .mxp-o', { hasText: 'Kate' }).click();
  await expect(toast(page)).toContainText('answers 2 conversations now and has been told.');
  await expect(page.locator('.mx-list .mx-who', { hasText: 'Kate' })).toHaveCount(2);
  expect(await db(page, `return [s.notifications.filter((n) => n.type === 'mail_assigned').length, ...s.mail.map((m) => m.assignee_id || null)]`)).toEqual([2, null, null, 'u-kate', 'u-kate']);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('Undone.');
  expect(await db(page, 'return s.mail.map((m) => m.assignee_id || null)')).toEqual([null, 'u-tom', null, null]);
});

test('mail bulk: put off until a day, brought back together; what does not fit is said', async ({ page }) => {
  await start(page, [{ subject: 'One' }, { subject: 'Two' }, { subject: 'Newsletter', who: 'news@shop.example' }]);
  await page.locator('[data-mx-queue="loose"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(3);
  await tick(page, 'One', 'Two', 'Newsletter');
  await act(page, 'later').click();
  await page.locator('[data-mxp-day="3"]').click();
  await expect(toast(page)).toContainText('2 conversations put off until');
  await expect(toast(page)).toContainText('Skipped: 1 (nobody is waiting for an answer there).');
  await page.locator('[data-mx-queue="later"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(2);
  await tick(page, 'One', 'Two');
  await act(page, 'later').click();
  await page.locator('[data-mxp-day="0"]').click();
  await expect(toast(page)).toContainText('2 conversations back on the list.');
  await expect(page.locator('.mx-none')).toHaveText('Nothing is put off.');
  await toast(page).getByRole('button', { name: 'Undo' }).click(); // the day they had before
  await expect(page.locator('.mx-row')).toHaveCount(2);
  await expect(row(page, 'One')).toContainText('Put off until');
  // A day of one's own.
  await tick(page, 'One');
  await act(page, 'later').click();
  const d = await page.evaluate(() => { const x = new Date(Date.now() + 20 * 864e5); return x.toISOString().slice(0, 10); });
  await page.locator('#mxp-on').fill(d);
  await page.locator('dialog.mxp form button').click();
  await expect(toast(page)).toContainText('1 conversation put off until');
  expect(await db(page, 'return s.mailSnooze["t-q-0"].until.slice(0, 10)')).toBe(d);
});

test('mail bulk: spam only for strangers, by the sender; read for all', async ({ page }) => {
  await start(page, [{ subject: 'Win a prize', who: 'bad@example.net' }, { subject: 'Second prize', who: 'bad@example.net' }, { subject: 'On a project' }, { subject: 'Known', who: 'jo@example.com', h: 9 }, { subject: 'Old talk', who: 'jo@example.com', out: true, h: 90 }], { edit: 's.mail[2].project_id = s.projects[0].id;' });
  await tick(page, 'Win a prize', 'Second prize', 'On a project');
  await act(page, 'read').click();
  await expect(toast(page)).toContainText('3 conversations marked as read.');
  await expect(page.locator('.mx-row.is-unread')).toHaveCount(1);
  await act(page, 'spam').click();
  await expect(toast(page)).toContainText('2 conversations moved to Spam');
  await expect(toast(page)).toContainText('Skipped: 1 (on a project');
  await expect(page.locator('.mx-row-subj')).toHaveText(['On a project', 'Known']);
  await expect(picked(page)).toHaveText(['On a project']); // the skipped one is the one left ticked
  await act(page, 'spam').click();
  await expect(toast(page)).toContainText('Nothing changed: on a project');
  expect(await db(page, 'return Object.keys(s.mailSpam)')).toEqual(['bad@example.net']);
});

test('mail bulk: a part fails: said with the reason, still ticked, tried again; Undo takes back the rest', async ({ page }) => {
  await start(page);
  await tick(page, 'One', 'Two', 'Three');
  await patch(page, { fail: 'q-1' });
  await act(page, 'done').click();
  await expect(toast(page)).toContainText('2 conversations: no reply needed. Not changed: 1 (We can’t reach the portal right now.');
  await expect(toast(page)).toHaveAttribute('role', 'alert');
  await expect(picked(page)).toHaveText(['Two']);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(toast(page)).toContainText('Undone.');
  await expect(page.locator('.mx-row')).toHaveCount(6);
  await page.evaluate(() => window.unpatch());
  await act(page, 'done').click();
  await expect(toast(page)).toContainText('1 conversation: no reply needed');
  await expect(row(page, 'Two')).toHaveCount(0);
});

test('mail bulk: a slow answer: progress is shown, a second click sends nothing twice, a refresh does not redraw half of it', async ({ page }) => {
  await start(page);
  await tick(page, ...NAMES);
  await patch(page, { ms: 400 });
  // Every step the bar shows is written down: it changes faster than a slow computer can look.
  await bar(page).evaluate((el) => { const see = () => (window.steps ||= []).push([el.textContent.match(/Working: \d of \d…/)?.[0], el.querySelector('[data-mx-bulk="spam"]').disabled]); new MutationObserver(see).observe(el, { subtree: true, childList: true, characterData: true, attributes: true }); });
  await act(page, 'done').evaluate((b) => { b.click(); b.click(); });
  await page.keyboard.press('Escape'); // not while it works
  await expect(page.locator('.mx-li')).toHaveCount(6);
  await expect(page.locator('.mx-none')).toHaveText('Nobody is waiting for us.');
  const steps = await page.evaluate(() => window.steps);
  for (const x of ['Working: 0 of 6…', 'Working: 4 of 6…']) expect(steps).toContainEqual([x, true]);
  expect(await page.evaluate(() => window.calls.length)).toBe(6);
  // Another queue opens at once, also while the last change is still on its way.
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await page.locator('[data-mx-queue="all"]').click();
  await expect(page.locator('[data-mx-queue="all"]')).toHaveAttribute('aria-pressed', 'true', { timeout: 350 });
  await expect(toast(page)).toContainText('Undone.');
});

test('mail bulk: one row without opening it: closed, mine, put off, on a project', async ({ page }) => {
  await start(page);
  const onTouch = await touch(page);
  const press = async (name, k) => {
    if (onTouch) { await li(page, name).locator('[data-mx-rowmenu]').click(); await page.locator(`[data-mxp-do="${k}"]`).click(); } else { await row(page, name).hover(); await li(page, name).locator(`[data-mx-quick="${k}"]`).click(); }
  };
  await press('One', 'done');
  await expect(toast(page)).toContainText('1 conversation: no reply needed.');
  await expect(page.locator('.mx-row-subj').first()).toHaveText('Two');
  await press('Two', 'me');
  await expect(toast(page)).toContainText('1 conversation is yours to answer.');
  await expect(li(page, 'Two').locator('.mx-who')).toHaveText('me');
  await expect(li(page, 'Two').locator('[data-mx-quick="me"]')).toHaveCount(0); // mine already
  await press('Three', 'later');
  await page.locator('[data-mxp-day="1"]').click();
  await expect(row(page, 'Three')).toHaveCount(0);
  await press('Four', 'project');
  await page.locator('dialog.mxp .linker-opt').first().click();
  await expect(li(page, 'Four').locator('.mx-ptag')).toBeVisible();
  await expect(page).toHaveURL(/#\/mail$/); // nothing was opened
  await expect(page.locator('[data-mx-thread]')).toHaveCount(0);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(li(page, 'Four').locator('.mx-ptag')).toHaveCount(0);
});

test('mail bulk: a row’s action does not touch the ticks, a double click does not reach the next conversation', async ({ page }) => {
  await start(page);
  test.skip(await touch(page), 'a mouse');
  await tick(page, 'Five');
  await row(page, 'One').hover();
  await li(page, 'One').locator('[data-mx-quick="done"]').dblclick();
  await expect(page.locator('.mx-row-subj')).toHaveText(['Two', 'Three', 'Four', 'Five', 'Six']);
  await expect(picked(page)).toHaveText(['Five']);
  // Two rows quickly one after another, each still being saved: both go through.
  await patch(page, { ms: 500 });
  for (const n of ['Two', 'Three']) { await row(page, n).hover(); await li(page, n).locator('[data-mx-quick="done"]').click(); }
  await expect(page.locator('.mx-row-subj')).toHaveText(['Four', 'Five', 'Six']);
});

test('mail bulk: by keyboard alone: Tab reaches the row’s buttons only, E and P are for the ticked ones, the focus goes on', async ({ page }) => {
  await start(page);
  test.skip(await touch(page), 'a keyboard');
  await row(page, 'One').focus();
  await page.keyboard.press('Tab');
  await expect(li(page, 'One').locator('[data-mx-ck]')).toBeFocused();
  await page.keyboard.press('Space');
  await expect(picked(page)).toHaveText(['One']);
  await page.keyboard.press('Tab');
  await expect(li(page, 'One').locator('[data-mx-quick="done"]')).toBeFocused();
  await expect(li(page, 'One').locator('[data-mx-quick="done"]')).toBeVisible();
  for (let i = 0; i < 4; i += 1) await page.keyboard.press('Tab');
  await expect(row(page, 'Two')).toBeFocused();
  await page.keyboard.press('x');
  await page.keyboard.press('p');
  await expect(page.locator('#mxp-project')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.mxp')).toHaveCount(0);
  await expect(picked(page)).toHaveCount(2); // Escape closed the picker, not the ticks
  await row(page, 'Two').focus();
  await page.keyboard.press('e');
  await expect(page.locator('.mx-row-subj')).toHaveText(['Three', 'Four', 'Five', 'Six']);
  await expect(row(page, 'Three')).toBeFocused();
});

test('mail bulk: fits 320 px, in Polish; every control has a name and contrast, light and dark', async ({ page }) => {
  test.slow(); // five axe runs
  await start(page, undefined, { path: '/pl/admin.html' });
  const wide = page.viewportSize();
  const sound = async () => { const r = await new AxeBuilder({ page }).include('[data-mx]').withTags(AA).analyze(); expect(r.violations.map((v) => `${v.id}: ${v.nodes[0].html.slice(0, 120)}`)).toEqual([]); };
  await tick(page, 'One', 'Two');
  await sound();
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
  await page.waitForTimeout(300);
  await sound();
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  for (const b of await bar(page).locator('button:visible').all()) { const r = await b.boundingBox(); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(320); expect(r.y + r.height).toBeLessThanOrEqual(640); expect(r.height).toBeGreaterThanOrEqual(24); }
  for (const k of ['later', 'owner', 'project']) {
    await act(page, k).click();
    const r = await page.locator('dialog.mxp').boundingBox(); expect(r.x).toBeGreaterThanOrEqual(0); expect(r.x + r.width).toBeLessThanOrEqual(320);
    const a = await new AxeBuilder({ page }).include('dialog.mxp').withTags(AA).analyze(); expect(a.violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.mxp')).toHaveCount(0);
  }
  await page.setViewportSize(wide);
  await act(page, 'done').click();
  await expect(toast(page)).toContainText('Nie wymaga odpowiedzi, liczba rozmów: 2.');
});
