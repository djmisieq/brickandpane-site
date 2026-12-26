// Remind me if there is no answer, and a project from one email (migration 0089), in demo mode. The rules themselves are
// tested against Postgres in tests/db.
import { test, expect } from './fixtures.js';
const KEY = 'bp-portal-demo-v5';
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
const q = (page, k) => page.locator(`[data-mx-queue="${k}"]`);
const row = (page, text) => page.locator('.mx-row', { hasText: text });
const back = async (page) => { if (!wide(page)) await page.locator('[data-mx-back]').click(); };
// Emails on top of the demo's own: hours ago, who, subject; "out" is ours.
const start = async (page, mails = [], { contacts = [], hash = '#/mail', path = '/admin.html' } = {}) => {
  await page.goto(`${path}#/mail`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(([k, list, cs]) => {
    const s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
    s.mailQueueFrom = at(24 * 60);
    s.mailContacts = cs;
    s.mail = list.map(({ h, out, who, ...m }, i) => ({ id: `q-${i}`, account: 'contact@brickandpane.co.uk', folder: out ? 'Sent' : 'INBOX', direction: out ? 'out' : 'in', from_addr: out ? 'contact@brickandpane.co.uk' : who, from_name: out ? 'Kate' : who.split('@')[0], to_addrs: [out ? who : 'contact@brickandpane.co.uk'], cc_addrs: [], body_text: 'Text', attachments: [], message_id: `<q-${i}@demo>`, in_reply_to: null, dismissed: false, project_id: null, sent_at: at(h), ...m }));
    localStorage.setItem(k, JSON.stringify(s));
  }, [KEY, mails, contacts]);
  await page.goto('about:blank');
  await page.goto(`${path}${hash}`);
  await expect(page.locator('[data-mx]')).toBeVisible();
};
// What is checked here is the finished conversation itself, so it stays open ("Stay on it from now on"); going on to the
// next one, which is how it starts, has its own tests in mail-side.spec.js.
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); localStorage.setItem('bp-mail-after', 'stay'); }); });

const saved = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const shot = async (page, name) => { if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/${name}-${page.viewportSize().width}.png` }); };
const file = (name, extra = {}) => ({ name, type: 'application/pdf', size: 1000, part: '2', enc: 'base64', path: null, ...extra });
const fresh = async (page) => { await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await expect(page.locator('[data-mx]')).toBeVisible(); };
// The day of the reminder has come (only the clock moves).
const pass = async (page) => {
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), at = (d) => new Date(Date.now() - d * 864e5).toISOString(); Object.values(s.mailRemind).forEach((r) => { r.until = at(4); r.at = at(9); }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await fresh(page);
};
const asked = { h: 24 * 10, who: 'ola@home.example', subject: 'Photos of the opening', out: true, full_reply: true };

test('mail reminder: set on a conversation that waits for the client, cancelled, and back on the list after the day', async ({ page }) => {
  await start(page, [asked, { h: 2, who: 'eve@home.example', subject: 'New doors' }]);
  // Not where the client waits for us.
  await row(page, 'New doors').click(); await expect(page.locator('#mx-subj')).toHaveText('New doors'); await expect(page.locator('[data-mx-remind]')).toHaveCount(0); await back(page);
  await q(page, 'client').click(); await row(page, 'Photos of the opening').click();
  await page.locator('[data-mc="state"] > summary').click();
  await expect(page.locator('[data-mc="state"]')).toContainText('No email goes out');
  const menu = await page.locator('[data-mc="state"] > .mc-m').boundingBox(); expect(menu.x).toBeGreaterThanOrEqual(0); expect(menu.x + menu.width).toBeLessThanOrEqual(page.viewportSize().width);
  await shot(page, 'remind-menu');
  await page.locator('[data-mx-remind="3"]').click();
  await expect(page.locator('.toast').last()).toContainText('Reminder set for');
  await expect(page.locator('[data-mx-state]')).toContainText('if there is no answer');
  await shot(page, 'remind-set');
  await page.locator('[data-mc="state"] > summary').click(); await page.locator('[data-mx-remind-off]').click();
  await expect(page.locator('[data-mx-remind-off]')).toHaveCount(0); await expect(page.locator('[data-mc="state"] > summary')).not.toContainText('reminder');
  await page.locator('[data-mc="state"] > summary').click();
  const day = new Date(Date.now() + 9 * 864e5).toISOString().slice(0, 10);
  await page.locator('[data-mx-remind-on]').fill(day);
  await expect(page.locator('[data-mx-remind-off]')).toBeAttached();
  expect(Object.values((await saved(page)).mailRemind).map((r) => r.until.slice(0, 10))).toEqual([day]);
  await page.locator('[data-mc="state"] > summary').click(); await page.locator('[data-mx-log] summary').click(); await expect(page.locator('[data-mx-log] li').first()).toContainText('Reminder set for');
  await back(page); await expect(row(page, 'Photos of the opening')).toContainText('Reminder:');
  await pass(page);
  await q(page, 'us').click();
  await expect(row(page, 'Photos of the opening')).toContainText('no answer from the client');
  await q(page, 'client').click(); await expect(row(page, 'Photos of the opening')).toHaveCount(0);
  await page.goto('/admin.html#/today'); await expect(page.locator('.today-row', { hasText: 'Photos of the opening' })).toContainText('no answer from the client');
});

test('mail reminder: written to again it goes to the client and waits anew; the client’s answer or "no reply needed" ends it', async ({ page }) => {
  // A colleague wrote the last email: the reply still goes to the client.
  await start(page, [{ h: 24 * 11, who: 'ola@home.example', subject: 'Loft doors' }, { ...asked, subject: 'Re: Loft doors', from_addr: 'kate@brickandpane.co.uk', in_reply_to: '<q-0@demo>' }, { ...asked, who: 'max@home.example', subject: 'Second one' }, { ...asked, who: 'zoe@home.example', subject: 'Third one' }]);
  await q(page, 'client').click();
  for (const name of ['Loft doors', 'Second one', 'Third one']) { await row(page, name).click(); await expect(page.locator('#mx-subj')).toContainText(name); await page.locator('[data-mc="state"] > summary').click(); await page.locator('[data-mx-remind="1"]').click(); await expect(page.locator('[data-mx-remind-off]')).toBeAttached(); await back(page); }
  await pass(page); await q(page, 'us').click();
  await expect(page.locator('.mx-row')).toHaveCount(3);
  await row(page, 'Loft doors').click();
  await expect(page.locator('[data-mx-state]')).toContainText('The client has not answered by');
  await shot(page, 'remind-back');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('.mx-rchip')).toHaveCount(1); await expect(page.locator('.mx-rchip')).toContainText('ola@home.example');
  await page.locator('#mx-c-text').press('Control+Home'); await page.locator('#mx-c-text').pressSequentially('Did you have a chance to look?');
  await page.locator('[data-mx-review]').click(); await expect(page.locator('[data-mx-fullreply]')).toHaveCount(0);
  await page.locator('[data-mx-send]').click(); await expect(page.locator('.mx-compose')).toHaveCount(0);
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for the client'); await expect(page.locator('[data-mx-state]')).not.toContainText('reminder on');
  await back(page); await expect(row(page, 'Loft doors')).toHaveCount(0);
  await row(page, 'Second one').click(); await page.locator('[data-mx-handled]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('No reply needed');
  // An answer comes in: the usual reason, not the reminder's.
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), m = s.mail.find((x) => x.subject === 'Third one'); s.mail.push({ ...m, id: 'in-1', direction: 'in', folder: 'INBOX', from_addr: 'zoe@home.example', from_name: 'Zoe', to_addrs: ['contact@brickandpane.co.uk'], subject: 'Re: Third one', message_id: '<in-1@demo>', in_reply_to: m.message_id, full_reply: null, sent_at: new Date().toISOString() }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await fresh(page); await expect(row(page, 'Third one')).toBeVisible(); await expect(row(page, 'Third one')).not.toContainText('no answer from the client');
});

test('mail project from one email: only that email and its photos; the rest stays, also when all were on a project', async ({ page }) => {
  await start(page, [
    { h: 50, who: 'ola@home.example', subject: 'Doors in Barnet', attachments: [file('barnet.pdf')] },
    { h: 40, who: 'ola@home.example', subject: 'Re: Doors in Barnet', in_reply_to: '<q-0@demo>', body_text: 'One more thing: the office in Hendon.', attachments: [file('hendon.jpg', { type: 'image/jpeg', size: 240000, inline: true, cid: 'a@x' }), file('logo.png', { type: 'image/png', size: 4000, inline: true, cid: 'b@x' }), file('office.dwg')] },
    { h: 5, who: 'jo@example.com', subject: 'Sliding doors' },
  ]);
  await row(page, 'Sliding doors').click(); await expect(page.locator('#mx-subj')).toHaveText('Sliding doors'); await expect(page.locator('[data-mx-one]')).toHaveCount(0); await back(page);
  await row(page, 'Barnet').click();
  await expect(page.locator('[data-mx-one]')).toHaveCount(2);
  await shot(page, 'one-before');
  await page.locator('.mx-msg[data-mail="q-1"] [data-mx-one]').click();
  await expect(page.locator('.toast').last()).toContainText('files saved in Documents (team only): 2');
  let s = await saved(page); const first = s.mail.find((m) => m.id === 'q-1').project_id;
  expect(first).toBeTruthy(); expect(s.mail.find((m) => m.id === 'q-0').project_id).toBeNull();
  expect(s.documents.filter((d) => d.project_id === first).map((d) => d.title).sort()).toEqual(['hendon.jpg', 'office.dwg']);
  await page.locator('.mx-msg[data-mail="q-0"] summary').first().click();
  await expect(page.locator('.mx-msg[data-mail="q-0"] .mx-msg-meta')).toContainText('Not on a project');
  await shot(page, 'one-after');
  await expect(page.locator('.mx-msg[data-mail="q-1"] [data-mx-one]')).toHaveCount(0); // it has its own now
  await page.locator('#mx-made-name').fill('Office in Hendon'); await page.locator('#mx-made-name').press('Enter');
  await expect(page.locator('[data-mc-proj]')).toContainText('Office in Hendon');
  // The first job gets its own.
  if (!(await page.locator('.mx-msg[data-mail="q-0"]').getAttribute('open') !== null)) await page.locator('.mx-msg[data-mail="q-0"] summary').first().click();
  await page.locator('.mx-msg[data-mail="q-0"] [data-mx-one]').click();
  await expect(page.locator('.toast').last()).toContainText('files saved in Documents (team only): 1');
  s = await saved(page); expect(s.mail.find((m) => m.id === 'q-1').project_id).toBe(first); expect([first, null]).not.toContain(s.mail.find((m) => m.id === 'q-0').project_id);
});

test('mail project: photos in the text are saved with the whole conversation, once; not offered on a supplier’s email', async ({ page }) => {
  const photo = file('image001.png', { type: 'image/png', size: 90000, inline: true, cid: 'a@x' });
  await start(page, [
    { h: 50, who: 'ola@home.example', subject: 'Six windows', attachments: [photo] },
    { h: 40, who: 'ola@home.example', subject: 'Re: Six windows', attachments: [photo, file('logo.png', { type: 'image/png', size: 9000, inline: true, cid: 'b@x' })] },
    { h: 30, who: 'jan@okna.example', subject: 'Price list' }, { h: 20, who: 'jan@okna.example', subject: 'Re: Price list' },
  ], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: 'Okna', project_id: null }] });
  await row(page, 'Price list').click(); await expect(page.locator('.mx-msg')).toHaveCount(2); await expect(page.locator('[data-mx-one]')).toHaveCount(0); await back(page);
  await row(page, 'Six windows').click(); await page.locator('[data-mc-strip] [data-mx-project]').click();
  await expect(page.locator('.toast').last()).toContainText('files saved in Documents (team only): 1');
  const s = await saved(page), p = s.projects.find((x) => x.name === 'Six windows');
  expect(s.documents.filter((d) => d.project_id === p.id).map((d) => d.title)).toEqual(['image001.png']);
});

test('mail reminder: in Polish', async ({ page }) => {
  await start(page, [asked, { h: 24 * 9, who: 'ola@home.example', subject: 'Re: Photos of the opening' }, { ...asked, h: 24 * 8, subject: 'Re: Photos of the opening' }], { path: '/pl/admin.html' });
  await q(page, 'client').click(); await row(page, 'Photos').click();
  await page.locator('[data-mc="state"] > summary').click(); await expect(page.locator('[data-mc="state"]')).toContainText('Po 3 dniach'); await expect(page.locator('[data-mc="state"]')).toContainText('Przypomnij, jeśli brak odpowiedzi');
  await page.locator('[data-mx-remind="3"]').click();
  await expect(page.locator('[data-mx-state]')).toContainText('jeśli brak odpowiedzi');
  await page.locator('[data-mx-early]').click(); await page.locator('.mx-msg').nth(1).locator('summary').first().click(); // a redraw unfolds nothing by itself (round 5)
  await expect(page.locator('[data-mx-one]')).toHaveText('Załóż projekt z tego maila');
});
