import { test, expect } from './fixtures.js';
const KEY = 'bp-portal-demo-v5';
// Emails on top of the demo's own: hours ago, who, subject; "out" is ours. costs: orders on Hartley Road.
const start = async (page, mails = [], { contacts = [], hash = '#/mail', path = '/admin.html', from = 24 * 60, costs = [] } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  const pid = await page.evaluate(([k, list, cs, h0, orders]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), p = s.projects.find((x) => /Hartley/.test(x.name));
    s.mailQueueFrom = at(h0);
    s.mailContacts = cs;
    s.mail = list.map(({ h, out, who, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: null, sent_at: at(h), ...m }));
    s.costs = orders.map((c, i) => ({ id: `o-${i}`, project_id: p.id, supplier: 'Okna Demo', category: 'production', amount: 800, currency: 'GBP', fx_to_gbp: 1, status: 'accepted', ordered_at: at(24 * 20), created_at: at(24 * 20), ...c }));
    localStorage.setItem(k, JSON.stringify(s)); return p.id;
  }, [KEY, mails, contacts, from, costs]);
  await page.goto('about:blank');
  await page.goto(`${path}${hash.replace('{pid}', pid)}`);
  return pid;
};
const okna = [{ id: 'c-1', match: '@okna.test', kind: 'supplier', label: 'Okna' }];
const saved = (page, id) => page.evaluate(([k, i]) => JSON.parse(localStorage.getItem(k)).costs.find((c) => c.id === i), [KEY, id]);
const shot = async (page, name) => { if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/${name}-${page.viewportSize().width}.png`, fullPage: true }); };
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('mail order: emailed from the CRM, the order keeps the email and each leads to the other', async ({ page }) => {
  test.setTimeout(60e3);
  await start(page, [], { contacts: okna, hash: '#/p/{pid}?tab=money', costs: [{ po_number: 'PO-2026-0101' }] });
  const row = page.locator('[data-cost="o-0"]');
  await expect(row).toContainText('not sent yet');
  await row.locator('[data-cost-mail]').click();
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.mx-compose')).toBeVisible({ timeout: 30e3 });
  await page.locator('.mx-compose [data-rcpt="to"] input').fill('jan@okna.test'); await page.keyboard.press('Enter');
  await page.locator('[data-mx-review]').click();
  await page.locator('[data-mx-send]').click();
  await expect(row.locator('[data-order-mail]')).toContainText('Sent by email on');
  await expect(row.locator('[data-order-mail]')).toContainText('no answer in that conversation yet');
  expect((await saved(page, 'o-0')).confirmed_on || null).toBe(null);
  await row.locator('[data-order-mail] a').click();
  await expect(page.locator('#mx-subj')).toContainText('PO-2026-0101');
  await expect(page.locator('[data-mx-order]')).toContainText('Order PO-2026-0101');
  await shot(page, 'order-mail');
  await page.locator('[data-mx-order] a').click();
  await expect(page.locator('[data-cost="o-0"]')).toBeVisible();
});

test('mail order: an email from Zimbra is tied by hand; the answer shows, and only a person confirms', async ({ page }) => {
  await start(page, [{ h: 50, out: true, who: 'jan@okna.test', subject: 'Order PO-2026-0102' }, { h: 20, who: 'jan@okna.test', subject: 'Re: Order PO-2026-0102', in_reply_to: '<q-0@demo>' }, { h: 60, out: true, who: 'someone@home.test', subject: 'Hello' }],
    { contacts: okna, hash: '#/p/{pid}?tab=money', costs: [{ po_number: 'PO-2026-0102', eta: '2027-02-01' }] });
  const row = page.locator('[data-cost="o-0"]');
  await row.locator('[data-cost-tie]').click();
  const dlg = page.locator('dialog.ask-text');
  await expect(dlg.locator('option')).toHaveCount(1); await expect(dlg.locator('option')).toContainText('PO-2026-0102');
  await dlg.locator('button[type="submit"]').click();
  await expect(row.locator('[data-order-mail]')).toContainText('an answer came on');
  await expect(row.locator('.badge')).toContainText('Sent to the supplier');
  await row.locator('[data-cost-confirm]').click();
  await expect(dlg.locator('input[type="date"]')).toHaveValue('2027-02-01');
  await dlg.locator('input[type="date"]').fill('2027-02-10');
  await dlg.locator('button[type="submit"]').click();
  await expect(row.locator('.badge')).toContainText('Confirmed');
  await expect(row.locator('[name="eta"]')).toHaveValue('2027-02-10');
  await expect(row.locator('[data-cost-confirm]')).toHaveCount(0);
  await shot(page, 'order-row');
  await page.locator('.toast .toast-btn').click();
  await expect(row.locator('.badge')).toContainText('Sent to the supplier');
  await expect(row.locator('[name="eta"]')).toHaveValue('2027-02-01');
  // The wrong email comes off, and the day it gave with it.
  await row.locator('[data-cost-tie]').click();
  await dlg.locator('select').selectOption('');
  await dlg.locator('button[type="submit"]').click();
  await expect(row).toContainText('not sent yet');
});

test('mail order: Purchases shows the email, and confirms or marks delivery with a date to pick', async ({ page }) => {
  await start(page, [{ h: 50, out: true, who: 'jan@okna.test', subject: 'Order PO-2026-0103' }], { contacts: okna, hash: '#/purchases', costs: [{ po_number: 'PO-2026-0103', order_mail_id: 'q-0', sent_on: '2026-12-01' }] });
  const row = page.locator('[data-order="o-0"]'), ok = page.locator('dialog.ask-text button[type="submit"]');
  await expect(row).toContainText('Sent by email on');
  await row.locator('[data-order-step]').click(); await ok.click(); // no delivery date given
  await expect(row).toContainText('Confirmed'); await expect(row.locator('[data-order-step]')).toHaveText('Mark on its way');
  await row.locator('[data-order-step]').click(); await ok.click(); // today, already filled in
  await expect(row).toContainText('On its way');
  const c = await saved(page, 'o-0'); expect(c.confirmed_on && c.shipped_on).toBeTruthy(); expect(c.eta || null).toBe(null);
});

test('a supplier delivery date stays with the project team', async ({ page }) => {
  test.slow();
  const date = '2027-02-10';
  const pid = await start(page, [], { hash: '#/p/{pid}?tab=money', costs: [{ po_number: 'PO-2026-0110', eta: date }] });
  const details = () => page.evaluate(([key, id]) => {
    const data = JSON.parse(localStorage.getItem(key));
    return { delivery: data.projects.find((project) => project.id === id).delivery_at, notifications: data.notifications.length, mail: data.mail.length };
  }, [KEY, pid]);
  const before = await details();
  await page.getByRole('button', { name: 'Set the project delivery date' }).click();
  await expect(page.locator('.toast')).toContainText('saved for the team');
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  const after = await details();
  expect(after.delivery.slice(0, 10)).toBe(date);
  expect(after.notifications).toBe(before.notifications);
  expect(after.mail).toBe(before.mail);
});

test('mail order: the two rules make one task each, and not next to the email queue', async ({ page }) => {
  const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
  await start(page, [{ h: 24 * 12, out: true, who: 'jan@okna.test', subject: 'Order PO-2026-0105' }], { contacts: okna, hash: '#/automations',
    costs: [{ po_number: 'PO-2026-0104', sent_on: day(-12) }, { po_number: 'PO-2026-0105', sent_on: day(-12), order_mail_id: 'q-0' }, { po_number: 'PO-2026-0106', sent_on: day(-12), confirmed_on: day(-11), eta: day(-3) }, { po_number: 'PO-2026-0107', eta: day(-40) }] });
  await expect(page.locator('.rule[data-rule="order_unconfirmed"]')).toContainText('is not confirmed after');
  await expect(page.locator('.rule[data-rule="order_late"]')).toContainText('delivery date');
  await shot(page, 'order-rules');
  await page.locator('[data-rules-run]').click(); await expect(page.locator('.toast')).toContainText('new task');
  const tasks = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).tasks.filter((t) => /^order_/.test(t.rule_id || '')).map((t) => t.title), KEY);
  const want = ['Chase the supplier: order PO-2026-0104 not confirmed (Okna Demo)', 'Order PO-2026-0106 is late: ask Okna Demo for a delivery date'];
  expect(await tasks()).toEqual(want);
  await page.locator('[data-rules-run]').click(); await expect(page.locator('.toast')).toContainText('Nothing new');
  expect(await tasks()).toEqual(want);
});

test('mail figures: the dashboard counts what the queues show and says when there is too little to judge', async ({ page }) => {
  const pdf = [{ name: 'q.pdf', type: 'application/pdf', size: 10 }], talk = (i, answer = true) => [{ h: 24 * 9 + i, who: `c${i}@home.test`, subject: `Doors ${i}` }, ...(answer ? [{ h: 24 * 7 + i, out: true, who: `c${i}@home.test`, subject: `Re: Doors ${i}`, attachments: pdf }] : [])];
  await start(page, [...talk(1), ...talk(2), ...talk(3), ...talk(4, false), { h: 1, out: true, who: 'jan@okna.test', subject: 'Glass' }], { contacts: okna, hash: '#/owner', from: 24 * 20 });
  const box = page.locator('#dash-mail'), tile = (t) => box.locator('.dash-tile', { hasText: t }).locator('.dash-v');
  await expect(tile('Emails waiting for us')).toHaveText('1'); await expect(tile('Overdue answers')).toHaveText('1'); await expect(tile('Waiting for suppliers')).toHaveText('1'); await expect(tile('Not on a project')).toHaveText('4');
  const line = box.locator('tr', { hasText: 'Time to the full answer' });
  await expect(line).toContainText('not enough data yet'); await expect(box.locator('tr', { hasText: 'New conversations' })).toContainText('4');
  await expect(line.locator('td').first()).toHaveAttribute('data-label', 'Last 30 days'); // the label a phone shows
  await expect(box).toContainText('show once the queue has run for 60 days');
  await shot(page, 'owner-mail');
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
  await box.locator('.dash-tile', { hasText: 'Waiting for suppliers' }).click();
  await expect(page.locator('[data-mx-queue="supplier"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.mx-row')).toHaveCount(1);
  // Enough answers, and a queue old enough to compare.
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); await page.goto('about:blank');
  await start(page, [1, 2, 3, 4, 5].flatMap((i) => talk(i)), { hash: '#/owner', from: 24 * 90 });
  await expect(line.locator('td').first()).toContainText(/\d+(\.\d)? (h|min)/);
  await expect(box).not.toContainText('show once the queue');
});

test('mail figures: in Polish every new line is translated', async ({ page }) => {
  const day = new Date(Date.now() - 12 * 864e5).toISOString().slice(0, 10);
  await start(page, [{ h: 30, who: 'c@home.test', subject: 'Drzwi' }, { h: 50, out: true, who: 'jan@okna.test', subject: 'PO-2026-0108' }], { contacts: okna, hash: '#/owner', path: '/pl/admin.html', costs: [{ po_number: 'PO-2026-0108', order_mail_id: 'q-1', sent_on: day }, { po_number: 'PO-2026-0109', sent_on: day }] });
  await expect(page.locator('#dash-mail')).toContainText('Maile czekające na nas'); await expect(page.locator('#dash-mail')).not.toContainText(/Waiting|answer|Counted|Emails|working/);
  await page.goto('/pl/admin.html#/purchases'); await expect(page.locator('[data-order="o-0"]')).toContainText('Wysłane mailem');
  await page.goto('/pl/admin.html#/automations'); await expect(page.locator('.rule[data-rule="order_late"]')).toContainText('Termin dostawy podany przez dostawcę'); await expect(page.locator('.rule[data-rule="order_unconfirmed"]')).toContainText('ponaglić dostawcę');
  await page.locator('[data-rules-run]').click(); await expect(page.locator('.toast')).toBeVisible();
  await page.goto('/pl/admin.html#/today'); await expect(page.locator('#t-tasks')).toContainText('Ponaglij dostawcę: zamówienie PO-2026-0109');
});
