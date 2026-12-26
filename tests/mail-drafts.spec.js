// Several email drafts at once (migration 0090), in demo mode: the demo's own store plays the server.
import { test, expect } from './fixtures.js';
const KEY = 'bp-portal-demo-v5', OLD = 'bp-crm-mail-draft-v1', PRE = 'bp-crm-mail-draft-2:';
const wide = (page) => (page.viewportSize()?.width || 0) >= 1100;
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
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

const c = (page) => page.locator('[data-mx-compose]');
const text = (page) => page.locator('#mx-c-text');
const btn = (page) => page.locator('[data-mx-resume]');
const list = (page) => page.locator('dialog.mx-drafts');
const one = (page, words) => list(page).locator('[data-draft]', { hasText: words });
const shut = async (page) => { await page.keyboard.press('Escape'); await expect(c(page)).toHaveCount(0); };
const reply = async (page, subject) => { await row(page, subject).click(); await page.locator('.mx-acts [data-mx-act="reply"]').click(); await expect(c(page)).toBeVisible(); };
const again = async (page) => { await page.goto('about:blank'); await page.goto('/admin.html#/mail'); await expect(page.locator('[data-mx]')).toBeVisible(); };
const kept = (page) => page.evaluate((k) => (JSON.parse(localStorage.getItem(k)).mailDraftItems || []).map((d) => d.data.text.split('\n')[0]).sort(), KEY);
const went = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mail.filter((m) => m.folder === 'CRM').map((m) => m.body_text.split('\n')[0]), KEY);
const TWO = [{ h: 2, who: 'ola@home.test', subject: 'Six windows' }, { h: 3, who: 'jo@home.test', subject: 'Sliding doors' }];

test('mail drafts: two replies wait side by side, each opens where it belongs, and sending takes only its own', async ({ page }) => {
  await start(page, TWO);
  await expect(btn(page)).toBeHidden();
  await reply(page, 'Six windows'); await text(page).fill('For Ola.'); await shut(page); await back(page);
  // Another conversation: no question about the first one.
  await reply(page, 'Sliding doors'); await expect(page.locator('dialog[open]')).toHaveCount(0); await expect(page.locator('[data-mx-dnote]')).toHaveCount(0);
  await text(page).fill('For Jo.'); await shut(page); await back(page);
  await expect(btn(page)).toContainText('2');
  await expect(row(page, 'Six windows').locator('[data-mx-draft]')).toHaveText('Draft'); await expect(row(page, 'Sliding doors').locator('[data-mx-draft]')).toHaveText('Draft');
  await expect.poll(() => kept(page)).toEqual(['For Jo.', 'For Ola.']);
  await again(page);
  await expect(btn(page)).toContainText('2');
  await btn(page).click();
  await expect(list(page).locator('[data-draft]')).toHaveCount(2);
  await expect(one(page, 'Six windows')).toContainText('ola@home.test'); await expect(one(page, 'Six windows')).toContainText('just now');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/drafts-list-${page.viewportSize().width}.png` });
  await page.keyboard.press('Escape'); await expect(list(page)).toHaveCount(0); await expect(btn(page)).toBeFocused();
  // Reply in the conversation opens its draft and says so.
  await reply(page, 'Six windows');
  await expect(text(page)).toHaveValue('For Ola.'); await expect(page.locator('[data-mx-dnote]')).toContainText('Your draft from');
  await expect(page.locator('[data-mx-discard]')).toBeVisible();
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/drafts-reply-${page.viewportSize().width}.png` });
  await page.locator('[data-mx-review]').click(); await page.locator('[data-mx-send]').click();
  await expect(c(page)).toHaveCount(0);
  await expect.poll(() => went(page)).toEqual(['For Ola.']);
  await expect.poll(() => kept(page)).toEqual(['For Jo.']);
  await again(page); await expect(btn(page)).toContainText('1');
  await expect(row(page, 'Six windows').locator('[data-mx-draft]')).toHaveCount(0);
});

test('mail drafts: an untouched reply is not kept; a new one beside a draft leaves the draft where it is', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await shut(page); await expect(btn(page)).toBeHidden();
  await page.locator('.mx-acts [data-mx-act="reply"]').click(); await text(page).fill('First answer.'); await shut(page);
  await page.locator('.mx-acts [data-mx-act="reply"]').click(); await page.locator('[data-dnote="new"]').click();
  await expect(text(page)).not.toHaveValue('First answer.');
  await expect(page.locator('[data-mx-dnote]')).toContainText('You have another draft of this email');
  await page.locator('[data-dnote="open"]').click(); await expect(text(page)).toHaveValue('First answer.');
  await shut(page); await expect(btn(page)).toContainText('1');
  // Forwarding the same email is another email: nothing is opened by itself.
  if (wide(page)) { await page.locator('.mx-acts [data-mx-act="forward"]').click(); await expect(c(page).locator('h2')).toHaveText('Forward'); await expect(page.locator('[data-mx-dnote]')).toHaveCount(0); await shut(page); }
  // An address typed and not yet a chip is part of the draft.
  await back(page); await page.locator('[data-mx-new]').click(); await page.locator('#mx-c-to').fill('new@home.test'); await shut(page);
  await expect(btn(page)).toContainText('2'); await btn(page).click(); await expect(one(page, 'new@home.test')).toBeVisible();
});

test('mail drafts: the list works from the keyboard, discards one after asking, and fits a phone', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await text(page).fill('For Ola.'); await shut(page); await back(page);
  await reply(page, 'Sliding doors'); await text(page).fill('For Jo.'); await shut(page); await back(page);
  await btn(page).focus(); await page.keyboard.press('Enter');
  await expect(one(page, 'Sliding doors').locator('[data-draft-open]')).toBeFocused();
  const box = await list(page).boundingBox(); expect(box.x).toBeGreaterThanOrEqual(0); expect(box.x + box.width).toBeLessThanOrEqual(page.viewportSize().width);
  expect(await page.evaluate(() => { const d = document.querySelector('dialog.mx-drafts'), u = d.querySelector('ul'); return [d.scrollWidth <= d.clientWidth, u.scrollWidth <= u.clientWidth, document.documentElement.scrollWidth <= innerWidth]; })).toEqual([true, true, true]);
  if (!wide(page)) for (const b of await list(page).locator('button').all()) { const r = await b.boundingBox(); expect(r.height).toBeGreaterThanOrEqual(44); expect(r.width).toBeGreaterThanOrEqual(44); }
  await page.keyboard.press('Tab'); await expect(one(page, 'Sliding doors').locator('[data-draft-x]')).toBeFocused();
  await page.keyboard.press('Enter'); await expect(one(page, 'Sliding doors').locator('[data-draft-x]')).toHaveText('Discard for good?');
  await expect(list(page).locator('[data-draft]')).toHaveCount(2);
  await page.keyboard.press('Enter'); await expect(list(page).locator('[data-draft]')).toHaveCount(1);
  await expect(one(page, 'Six windows').locator('[data-draft-open]')).toBeFocused();
  await page.keyboard.press('Enter'); await expect(list(page)).toHaveCount(0); await expect(text(page)).toHaveValue('For Ola.');
  await shut(page); await expect(btn(page)).toBeFocused(); await expect.poll(() => kept(page)).toEqual(['For Ola.']);
});

test('mail drafts: the drafts of the page before this one are all in the list, once', async ({ page }) => {
  await start(page, TWO);
  const base = { mode: 'new', from: 'contact@brickandpane.co.uk', cc: [], reply_to: null, forward_of: null, mailAtts: [], picks: {}, copy_me: false, step: 'edit', attach: [], known: [], touched: true, project_id: null };
  const put = (server, local) => page.evaluate(([k, o, a, b]) => { const s = JSON.parse(localStorage.getItem(k)), u = sessionStorage.getItem('bp-portal-demo-session'); s.mailDrafts = { [u]: a }; localStorage.setItem(k, JSON.stringify(s)); localStorage.setItem(o, JSON.stringify(b)); }, [KEY, OLD, server, local]);
  // The same draft here and on the server: one. (The one on the server is what this browser sent there.)
  const same = { ...base, to: ['a@home.test'], subject: 'Survey date', text: 'Would Tuesday suit?', send_id: '11111111-1111-4111-8111-111111111111' };
  await put(same, same); await again(page);
  await expect(btn(page)).toContainText('1');
  // A different one written on another computer: both.
  await put({ ...base, to: ['b@home.test'], subject: 'Handles', text: 'Black or white?', send_id: '22222222-2222-4222-8222-222222222222' }, { ...base, to: ['c@home.test'], subject: 'Sill', text: 'How deep?' });
  await again(page); await expect(btn(page)).toContainText('3');
  await btn(page).click(); for (const w of ['Survey date', 'Handles', 'Sill']) await expect(one(page, w)).toHaveCount(1);
  expect(await page.evaluate((o) => localStorage.getItem(o), OLD)).toBe(null);
  await one(page, 'Sill').locator('[data-draft-open]').click(); await expect(text(page)).toHaveValue('How deep?'); await expect(c(page).locator('.mx-rchip')).toHaveText([/c@home\.test/]);
  await shut(page); await again(page); await expect(btn(page)).toContainText('3');
});

test('mail drafts: written on another device they open here; a version newer there is kept beside mine', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await text(page).fill('Mine, first.'); await expect.poll(() => kept(page)).toEqual(['Mine, first.']);
  // The phone writes on in the same draft while it is open here.
  const phone = (fn, arg) => page.evaluate(([k, body, a]) => { const s = JSON.parse(localStorage.getItem(k)); new Function('s', 'a', body)(s, a); localStorage.setItem(k, JSON.stringify(s)); }, [KEY, fn, arg]);
  await phone("Object.assign(s.mailDraftItems[0], { version: 'phone-v', writer: 'phone-w', data: { ...s.mailDraftItems[0].data, text: 'From the phone.' } });");
  await text(page).fill('Mine, second.');
  await expect(page.locator('[data-mx-dnote]')).toContainText('changed in another window');
  await expect.poll(() => kept(page)).toEqual(['From the phone.', 'Mine, second.']);
  await shut(page); await back(page); await expect(btn(page)).toContainText('2');
  // A cleared browser: both come from the server. One sent on the phone meanwhile is not here any more.
  await page.evaluate((p) => Object.keys(localStorage).filter((k) => k.startsWith(p)).forEach((k) => localStorage.removeItem(k)), PRE);
  await again(page); await expect(btn(page)).toContainText('2');
  await phone("s.mailDraftItems = s.mailDraftItems.filter((d) => d.data.text !== 'From the phone.');");
  await btn(page).click(); await expect(list(page).locator('[data-draft]')).toHaveCount(1);
  await list(page).locator('[data-draft-open]').click(); await expect(text(page)).toHaveValue('Mine, second.');
  // The same phone twice: having seen its first version here does not let mine cover its second.
  await shut(page);
  await phone("Object.assign(s.mailDraftItems[0], { version: 'phone-1', writer: 'phone-w', data: { ...s.mailDraftItems[0].data, text: 'Phone, one.' } });");
  await again(page); await btn(page).click(); await list(page).locator('[data-draft-open]').click(); await expect(text(page)).toHaveValue('Phone, one.');
  await phone("Object.assign(s.mailDraftItems[0], { version: 'phone-2', data: { ...s.mailDraftItems[0].data, text: 'Phone, two.' } });");
  await text(page).fill('Here, three.'); await expect.poll(() => kept(page)).toEqual(['Here, three.', 'Phone, two.']);
  await shut(page); await again(page);
  // Only looked at here: the phone's next version simply replaces it.
  await phone("const d = s.mailDraftItems.find((x) => x.data.text === 'Phone, two.'); Object.assign(d, { version: 'phone-3', data: { ...d.data, text: 'Phone, four.' } });");
  await btn(page).click(); await expect(list(page).locator('[data-draft]')).toHaveCount(2); await page.keyboard.press('Escape');
  await page.waitForTimeout(300); expect(await kept(page)).toEqual(['Here, three.', 'Phone, four.']);
});

test('mail drafts: an order is marked by its own draft only, also after a reload', async ({ page }) => {
  await start(page, TWO);
  await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), at = new Date().toISOString();
    s.costs = ['PO-1', 'PO-2'].map((po, i) => ({ id: `o-${i + 1}`, project_id: s.projects[0].id, supplier: 'Okna Demo', category: 'production', amount: 800, currency: 'GBP', fx_to_gbp: 1, status: 'accepted', ordered_at: at, created_at: at, po_number: po }));
    localStorage.setItem(k, JSON.stringify(s));
  }, KEY);
  await again(page);
  const order = (n) => page.evaluate(async (x) => { const { compose } = await import('/js/portal/mail-compose.js'); await compose({ mode: 'new', to: 'factory@okna.test', subject: `Order PO-${x}`, text: 'Please confirm.', forSupplier: true, order: `o-${x}` }); }, n);
  const tied = () => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).costs.filter((x) => x.order_mail_id && x.sent_on).map((x) => x.po_number), KEY);
  const send = async () => { await page.locator('[data-mx-review]').click(); await page.locator('[data-mx-send]').click(); await expect(c(page)).toHaveCount(0); };
  await order(1); await text(page).fill('Order one.'); await shut(page);
  // Another email goes first: the order is not marked by it.
  await reply(page, 'Six windows'); await text(page).fill('For Ola.'); await send(); expect(await tied()).toEqual([]);
  await back(page); await btn(page).click(); await one(page, 'Order PO-1').locator('[data-draft-open]').click(); await send();
  await expect.poll(tied).toEqual(['PO-1']);
  // The draft itself remembers its order, so a reload does not lose it.
  await order(2); await text(page).fill('Order two.'); await shut(page); await again(page);
  await btn(page).click(); await one(page, 'Order PO-2').locator('[data-draft-open]').click(); await send();
  await expect.poll(tied).toEqual(['PO-1', 'PO-2']);
});

test('mail drafts: the same draft in two tabs goes out once', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await text(page).fill('Thank you, Ola.'); await shut(page); await back(page); await expect.poll(() => kept(page)).toEqual(['Thank you, Ola.']);
  const other = await page.context().newPage();
  await other.goto('/admin.html#/mail');
  await other.locator('[data-demo-login="staff"]').click(); await expect(other.locator('[data-mx]')).toBeVisible(); // a tab signs in by itself in demo mode
  await btn(other).click(); await list(other).locator('[data-draft-open]').click(); await expect(text(other)).toHaveValue('Thank you, Ola.');
  await btn(page).click(); await list(page).locator('[data-draft-open]').click(); await expect(text(page)).toHaveValue('Thank you, Ola.');
  await other.locator('[data-mx-review]').click(); await other.locator('[data-mx-send]').click(); await expect(c(other)).toHaveCount(0);
  await expect.poll(() => went(page)).toEqual(['Thank you, Ola.']);
  await page.locator('[data-mx-review]').click(); await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-held-note]')).toContainText('sent or discarded in another window'); await expect(page.locator('[data-mx-send]')).toHaveText('Send anyway');
  expect(await went(page)).toEqual(['Thank you, Ola.']);
  await other.close();
});

test('mail drafts: a colleague in the same browser sees only their own', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await text(page).fill('Tom’s words.'); await shut(page); await expect.poll(() => kept(page)).toEqual(['Tom’s words.']);
  await page.evaluate(() => sessionStorage.setItem('bp-portal-demo-session', 'u-kate'));
  await again(page); await expect(row(page, 'Six windows')).toBeVisible();
  await expect(btn(page)).toBeHidden(); await expect(page.locator('[data-mx-draft]')).toHaveCount(0);
  await reply(page, 'Six windows'); await expect(text(page)).not.toHaveValue(/Tom/);
});

test('mail drafts: the thirty-first stays in this browser and the screen says so', async ({ page }) => {
  await start(page, TWO);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)), u = sessionStorage.getItem('bp-portal-demo-session'); s.mailDraftItems = Array.from({ length: 30 }, (_, i) => ({ user_id: u, id: `d-${i}`, version: `v-${i}`, writer: `w-${i}`, updated_at: new Date(Date.now() - 1e6 - i * 1e5).toISOString(), data: { mode: 'new', from: 'contact@brickandpane.co.uk', to: ['x@home.test'], cc: [], subject: `Old ${i}`, text: `t${i}`, mailAtts: [], picks: {}, attach: [], touched: true, send_id: `s-${i}` } })); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await again(page); await expect(btn(page)).toContainText('30');
  await reply(page, 'Six windows'); await text(page).fill('Number thirty-one.');
  await expect(page.locator('[data-mx-dnote]')).toContainText('You have 30 drafts');
  await shut(page); await again(page); await expect(btn(page)).toContainText('31');
  await btn(page).click(); await expect(list(page).locator('.mx-warn')).toContainText('You have 30 drafts'); await expect(one(page, 'Six windows')).toContainText('in this browser only');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/drafts-full-${page.viewportSize().width}.png` });
  // Room again: it goes to the server by itself.
  const x = one(page, 'Old 7').locator('[data-draft-x]'); await x.click(); await x.click(); await expect(one(page, 'Old 7')).toHaveCount(0);
  await page.keyboard.press('Escape'); await again(page); await expect.poll(async () => (await kept(page)).includes('Number thirty-one.')).toBe(true);
});

test('mail drafts: an email that may have gone says so when it is opened again', async ({ page }) => {
  await start(page, TWO);
  await reply(page, 'Six windows'); await text(page).fill('Thank you.');
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mailUnclear = true; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.locator('[data-mx-review]').click(); await page.locator('[data-mx-send]').click();
  await expect(page.locator('[data-mx-held-note]')).toContainText('may already have gone');
  await page.locator('[data-mx-x]').click(); // Esc goes back to the text first
  await again(page); await btn(page).click();
  await expect(one(page, 'Six windows')).toContainText('may have gone already');
  await one(page, 'Six windows').locator('[data-draft-open]').click(); await page.locator('[data-mx-review]').click();
  await expect(page.locator('.mx-review .mx-warn').first()).toContainText('may already have gone');
});

test('mail view: a queue still loading does not cover the page somebody has moved on to', async ({ page }) => {
  await start(page, TWO);
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), read = store.listMailContacts.bind(store);
    store.listMailContacts = async () => { const list = await read(); await new Promise((go) => { setTimeout(go, 1200); }); window.__late = true; return list; };
    document.querySelector('[data-mx-queue="all"]').click(); location.hash = '#/today';
  });
  await expect(page.locator('h1')).toHaveText('Today');
  await page.waitForFunction(() => window.__late); await page.waitForTimeout(500);
  await expect(page.locator('h1')).toHaveText('Today'); await expect(page.locator('[data-mx]')).toHaveCount(0);
});
