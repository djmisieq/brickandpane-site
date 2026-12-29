import { test, expect } from './fixtures.js';

test.use({ autoConfirmClientDelivery: false });
test.describe.configure({ timeout: 90000 });

const demo = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('bp-portal-demo-v5')));
const projectId = async (page) => (await demo(page)).projects.find((p) => p.ref === 'BP-2026-0001').id;
const confirmations = (page) => page.locator('[data-client-confirm]');

test.beforeEach(async ({ page }) => {
  await page.goto('/admin.html#/board', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('h1')).toContainText('Hartley Road');
});

async function review(page, effect, { cancel = false, stays } = {}) {
  const dialog = confirmations(page);
  await expect(dialog).toHaveAttribute('data-client-confirm', '1');
  for (const text of [].concat(effect)) await expect(dialog).toContainText(text);
  await stays?.();
  await dialog.locator('[data-client-next]').press('Enter');
  await expect(dialog).toHaveAttribute('data-client-confirm', '2');
  await stays?.();
  if (cancel === 'escape') await page.keyboard.press('Escape');
  else await dialog.locator(cancel ? '[data-client-cancel]' : '[data-client-next]').press('Enter');
  await expect(dialog).toHaveCount(0);
}

test('a visible upload, visibility changes and deletion apply only after both confirmations', async ({ page }) => {
  await page.locator('[data-tab="documents"]').click();
  await page.locator('[data-quick="doc"]').click();
  const form = page.locator('[data-doc]');
  const submit = form.locator('button[type="submit"]');
  const title = 'Synthetic elevation pack';
  const read = async () => {
    const data = await demo(page);
    return {
      visible: data.documents.find((doc) => doc.title === title)?.visible_to_client,
      notifications: data.notifications.filter((notice) => notice.title.includes(title)).length,
    };
  };
  await form.locator('#ctl-file').setInputFiles({ name: 'elevation.txt', mimeType: 'text/plain', buffer: Buffer.from('Synthetic file') });
  await form.locator('#ctl-title').fill(title);
  await form.locator('[name=visible]').check();
  const newFileUnaffected = async () => expect(await read()).toEqual({ visible: undefined, notifications: 0 });
  await submit.click();
  await review(page, [title, 'receive a portal notification'], { cancel: 'escape', stays: newFileUnaffected });
  await expect(form.locator('#ctl-file')).toHaveValue(/elevation.txt$/);
  await newFileUnaffected();
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    const uploadFiles = store.uploadFiles;
    store.uploadFiles = async () => {
      store.uploadFiles = uploadFiles;
      throw new Error('Synthetic upload failure');
    };
  });
  await submit.click();
  await review(page, title, { stays: newFileUnaffected });
  await expect(page.locator('.toast')).toContainText('Synthetic upload failure');
  await expect(form.locator('#ctl-file')).toHaveValue(/elevation.txt$/);
  await newFileUnaffected();
  await submit.click();
  await review(page, title, { stays: newFileUnaffected });
  await expect.poll(read).toEqual({ visible: true, notifications: 1 });
  const row = page.locator('.doc', { hasText: title, has: page.locator('[data-doc-vis]') });
  const visible = row.locator('[data-doc-vis]');
  await expect(visible).toBeChecked();
  await visible.click();
  await review(page, ['will lose access', title], { cancel: true });
  await expect(visible).toBeChecked();
  expect((await read()).visible).toBe(true);
  await visible.click();
  await review(page, title);
  await expect.poll(async () => (await read()).visible).toBe(false);
  await page.evaluate(async (id) => {
    const { store } = await import('/js/portal/store.js');
    const documentBin = store.documentBin;
    const started = new Promise((resolve) => {
      store.documentBin = async (...args) => {
        store.documentBin = documentBin;
        await new Promise((done) => {
          window.releaseProjectRedraw = done;
          resolve();
        });
        return documentBin.apply(store, args);
      };
    });
    await store.updateInternal(id, { notes: 'Synthetic concurrent update' });
    await started;
  }, await projectId(page));
  const control = await visible.elementHandle();
  await visible.click();
  await expect(confirmations(page)).toHaveAttribute('data-client-confirm', '1');
  await page.evaluate(() => window.releaseProjectRedraw());
  await expect(visible).not.toBeChecked();
  expect(await control.evaluate((el) => el.isConnected)).toBe(true);
  await review(page, ['will be able to open', title]);
  await expect.poll(async () => (await read()).visible).toBe(true);
  const remove = row.locator('[data-doc-del]');
  await remove.click();
  await review(page, [title, 'team only'], { cancel: true });
  await expect(row).toBeVisible();
  await remove.click();
  await review(page, title);
  await expect(row).toHaveCount(0);
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await expect(row).toBeVisible();
  await expect(visible).not.toBeChecked();
  await expect(confirmations(page)).toHaveCount(0);
  expect((await read()).visible).toBe(false);
});

test('a team-only quotation upload warns about a possible change in the portal stage', async ({ page }) => {
  await page.locator('[data-quick="doc"]').click();
  const form = page.locator('[data-doc]');
  const title = 'Synthetic private quotation';
  await form.locator('#ctl-file').setInputFiles({ name: 'estimate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
  await form.locator('#ctl-title').fill(title);
  await form.locator('[name=kind]').selectOption('quote');
  await form.locator('[name=amount]').fill('1200');
  await form.locator('[name=visible]').uncheck();
  const stored = async () => (await demo(page)).documents.find((doc) => doc.title === title)?.visible_to_client;
  const submit = form.locator('button[type="submit"]');
  await submit.click();
  await review(page, 'the new stage will also appear in the portal', { cancel: true });
  expect(await stored()).toBeUndefined();
  await submit.click();
  await review(page, 'the new stage will also appear in the portal');
  await expect.poll(stored).toBe(false);
});

test('withdrawal shows the portal effect, stage and payment removal while keeping the reason private', async ({ page }) => {
  const pid = await projectId(page);
  await page.evaluate(async (id) => {
    const { store } = await import('/js/portal/store.js');
    await store.addPayment(id, { label: 'Synthetic deposit', amount: 125 });
  }, pid);
  await page.locator('[data-tab="documents"]').click();
  const state = async () => {
    const data = await demo(page);
    return {
      stage: data.projects.find((p) => p.id === pid).stage,
      reason: data.documents.find((doc) => doc.project_id === pid && doc.kind === 'quote').withdrawn_reason,
      instalments: data.payments.filter((pay) => pay.project_id === pid).length,
    };
  };
  const unchanged = async () => expect(await state()).toEqual({ stage: 'quote_issued', reason: undefined, instalments: 1 });
  const prepare = async () => {
    await page.locator('[data-doc-withdraw]').click();
    const form = page.locator('dialog.ask-text form');
    await form.locator('input').fill('Synthetic pricing error');
    await form.locator('[name=back]').selectOption('in_review');
    await form.locator('[name=unpaid]').selectOption('delete');
    await form.locator('[type="submit"]').click();
    await expect(confirmations(page)).not.toContainText('Synthetic pricing error');
  };
  const effect = ['as withdrawn', 'project stage shown to the client', '1 unpaid instalments will be removed'];
  await prepare();
  await review(page, effect, { cancel: true, stays: unchanged });
  await unchanged();
  await prepare();
  await review(page, effect, { stays: unchanged });
  await expect.poll(state).toEqual({ stage: 'in_review', reason: 'Synthetic pricing error', instalments: 0 });
});

test('editing and extending a pasted schedule requires a single review, and cancelled Undo can be retried', async ({ page }) => {
  const pid = await projectId(page);
  await page.locator('[data-tab="openings"]').click();
  const cell = page.locator('tbody tr').filter({ hasText: 'W01' }).getByRole('rowheader');
  const refs = async () => (await demo(page)).openings.filter((item) => item.project_id === pid).map((item) => item.ref);
  const paste = async () => {
    await cell.click();
    await cell.evaluate((el) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', 'W01-test\nW02-test');
      el.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
    });
  };
  const unchanged = async () => expect(await refs()).toEqual(['D01', 'W01']);
  await paste();
  await review(page, ['changes to the openings schedule', 'gain 1 openings'], { cancel: true, stays: unchanged });
  await unchanged();
  await expect(cell).toHaveText('W01');
  await paste();
  await review(page, ['changes to the openings schedule', 'gain 1 openings'], { stays: unchanged });
  await expect.poll(refs).toEqual(['D01', 'W01-test', 'W02-test']);
  const undo = async () => {
    await page.getByRole('grid', { name: 'Openings' }).getByRole('rowheader', { name: 'W01-test', exact: true }).click();
    await page.keyboard.press('Control+z');
  };
  await undo();
  await review(page, 'changes to the openings schedule', { cancel: true });
  expect(await refs()).toEqual(['D01', 'W01-test', 'W02-test']);
  await undo();
  await review(page, 'changes to the openings schedule');
  await expect.poll(refs).toEqual(['D01', 'W01', 'W02-test']);
});

test('project name changes and Undo are each visible to the client', async ({ page }) => {
  const heading = page.locator('h1');
  await page.locator('[data-rename]').click();
  await page.locator('dialog.ask-text input').fill('Synthetic extension');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await review(page, 'Synthetic extension');
  await expect(heading).toContainText('Synthetic extension');
  await page.locator('.toast').getByRole('button', { name: 'Undo' }).click();
  await review(page, 'Hartley Road rear extension', { cancel: true });
  await expect(heading).toContainText('Synthetic extension');
  await page.reload();
  await expect(heading).toContainText('Synthetic extension');
});
