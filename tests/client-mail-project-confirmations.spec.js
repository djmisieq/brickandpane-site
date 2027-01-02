import { test, expect } from './fixtures.js';

test.use({ autoConfirmClientDelivery: false });
test.describe.configure({ timeout: 90000 });

const KEY = 'bp-portal-demo-v5';
const SENDER = 'test-client@example.test';
const SUBJECT = 'Glazing for the new kitchen';
const conversation = (page) => page.locator('.mx-row', { hasText: SUBJECT });
const confirm = (page) => page.locator('dialog[data-client-confirm]');
const snapshot = (page) => page.evaluate((key) => JSON.parse(localStorage.getItem(key)), KEY);

async function seed(page, { project = false, quote = false, knownClient = false, enquiry = false } = {}) {
  await page.goto('/robots.txt');
  const projectId = await page.evaluate(async ({ key, sender, subject, project, quote, knownClient, enquiry }) => {
    const { store } = await import('/js/portal/store-demo.js');
    await store.demoLogin('staff');
    const s = JSON.parse(localStorage.getItem(key)), existing = s.projects[0], now = new Date().toISOString();
    s.mailQueueFrom = new Date(Date.now() - 86400000).toISOString();
    s.mailContacts = [];
    if (enquiry) s.requests.push({ id: 'mail-enquiry', email: sender, name: 'Test Client', status: 'new', location: 'Barnet', message: 'Keep the threshold', created_at: now });
    if (knownClient) s.users.push({ ...s.users.find((u) => u.role !== 'staff'), id: 'u-test-client', email: sender });
    s.mail = [{
      id: 'm-consent', account: 'contact@brickandpane.co.uk', folder: 'INBOX', direction: 'in', from_addr: sender,
      from_name: 'Test Client', to_addrs: ['contact@brickandpane.co.uk'], cc_addrs: [], subject, body_text: 'Test message.',
      attachments: [], message_id: '<m-consent@example.test>', sent_at: now, created_at: now, project_id: project ? existing.id : null,
    }];
    if (quote) {
      existing.stage = 'in_review';
      s.documents = s.documents.filter((d) => d.project_id !== existing.id);
      s.documents.push({
        id: 'd-consent', project_id: existing.id, kind: 'quote', title: 'Test quotation', amount: 1000, version: 'rev 01',
        size_bytes: 1200, visible_to_client: false, approval: 'pending', uploaded_by: 'u-staff', created_at: now,
      });
    }
    localStorage.setItem(key, JSON.stringify(s));
    return existing.id;
  }, { key: KEY, sender: SENDER, subject: SUBJECT, project, quote, knownClient, enquiry });
  await page.goto('/admin.html#/mail');
  await expect(conversation(page)).toBeVisible();
  return projectId;
}

async function firstStep(page) {
  await expect(confirm(page)).toHaveAttribute('data-client-confirm', '1');
  await confirm(page).locator('[data-client-next]').click();
  await expect(confirm(page)).toHaveAttribute('data-client-confirm', '2');
}

async function decide(page, yes) {
  await confirm(page).locator(yes ? '[data-client-next]' : '[data-client-cancel]').click();
  await expect(confirm(page)).toHaveCount(0);
}

test('a website enquiry becomes a project directly from the open email', async ({ page }) => {
  await seed(page, { enquiry: true });
  await conversation(page).click();
  await page.locator('[data-mc-strip] [data-mx-project]').click();
  await firstStep(page);
  expect((await snapshot(page)).requests.find((r) => r.id === 'mail-enquiry').status).toBe('new');
  await decide(page, true);
  await expect(page.locator('[data-mc-proj]')).toContainText('Test Client, Barnet');
  await page.reload();
  await expect(page.locator('[data-mc-proj]')).toContainText('Test Client, Barnet');
  const state = await snapshot(page);
  const request = state.requests.find((r) => r.id === 'mail-enquiry');
  expect(request.status).toBe('converted');
  expect(request.project_id).toBe(state.mail[0].project_id);
  expect(state.projects.filter((p) => p.brief === 'Keep the threshold')).toHaveLength(1);
});

test('project creation and rename from mail only save after both confirmation steps', async ({ page }) => {
  await seed(page);
  await conversation(page).click();
  const start = page.locator('[data-mc-strip] [data-mx-project]');
  await start.click();
  await expect(confirm(page)).toContainText(SENDER);
  await firstStep(page);
  await decide(page, false);
  expect((await snapshot(page)).mail[0].project_id).toBeNull();
  await expect(start).toBeEnabled();

  await start.click();
  await firstStep(page);
  expect((await snapshot(page)).mail[0].project_id).toBeNull();
  await decide(page, true);
  await expect(page.locator('[data-mc-proj]')).toContainText(SUBJECT);
  const { mail, invites } = await snapshot(page);
  expect(invites).toEqual(expect.arrayContaining([expect.objectContaining({ email: SENDER, project_id: mail[0].project_id })]));

  const name = page.locator('#mx-made-name');
  const revised = 'New kitchen and rear extension';
  await name.fill(revised);
  await name.press('Enter');
  await expect(confirm(page)).toContainText(revised);
  await firstStep(page);
  await decide(page, false);
  await expect(name).toBeEditable();
  await expect(name).toHaveValue(revised);
  await expect(page.locator('[data-mc-proj]')).toContainText(SUBJECT);

  await name.press('Enter');
  await firstStep(page);
  await decide(page, true);
  await expect(page.locator('[data-mc-proj]')).toContainText(revised);
  await page.reload();
  await expect(page.locator('[data-mc-proj]')).toContainText(revised);
  await expect(page.locator('[data-mx-project]')).toHaveCount(0);
  expect((await snapshot(page)).projects.filter((p) => p.name === revised)).toHaveLength(1);
});

test('sorter keeps selections when cancelled and protects Undo inside and outside the sorter', async ({ page }) => {
  await seed(page);
  await page.locator('[data-mx-queue="loose"]').click();
  await page.locator('#mx-sort-open').click();
  const sorter = page.locator('dialog.sm');
  await sorter.locator('[data-sm="start"]').click();
  const name = page.locator('#sm-new'), revised = 'Sorter project';
  await name.fill(revised);
  await name.press('Enter');
  await expect(confirm(page)).toContainText(SENDER);
  await firstStep(page);
  await decide(page, false);
  await expect(name).toHaveValue(revised);
  await expect(sorter.locator('.sm-said')).toBeEmpty();
  expect((await snapshot(page)).mail[0].project_id).toBeNull();

  await name.press('Enter');
  await firstStep(page);
  await decide(page, true);
  await expect(sorter.locator('.sm-said')).toContainText('started from 1 conversation');
  const pid = (await snapshot(page)).mail[0].project_id;
  expect(pid).toBeTruthy();

  await sorter.locator('[data-sm="undo"]').click();
  await expect(confirm(page)).toContainText(`original portal invitation if it is still pending for ${SENDER}`);
  await firstStep(page);
  await decide(page, false);
  await expect(sorter.locator('[data-sm="undo"]')).toBeVisible();
  expect((await snapshot(page)).mail[0].project_id).toBe(pid);

  await sorter.locator('[data-sm="close"]').click();
  const undo = page.locator('.toast.is-on button', { hasText: 'Undo' });
  await undo.click();
  await expect(confirm(page)).toContainText(`original portal invitation if it is still pending for ${SENDER}`);
  await firstStep(page);
  await decide(page, false);
  expect((await snapshot(page)).mail[0].project_id).toBe(pid);
  await undo.click();
  await firstStep(page);
  await decide(page, true);
  await expect(page.locator('.toast')).toContainText('Undone.');
  const state = await snapshot(page);
  expect(state.mail[0].project_id).toBeNull();
  expect(state.invites.some((i) => i.project_id === pid)).toBe(false);
  expect(state.projects.find((p) => p.id === pid).archived_at).toBeTruthy();
});

async function startFromSorter(page, options) {
  await seed(page, options);
  await page.locator('[data-mx-queue="loose"]').click();
  await page.locator('#mx-sort-open').click();
  const sorter = page.locator('dialog.sm');
  await sorter.locator('[data-sm="start"]').click();
  await page.locator('#sm-new').press('Enter');
  await firstStep(page);
  await decide(page, true);
  await expect(sorter.locator('.sm-said')).toContainText('started from 1 conversation');
  const state = await snapshot(page);
  return { sorter, project: state.projects.find((p) => p.id === state.mail[0].project_id) };
}

test('sorter keeps a project open for a registered client and offers a link to the project', async ({ page }) => {
  const { sorter, project } = await startFromSorter(page, { knownClient: true });
  await sorter.locator('[data-sm="undo"]').click();
  await expect(sorter.locator('.sm-said')).toContainText(`Project ${project.ref} has been used or its portal access has changed.`);
  await expect(confirm(page)).toHaveCount(0);
  const state = await snapshot(page);
  expect(state.mail[0].project_id).toBe(project.id);
  expect(state.projects.find((p) => p.id === project.id).archived_at).toBeFalsy();
  expect(state.members.some((m) => m.project_id === project.id && m.user_id === project.owner_id)).toBe(true);
  await sorter.getByRole('link', { name: 'Open project' }).click();
  await expect(page).toHaveURL(new RegExp(`#/p/${project.id}`));
  await expect(sorter).toHaveCount(0);
});

test('sorter checks for additional invitations again before it undoes a new project', async ({ page }) => {
  const { sorter, project } = await startFromSorter(page);
  await sorter.locator('[data-sm="undo"]').click();
  await firstStep(page);
  await page.evaluate(([key, pid]) => {
    const state = JSON.parse(localStorage.getItem(key));
    state.invites.push({ id: 'later-invite', project_id: pid, email: 'colleague@example.test', role: 'architect', created_at: new Date().toISOString() });
    localStorage.setItem(key, JSON.stringify(state));
  }, [KEY, project.id]);
  await decide(page, true);
  await expect(sorter.locator('.sm-said')).toContainText(`Project ${project.ref} has been used or its portal access has changed.`);
  const state = await snapshot(page);
  expect(state.invites.filter((i) => i.project_id === project.id).map((i) => i.email)).toEqual([SENDER, 'colleague@example.test']);
  expect(state.projects.find((p) => p.id === project.id).archived_at).toBeFalsy();
  expect(state.mail[0].project_id).toBe(project.id);
});

test('changing the contact from the mail panel and undoing it each require confirmation', async ({ page }) => {
  const pid = await seed(page, { project: true });
  const contact = async () => (await snapshot(page)).projects.find((p) => p.id === pid).assignee_id;
  const before = await contact();
  await conversation(page).click();
  const panel = page.locator('#mail-side');
  const toggle = page.locator('[data-ms-toggle]');
  if (await toggle.getAttribute('aria-expanded') === 'false') await toggle.click();
  await expect(panel).toBeVisible();
  await panel.locator('[data-ms="owner"]').click();
  const kate = page.locator('dialog [data-own="u-kate"]');
  await kate.click();
  await expect(confirm(page)).toContainText('contact shown in the client portal');
  await firstStep(page);
  await decide(page, false);
  await expect(kate).toBeEnabled();
  expect(await contact()).toBe(before);

  await kate.click();
  await firstStep(page);
  await decide(page, true);
  await expect.poll(contact).toBe('u-kate');

  const undo = page.locator('.toast.is-on button', { hasText: 'Undo' });
  await undo.click();
  await expect(confirm(page)).toContainText('contact shown in the client portal');
  await firstStep(page);
  await decide(page, false);
  expect(await contact()).toBe('u-kate');
  await undo.click();
  await firstStep(page);
  await decide(page, true);
  await expect.poll(contact).toBe(before);
});

test('a team-only quotation still warns of the client-visible stage before sending', async ({ page }) => {
  const pid = await seed(page, { project: true, quote: true });
  await conversation(page).click();
  await page.locator('.mx-more > summary').click();
  await page.locator('[data-mx-offer-reply]').click();
  const composer = page.locator('[data-mx-compose]');
  await composer.locator('[data-mx-review]').click();
  await expect(composer.locator('[data-mx-offer]')).toContainText('new stage will also appear in the portal');
  await composer.locator('[data-mx-send]').click();
  await expect(confirm(page)).toContainText('new stage will also appear in the portal');
  await firstStep(page);
  await decide(page, false);
  await expect(composer.locator('[data-mx-send]')).toBeEnabled();
  const state = await snapshot(page);
  expect(state.projects.find((p) => p.id === pid).stage).toBe('in_review');
  expect(state.mail.map((m) => m.direction)).toEqual(['in']);
});
