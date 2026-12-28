// Email under one thumb, on a laptop and for a keyboard (js/portal/mail-phone.js, menu-fold.js), in demo mode.
import { test, expect } from './fixtures.js';
import AxeBuilder from '@axe-core/playwright';

const KEY = 'bp-portal-demo-v5', AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const width = (page) => page.viewportSize().width;
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const li = (page, text) => page.locator('.mx-li', { hasText: text });
const toast = (page) => page.locator('.toast.is-on');
const bar = (page) => page.locator('.mx-acts');
const db = (page, fn, arg) => page.evaluate(([k, f, a]) => { const s = JSON.parse(localStorage.getItem(k)), out = new Function('s', 'a', f)(s, a); localStorage.setItem(k, JSON.stringify(s)); return out; }, [KEY, fn, arg]);
const enter = async (page, path = '/admin.html') => { await page.goto(`${path}#/mail`); await page.locator('[data-demo-login="staff"]').click(); await expect(page.locator('[data-mx]')).toBeVisible(); };
const NAMES = ['One', 'Two', 'Three', 'Four', 'Five', 'Six'];
const start = async (page, mails = NAMES.map((subject) => ({ subject })), { path = '/admin.html', edit = '' } = {}) => {
  await enter(page, path);
  await db(page, `const at = (h) => new Date(Date.now() - h * 3600e3).toISOString(); s.mailQueueFrom = at(9999); s.mailContacts = [];
    s.mail = a.map(({ h, out, who, ...m }, i) => ({ id: 'q-' + i, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who || 'p' + i + '@example.com', from_name: out ? 'Kate' : 'Person ' + i, to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text of ' + m.subject, attachments: [], message_id: '<q-' + i + '@demo>', in_reply_to: null, dismissed: false, project_id: null, sent_at: at(h || 40 - i), ...m })); ${edit}`, mails);
  await page.goto('about:blank'); await page.goto(`${path}#/mail`);
  await expect(page.locator('.mx-row').first()).toBeVisible();
};
const slide = (page, text, dx, dy = 0) => li(page, text).evaluate((el, [x, y]) => {
  const r = el.getBoundingClientRect(), x0 = r.left + r.width / 2, y0 = r.top + r.height / 2, on = document.elementFromPoint(x0, y0) || el;
  const go = (type, n) => on.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'touch', isPrimary: true, clientX: x0 + (x * n) / 8, clientY: y0 + (y * n) / 8 }));
  go('pointerdown', 0); for (let n = 1; n <= 8; n++) go('pointermove', n); go('pointerup', 8);
  if (!y) on.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true })); // the tap some browsers add
}, [dx, dy]);
// As the server would tell it: something changed, draw again.
const changed = (page) => page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); await store.markMailRead(['q-5'], true); });
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('phone: the actions of the open email stand in the bar at the bottom, 44 px each, on a 320 px screen too', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a wide screen keeps them over the email');
  await start(page); await row(page, 'One').click();
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 640 });
    await expect(bar(page).locator('.mc-done')).toBeVisible();
    const boxes = await bar(page).evaluate((el) => [...el.querySelectorAll(':scope > .btn, :scope > .mc-done, :scope > .mx-more > summary')].filter((x) => x.offsetWidth).map((x) => { const r = x.getBoundingClientRect(); return { l: r.left, r: r.right, b: r.bottom, h: r.height, w: r.width }; }));
    expect(boxes.length).toBe(6);
    for (const [i, x] of boxes.entries()) { expect(x.h).toBeGreaterThanOrEqual(44); expect(x.w).toBeGreaterThanOrEqual(32); expect(x.b).toBeLessThanOrEqual(640); expect(x.r).toBeLessThanOrEqual(w); if (i) expect(x.l).toBeGreaterThanOrEqual(boxes[i - 1].r - 0.5); }
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    // The text of the email is on the first screen, not under four rows of buttons.
    expect((await page.locator('.mx-msg[open] .mx-msg-b').last().boundingBox()).y).toBeLessThan(400);
  }
  await bar(page).locator('.mx-more > summary').click();
  for (const n of ['Reply all', 'Forward', 'Spam']) await expect(bar(page).getByRole('button', { name: n, exact: true })).toBeVisible();
});

test('phone: done, put off and given from the bar; the next email opens, Undo brings the first one back', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bar of a phone');
  await start(page); await row(page, 'One').click();
  await bar(page).locator('.mc-done').click();
  await expect(page.locator('.mx-th-title')).toContainText('Two');
  await bar(page).locator('[data-mp="later"]').click();
  await page.locator('[data-mxp-day="1"]').click();
  await expect(page.locator('.mx-th-title')).toContainText('Three');
  await expect(page.locator('[data-mn]')).toContainText('“Two”: put off until');
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('.mx-th-title')).toContainText('Two');
  await expect.poll(() => db(page, "return s.mail.find((m) => m.id === 'q-1').snoozed_until || (s.mailThreads || []).find((t) => t.snoozed_until)?.snoozed_until || null")).toBe(null);
  await bar(page).locator('[data-mp="owner"]').click();
  await page.locator('[data-mxp-who]').first().click();
  await expect(toast(page)).toBeVisible(); await expect(page.locator('.mx-th-title')).toContainText('Three'); // given to a colleague: finished here, the next one opens
});

test('phone: a suggested project is one tap in the sheet, any other one is there too', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bar of a phone');
  await enter(page); const ref = await db(page, 'return s.projects[0].ref');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); await page.goto('about:blank');
  await start(page, [{ subject: `Drawings for ${ref}` }, { subject: 'Other' }]);
  await row(page, 'Drawings').click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width(page));
  await bar(page).locator('[data-mp="project"]').click();
  await expect(page.locator('[data-mp-file="project"]')).toBeVisible();
  await page.locator('[data-mp-file="suggested"]').click();
  await expect.poll(() => db(page, "return !!s.mail.find((m) => m.id === 'q-0').project_id")).toBe(true);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => db(page, "return !!s.mail.find((m) => m.id === 'q-0').project_id")).toBe(false);
});

test('phone: Project opens the full picker and can start a project there', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bar of a phone');
  await start(page, [{ subject: 'New kitchen extension' }]);
  await row(page, 'New kitchen extension').click();
  await bar(page).locator('[data-mp="project"]').click();
  await expect(page.locator('[data-mc-q]')).toBeFocused();
  await page.locator('.mc-list [role="option"]', { hasText: 'Start a project' }).click();
  await expect(page.locator('#mx-made-name')).toHaveValue('New kitchen extension');
  expect(await db(page, "return !!s.mail.find((m) => m.id === 'q-0').project_id")).toBe(true);
});

test('phone and tablet: a row slid right is done, left is put off, a short slide or a scroll does nothing', async ({ page }) => {
  await start(page);
  await slide(page, 'One', 40); await slide(page, 'One', 20, 200);
  await expect(page.locator('.mx-li')).toHaveCount(6); await expect(page.locator('.mx.is-reading')).toHaveCount(0);
  await expect(page.locator('.is-sliding, .mp-back')).toHaveCount(0);
  await slide(page, 'One', 190);
  await expect(li(page, 'One')).toHaveCount(0); await expect(page.locator('.mx.is-reading')).toHaveCount(0);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(li(page, 'One')).toHaveCount(1);
  await slide(page, 'Two', -190);
  await expect(page.locator('[data-mxp-day="1"]')).toBeVisible();
  await page.keyboard.press('Escape'); await expect(li(page, 'Two')).toHaveCount(1);
});

test('touch: the same actions without the gesture, and the menu says the gesture exists', async ({ page }) => {
  test.skip(!await page.evaluate(() => matchMedia('(hover:none)').matches), 'a computer has the buttons on the row');
  await start(page);
  await li(page, 'One').locator('.mx-rm').click();
  await expect(page.locator('.mp-hint')).toBeVisible();
  await page.locator('[data-mxp-do="done"]').click();
  await expect(li(page, 'One')).toHaveCount(0);
  // The focus goes to the next row, not to the top of the page.
  await expect.poll(() => page.evaluate(() => !!document.activeElement.closest('.mx-li'))).toBe(true);
});

test('phone: Back returns to the email read last, at the same place of the list', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'one column only');
  await start(page, Array.from({ length: 60 }, (_, i) => ({ subject: `Mail no ${i}.`, h: 200 - i, id: `q-${i}` })));
  await row(page, 'Mail no 40.').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const top = (await row(page, 'Mail no 40.').boundingBox()).y;
  await row(page, 'Mail no 40.').click(); await expect(page.locator('.mx.is-reading')).toBeVisible();
  await page.locator('.mx-back').click();
  await expect(page.locator('.mx.is-reading')).toHaveCount(0);
  await expect.poll(async () => Math.abs((await row(page, 'Mail no 40.').boundingBox()).y - top)).toBeLessThan(3);
  await row(page, 'Mail no 40.').click(); await bar(page).locator('.mc-done').click();
  await expect(page.locator('.mx-th-title')).toContainText('Mail no 41.');
  await page.locator('.mx-back').click();
  await expect(row(page, 'Mail no 41.')).toBeInViewport();
  await expect(row(page, 'Mail no 41.')).toBeFocused();
});

test('list: the place on the page survives a redraw, with rows that were never on the screen', async ({ page }) => {
  await start(page, Array.from({ length: 60 }, (_, i) => ({ subject: `Mail no ${i}.`, h: 200 - i })));
  await row(page, 'Mail no 30.').scrollIntoViewIfNeeded(); await page.waitForTimeout(200);
  const top = (await row(page, 'Mail no 30.').boundingBox()).y;
  await changed(page); await page.waitForTimeout(900); await changed(page); await page.waitForTimeout(500);
  expect(Math.abs((await row(page, 'Mail no 30.').boundingBox()).y - top)).toBeLessThan(3);
});

test('phone: the filters are a sheet over the menu bar, with a button that shows the list', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a wide screen has a menu');
  await start(page);
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 640 });
    await page.locator('.mx-filt > summary').click();
    const ok = page.locator('.mx-filt .mp-ok button');
    await expect(ok).toBeVisible();
    // The sheet slides in for 0.22 s: where it stands is read once it has stopped.
    await expect.poll(() => ok.evaluate((el) => { const r = el.getBoundingClientRect(), at = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return r.bottom <= innerHeight && el.contains(at); })).toBe(true);
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
    await ok.click(); await expect(page.locator('.mx-filt[open]')).toHaveCount(0); await expect(page.locator('.mx-filt > summary')).toBeFocused();
  }
});

test('earlier emails that were read stand behind one line; shown, they stay after a redraw', async ({ page }) => {
  await start(page, [{ subject: 'Doors', id: 'a', h: 90, body_text: 'Oldest' }, { subject: 'Re: Doors', id: 'b', h: 80, who: 'p0@example.com', body_text: 'Middle' }, { subject: 'Re: Doors', id: 'c', h: 70, who: 'p0@example.com', body_text: 'Newest' }, { subject: 'Other', id: 'q-5' }]);
  await row(page, 'Doors').click();
  const line = page.locator('[data-mx-early]');
  if (await page.locator('.mx-msg').count() < 3) test.fail(); // one conversation is meant here
  await expect(line).toHaveText('Show 2 earlier emails'); await expect(page.locator('.mx-msg').first()).toBeHidden();
  await line.focus(); await page.keyboard.press('Enter');
  await expect(page.locator('.mx-msg').first()).toBeVisible(); await expect(page.locator('.mx-msg > summary').first()).toBeFocused();
  await changed(page); await page.waitForTimeout(700);
  await expect(page.locator('.mx-msg').first()).toBeVisible();
});

test('laptop: the menu is folded to icons in Email only, keeps its names, and each person’s choice', async ({ page, isMobile }) => {
  test.skip(isMobile || width(page) < 1100, 'a computer');
  await page.setViewportSize({ width: 1366, height: 768 });
  await start(page);
  const nav = page.locator('.side-nav'), fold = page.locator('[data-menu-fold]');
  expect((await nav.boundingBox()).width).toBeLessThan(80);
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(nav.getByRole('link', { name: 'Projects' })).toHaveAttribute('title', 'Projects');
  await fold.focus(); await page.keyboard.press('Enter');
  await expect(fold).toHaveAttribute('aria-expanded', 'true'); await expect(fold).toBeFocused();
  expect((await nav.boundingBox()).width).toBeGreaterThan(200);
  await page.reload(); await expect(page.locator('[data-mx]')).toBeVisible();
  expect((await nav.boundingBox()).width).toBeGreaterThan(200);
  await fold.click(); expect((await nav.boundingBox()).width).toBeLessThan(80);
  await page.goto('/admin.html#/projects'); await expect(page.locator('[data-mx]')).toHaveCount(0);
  await expect.poll(async () => (await nav.boundingBox()).width).toBeGreaterThan(200); await expect(fold).toBeHidden();
});

test('All email: one filled place beside the list, the mailbox has a tick', async ({ page, isMobile }) => {
  test.skip(isMobile || width(page) < 1240, 'the folder column');
  await start(page); await page.locator('[data-mx-queue="all"]').click();
  await expect(page.locator('.mx-side .mx-toggle.is-parent.is-on')).toBeVisible();
  const filled = await page.locator('.mx-side .mx-toggle.is-on').evaluateAll((xs) => xs.filter((x) => getComputedStyle(x).backgroundColor !== 'rgba(0, 0, 0, 0)').map((x) => x.textContent.trim()));
  expect(filled).toHaveLength(1); expect(filled[0]).toContain('Received');
});

test('the place where screen readers hear what was done is there before the first message', async ({ page }) => {
  await start(page);
  await expect(page.locator('.toast')).toHaveAttribute('role', 'status'); await expect(page.locator('.toast')).toBeEmpty();
});

for (const theme of ['light', 'dark']) test(`no accessibility faults on the new parts, ${theme}`, async ({ page, isMobile }) => {
  await start(page, [{ subject: 'Doors', id: 'a', h: 90 }, { subject: 'Re: Doors', id: 'b', h: 80, who: 'p0@example.com' }, { subject: 'Re: Doors', id: 'c', h: 70, who: 'p0@example.com' }, { subject: 'Other', id: 'q-5' }]);
  await page.evaluate((t) => localStorage.setItem('bp-crm-theme', t), theme); await page.emulateMedia({ reducedMotion: 'reduce' }); await page.reload();
  await expect(page.locator('.mx-row').first()).toBeVisible();
  const axe = async (at, only = null) => { const b = new AxeBuilder({ page }).withTags(AA), r = await (only ? b.include(only) : b.include('[data-mx]').include('.side-nav')).analyze(); expect(r.violations.map((v) => `${at}: ${v.id} ${v.nodes.map((n) => n.target).join(' | ')}`)).toEqual([]); };
  await axe('list');
  for (const m of ['.mx-filt', '.mx-view']) { await page.locator(`${m} > summary`).click(); await axe(m, m); /* the menu itself: the rows it half covers were checked with the list */ await page.locator(`${m} > summary`).focus(); await page.keyboard.press('Escape'); if (await page.locator(`${m}[open]`).count()) await page.locator(`${m}`).evaluate((d) => { d.open = false; }); }
  await row(page, 'Doors').click(); await expect(page.locator('.mx-thread')).toBeVisible(); await axe('email');
  if (isMobile) { await page.locator('.mx-more > summary').click(); await axe('more'); }
});

test('phone: the bar in Polish', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the bar of a phone');
  await page.setViewportSize({ width: 320, height: 640 });
  await start(page, undefined, { path: '/pl/admin.html' }); await row(page, 'One').click();
  await expect(bar(page)).toContainText('Odłóż'); await expect(bar(page)).toContainText('Przekaż');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
  expect(await bar(page).evaluate((el) => [...el.children].every((x) => x.getBoundingClientRect().right <= innerWidth))).toBe(true);
});
