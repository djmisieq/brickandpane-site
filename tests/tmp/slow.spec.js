import { test, expect } from '../fixtures.js';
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
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

test('mail keys: J and K walk the list, E closes and opens the next one, A answers everybody; the list says so', async ({ page }) => {
  test.skip(!wide(page), 'keyboard shortcuts: the wide screen');
  await start(page, [{ h: 1, who: 'one@home.test', subject: 'Third one', body_text: 'Hi' }, { h: 2, who: 'two@home.test', subject: 'Second one', body_text: 'Hi' }, { h: 3, who: 'three@home.test', subject: 'First one', body_text: 'Hi' }]);
  const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 5 });
  await page.evaluate(() => { window.LOG = []; document.addEventListener('keydown', (e) => LOG.push([Math.round(performance.now()), e.key, document.activeElement?.id || document.activeElement?.tagName, !!document.querySelector('dialog[open]'), !!document.querySelector('[data-mx-read] [data-mx-act=reply]')?.getClientRects().length]), true); });
  await page.locator('.mx-read').click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('j'); await expect(page.locator('#mx-subj')).toContainText('First one');
  await page.keyboard.press('j'); await expect(page.locator('#mx-subj')).toContainText('Second one');
  await page.keyboard.press('k'); await expect(page.locator('#mx-subj')).toContainText('First one');
  await page.keyboard.press('e'); await expect(page.locator('#mx-subj')).toHaveText('Second one');
  await expect(page.locator('[data-mn]')).toContainText('“First one”: closed.'); await expect(row(page, 'First one')).toHaveCount(0);
  await page.keyboard.press('?'); await expect(page.locator('#qd-keys, dialog[open]')).toContainText('Email: no reply needed');
  await page.keyboard.press('Escape');
  await page.keyboard.press('r'); await page.waitForTimeout(2500); if (!await page.locator('.mx-compose').count()) throw new Error('LOST ' + JSON.stringify(await page.evaluate(() => LOG.slice(-3))));
  // Typing in the message is typing.
  await page.locator('#mx-c-text').press('e'); await expect(page.locator('.mx-compose')).toBeVisible();
});

test('mail attach: without a project it says so before the file window; the address fits its row', async ({ page }) => {
  await start(page, [{ h: 1, who: 'paul.somebody@example.com', subject: 'Bifold doors', body_text: 'Hi' }]);
  await row(page, 'Bifold doors').click();
  await page.locator('[data-mx-act="reply"]').click();
  await expect(page.locator('.mx-compose')).toBeVisible();
  const [chip, line] = await Promise.all([page.locator('.mx-rchip').first().boundingBox(), page.locator('[data-rcpt="to"]').boundingBox()]);
  expect(chip.y).toBeGreaterThanOrEqual(line.y); expect(chip.y + chip.height).toBeLessThanOrEqual(line.y + line.height);
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/p3-compose-${page.viewportSize().width}.png` });
  let opened = false; page.on('filechooser', () => { opened = true; });
  await page.locator('.mx-upl').click();
  await expect(page.locator('.toast')).toContainText('Choose the project first');
  await expect(page.locator('.mx-c-project input[data-linker-input]')).toBeFocused();
  expect(opened).toBe(false);
});

test('mail portal: the client view shows what the client sees, and an invitation can go again', async ({ page }) => {
  await start(page);
  const id = await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), p = s.projects.find((x) => s.members.some((m) => m.project_id === x.id)), at = new Date().toISOString();
    p.stage = 'quote_issued';
    s.documents = s.documents.filter((d) => d.project_id !== p.id);
    s.documents.push({ id: 'd-in', project_id: p.id, kind: 'other', title: 'Supplier prices.pdf', visible_to_client: false, approval: 'none', uploaded_by: 'u-tom', created_at: at }, { id: 'd-out', project_id: p.id, kind: 'other', title: 'Brochure.pdf', visible_to_client: true, approval: 'none', uploaded_by: 'u-tom', created_at: at });
    s.messages.push({ id: 'm-in', project_id: p.id, author_id: 'u-tom', body: 'Only for us', internal: true, created_at: at });
    s.invites = [{ id: 'i-1', project_id: p.id, email: 'late@home.test', role: 'client', created_at: '2026-01-02T10:00:00Z', send_email: true }];
    localStorage.setItem(k, JSON.stringify(s)); return p.id;
  }, KEY);
  await page.goto('about:blank'); await page.goto(`/admin.html#/p/${id}`);
  await page.getByRole('tab', { name: /Overview/ }).first().click().catch(() => {});
  const inv = page.locator('li', { hasText: 'late@home.test' }).first();
  await expect(inv).toContainText('the email did not go');
  await inv.locator('[data-invite-send]').click();
  await expect(inv).toContainText('invited by email');
  await expect(inv.locator('[data-invite-send]')).toHaveText('Send again');
  await inv.locator('[data-invite-send]').click();
  await expect(page.locator('.toast').last()).toContainText('a moment ago');
  await page.locator('.usermenu summary').click();
  await page.locator('.usermenu a', { hasText: 'Client view' }).click();
  await expect(page.locator('[data-client-view]')).toContainText('what the client sees');
  await expect(page.locator('.now-text')).toContainText('Answer the email it came with');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/p3-client-${page.viewportSize().width}.png`, fullPage: true });
  await page.locator('#tab-documents').click();
  await expect(page.locator('.tabpanel')).toContainText('Brochure'); await expect(page.locator('.tabpanel')).not.toContainText('Supplier prices');
  await page.locator('#tab-messages').click();
  await expect(page.locator('.tabpanel')).not.toContainText('Only for us'); await expect(page.locator('.tabpanel form')).toHaveCount(0);
  await page.locator('[data-client-view] a').click();
  await expect(page).toHaveURL(new RegExp(`admin.html#/p/${id}`));
});

test('mail portal: somebody with no project is told which address they used', async ({ page }) => {
  await start(page);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.projects = []; s.requests = []; localStorage.setItem(k, JSON.stringify(s)); sessionStorage.setItem('bp-portal-demo-session', 'u-anna'); }, KEY);
  await page.goto('about:blank'); await page.goto('/portal.html');
  await expect(page.locator('[data-other-address]')).toContainText('anna@example-studio.co.uk');
});

const preparePortalReply = async (page) => {
  await start(page, [{ h: 2, who: 'anna@example-studio.co.uk', subject: 'Colour of the frames', body_text: 'Can they be black?' }]);
  const id = await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), p = s.projects.find((x) => s.members.some((m) => m.project_id === x.id && m.user_id === 'u-anna'));
    s.mail.forEach((m) => { m.project_id = p.id; });
    s.members.push({ project_id: p.id, user_id: 'u-ravi', role: 'client' });
    s.messages = s.messages.filter((m) => m.project_id !== p.id);
    s.messages.push({ id: 'm-ask', project_id: p.id, author_id: 'u-anna', body: 'Can the frames be black?', internal: false, created_at: new Date(Date.now() - 3600e3).toISOString() });
    localStorage.setItem(k, JSON.stringify(s)); return p.id;
  }, KEY);
  await page.goto('about:blank'); await page.goto('/admin.html#/mail');
  await row(page, 'Colour of the frames').first().click();
  await expect(page.locator('[data-mx-proj]')).toContainText('Documents');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/p4-proj-${page.viewportSize().width}.png` });
  await page.locator('[data-mx-act="reply"]').click();
  await page.locator('#mx-c-text').evaluate((t) => { t.value = `Yes, RAL 9005.\n\n-- \nKate\n${t.value}`; t.dispatchEvent(new Event('input', { bubbles: true })); });
  await page.locator('[data-mx-review]').click();
  return id;
};

test('mail portal: sharing requires opt-in and names project members outside the email recipients', async ({ page }) => {
  const id = await preparePortalReply(page);
  const tick = page.locator('[data-mx-toportal]');
  await expect(tick).not.toBeChecked();
  await expect(page.locator('label').filter({ has: tick })).toContainText('Ravi Patel');
  await tick.check();
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/p4-review-${page.viewportSize().width}.png` });
  await page.locator('[data-mx-send]').click();
  await expect.poll(() => page.evaluate(([k, pid]) => JSON.parse(localStorage.getItem(k)).messages.filter((m) => m.project_id === pid && !m.internal).map((m) => m.body), [KEY, id])).toEqual(['Can the frames be black?', 'Yes, RAL 9005.']);
});

test('portal retry: after reload publish the missing copy without sending another email', async ({ page }) => {
  const id = await preparePortalReply(page);
  const state = () => page.evaluate(([k, pid]) => {
    const s = JSON.parse(localStorage.getItem(k));
    return {
      sent: s.mail.filter((m) => m.direction === 'out').map((m) => m.id),
      messages: s.messages.filter((m) => m.project_id === pid && !m.internal).map((m) => m.body),
    };
  }, [KEY, id]);
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    store.portalAnswer = async () => {
      window.portalAttempted = true;
      throw new Error('Portal offline');
    };
  });
  await page.locator('[data-mx-toportal]').check();
  await page.locator('[data-mx-send]').click();
  await page.waitForFunction(() => window.portalAttempted);
  const before = await state();
  expect(before.sent).toHaveLength(1);
  expect(before.messages).toEqual(['Can the frames be black?']);

  await page.reload();
  await page.locator('[data-portal-retry]').click();
  await page.locator('dialog[open] button[type="submit"]').click();
  await expect.poll(state).toEqual({ sent: before.sent, messages: [...before.messages, 'Yes, RAL 9005.'] });
  await expect(page.locator('[data-portal-retry]')).toHaveCount(0);
});
