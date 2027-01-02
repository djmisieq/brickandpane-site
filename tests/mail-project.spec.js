// A project from an email (migration 0082), in demo mode. The rules themselves are tested against Postgres in tests/db.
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
test.beforeEach(async ({ page }) => { await page.goto('/login.html'); await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); }); });

const state = (page) => page.evaluate((k) => JSON.parse(localStorage.getItem(k)), KEY);
const file = (name, extra = {}) => ({ name, type: 'application/pdf', size: 1000, part: '2', enc: 'base64', path: null, ...extra });

test('mail project: one click starts it, files the conversation and its files; the name can be changed in place', async ({ page }) => {
  await start(page, [
    { h: 30, who: 'ola@home.example', subject: 'Six windows', attachments: [file('plan.pdf'), file('logo.png', { inline: true })] },
    { h: 5, who: 'ola@home.example', subject: 'Re: Six windows', attachments: [file('elevation.dwg')] },
    { h: 4, who: 'jo@example.com', subject: 'Sliding doors' },
  ]);
  await q(page, 'loose').click();
  await expect(page.locator('.mx-row')).toHaveCount(2);
  await row(page, 'Six windows').click();
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/project-before-${page.viewportSize().width}.png` });
  await page.locator('[data-mc-strip] [data-mx-project]').click();
  await expect(page.locator('[data-mc-proj]')).toContainText('Six windows');
  await expect(page.locator('.toast')).toContainText('files saved in Documents (team only): 2');
  if (process.env.MAIL_SHOTS) await page.screenshot({ path: `${process.env.MAIL_SHOTS}/project-after-${page.viewportSize().width}.png` });
  let s = await state(page); const p = s.projects.find((x) => x.name === 'Six windows');
  expect([p.stage, p.assignee_id]).toEqual(['submitted', null]);
  expect(s.documents.filter((d) => d.project_id === p.id).map((d) => [d.title, d.kind, d.visible_to_client]).sort()).toEqual([['elevation.dwg', 'drawing', false], ['plan.pdf', 'other', false]]);
  expect(s.mail.filter((m) => m.project_id === p.id)).toHaveLength(2);
  // Still ours to answer; no second project from here.
  await expect(page.locator('[data-mx-state]')).toContainText('Waiting for us');
  await expect(page.locator('[data-mx-project]')).toHaveCount(0);
  await page.locator('#mx-made-name').fill('House in Barnet'); await page.locator('#mx-made-name').press('Enter');
  await expect(page.locator('[data-mc-proj]')).toContainText('House in Barnet');
  await expect(page.locator('[data-mx-made]')).toHaveCount(0);
  await page.locator('[data-mc="state"] > summary').click(); await page.locator('[data-mx-log] summary').click();
  await expect(page.locator('[data-mx-log] li').first()).toContainText(`Project ${p.ref} started`);
  await back(page);
  await q(page, 'loose').click();
  await expect(page.locator('.mx-row-subj')).toHaveText(['Sliding doors']);
});

test('mail project: a client’s new subject can start another project; a file that fails is named; suppliers excluded and enquiries linked', async ({ page }) => {
  await start(page, [
    { h: 30, who: 'ola@home.example', subject: 'Six windows' }, { h: 3, who: 'ola@home.example', subject: 'Another house', attachments: [file('broken.pdf')] },
    { h: 4, who: 'jan@okna.example', subject: 'Price list' }, { h: 2, who: 'eve@form.example', subject: 'My enquiry' },
  ], { contacts: [{ id: 'c1', match: '@okna.example', kind: 'supplier', label: 'Okna', project_id: null }] });
  await row(page, 'Price list').click(); await expect(page.locator('#mx-subj')).toHaveText('Price list'); await expect(page.locator('[data-mx-project]')).toHaveCount(0); await back(page);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); (s.requests ||= []).push({ id: 'r-eve', ref: 'BP-1', name: 'Eve', email: 'eve@form.example', status: 'new', created_at: new Date().toISOString(), openings: [], systems: [] }); localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.reload();
  await row(page, 'My enquiry').click(); await page.locator('[data-mx-project]').click();
  await expect.poll(() => page.evaluate((k) => JSON.parse(localStorage.getItem(k)).requests.find((r) => r.id === 'r-eve').project_id, KEY)).toBeTruthy();
  await expect(page.locator('[data-mc-proj]')).toBeVisible();
  await back(page);
  await row(page, 'Six windows').click(); await page.locator('[data-mc-strip] [data-mx-project]').click();
  await expect(page.locator('[data-mc-proj]')).toContainText('Six windows'); await back(page);
  // The address is known now, so the other email shows on that project until it gets its own.
  await row(page, 'Another house').click();
  await expect(page.locator('[data-mc-proj]')).toContainText('Six windows');
  await page.evaluate(async () => { const { store } = await import('/js/portal/store.js'); store.mailAttachment = async () => { throw new Error('no'); }; });
  await page.locator('[data-mx-pin]').click(); await page.locator('.mc-o', { hasText: 'Start a new project' }).click();
  await expect(page.locator('[data-mc-proj]')).toContainText('Another house');
  await expect(page.locator('[data-mc-proj]')).not.toContainText('Six windows');
  await expect(page.locator('.toast')).toContainText('Not saved in the project’s Documents: broken.pdf');
  expect((await state(page)).people.filter((x) => x.email === 'ola@home.example')).toHaveLength(1);
});

test('mail project: what is typed in the search box survives a redraw', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Six windows' }, { h: 4, who: 'jo@example.com', subject: 'Sliding doors' }]);
  const box = page.locator('#mx-q');
  await box.pressSequentially('Slid');
  // Another tab changes something in the middle of the word.
  await page.evaluate(() => { document.querySelector('.mx-rows').dataset.old = '1'; document.querySelector('[data-mx-who="all"]').click(); });
  await expect(page.locator('.mx-rows[data-old]')).toHaveCount(0);
  await expect(box).toBeFocused();
  await page.keyboard.type('ing');
  await expect(box).toHaveValue('Sliding');
  await expect(page.locator('.mx-row-subj')).toHaveText(['Sliding doors']);
  await expect(box).toBeFocused();
  await box.fill('');
  await expect(page.locator('.mx-row')).toHaveCount(2);
});

test('mail project: in Polish', async ({ page }) => {
  await start(page, [{ h: 3, who: 'ola@home.example', subject: 'Okna do domu' }], { path: '/pl/admin.html' });
  await row(page, 'Okna do domu').click();
  await expect(page.locator('[data-mx-project]')).toHaveText('Załóż projekt');
  await page.locator('[data-mx-project]').click();
  await expect(page.locator('.toast')).toContainText('Założono projekt BP-');
  await expect(page.locator('[data-mx-made] label')).toContainText('Nazwa:');
});

test('mail project: choose the destination and confirm or cancel a separately named attachment copy', async ({ page }) => {
  await start(page, [{ h: 2, who: 'ola@home.example', subject: 'Garden elevation', attachments: [file('garden.dwg')] }]);
  const pid = await page.evaluate((k) => {
    const s = JSON.parse(localStorage.getItem(k)), [first, second] = s.projects;
    s.mailKeywords = [first, second].map((p) => ({ project_id: p.id, keyword: 'Garden elevation' }));
    for (const title of ['GARDEN.dwg', 'garden (2).dwg']) {
      s.documents.push({ id: title, project_id: second.id, title, kind: 'drawing', visible_to_client: true, created_at: new Date().toISOString() });
    }
    localStorage.setItem(k, JSON.stringify(s));
    return second.id;
  }, KEY);
  await page.reload();
  await row(page, 'Garden elevation').click();
  const dialog = page.locator('dialog.ask-text[open]');
  const choose = async () => {
    await page.locator('[data-mx-save]').click();
    await expect(dialog.locator('select')).toHaveValue('');
    await dialog.locator('select').selectOption(pid);
    await dialog.locator('[type="submit"]').click();
    await expect(dialog).toContainText('Save a separate copy as garden (3).dwg?');
  };
  const before = (await state(page)).documents;
  await choose();
  await dialog.locator('[data-no]').click();
  await expect(page.locator('[data-mx-save]')).toBeEnabled();
  expect((await state(page)).documents).toEqual(before);
  await choose();
  await dialog.locator('[type="submit"]').click();
  await expect(page.locator('.toast')).toContainText('Saved in the project’s Documents (team only).');
  expect((await state(page)).documents).toEqual([...before, expect.objectContaining({
    project_id: pid, title: 'garden (3).dwg', kind: 'drawing', visible_to_client: false,
  })]);
});
