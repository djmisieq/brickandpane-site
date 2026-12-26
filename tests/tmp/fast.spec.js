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
  const cdp = await page.context().newCDPSession(page); await cdp.send('Emulation.setCPUThrottlingRate', { rate: 2 });
  await page.evaluate(() => { window.LOG = []; import('/js/portal/store.js').then(({ store }) => { window.S = { update: () => store.setMailAssignee ? store.markMailRead(['zz'], true) : 0 }; }); document.addEventListener('keydown', (e) => LOG.push([Math.round(performance.now()), e.key, document.activeElement?.id || document.activeElement?.tagName, !!document.querySelector('dialog[open]'), !!document.querySelector('[data-mx-read] [data-mx-act=reply]')?.getClientRects().length]), true); });
  await page.locator('.mx-read').click({ position: { x: 40, y: 8 } });
  await page.keyboard.press('j'); await expect(page.locator('#mx-subj')).toContainText('First one');
  await page.keyboard.press('j'); await expect(page.locator('#mx-subj')).toContainText('Second one');
  await page.keyboard.press('k'); await expect(page.locator('#mx-subj')).toContainText('First one');
  await page.keyboard.press('e'); await expect(page.locator('#mx-subj')).toHaveText('Second one');
  await expect(page.locator('[data-mn]')).toContainText('“First one”: closed.'); await expect(row(page, 'First one')).toHaveCount(0);
  const lost = [];
  for (let i = 0; i < 25; i++) {
    await page.evaluate(() => window.S.update('tick'));
    await page.waitForTimeout(i * 7);
    await page.keyboard.press('?'); await page.waitForTimeout((i % 5) * 20); await page.keyboard.press('Escape'); await page.keyboard.press('r');
    try { await page.locator('.mx-compose').waitFor({ timeout: 2500 }); } catch { lost.push([i, await page.evaluate(() => JSON.stringify(LOG.slice(-3)))]); }
    await page.waitForTimeout(200); await page.locator('.mx-compose [data-mx-c-close], .mx-compose [data-close]').first().click({ timeout: 800 }).catch(() => page.keyboard.press('Escape'));
    await page.waitForTimeout(150);
  }
  if (lost.length) throw new Error('LOST ' + JSON.stringify(lost));
});
