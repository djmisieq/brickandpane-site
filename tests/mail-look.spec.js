// What the live check of 26.12.2026 found: a slow change of queue, a cut switch beside the project panel, red on old
// matters, codes and commas in the text, Today in the old order.
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const MAILS = [
  { h: 24 * 50, who: 'sales@glasspoint.example', name: 'Old Supplier', subject: 'Old prices' },
  { h: 24 * 40, who: 'marcus@bell.example', name: 'Marcus Bell', subject: 'Old question', p: 0 },
  { h: 24 * 7, who: 'late@glasspoint.example', name: 'Late Supplier', subject: 'New prices' },
  { h: 24 * 8, who: 'helen@wardhouse.example', name: 'Helen Ward', subject: 'Survey date', p: 0, body: 'Hello,\n\nThe first line.\n\n \n\n\nThe second line.\n[cid:b2773338-12e1@example]\nHelen [cid:logo] Ward' },
  { h: 3, who: 'site@ward.example', name: ', ,', subject: 'Site access', p: 0 },
];
const start = async (page, hash = '#/mail') => {
  await page.goto('/admin.html#/mail');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, mails]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    s.mailQueueFrom = at(9999); s.mailContacts = [{ id: 'c1', match: '@glasspoint.example', label: 'GlassPoint', kind: 'supplier', project_id: null }];
    s.mail = mails.map((m, i) => ({ id: `l-${i}`, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: m.who, from_name: m.name, to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], subject: m.subject, body_text: m.body || 'Hello', sent_at: at(m.h), attachments: [], message_id: `l${i}@t`, created_at: at(m.h), project_id: m.p === 0 ? s.projects[0].id : null }));
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, MAILS]);
  await page.goto('about:blank');
  await page.goto(`/admin.html${hash}`);
};
const row = (page, text) => page.locator('.mx-row', { hasText: text });
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('another queue, folder or person is drawn at once, without asking the server; a change asks again', async ({ page }) => {
  await start(page); await expect(page.locator('.mx-row')).toHaveCount(5);
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'); window.asked = 0;
    const read = store.listMail.bind(store); store.listMail = (...a) => { window.asked += 1; return read(...a); };
  });
  await page.locator('[data-mx-queue="loose"]').click(); await expect(page.locator('.mx-row')).toHaveCount(2);
  await page.locator('[data-mx-queue="us"]').click(); await expect(page.locator('.mx-row')).toHaveCount(5);
  await page.locator('[data-mx-who="nobody"], [data-mx-who]:nth-child(2)').first().click();
  await page.locator('[data-mx-who="all"]').click(); await expect(page.locator('.mx-row')).toHaveCount(5);
  expect(await page.evaluate(() => window.asked)).toBe(0);
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); await store.markMailHandled('l-2', true); });
  await expect(page.locator('.mx-row')).toHaveCount(4);
  expect(await page.evaluate(() => window.asked)).toBeGreaterThan(0);
  await page.locator('[data-mx-queue="loose"]').click(); await expect(page.locator('[data-mx-queue="loose"]')).toHaveClass(/is-on/);
  await page.locator('[data-mx-queue="us"]').click(); await expect(row(page, 'New prices')).toHaveCount(0);
});

test('beside the project panel the whole switch Mine, Nobody’s, Everyone is in sight', async ({ page, isMobile }) => {
  test.skip(isMobile, 'the panel beside the email: a wide computer');
  await page.setViewportSize({ width: 1760, height: 900 });
  await start(page); await row(page, 'Survey date').click(); await expect(page.locator('.mx-body.has-side')).toBeVisible();
  for (const path of ['/admin.html', '/pl/admin.html']) {
    if (path.startsWith('/pl')) { await page.goto(`${path}#/mail`); await row(page, 'Survey date').click(); await expect(page.locator('.mx-body.has-side')).toBeVisible(); }
    const cut = await page.locator('.mx-lh .mx-seg').evaluate((s) => { const box = s.closest('.mx-lh').getBoundingClientRect(), last = s.lastElementChild.getBoundingClientRect(), v = document.querySelector('.mx-view').getBoundingClientRect(); return [s.scrollWidth - s.clientWidth, last.right > box.right + 1 || (last.bottom > v.top + 1 && last.right > v.left + 1), v.right > box.right + 1]; });
    expect(cut, path).toEqual([0, false, false]);
  }
});

test('the strip over the email has the colours of the list: red only for what is urgent', async ({ page }) => {
  await start(page); await row(page, 'Survey date').click();
  await expect(page.locator('[data-mc="state"]')).toHaveClass(/is-late/);
  await page.goto('/admin.html#/mail/l-1'); await expect(page.locator('#mx-subj')).toContainText('Old question');
  await expect(page.locator('[data-mc="state"]')).not.toHaveClass(/is-late/);
});

test('picture codes and long gaps are left out, a name of commas becomes the address', async ({ page }) => {
  await start(page); await expect(row(page, 'Site access')).toContainText('site@ward.example');
  await expect(row(page, 'Site access')).not.toContainText(', ,');
  await row(page, 'Survey date').click();
  const read = page.locator('[data-mx-read]'); await expect(read).toContainText('The second line.');
  const text = await read.innerText();
  expect(text).not.toContain('cid:'); expect(text).toContain('Helen'); expect(text).not.toMatch(/The first line\.\s*\n\s*\n\s*\n\s*\n/);
});

test('Today: urgent first, then clients, suppliers and the old backlog; only the urgent is red', async ({ page }) => {
  await start(page, '#/today');
  const rows = page.locator('#t-answer .today-row'); await expect(rows).toHaveCount(5);
  const want = ['Survey date', 'Site access', 'New prices', 'Old question', 'Old prices'];
  for (let i = 0; i < want.length; i++) await expect(rows.nth(i)).toContainText(want[i]);
  await expect(page.locator('#t-answer .today-row.is-late')).toHaveCount(1);
});

test('an email without a sender leaves no empty name; the mailboxes are asked for once', async ({ page }) => {
  await start(page);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), m = s.mail.find((x) => x.subject === 'Survey date'), at = new Date().toISOString();
    s.mail.push({ ...m, id: 'l-x', message_id: 'lx@t', from_addr: '', from_name: '', thread_key: m.thread_key, in_reply_to: m.message_id, subject: 'Re: Survey date', sent_at: at, created_at: at }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await expect(row(page, 'Survey date').first()).toBeVisible();
  for (const names of await page.locator('.mx-names').allInnerTexts()) expect(names).not.toMatch(/,\s*(,|$)/);
  const asked = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'); let n = 0; const read = store.myMailBoxes; store.myMailBoxes = async (...a) => { n += 1; await new Promise((r) => setTimeout(r, 50)); return read.apply(store, a); };
    const { loadBoxes } = await import('/js/portal/mail-compose.js?fresh'); await Promise.all([loadBoxes(), loadBoxes(), loadBoxes()]); return n;
  });
  expect(asked).toBe(1);
});

test('on a phone the whole switch Mine, Nobody’s, Everyone is in sight, in Polish too', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'a phone');
  await start(page);
  for (const [path, width] of [['/admin.html', 390], ['/pl/admin.html', 390], ['/pl/admin.html', 360], ['/admin.html', 320], ['/pl/admin.html', 320]]) {
    await page.setViewportSize({ width, height: 780 }); await page.goto(`${path}#/mail`); await expect(page.locator('.mx-lh .mx-seg')).toBeVisible();
    expect(await page.locator('.mx-lh .mx-seg').evaluate((s) => [s.scrollWidth - s.clientWidth, s.getBoundingClientRect().right > innerWidth]), `${path} ${width}`).toEqual([0, false]);
  }
});
