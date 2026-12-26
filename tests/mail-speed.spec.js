// Opening Email asks the server once for each thing (26.12.2026: it asked for the same list three times, in parts of a hundred).
import { test, expect } from '@playwright/test';

test.beforeEach(async ({ page }, info) => {
  test.skip(info.project.name !== 'desktop', 'The store is the same on every size');
  await page.route('**/js/portal/config.js', (r) => r.fulfill({ contentType: 'text/javascript', body: "export const SUPABASE_URL = ''; export const SUPABASE_ANON_KEY = '';" }));
  await page.goto('/login.html');
});

const run = (page) => page.evaluate(async () => {
  const calls = {}, me = 'u1'; let handled = null;
  const count = (k) => { calls[k] = (calls[k] || 0) + 1; };
  const rows = Array.from({ length: 450 }, (_, i) => ({ id: `m${i}`, account: 'contact@brickandpane.co.uk', folder: 'INBOX', from_addr: 'client@example.test', to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], subject: 'Doors', sent_at: '2026-12-20T10:00:00Z' }));
  const answer = (data) => { const p = Promise.resolve({ data, error: null }); p.range = () => p; return p; };
  const table = (name) => { const q = { then: (a, b) => { count(name); return Promise.resolve({ data: [], error: null }).then(a, b); } }; ['select', 'update', 'eq', 'in', 'is', 'not', 'order', 'limit', 'maybeSingle', 'single', 'insert'].forEach((k) => { q[k] = (v) => { if (k === 'update' && 'handled_at' in v) handled = v.handled_at; return q; }; }); return q; };
  const user = { id: me };
  window.supabase = { createClient: () => ({
    auth: { onAuthStateChange() {}, getUser: async () => ({ data: { user } }), getSession: async () => ({ data: { session: { user } } }) },
    from: table,
    rpc: (name, args) => {
      count(name);
      if (name === 'mail_list') return answer(rows);
      if (name === 'mail_extras') return answer(args.ids.map((id) => ({ id, handled_at: handled, assignee_id: id === 'm1' ? me : null, readers: id === 'm2' ? [me] : null, boxes: id === 'm3' ? [{ account: 'kate@brickandpane.co.uk', folder: 'INBOX' }] : null, spam_at: null, state: id === 'm4' ? { message_id: id, thread_id: 't4', ball: 'us', reason: 'new', remind_at: '2027-01-02T09:00:00Z' } : null })));
      return answer(null);
    },
  }) };
  const { store } = await import('/js/portal/store-supabase.js');
  const [a, b, c] = await Promise.all([store.listMail({ lim: 500 }), store.listMail({}), store.listMail()]);
  a[0].subject = 'Changed by one screen';
  const first = { ...calls };
  await store.setMailAssignee(['m0'], me);
  await store.listMail({ lim: 500 });
  return { first, after: { ...calls }, n: a.length, own: b[0].subject === 'Doors' && c[0].subject === 'Doors',
    assignee: b[1].assignee_id, unread: [b[1].unread, b[2].unread], boxes: b[3].boxes, thread: b[4].thread_id, ball: b[4].queue.ball, remind: b[4].queue.remind_at, none: b[5].queue };
});

test('three parts of the screen share one answer, each with its own copy; a change asks again', async ({ page }) => {
  const r = await run(page);
  expect(r.n).toBe(450);
  expect(r.first).toEqual({ mail_list: 1, mail_extras: 1 });
  expect(r.own).toBe(true);
  expect(r.after.mail_list).toBe(2);
  expect(r.after.mail_extras).toBe(2);
});

test('the one answer gives each email its person, readers, mailboxes, turn and reminder', async ({ page }) => {
  const r = await run(page);
  expect(r).toMatchObject({ assignee: 'u1', unread: [true, false], boxes: [{ account: 'kate@brickandpane.co.uk', folder: 'INBOX' }], thread: 't4', ball: 'us', remind: '2027-01-02T09:00:00Z', none: null });
});

test('the CRM page names its scripts in the head, so they load at once', async ({ page }) => {
  const missing = await page.evaluate(async () => {
    const d = new DOMParser().parseFromString(await (await fetch('/admin.html')).text(), 'text/html');
    const named = [...d.querySelectorAll('link[rel=modulepreload]')].map((l) => l.getAttribute('href'));
    const gone = []; for (const h of named) if (!(await fetch(`/${h}`)).ok) gone.push(h);
    return { n: named.length, gone, store: named.includes('js/portal/store-supabase.js'), mail: named.includes('js/portal/mail.js') };
  });
  expect(missing).toMatchObject({ gone: [], store: true, mail: true });
  expect(missing.n).toBeGreaterThan(25);
});

test('the profile is read once, and only another person redraws the screen', async ({ page }) => {
  const r = await page.evaluate(async () => {
    let tell = null, uid = 'u1', profiles = 0, drawn = 0; const session = () => ({ user: { id: uid, user_metadata: { lang: 'en' }, created_at: '2026-01-01' } });
    const table = (name) => { const q = { then: (a, b) => { if (name === 'profiles') profiles += 1; return Promise.resolve({ data: { id: uid, role: 'staff', lang: 'en' }, error: null }).then(a, b); } }; ['select', 'update', 'eq', 'is', 'order', 'limit', 'single'].forEach((k) => { q[k] = () => q; }); return q; };
    const channel = { on: () => channel, subscribe: () => channel };
    window.supabase = { createClient: () => ({ auth: { onAuthStateChange(cb) { tell = cb; }, getUser: async () => ({ data: session() }), getSession: async () => ({ data: { session: session() } }) }, from: table, rpc: async () => ({ data: [], error: null }), channel: () => channel, removeChannel() {} }) };
    const { store } = await import('/js/portal/store-supabase.js?auth'); store.onChange(() => { drawn += 1; });
    const wait = () => new Promise((res) => setTimeout(res, 600)), out = {};
    tell('INITIAL_SESSION', session()); await Promise.all([store.getUser(), store.getUser(), store.getUser()]); await wait(); out.first = [profiles, drawn];
    tell('SIGNED_IN', session()); tell('TOKEN_REFRESHED', session()); await store.getUser(); await wait(); out.same = [profiles, drawn];
    tell('SIGNED_OUT', null); await wait(); out.gone = drawn; uid = 'u2'; tell('SIGNED_IN', session()); await wait(); out.other = drawn; out.who = (await store.getUser()).id; return out;
  });
  expect(r.first).toEqual([1, 0]); expect(r.same).toEqual([1, 0]); expect(r.gone).toBeGreaterThan(0); expect(r.other).toBeGreaterThan(r.gone); expect(r.who).toBe('u2');
});

// Work is counted, not timed: the computer that runs the tests is slow, and slow in a different way every day.
test('with 450 emails another queue is drawn from what is here: nothing asked, no new formatters, only rows in sight laid out', async ({ page }) => {
  await page.goto('/admin.html#/mail'); await page.locator('[data-demo-login="staff"]').click(); await expect(page.locator('[data-mx]')).toBeVisible();
  await page.evaluate(() => {
    const k = 'bp-portal-demo-v5', s = JSON.parse(localStorage.getItem(k)), at = (h) => new Date(Date.now() - h * 3600e3).toISOString(), base = s.projects[0];
    s.mailQueueFrom = at(9999); while (s.projects.length < 100) s.projects.push({ ...structuredClone(base), id: `px${s.projects.length}`, ref: `BP-2026-1${String(s.projects.length).padStart(3, '0')}`, name: `House ${s.projects.length}` });
    s.mail = Array.from({ length: 450 }, (_, i) => ({ id: `z${i}`, account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: `p${i % 200}@home${i % 200}.example`, from_name: `Person ${i % 200}`, to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], subject: `Doors ${i % 200}`, body_text: 'Good morning', attachments: [], message_id: `<z${i}@t>`, sent_at: at(i + 4), project_id: i % 2 ? `px${10 + (i % 80)}` : null, dismissed: false }));
    localStorage.setItem(k, JSON.stringify(s));
  });
  await page.goto('about:blank'); await page.goto('/admin.html#/mail');
  const go = async (q) => { await page.locator(`[data-mx-queue="${q}"]`).click(); await expect(page.locator(`[data-mx-queue="${q}"]`)).toHaveAttribute('aria-pressed', 'true'); await page.evaluate(() => new Promise((ok) => { requestAnimationFrame(() => requestAnimationFrame(ok)); })); };
  await go('loose'); await go('us');
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'), n = window.work = { asked: 0, formats: 0 }, was = store.listMail.bind(store), F = Intl.DateTimeFormat;
    store.listMail = (...a) => { n.asked += 1; return was(...a); };
    Intl.DateTimeFormat = new Proxy(F, { construct(t, a) { n.formats += 1; return new t(...a); }, apply(t, _, a) { n.formats += 1; return t(...a); } });
  });
  await go('loose'); await go('us');
  expect(await page.evaluate(() => window.work)).toEqual({ asked: 0, formats: 0 });
  const seen = await page.evaluate(() => { const rows = [...document.querySelectorAll('.mx-li')]; return { rows: rows.length, laid: rows.filter((r) => r.querySelector('.mx-row').checkVisibility({ contentVisibilityAuto: true })).length, each: document.querySelectorAll('.mx-rows *').length / rows.length }; });
  expect(seen.rows).toBeGreaterThan(150);
  expect(seen.laid).toBeLessThan(60); // the ones in sight and a margin the browser keeps ready
  expect(seen.each).toBeLessThan(34); // the quick buttons of a row are made when somebody comes to it
});

// Seen live on 26.12.2026: the notifications are read once for everybody, so two redraws end in the same moment.
test('two redraws that end together leave one "New", one "Ctrl K" and one of everything in the menu', async ({ page }) => {
  await page.goto('/admin.html#/mail'); await page.locator('[data-demo-login="staff"]').click(); await expect(page.locator('.mx-list')).toBeVisible();
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js'); const notes = await store.notifications();
    let go; const one = new Promise((res) => { go = () => res(notes); }); store.notifications = () => one; // one shared answer, as on the live site
    for (let i = 0; i < 3; i += 1) window.dispatchEvent(new HashChangeEvent('hashchange'));
    await new Promise((res) => setTimeout(res, 400)); go(); await new Promise((res) => setTimeout(res, 800));
  });
  for (const what of ['[data-crm-new]', '[data-palette]', '[data-theme-toggle]', '[data-menu-fold]', '.notif-btn', '.side-list a[href="#/mail"]', '.side-list a[href="#/mail"] .seg-count']) expect(await page.locator(what).count(), what).toBeLessThanOrEqual(1);
  await expect(page.locator('[data-crm-new]')).toHaveCount(1);
  await page.locator('[data-crm-new]').click(); await expect(page.locator('dialog[open]')).toHaveCount(1);
});
