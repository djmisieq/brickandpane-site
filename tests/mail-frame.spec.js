// The frame of Email and its list (js/portal/mail-frame.js), in demo mode: the page stands still and each pane scrolls by
// itself, enough rows on one screen, clients never under suppliers, red only for what is urgent.
import { test, expect } from './fixtures.js';
import AxeBuilder from '@axe-core/playwright';

const KEY = 'bp-portal-demo-v5', AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const heads = (page) => page.locator('.mx-gn');
const group = (page, name) => page.locator('.mx-g', { has: page.locator('.mx-gn', { hasText: name }) });
const view = async (page, attr, v) => { await page.locator('.mx-view > summary').click(); await page.locator(`[data-mx-${attr}="${v}"]`).click(); };
const db = (page, fn, arg) => page.evaluate(([k, f, a]) => { const s = JSON.parse(localStorage.getItem(k)), out = new Function('s', 'a', f)(s, a); localStorage.setItem(k, JSON.stringify(s)); return out; }, [KEY, fn, arg]);
// h: hours ago. The real screen in small: a long backlog of suppliers, a few clients in the middle of it, one newsletter.
const BACKLOG = Array.from({ length: 40 }, (_, n) => ({ h: 24 * (25 + n), who: `sales${n % 4}@glasspoint.example`, name: `Supplier ${n}`, subject: `Price list ${n}`, p: n % 3 === 0 ? 1 : undefined }));
const PEOPLE = [
  { h: 24 * 8, who: 'helen@wardhouse.example', name: 'Helen Ward', subject: 'Survey date', p: 0, assignee_id: 'u-kate', body: 'The builder has finished the opening.', attachments: [{ name: 'photo.jpg', type: 'image/jpeg', size: 9000 }] },
  { h: 24 * 60, who: 'marcus@bell.example', name: 'Marcus Bell', subject: 'Old question', p: 1 },
  { h: 2, who: 'priya@gmail.com', name: 'Priya Shah', subject: 'Sash windows', fresh: true },
  { h: 24 * 7, who: 'robert@glasspoint.example', name: 'Robert Glass', subject: 'Late supplier' },
  { h: 24 * 6, who: 'hello@tradenews.example', name: 'Trade News', subject: 'This week in glazing', body: 'Read online. Unsubscribe.' },
];
const start = async (page, { mails = [...BACKLOG, ...PEOPLE], path = '/admin.html', dark = false } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await db(page, `const at = (h) => new Date(Date.now() - h * 3600e3).toISOString(); s.mailQueueFrom = at(9999);
    s.mailContacts = [{ id: 'c1', match: '@glasspoint.example', label: 'GlassPoint', kind: 'supplier', project_id: null }];
    if (a.dark) localStorage.setItem('bp-crm-theme', 'dark');
    s.mail = a.mails.map(({ h, who, name, p, fresh, body, ...m }, i) => ({ id: 'f-' + i, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: who, from_name: name, to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], body_text: body || 'Good morning, please find attached the updated offer.', attachments: [], message_id: 'f' + i + '@t', sent_at: at(h), created_at: at(h), fresh: !!fresh, project_id: p === undefined ? null : s.projects[p].id, ...m }));`, { mails, dark });
  await page.goto('about:blank');
  await page.goto(`${path}#/mail`);
  await expect(page.locator('.mx-list')).toBeVisible();
};
const computer = (page, width = 1440, height = 900) => page.setViewportSize({ width, height });
const noDemoBar = (page) => page.addStyleTag({ content: '.demo-bar{display:none!important}' }); // the real CRM has none
const whole = (page) => page.evaluate(() => { const l = document.querySelector('.mx-list').getBoundingClientRect(); return [...document.querySelectorAll('.mx-row')].filter((r) => { const b = r.getBoundingClientRect(); return b.top >= l.top - 1 && b.bottom <= Math.min(l.bottom, innerHeight) + 1; }).length; });
const sideways = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('mail frame: on a computer the page stands still, the list and the conversation scroll and keep their place', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the frame of a computer');
  await computer(page);
  await start(page, { mails: [...BACKLOG, ...PEOPLE.map((m) => (m.name === 'Helen Ward' ? { ...m, body: 'A long story.\n\n'.repeat(80) } : m))] });
  expect(await page.evaluate(() => [document.documentElement.scrollHeight - innerHeight, getComputedStyle(document.body).overflowY])).toEqual([0, 'hidden']);
  const list = page.locator('.mx-list'), read = page.locator('.mx-read'), top = (l) => l.evaluate((e) => Math.round(e.scrollTop));
  await row(page, 'Survey date').click();
  await expect(page.locator('#mx-subj')).toHaveText('Survey date');
  if (await page.locator('[data-mx-early]').count()) await page.locator('[data-mx-early]').click(); // round 4: read emails stand behind one line
  expect(await read.evaluate((e) => e.scrollHeight > e.clientHeight + 200)).toBe(true);
  expect(await page.locator('.mx-text').first().evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(1); // no third scrollbar
  await list.evaluate((e) => { e.scrollTop = 500; }); await read.evaluate((e) => { e.scrollTop = 300; });
  await expect.poll(() => top(list)).toBe(500);
  expect(await top(read)).toBe(300);
  await expect(page.locator('.mx-acts [data-mx-act="reply"]')).toBeInViewport(); // Reply stays at hand in a long email
  await page.locator('[data-mx-sync]').click(); // a refresh
  await expect(page.locator('.toast.is-on')).toBeVisible();
  await expect.poll(() => top(list)).toBe(500);
  await expect.poll(() => top(read)).toBe(300);
  await page.locator('.side-list a[href="#/calendar"]').click(); // out and back
  await expect(page.locator('[data-mx]')).toHaveCount(0);
  await page.goBack();
  await expect(page.locator('#mx-subj')).toHaveText('Survey date');
  await expect.poll(() => top(list)).toBe(500);
  await expect.poll(() => top(read)).toBe(300);
  expect(await page.evaluate(() => scrollY)).toBe(0);
  // Another conversation starts at its top; another queue too.
  await page.locator('.mx-row:not(.is-on)').nth(20).click();
  await expect.poll(() => top(read)).toBe(0);
  await page.locator('[data-mx-queue="loose"]').click();
  await expect.poll(() => top(list)).toBe(0);
  // The other screens of the CRM scroll as before.
  await page.locator('.side-list a', { hasText: 'Projects' }).click();
  await expect(page.locator('h1')).toHaveText('Projects');
  expect(await page.evaluate(() => getComputedStyle(document.body).overflowY)).not.toBe('hidden');
});

for (const [w, h, n] of [[1440, 900, 11], [1280, 720, 9], [1912, 948, 12]]) test(`mail frame: at least ${n} whole conversations at ${w}×${h}, more in compact rows`, async ({ page, isMobile, hasTouch }) => {
  test.skip(isMobile, 'the frame of a computer');
  await computer(page, w, h); await start(page); await noDemoBar(page);
  const before = await whole(page);
  expect(before).toBeGreaterThanOrEqual(hasTouch ? n - 1 : n); // the bars are taller under a finger
  // Everything to decide on, without opening: who, what about, first words, project, person, how long, a file.
  const r = row(page, 'Survey date');
  for (const t of ['Helen Ward', 'Survey date', 'The builder has finished', 'BP-2026-0001', '8 d']) await expect(r.getByText(t).first()).toBeVisible();
  await expect(r.locator('.mx-clip')).toBeVisible();
  await expect(r.locator('.mx-who-av').first()).toBeVisible();
  await view(page, 'dense', '1');
  await expect(page.locator('.mx.is-dense')).toBeVisible();
  expect(await whole(page)).toBeGreaterThan(before + 2);
  await page.reload();
  await expect(page.locator('.mx.is-dense .mx-row').first()).toBeVisible(); // remembered
  await expect(row(page, 'Survey date').locator('.mx-row-snip')).toBeHidden();
});

test('mail frame: clients first, then new people, suppliers and newsletters; red only for the urgent, grey for the backlog', async ({ page }) => {
  await start(page);
  await expect(heads(page)).toHaveText(['Clients', 'New people', 'Suppliers', 'Newsletters and other']);
  await expect(page.locator('.mx-gc')).toHaveText(['2', '1', '41', '1']);
  await expect(group(page, 'Clients').locator('.mx-ghot')).toHaveText('1 urgent');
  await expect(page.locator('.mx-ghot')).toHaveCount(1);
  await expect(page.locator('.mx-wait.is-hot')).toHaveCount(1);
  await expect(row(page, 'Survey date').locator('.mx-wait')).toHaveClass(/is-hot/);
  await expect(row(page, 'Survey date').locator('.mx-wait')).toContainText('Overdue');
  await expect(row(page, 'Old question').locator('.mx-wait')).toHaveClass(/is-stale/);
  await expect(row(page, 'Late supplier').locator('.mx-wait')).toHaveClass(/^mx-wait is-late$/);
  await expect(row(page, 'Sash windows').locator('.mx-wait')).toHaveClass('mx-wait');
  await expect(group(page, 'Suppliers').locator('.mx-row').first()).toContainText('Late supplier'); // the backlog goes last
  await page.locator('.mx-view > summary').click();
  await expect(page.locator('.mx-rule')).toContainText('Red: a client or somebody new');
  await page.keyboard.press('Escape');
  await expect(page.locator('.mx-view-m')).toBeHidden();
  await expect(page.locator('.mx-view > summary')).toBeFocused();
});

test('mail frame: every way of grouping, folded groups and the choice are remembered for each queue', async ({ page }) => {
  test.slow();
  await start(page);
  await view(page, 'group', 'time');
  await expect(heads(page)).toHaveText(['Overdue', /^Due (today|later)$/, 'Backlog: over two weeks late']);
  await view(page, 'group', 'company');
  await expect(heads(page)).toHaveText(['GlassPoint', 'One conversation each']);
  await view(page, 'group', 'person');
  await expect(heads(page).filter({ hasText: 'Nobody yet' })).toHaveCount(1); // before the ones a colleague has
  await expect(heads(page).last()).toHaveText('Kate Nowak');
  await view(page, 'group', 'project');
  await expect(heads(page).first()).toHaveText(/^BP-2026-000\d · /);
  await expect(heads(page).last()).toHaveText('Not on a project');
  const fold = page.locator('[data-mx-fold]').first(), name = await heads(page).first().textContent();
  await fold.focus(); await page.keyboard.press('Enter');
  await expect(fold).toHaveAttribute('aria-expanded', 'false');
  await expect(fold).toBeFocused();
  await expect(group(page, name).locator('.mx-row')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('[data-mx-fold]').first()).toHaveAttribute('aria-expanded', 'false');
  await page.locator('[data-mx-queue="loose"]').click(); // its own choice
  await expect(heads(page).first()).toHaveText('New people');
  await page.locator('[data-mx-queue="us"]').click(); await expect(heads(page).first()).toContainText('BP-2026-0001');
  await view(page, 'group', 'none');
  await expect(heads(page)).toHaveCount(0);
  await expect(page.locator('.mx-row')).toHaveCount(45);
});

test('mail frame: one tick takes a whole group, a folded one too, and Undo gives it back', async ({ page, hasTouch }) => {
  await start(page, { mails: [...BACKLOG.slice(0, 4), ...PEOPLE] });
  if (hasTouch) { await expect(page.locator('[data-mx-gck]').first()).toBeHidden(); await page.locator('[data-mx-pick]').click(); }
  await group(page, 'Suppliers').locator('[data-mx-fold]').click();
  await expect(group(page, 'Suppliers').locator('.mx-row')).toHaveCount(0);
  await page.getByRole('checkbox', { name: 'Select all in “Suppliers”' }).click();
  await expect(page.locator('[data-mx-bulkbar]')).toContainText('Selected: 5');
  await expect(page.locator('.mx-li.is-picked')).toHaveCount(0);
  await page.locator('[data-mx-bulk="done"]').click();
  await expect(heads(page)).toHaveText(['Clients', 'New people', 'Newsletters and other']);
  await page.locator('.toast.is-on').getByRole('button', { name: 'Undo' }).click();
  await expect(group(page, 'Suppliers').locator('.mx-gc')).toHaveText('5');
});

test('mail frame: queues and mailboxes stand in a column from 1240 px, over the list below that; nothing sticks out', async ({ page, isMobile }) => {
  test.skip(isMobile, 'widths of a computer');
  await start(page);
  for (const w of [1100, 1180, 1240, 1280, 1440, 1900]) {
    await computer(page, w, 760);
    const box = (s) => page.locator(s).boundingBox(), side = await box('.mx-side'), list = await box('.mx-list'), read = await box('.mx-read');
    if (w >= 1240) expect(side.x + side.width).toBeLessThanOrEqual(list.x + 1); else expect(side.y + side.height).toBeLessThanOrEqual(list.y);
    expect(list.width).toBeGreaterThanOrEqual(300);
    expect(read.width).toBeGreaterThanOrEqual(420);
    expect(Math.round(list.y + list.height)).toBe(760);
    expect(await sideways(page), String(w)).toBe(0);
  }
  await computer(page, 1280, 760);
  await expect(page.locator('[data-mx-folder="in"] .mx-tn')).toHaveText('1'); // unread
  await page.locator('[data-mx-folder="sent"]').click(); // one click from any queue
  await expect(page.locator('[data-mx-queue="all"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('[data-mx-folder="sent"]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-mx-folder="archive"]').click();
  await expect(page.locator('.mx-none')).toHaveText('Nothing in the archive.');
  await page.locator('[data-mx-queue="us"]').click();
  await expect(page.locator('.mx-row').first()).toBeVisible();
});

test('mail frame: the list is made wider by hand or by keys, and stays so', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the frame of a computer');
  await computer(page); await start(page);
  const width = async () => Math.round((await page.locator('.mx-col').boundingBox()).width), split = page.locator('[data-mx-split]'), was = await width();
  await split.focus(); await page.keyboard.press('ArrowRight'); await page.keyboard.press('ArrowRight');
  expect(await width()).toBe(was + 32);
  await expect(split).toHaveAttribute('aria-valuenow', String(was + 32));
  const b = await split.boundingBox();
  await page.mouse.move(b.x + 4, b.y + 200); await page.mouse.down(); await page.mouse.move(b.x + 90, b.y + 200, { steps: 4 }); await page.mouse.up();
  const now = await width(); expect(now).toBeGreaterThan(was + 90);
  await page.reload(); await expect(page.locator('.mx-row').first()).toBeVisible();
  expect(await width()).toBe(now);
  await page.locator('[data-mx-split]').focus(); await page.keyboard.press('End');
  expect((await page.locator('.mx-read').boundingBox()).width).toBeGreaterThanOrEqual(419);
  await page.locator('[data-mx-split]').dblclick();
  expect(await width()).toBe(was);
});

test('mail frame: Zimbra is a quiet dot, and a red band only in trouble', async ({ page, isMobile }) => {
  await start(page);
  await expect(page.locator('.mx-live')).toBeVisible();
  await expect(page.locator('.mx-live.is-bad')).toHaveCount(0);
  await expect(page.locator('[data-mail-down]')).toHaveCount(0);
  await page.locator('[data-sync-details] > summary').click();
  const pop = page.locator('[data-sync-details] > ul'), b = await pop.boundingBox();
  await expect(pop).toContainText('contact@brickandpane.co.uk');
  expect(b.x).toBeGreaterThanOrEqual(0); expect(b.x + b.width).toBeLessThanOrEqual(page.viewportSize().width);
  if (isMobile) await page.mouse.click(4, 400); else await page.locator('#mx-q').click({ position: { x: 12, y: 12 } }); // anywhere else
  await expect(pop).toBeHidden();
  await db(page, "s.mailHealth = [{ address: 'contact@brickandpane.co.uk', last_ok_at: new Date(Date.now() - 40 * 60e3).toISOString(), failing: true }]");
  await page.reload();
  await expect(page.locator('.mx-live.is-bad')).toBeVisible();
  const band = page.locator('[data-mail-down]'), wide = await band.boundingBox();
  await expect(band).toContainText('contact@brickandpane.co.uk');
  expect(wide.width).toBeGreaterThan((await page.locator('.mx-head').boundingBox()).width * 0.9);
  expect(wide.y + wide.height).toBeLessThanOrEqual((await page.locator('.mx-side').boundingBox()).y + 1);
});

test('mail frame: a search has no groups and finds archived email too', async ({ page }) => {
  await start(page, { mails: [...PEOPLE, { h: 900, who: 'old@client.example', name: 'Olive Old', subject: 'Survey of 2025', archived_at: new Date().toISOString() }] });
  await expect(row(page, 'Survey of 2025')).toHaveCount(0);
  await page.locator('#mx-q').fill('survey');
  await expect(page.locator('.mx-row')).toHaveCount(2);
  await expect(heads(page)).toHaveCount(0);
  await expect(row(page, 'Survey of 2025').locator('.mx-pill')).toHaveText('Archived');
});

test('mail frame: at 320 px in Polish nothing is wider than the screen and every target can be hit', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  await start(page, { path: '/pl/admin.html' });
  await expect(heads(page)).toHaveText(['Klienci', 'Nowe osoby', 'Dostawcy', 'Newslettery i inne']);
  for (const q of ['us', 'all']) {
    await page.locator(`[data-mx-queue="${q}"]`).click();
    await expect(page.locator(`[data-mx-queue="${q}"]`)).toHaveAttribute('aria-pressed', 'true');
    expect(await sideways(page)).toBe(0);
    const small = await page.evaluate(() => [...document.querySelectorAll('.mx-head :is(button,summary),.mx-side button,.mx-lh :is(button,summary),.mx-gh button')].filter((e) => e.offsetParent && !e.closest('details:not([open]) > :not(summary)')).filter((e) => { const b = e.getBoundingClientRect(), min = matchMedia('(pointer:coarse)').matches ? 44 : 24; return b.height < min - 0.5 || b.width < 24; }).map((e) => e.outerHTML.slice(0, 90)));
    expect(small).toEqual([]);
  }
});

for (const dark of [false, true]) test(`mail frame: accessible, ${dark ? 'dark' : 'light'}`, async ({ page }) => {
  test.slow();
  await start(page, { dark });
  const check = async () => expect((await new AxeBuilder({ page }).withTags(AA).include('[data-mx]').analyze()).violations.map((v) => `${v.id}: ${v.nodes.slice(0, 3).map((n) => n.target).join(' | ')}`)).toEqual([]);
  await check();
  await page.locator('.mx-view > summary').click(); await check();
  await page.locator('[data-mx-dense="1"]').click(); await expect(page.locator('.is-dense')).toBeVisible(); await check();
});

test('mail frame: a new email while a menu is open keeps it open, with the keyboard on the same choice', async ({ page, isMobile }) => {
  test.skip(isMobile, 'keyboard: a computer');
  await start(page);
  await page.locator('.mx-view > summary').click(); await page.locator('[data-mx-group="time"]').focus();
  // The redraw that a new email causes: the choice is under the keyboard as soon as the screen is drawn, not a moment later.
  const lost = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), old = document.querySelector('.mx-view'); let bad = null;
    const drawn = new Promise((done) => { const o = new MutationObserver(() => { if (old.isConnected) return; o.disconnect(); bad = document.activeElement?.dataset.mxGroup !== 'time'; done(); }); o.observe(document.body, { childList: true, subtree: true }); });
    await store.setMailAssignee(['f-1'], null); await drawn; return bad;
  });
  expect(lost).toBe(false);
  await page.keyboard.press('Enter'); await expect(page.locator('.mx-view')).not.toHaveAttribute('open'); await expect(heads(page).first()).not.toHaveText('Clients');
});
