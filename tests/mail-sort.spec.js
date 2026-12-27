// Putting the mail in order (js/portal/mail-sort.js, mail-rules.js, mail-views.js), in demo mode: the pile sender by
// sender, the suggestion on the rows, filing rules, filters as chips, the order of the list and saved views.
import { test, expect } from './fixtures.js';
import AxeBuilder from '@axe-core/playwright';

const KEY = 'bp-portal-demo-v5', AA = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];
// A finger, not a narrow screen: the tablet project is 900 px wide with touch and is not "mobile".
const touch = () => !!test.info().project.use.hasTouch;
const db = (page, fn, arg) => page.evaluate(([k, f, a]) => { const s = JSON.parse(localStorage.getItem(k)), out = new Function('s', 'a', f)(s, a); localStorage.setItem(k, JSON.stringify(s)); return out; }, [KEY, fn, arg]);
const sm = (page, act) => page.locator(`[data-sm="${act}"]`);
const name = (page) => page.locator('#sm-name');
const said = (page) => page.locator('.sm-said');
const row = (page, text) => page.locator('.mx-li', { hasText: text });
const toast = (page) => page.locator('.toast.is-on');
// Where each email is now: { subject: the reference of its project, 'hidden', 'spam' or '' }.
const where = (page) => db(page, "return Object.fromEntries(s.mail.map((m) => [m.subject, m.spam_at ? 'spam' : m.dismissed ? 'hidden' : (s.projects.find((p) => p.id === m.project_id) || {}).ref || '']))");
const contacts = (page) => db(page, "return s.mailContacts.map((c) => [c.match, c.kind, (s.projects.find((p) => p.id === c.project_id) || {}).ref || ''].join(' '))");

// Five senders: an architect with a reference in one of two emails, a supplier writing about two projects, a stranger,
// a colleague of a known company, two newsletters.
const MAILS = [
  { who: 'ann@studio.example', from_name: 'Ann Studio', subject: 'BP-2026-1001: drawings', h: 50 },
  { who: 'ann@studio.example', from_name: 'Ann Studio', subject: 'Access to the site', h: 40 },
  { who: 'bob@glass.example', from_name: 'Bob Glass', subject: 'Order for BP-2026-1001', h: 38 },
  { who: 'eve@glass.example', from_name: 'Eve Glass', subject: 'Order for BP-2026-1002', h: 36 },
  { who: 'bob@glass.example', from_name: 'Bob Glass', subject: 'New price list', h: 34, attachments: [{ name: 'prices.pdf', type: 'application/pdf', size: 90000 }] },
  { who: 'new@icloud.com', from_name: 'Nina New', subject: 'Re: Sash windows', h: 30 },
  { who: 'news@trade.example', from_name: 'Trade News', subject: 'This week in glazing', h: 20, body_text: 'Read online. Unsubscribe.' },
  { who: 'news@tools.example', from_name: 'Tool News', subject: 'Big sale', h: 10, body_text: 'Unsubscribe here.' },
];
const start = async (page, { path = '/admin.html', mails = MAILS, queue = 'loose' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await db(page, `const at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), base = s.projects[0]; s.mailQueueFrom = at(9999);
    [['1001', 'Alder House'], ['1002', 'Birch Mews']].forEach(([n, name]) => s.projects.push({ ...structuredClone(base), id: 'x' + n, ref: 'BP-2026-' + n, name, location: '', stage: 'survey', archived_at: null }));
    s.mailContacts = [{ id: 'cg', match: '@glass.example', label: 'Glass Ltd', kind: 'supplier', project_id: null }];
    s.mail = a.map(({ h, who, pid, ...m }, i) => ({ id: 'm-' + i, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: who, to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Hello there.', attachments: [], message_id: 'm' + i + '@t', sent_at: at(h), created_at: at(h), project_id: pid || null, fresh: false, dismissed: false, ...m }));`, mails);
  await page.goto('about:blank');
  await page.goto(`${path}#/mail`);
  await page.locator(`[data-mx-queue="${queue}"]`).click();
  await expect(page.locator(`[data-mx-queue="${queue}"]`)).toHaveAttribute('aria-pressed', 'true');
};
const open = async (page) => { await page.locator('#mx-sort-open').click(); await expect(page.locator('dialog.sm')).toBeVisible(); };
const go = async (page, act, key) => { if (touch()) await sm(page, act).click(); else await page.keyboard.press(key); };
const setSelect = async (page, k, v) => { if (!await page.locator('.mx-filt').evaluate((d) => d.open)) await page.locator('#mx-f-open').click(); await page.locator(`#mx-f-${k}`).selectOption(v); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('mail sort: the pile sender by sender, from the suggestion to the last newsletter', async ({ page }) => {
  await start(page); await open(page);
  // Whoever has a suggestion first, the most emails first; the main button has the focus.
  await expect(name(page)).toHaveText('Glass Ltd');
  await expect(page.locator('.sm-count')).toHaveText('0 of 4 senders done · conversations left: 8');
  await expect(sm(page, 'accept')).toBeFocused();
  await expect(sm(page, 'accept')).toContainText('File 2 where suggested');
  await go(page, 'accept', 'Enter');
  // The price list has no project: it stays on the card, and a supplier's letter is offered "Not for the CRM".
  await expect(said(page)).toHaveText('2 conversations filed where the CRM suggested.');
  await expect(name(page)).toHaveText('Glass Ltd');
  await expect(page.locator('.sm-c')).toHaveCount(1);
  await go(page, 'hide', 'h');
  await expect(name(page)).toHaveText('Ann Studio');
  await expect(page.locator('.sm-count')).toHaveText('1 of 4 senders done · conversations left: 5');
  // The email with no reference is offered the project of the other one, and says why.
  await expect(page.locator('.sm-c', { hasText: 'Access to the site' })).toContainText('another email of theirs is about it');
  await expect(sm(page, 'accept')).toContainText('File 2 on BP-2026-1001 · Alder House');
  await go(page, 'accept', 'Enter');
  await expect(name(page)).toHaveText('Nina New');
  await go(page, 'start', 'n');
  await expect(page.locator('#sm-new')).toHaveValue('Sash windows'); // without "Re:"
  await page.keyboard.press('Enter');
  await expect(name(page)).toHaveText('Newsletters and robots');
  await expect(page.locator('.sm-c')).toHaveCount(2);
  await go(page, 'hide', 'Enter');
  await expect(name(page)).toHaveText('Everything is sorted');
  await expect(page.locator('.sm-count')).toHaveText('4 of 4 senders done · conversations left: 0');
  await expect.poll(async () => { const w = await where(page); return [w['Order for BP-2026-1001'], w['Order for BP-2026-1002'], w['New price list'], w['Access to the site'], w['Big sale']]; }).toEqual(['BP-2026-1001', 'BP-2026-1002', 'hidden', 'BP-2026-1001', 'hidden']);
  expect((await where(page))['Re: Sash windows']).toMatch(/^BP-/);
  expect(await db(page, "return s.projects.some((p) => p.name === 'Sash windows')")).toBe(true);
  await sm(page, 'close').click();
  await expect(page.locator('dialog.sm')).toHaveCount(0);
  await expect(page.locator('.mx-none')).toHaveText('Every email is on a project.');
});

test('mail sort: every step can be undone, one after another, also a new project', async ({ page }) => {
  await start(page); await open(page);
  const before = await where(page);
  await sm(page, 'accept').click(); await expect(page.locator('.sm-c')).toHaveCount(1);
  await sm(page, 'spam').click(); // a supplier cannot be spam: said, and nothing happens
  await expect(said(page)).toHaveClass(/is-bad/);
  await expect(page.locator('.sm-c')).toHaveCount(1);
  await sm(page, 'skip').click(); await expect(name(page)).toHaveText('Ann Studio');
  await sm(page, 'accept').click(); await expect(name(page)).toHaveText('Nina New');
  await sm(page, 'start').click(); await page.locator('#sm-new').fill('Nina house'); await page.keyboard.press('Enter');
  await expect(name(page)).toHaveText('Newsletters and robots');
  await sm(page, 'spam').click(); await expect(name(page)).toHaveText('That was the last one');
  await expect.poll(async () => (await where(page))['Big sale']).toBe('spam');
  await sm(page, 'undo').click(); await expect(name(page)).toHaveText('Newsletters and robots');
  await expect(page.locator('.sm-c')).toHaveCount(2);
  await sm(page, 'undo').click(); await expect(name(page)).toHaveText('Nina New');
  expect(await db(page, "return !!s.projects.find((p) => p.name === 'Nina house').archived_at")).toBe(true); // never deleted
  if (touch()) await sm(page, 'undo').click(); else await page.keyboard.press('Control+z');
  await expect(name(page)).toHaveText('Ann Studio');
  await sm(page, 'undo').click(); await expect(name(page)).toHaveText('Glass Ltd');
  await expect(page.locator('.sm-c')).toHaveCount(3);
  await expect(sm(page, 'undo')).toBeHidden();
  expect(await where(page)).toEqual(before);
});

test('mail sort: skip and back, the skipped ones once more, and the last step undone from the page', async ({ page }) => {
  await start(page); await open(page);
  for (const who of ['Glass Ltd', 'Ann Studio', 'Nina New']) { await expect(name(page)).toHaveText(who); await go(page, 'skip', 'j'); }
  await go(page, 'back', 'k'); await expect(name(page)).toHaveText('Nina New');
  await go(page, 'skip', 'j'); await expect(name(page)).toHaveText('Newsletters and robots');
  await go(page, 'hide', 'h');
  await expect(page.locator('.sm-end')).toContainText('Skipped, still not on a project: 3 senders.');
  await sm(page, 'again').click(); await expect(name(page)).toHaveText('Glass Ltd');
  await expect.poll(async () => (await where(page))['Big sale']).toBe('hidden');
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.sm')).toHaveCount(0);
  await expect(toast(page)).toContainText('2 conversations are not for the CRM');
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(async () => (await where(page))['Big sale']).toBe('');
  await expect(row(page, 'Big sale')).toBeVisible();
});

test('mail sort: only the ticked ones go; another project by its number key or from the list', async ({ page }) => {
  await start(page, { mails: [...MAILS, { who: 'ann@studio.example', from_name: 'Ann Studio', subject: 'About BP-2026-1002', h: 5 }] }); await open(page);
  await expect(name(page)).toHaveText('Ann Studio');
  await expect(sm(page, 'accept')).toContainText('File 2 where suggested'); // two projects: the third email has no answer
  await page.locator('.sm-c', { hasText: 'About BP-2026-1002' }).locator('[data-sm-ck]').uncheck();
  await expect(sm(page, 'accept')).toContainText('File 1 on BP-2026-1001');
  await go(page, 'c0', '1');
  await expect(said(page)).toHaveText('2 conversations filed on BP-2026-1001.');
  await expect(page.locator('.sm-c')).toHaveCount(1); // the rest waits, ticked again
  await expect(page.locator('[data-sm-ck]')).toBeChecked();
  await go(page, 'pick', 'p');
  await page.locator('[data-linker-input]').fill('Birch');
  await page.locator('[role="option"]', { hasText: 'BP-2026-1002' }).click();
  await expect(name(page)).toHaveText('Glass Ltd');
  await expect.poll(async () => { const w = await where(page); return [w['BP-2026-1001: drawings'], w['Access to the site'], w['About BP-2026-1002']]; }).toEqual(['BP-2026-1001', 'BP-2026-1001', 'BP-2026-1002']);
});

test('mail sort: what cannot be saved comes back and says so', async ({ page }) => {
  await start(page); await open(page);
  await sm(page, 'skip').click(); await expect(name(page)).toHaveText('Ann Studio');
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); store.fileMail = async () => { throw new Error('We can’t reach the portal right now. Check your connection and try again.'); }; });
  await sm(page, 'accept').click();
  await expect(said(page)).toContainText('Not changed: 2');
  await expect(said(page)).toContainText('They are back in the pile.');
  await expect(page.locator('.sm-count')).toContainText('conversations left: 8');
  await expect(sm(page, 'undo')).toBeHidden();
  await sm(page, 'back').click(); await sm(page, 'back').click(); await sm(page, 'skip').click();
  await expect(name(page)).toHaveText('Ann Studio');
});

test('mail sort: a new email while the pile is open leaves the card, the ticks and the rule as they are', async ({ page }) => {
  await start(page); await open(page);
  await sm(page, 'skip').click(); await expect(name(page)).toHaveText('Ann Studio');
  await page.locator('.sm-c').first().locator('[data-sm-ck]').uncheck();
  await page.locator('.sm-c').last().locator('summary').click(); // two emails are unfolded to begin with: this one folds
  await expect(page.locator('.sm-c').last().locator('details')).not.toHaveAttribute('open', '');
  await page.locator('[data-mr]').selectOption('ann@studio.example');
  await page.locator('[data-mr]').focus();
  // A colleague marks the sender, and the list is read again under the window.
  await db(page, "s.mail.push({ ...s.mail[0], id: 'late', message_id: 'late@t', subject: 'One more thing', sent_at: new Date().toISOString(), created_at: new Date().toISOString() })");
  await sm(page, 'client').click();
  await expect(page.locator('.sm-c')).toHaveCount(3);
  await expect(page.locator('.sm-who')).toContainText('Client');
  await expect(page.locator('[data-mr]')).toHaveValue('ann@studio.example');
  await expect(page.locator('.sm-c [data-sm-ck]:not(:checked)')).toHaveCount(1);
  await expect(page.locator('.sm-c details[open]')).toHaveCount(1); // the first stays unfolded, the second folded
  expect(await contacts(page)).toContain('ann@studio.example client ');
});

test('mail sort: a rule files the sender from now on, is listed, and can be removed with Undo', async ({ page }) => {
  await start(page); await open(page);
  await sm(page, 'skip').click(); await expect(name(page)).toHaveText('Ann Studio');
  await page.locator('[data-mr]').selectOption('@studio.example');
  await sm(page, 'accept').click();
  await expect(name(page)).toHaveText('Nina New');
  await expect.poll(() => contacts(page)).toContain('@studio.example client BP-2026-1001');
  await page.keyboard.press('Escape');
  // A new email from a colleague there is on the project without a hand.
  await db(page, "s.mail.push({ ...s.mail[0], id: 'later', message_id: 'later@t', from_addr: 'tom@studio.example', from_name: 'Tom', subject: 'From a colleague', project_id: null })");
  await page.reload();
  await page.locator('[data-mx-queue="us"]').click();
  await expect(row(page, 'From a colleague').locator('.mx-ptag')).toContainText('BP-2026-1001');
  await page.locator('[data-mx-settings]').click();
  const rule = page.locator('[data-mr-all] [data-rule]');
  await expect(rule).toContainText('@studio.example'); await expect(rule).toContainText('BP-2026-1001');
  await rule.locator('[data-rule-off]').click();
  await expect(page.locator('[data-mr-all]')).toContainText('No rules yet.');
  expect(await contacts(page)).toContain('@studio.example client '); // who they are stays
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(page.locator('[data-mr-all] [data-rule]')).toHaveCount(1);
  // The same rule on the project's own Email tab.
  await page.goto('/admin.html#/p/x1001?tab=mail');
  await expect(page.locator('[data-mail-rules]')).toContainText('@studio.example');
  await page.locator('[data-mail-rules] [data-rule-off]').click();
  await expect(page.locator('[data-mail-rules]')).toHaveCount(0);
});

test('mail sort: a rule for somebody on several projects warns; Undo takes the rule back too', async ({ page }) => {
  await start(page, { mails: [...MAILS, { who: 'ann@studio.example', from_name: 'Ann Studio', subject: 'Earlier', h: 90, pid: 'x1002' }] }); await open(page);
  await sm(page, 'skip').click(); await expect(name(page)).toHaveText('Ann Studio');
  await expect(page.locator('[data-mr]')).toHaveCount(0); // the two emails go to different projects: no rule to make
  await page.locator('.sm-c', { hasText: 'Access to the site' }).locator('[data-sm-ck]').uncheck();
  await page.locator('[data-mr]').selectOption('ann@studio.example');
  await expect(page.locator('dialog.sm [data-mr-warn]')).toContainText('also writes about BP-2026-1002');
  await sm(page, 'accept').click();
  await expect.poll(() => contacts(page)).toContain('ann@studio.example client BP-2026-1001');
  await sm(page, 'undo').click();
  await expect(name(page)).toHaveText('Ann Studio');
  expect((await contacts(page)).filter((c) => c.startsWith('ann@'))).toEqual([]);
});

test('mail sort: the rule in the project picker of an open email', async ({ page }) => {
  await start(page);
  await row(page, 'Re: Sash windows').locator('.mx-row').click();
  await page.locator('[data-mc="project"] > summary').click();
  await page.locator('#mc-rule').selectOption('new@icloud.com');
  await page.locator('#mc-q').fill('Birch');
  await page.locator('#mc-list [role="option"]', { hasText: 'BP-2026-1002' }).click();
  await expect(toast(page)).toContainText('From now on email from new@icloud.com goes there by itself.');
  expect(await contacts(page)).toContain('new@icloud.com client BP-2026-1002');
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => contacts(page)).toEqual(['@glass.example supplier ']);
  expect((await where(page))['Re: Sash windows']).toBe('');
});

test('mail sort: a suggestion on the row is filed with one press, without opening the email', async ({ page }) => {
  await start(page);
  const sug = row(page, 'BP-2026-1001: drawings').locator('.mx-sug');
  await expect(sug).toContainText('File on BP-2026-1001'); await expect(sug).toContainText('reference in the subject');
  await expect(row(page, 'New price list').locator('.mx-sug')).toHaveCount(0); // a supplier on two projects: no guess
  const box = await sug.boundingBox(); expect(box.height).toBeGreaterThanOrEqual(touch() ? 44 : 24);
  if (touch()) expect((await page.locator('#mx-only-sug').boundingBox()).height).toBeGreaterThanOrEqual(44);
  await sug.click();
  await expect(toast(page)).toContainText('1 conversation filed where the CRM suggested.');
  await expect(row(page, 'BP-2026-1001: drawings')).toHaveCount(0);
  await expect(page).toHaveURL(/#\/mail$/);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect(row(page, 'BP-2026-1001: drawings')).toBeVisible();
  if (touch()) return;
  // F on the row, and F for all the ticked ones.
  await row(page, 'Access to the site').locator('.mx-row').focus(); await page.keyboard.press('f');
  await expect(row(page, 'Access to the site')).toHaveCount(0);
  await page.locator('#mx-only-sug').click();
  await expect(page.locator('.mx-fchip')).toHaveText('With a suggested project');
  await expect(page.locator('.mx-li')).toHaveCount(3);
  await page.locator('[data-mx-all]').check();
  await expect(page.locator('[data-mx-bulk="suggested"]')).toContainText('File where suggested (3)');
  await page.keyboard.press('f');
  await expect(toast(page)).toContainText('3 conversations filed where the CRM suggested.');
  await expect(page.locator('.mx-none')).toHaveText('Nothing fits these filters.');
});

test('mail sort: everything from one sender, and the actions behind More', async ({ page }) => {
  await start(page);
  if (touch()) { await page.locator('[data-mx-pick]').click(); await row(page, 'New price list').locator('.mx-row').click(); } else { await row(page, 'New price list').hover(); await row(page, 'New price list').locator('[data-mx-ck]').click(); }
  await page.locator('[data-mx-bulk-same]').click();
  await expect(page.locator('[data-mx-bulk-n]')).toHaveText('Selected: 2');
  await expect(page.locator('[data-mx-bulk-same]')).toBeHidden();
  await page.locator('[data-mx-bulk="more"]').click();
  await page.locator('[data-mxp-do="archive"]').click();
  await expect(toast(page)).toContainText('2 conversations archived in the CRM.');
  expect(await db(page, 'return s.mail.filter((m) => m.archived_at).length')).toBe(2);
  await toast(page).getByRole('button', { name: 'Undo' }).click();
  await expect.poll(() => db(page, 'return s.mail.filter((m) => m.archived_at).length')).toBe(0);
  await expect(row(page, 'New price list')).toBeVisible();
  if (touch()) return;
  await page.keyboard.press('Escape');
  await row(page, 'Re: Sash windows').locator('.mx-row').focus(); await page.keyboard.press('Shift+X');
  await page.locator('[data-mx-bulk="more"]').click(); await page.locator('[data-mxp-do="kind:supplier"]').click();
  await expect.poll(() => contacts(page)).toContain('new@icloud.com supplier '); // a public address: the person, not the domain
});

test('mail views: filters add up, stand as chips and come off one by one', async ({ page }) => {
  await start(page, { queue: 'us' });
  const rows = page.locator('.mx-li');
  const all = await rows.count(); expect(all).toBeGreaterThan(3);
  await setSelect(page, 'kind', 'supplier'); await expect(rows).toHaveCount(3);
  await expect(page.locator('.mx-filt')).toHaveAttribute('open', ''); // stays open for the next one
  await expect(page.locator('#mx-f-kind')).toBeFocused();
  await page.locator('#mx-f-file').click(); await expect(rows).toHaveCount(1);
  await expect(page.locator('.mx-fchip')).toHaveText(['Suppliers', 'With a file']);
  await expect(page.locator('#mx-f-open')).toHaveAttribute('aria-label', 'Filter, on: 2');
  await page.keyboard.press('Escape'); await expect(page.locator('.mx-filt-m')).toBeHidden();
  await page.locator('#mx-fc-file').click(); await expect(rows).toHaveCount(3);
  await setSelect(page, 'from', 'eve@glass.example'); await expect(rows).toHaveCount(1);
  await page.keyboard.press('Escape');
  await page.locator('[data-mx-f-clear]').click(); await expect(rows).toHaveCount(all);
  // Another queue starts with nothing filtered out of it.
  await setSelect(page, 'when', 'old'); await expect(page.locator('.mx-none')).toHaveText('Nothing fits these filters.');
  await page.keyboard.press('Escape');
  await page.locator('[data-mx-queue="loose"]').click(); await expect(page.locator('.mx-fchip')).toHaveCount(0); await expect(rows).toHaveCount(8);
});

test('mail views: the order of the list, kept for the queue', async ({ page }) => {
  await start(page);
  const subjects = page.locator('.mx-row-subj'), order = async (v) => { await page.locator('.mx-view > summary').click(); await page.locator('#mx-sort').selectOption(v); };
  await page.locator('.mx-view > summary').click(); await page.locator('[data-mx-group="none"]').click();
  await order('new'); await expect(subjects.first()).toHaveText('Big sale');
  await order('old'); await expect(subjects.first()).toHaveText('BP-2026-1001: drawings');
  await order('sender'); await expect(page.locator('.mx-names').first()).toContainText('Ann Studio'); await expect(page.locator('.mx-names').last()).toContainText('Trade News');
  await page.reload(); await page.locator('[data-mx-queue="loose"]').click();
  await expect(page.locator('.mx-names').last()).toContainText('Trade News');
});

test('mail views: filters stay with their queue and search survives a reload', async ({ page }) => {
  await start(page);
  const chips = page.locator('.mx-fchip');
  await setSelect(page, 'kind', 'supplier');
  await page.keyboard.press('Escape');
  await expect(chips).toHaveText('Suppliers');

  await page.locator('[data-mx-queue="us"]').click();
  await expect(chips).toHaveCount(0);
  await page.locator('[data-mx-queue="loose"]').click();
  await expect(chips).toHaveText('Suppliers');
  await page.reload();
  await expect(page.locator('[data-mx-queue="loose"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(chips).toHaveText('Suppliers');

  await page.locator('#mx-q').fill('glass');
  await expect(page.locator('[data-mx-queue][aria-pressed="true"]')).toHaveCount(0);
  await page.reload();
  await expect(page.locator('#mx-q')).toHaveValue('glass');
  await expect(chips).toHaveText('Suppliers');

  await page.goto('about:blank');
  await page.goto('/admin.html#/mail');
  await expect(page.locator('[data-mx-queue="us"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#mx-q')).toHaveValue('');
});

test('mail views: a view keeps the queue, filters, groups and order; rename, order, remove with Undo', async ({ page }) => {
  await start(page);
  const rows = page.locator('.mx-li'), names = page.locator('.mx-vw .mx-it'), more = (n) => page.locator('.mx-vw', { hasText: n }).locator('.mx-vw-m');
  const save = async (n) => { await page.locator('.mx-fchips [data-mx-save-view]').click(); await page.locator('#mx-vf-n').fill(n); await page.keyboard.press('Enter'); };
  await setSelect(page, 'kind', 'supplier'); await page.keyboard.press('Escape'); await expect(rows).toHaveCount(3);
  await save('Glass orders'); await expect(names).toHaveText(['Glass orders']);
  await page.locator('[data-mx-queue="us"]').click();
  await setSelect(page, 'kind', 'new'); await page.keyboard.press('Escape');
  await save('Strangers'); await expect(names).toHaveText(['Glass orders', 'Strangers']);
  await page.reload();
  await page.locator('.mx-vw', { hasText: 'Glass orders' }).locator('.mx-toggle').click();
  await expect(rows).toHaveCount(3); await expect(page.locator('.mx-fchip')).toHaveText(['Suppliers']);
  await expect(page.locator('.mx-vw .mx-toggle[aria-pressed="true"]')).toHaveText('Glass orders');
  await expect(page.locator('[data-mx-queue][aria-pressed="true"]')).toHaveCount(0);
  await more('Glass orders').click(); await page.locator('[data-vw="down"]').click(); await expect(names).toHaveText(['Strangers', 'Glass orders']);
  await more('Glass orders').click(); await page.locator('#mx-vf-n').fill('Strangers'); await page.keyboard.press('Enter');
  await expect(toast(page)).toContainText('There is a view with that name already.');
  await more('Glass orders').click(); await page.locator('#mx-vf-n').fill('Glass'); await page.keyboard.press('Enter'); await expect(names).toHaveText(['Strangers', 'Glass']);
  await more('Glass').click(); await page.locator('[data-vw="gone"]').click(); await expect(names).toHaveText(['Strangers']);
  await toast(page).getByRole('button', { name: 'Undo' }).click(); await expect(names).toHaveText(['Strangers', 'Glass']);
});

for (const [what, path, dark] of [['English, light', '/admin.html', false], ['Polish, dark', '/pl/admin.html', true]]) {
  test(`mail sort: accessible, nothing wider than a small phone (${what})`, async ({ page }) => {
    if (dark) await page.evaluate(() => localStorage.setItem('bp-crm-theme', 'dark'));
    await start(page, { path });
    const check = async (where_) => expect((await new AxeBuilder({ page }).withTags(AA).include(where_).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].target}`)).toEqual([]);
    await setSelect(page, 'kind', 'supplier'); await check('.mx-col'); await page.keyboard.press('Escape'); await page.locator('[data-mx-f-clear]').click();
    await open(page); await check('dialog.sm');
    await sm(page, 'skip').click(); await page.locator('[data-mr]').selectOption({ index: 1 }); await check('dialog.sm');
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => [...document.querySelectorAll('dialog.sm *')].filter((x) => x.checkVisibility() && x.getBoundingClientRect().right > innerWidth + 1).length)).toBe(0);
    await page.keyboard.press('Escape'); await expect(page.locator('dialog.sm')).toHaveCount(0);
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
}

test('mail sort: going to another page closes the window', async ({ page }) => {
  await start(page); await open(page);
  await page.evaluate(() => { location.hash = '#/today'; });
  await expect(page.locator('dialog.sm')).toHaveCount(0); await expect(page.locator('.today')).toBeVisible();
});
