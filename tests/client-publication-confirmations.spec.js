import { test, expect } from './fixtures.js';

test.use({ autoConfirmClientDelivery: false });
test.describe.configure({ timeout: 90000 });

const KEY = 'bp-portal-demo-v5';
const date = () => new Date().toISOString().slice(0, 10);
const pdf = { name: 'synthetic-estimate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') };
const signIn = async (page, route = '#/today') => {
  await page.goto(`/admin.html${route}`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.side-nav')).toBeVisible();
};
const idOf = (page, name) => page.evaluate(([key, fragment]) =>
  JSON.parse(localStorage.getItem(key)).projects.find((project) => project.name.includes(fragment)).id, [KEY, name]);
const dataOf = (page, pid) => page.evaluate(([key, id]) => {
  const state = JSON.parse(localStorage.getItem(key));
  const forProject = (items) => (items || []).filter((item) => item.project_id === id);
  return {
    stage: state.projects.find((project) => project.id === id).stage,
    documents: forProject(state.documents),
    handovers: forProject(state.handovers),
    tasks: forProject(state.tasks),
    approvals: forProject(state.approvals),
    members: forProject(state.members),
    invites: forProject(state.invites),
    payments: forProject(state.payments),
    sends: forProject(JSON.parse(localStorage.getItem('bp-portal-demo-quotes') || '{}').sends),
  };
}, [KEY, pid]);

async function review(page, effect, read, { cancel = false, privateText } = {}) {
  const dialog = page.locator('[data-client-confirm]');
  const before = await read();
  await expect(dialog).toHaveAttribute('data-client-confirm', '1');
  await expect(dialog).toContainText(effect);
  if (privateText) await expect(dialog).not.toContainText(privateText);
  await dialog.locator('[data-client-next]').click();
  await expect(dialog).toHaveAttribute('data-client-confirm', '2');
  expect(await read()).toEqual(before);
  await dialog.locator(cancel ? '[data-client-cancel]' : '[data-client-next]').press('Enter');
  await expect(dialog).toHaveCount(0);
  if (cancel) expect(await read()).toEqual(before);
}

test('estimate shares its PDF and creates its schedule after the second confirmation', async ({ page }) => {
  await signIn(page, '#/quotes');
  const pid = await idOf(page, 'Garden room');
  const read = () => dataOf(page, pid);
  await page.locator('[data-act="new"]').click();
  await page.locator('[data-b="q:customerName"]').fill('Synthetic client');
  await page.locator('[data-b="q:projectId"]').selectOption(pid);
  await page.locator('[data-act="step"][data-v="products"]').click();
  await page.locator('[data-act="add-item"]').click();
  await page.locator('[data-b$=":system"]').fill('Synthetic sash');
  await page.locator('[data-b$=":unitPrice"]').fill('200');
  await page.locator('[data-act="step"][data-v="offer"]').click();
  await page.locator('[data-act="send-open"]').click();
  await page.locator('#q-send-file').setInputFiles(pdf);
  await page.locator('#q-send-sure').check();

  const action = page.locator('[data-act="send-go"]');
  const before = await read();
  await action.click();
  await expect(page.locator('[data-client-confirm]')).toContainText('If the quotation advances the project, the new stage will also appear in the portal.');
  await review(page, 'payment schedule', read, { cancel: true });
  expect(await read()).toEqual(before);
  await expect(page.locator('#q-send-sure')).toBeChecked();
  await action.click();
  expect(await read()).toEqual(before);
  await review(page, pdf.name, read);
  await expect(page.locator('.q-sends li')).toHaveCount(1);
  const after = await read();
  expect(after.sends).toHaveLength(1);
  expect(after.documents).toEqual([{ ...after.documents[0], kind: 'quote', visible_to_client: true }]);
  expect(after.payments).toHaveLength(3);
  expect(after.stage).toBe(before.stage);
});

test('sharing a signed handover guards both the PDF and the work it creates', async ({ page }) => {
  await signIn(page);
  const pid = await idOf(page, 'Kitchen extension doors');
  const read = () => dataOf(page, pid);
  await page.goto(`/admin.html#/handover/${pid}`);
  await page.locator('[name="chk"]').first().check();
  await page.locator('[data-snag-add]').click();
  await page.locator('[name="snag_t"]').fill('Synthetic seal inspection');
  await page.locator('#ho-name').fill('Synthetic client');
  await page.locator('#ho-date').fill(date());
  const canvas = page.locator('[data-sig]');
  await canvas.scrollIntoViewIfNeeded();
  const box = await canvas.boundingBox();
  await page.mouse.move(box.x + 20, box.y + 24);
  await page.mouse.down();
  await page.mouse.move(box.x + 77, box.y + 35, { steps: 4 });
  await page.mouse.up();
  await page.locator('[name="share"]').check();

  const action = page.locator('[data-ho] button[type="submit"]');
  const before = await read();
  await action.click();
  await review(page, 'signed handover PDF', read, { cancel: true });
  expect(await read()).toEqual(before);
  await action.click();
  await review(page, 'Kitchen extension doors', read);
  await expect(page).toHaveURL(new RegExp(`#/p/${pid}`));
  const after = await read();
  expect(after.handovers).toHaveLength(before.handovers.length + 1);
  expect(after.tasks.filter((task) => task.title.includes('Synthetic seal inspection'))).toHaveLength(1);
  expect(after.documents.filter((doc) => doc.title.includes('Handover record'))).toEqual([
    expect.objectContaining({ visible_to_client: true, id: after.handovers.at(-1).document_id }),
  ]);
});

test('recording a decision displays the portal effects and asks again after a failed write', async ({ page }) => {
  await signIn(page);
  const pid = await idOf(page, 'Hartley Road');
  const read = () => dataOf(page, pid);
  await page.goto(`/admin.html#/p/${pid}?tab=documents`);
  await page.locator('[data-record="document"]').click();
  const form = page.locator('[data-record-form]');
  await form.locator('[name="who"]').fill('Synthetic client');
  await form.locator('[name="how"]').selectOption('phone');
  await form.locator('[name="note"]').fill('Synthetic acceptance note');
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    const record = store.recordDecision.bind(store);
    store.recordDecision = (...args) => {
      store.recordDecision = record;
      throw new Error('Synthetic save failure.');
    };
  });

  const action = form.locator('[type="submit"]'), before = await read();
  await action.click();
  await review(page, 'Synthetic acceptance note', read);
  await expect(page.locator('.toast').last()).toContainText('Synthetic save failure.');
  expect(await read()).toEqual(before);
  await expect(form.locator('[name="note"]')).toHaveValue('Synthetic acceptance note');
  await action.click();
  await review(page, 'may also change the project stage', read);
  await expect(form).toHaveCount(0);
  const after = await read();
  expect(after.approvals).toHaveLength(before.approvals.length + 1);
  expect(after.stage).toBe('accepted');
});

test('changing portal access requires both steps each time', async ({ page }) => {
  await signIn(page);
  const pid = await idOf(page, 'Kitchen extension doors');
  const read = () => dataOf(page, pid);
  await page.evaluate(async (id) => {
    const { store } = await import('/js/portal/store.js');
    await store.inviteMember(id, 'synthetic@example.test', 'client');
    await store.inviteMember(id, 'anna@example-studio.co.uk', 'client');
  }, pid);
  await page.goto(`/admin.html#/p/${pid}?tab=overview`);
  const member = page.locator('.team li', { hasText: 'Anna Clarke' });
  const memberRole = member.locator('[data-member-role]');
  await memberRole.selectOption('contractor');
  await expect(memberRole).toHaveValue('client');
  await expect(page.locator('[data-client-confirm]')).toContainText('Contractor');
  await page.evaluate(async (id) => {
    const { store } = await import('/js/portal/store.js');
    await store.updateInternal(id, { notes: 'Synthetic change while the confirmation is open' });
  }, pid);
  await review(page, 'Change this person’s project access.', read, { cancel: true });
  await expect(memberRole).toHaveValue('client');
  await member.locator('[data-member-del]').click();
  await review(page, 'Remove this person’s access', read);
  await expect(member).toHaveCount(0);
  const invite = page.locator('.team li', { hasText: 'synthetic@example.test' });
  await invite.locator('[data-invite-del]').click();
  await review(page, 'synthetic@example.test', read);
  await expect(invite).toHaveCount(0);
});

test('recording and undoing a payment require two confirmations each', async ({ page }) => {
  await signIn(page);
  const pid = await idOf(page, 'Kitchen extension doors');
  const read = () => dataOf(page, pid);
  await page.goto(`/admin.html#/p/${pid}?tab=overview`);
  const action = page.locator('tr', { hasText: 'On delivery' }).locator('[data-paid]');
  const submit = page.locator('.qd-pay [type="submit"]');
  await action.click();
  await page.locator('#pay-on').fill(date());
  await page.locator('#pay-note').fill('Synthetic internal note');
  await submit.click();
  await review(page, 'as paid in the portal', read, { privateText: 'Synthetic internal note' });
  await expect(action).toHaveText('Undo payment');
  await action.click();
  await page.locator('#pay-why').fill('Synthetic internal reason');
  await submit.click();
  await review(page, 'as unpaid in the portal', read, { privateText: 'Synthetic internal reason' });
  await expect(action).toHaveText('Mark paid');
});
