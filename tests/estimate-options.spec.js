import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';

test('shared products have one price and only the selected alternative can be issued', async ({ page }) => {
  test.slow();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('[data-act="new"]').click();
  await page.locator('[data-b="q:customerName"]').fill('Options test');
  const projects = page.locator('[data-b="q:projectId"]');
  const project = await projects.locator('option', { hasText: 'Garden room, Dulwich' }).getAttribute('value');
  await projects.selectOption(project);
  await page.locator('[data-act="step"][data-v="products"]').click();
  for (let i = 0; i < 3; i += 1) await page.locator('[data-act="add-item"]').click();
  const items = page.locator('.q-stack > [data-pid]');
  for (const [index, name, price, option] of [
    [0, 'Shared PVC window', '300', ''],
    [1, 'Alternate timber door', '200', 'A'],
    [2, 'Alternate aluminium door', '400', 'B'],
  ]) {
    const item = items.nth(index);
    await item.locator('[data-b$=":system"]').fill(name);
    await item.locator('[data-b$=":unitPrice"]').fill(price);
    if (option) await item.locator('[data-b$=":option"]').selectOption(option);
  }
  await page.locator('[data-act="step"][data-v="offer"]').click();
  const preview = page.locator('#offer');
  const panes = preview.locator('.of-items');
  await expect(panes).toHaveCount(2);
  for (let i = 0; i < 2; i += 1) {
    await expect(panes.nth(i).locator('.of-item', { hasText: 'Shared PVC window' }).locator('.of-amount')).toHaveText('£360.00');
  }
  await expect(preview.locator('.of-totals')).toHaveText([/£620\.00/, /£820\.00/]);
  await expect(preview.locator('.of-pay, .of-sign')).toHaveCount(0);
  await expect(page.locator('[data-act="send-open"]')).toBeDisabled();
  const download = page.waitForEvent('download');
  await page.locator('[data-act="word"]').click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/-comparison\.docx$/);
  const bytes = await readFile(await file.path(), 'utf8');
  expect(bytes).toContain('Option A');
  expect(bytes).toContain('Option B');
  expect(bytes).toContain('£820.00');

  await page.locator('[data-b="q:issueOption"]').selectOption('B');
  await expect(preview.locator('.of-totals')).toHaveText([/£820\.00/]);
  await expect(preview).toContainText('Option B');
  await expect(preview).not.toContainText('Alternate timber door');
  await expect(preview.locator('.of-pay')).toContainText('£328.00');
  await expect(preview.locator('.of-pay')).toContainText('£410.00');
  await expect(preview.locator('.of-pay')).toContainText('£82.00');
  await expect(page.locator('[data-act="send-open"]')).toBeEnabled();
  await page.reload();
  await expect(page.locator('[data-b="q:issueOption"]')).toHaveValue('B');
  await expect(preview.locator('.of-totals')).toContainText('£820.00');
  await page.locator('[data-act="send-open"]').click();
  await page.locator('[data-act="send-make"]').click();
  await expect(page.locator('[data-act="send-make-open"]')).toBeVisible({ timeout: 25000 });
  await page.locator('[data-act="send-go"]').click();
  await expect(page.locator('.q-sends li').first()).toContainText('£820.00');
  const amounts = await page.evaluate(async (pid) => {
    const { store } = await import('/js/portal/store.js');
    return (await store.getProject(pid)).payments.map(({ amount }) => Number(amount)).sort((a, b) => a - b);
  }, project);
  expect(amounts).toEqual([82, 328, 410]);
});

for (const scenario of ['translated', 'paid', 'manual', 'ambiguous']) {
  test(`estimate revision in Polish preserves payment identity: ${scenario}`, async ({ page }) => {
    test.slow();
    await page.goto('/admin.html#/quotes');
    await page.locator('[data-demo-login="staff"]').click();
    await page.locator('[data-act="new"]').click();
    await page.locator('[data-b="q:customerName"]').fill('Revision test');
    const projects = page.locator('[data-b="q:projectId"]');
    const project = await projects.locator('option', { hasText: 'Garden room, Dulwich' }).getAttribute('value');
    await projects.selectOption(project);
    const issue = async (price, lang, count) => {
      await page.locator('[data-act="step"][data-v="products"]').click();
      if (count === 1) {
        await page.locator('[data-act="add-item"]').click();
        await page.locator('[data-b$=":system"]').fill('Synthetic window');
      }
      await page.locator('[data-b$=":unitPrice"]').fill(price);
      await page.locator('[data-act="step"][data-v="offer"]').click();
      await page.locator(`[data-act="lang"][data-v="${lang}"]`).click();
      await page.locator('[data-act="send-open"]').click();
      await page.locator('#q-send-file').setInputFiles({ name: 'estimate.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4\n%%EOF') });
      await page.locator('#q-send-sure').check();
      await page.locator('[data-act="send-go"]').click();
      await expect(page.locator('.q-sends li')).toHaveCount(count);
    };
    await issue('880', 'en', 1);
    const before = await page.evaluate(async ({ project, scenario }) => {
      const { store } = await import('/js/portal/store.js');
      const rows = await store.listPayments(project);
      if (scenario === 'paid') await store.markPaid(rows[0].id, { paid_on: '2025-01-01' });
      if (scenario === 'manual') await store.updatePayment(rows[1].id, { amount: 455 });
      if (scenario === 'ambiguous') await store.updatePayment(rows[1].id, { label: rows[0].label });
      return store.listPayments(project);
    }, { project, scenario });
    expect(before).toHaveLength(3);
    await issue('1880', 'pl', 2);
    const after = await page.evaluate(async (pid) => (await import('/js/portal/store.js')).store.listPayments(pid), project);
    if (scenario === 'translated') {
      expect(after.map((x) => x.id)).toEqual(before.map((x) => x.id));
      expect(after.map((x) => [x.label, x.amount])).toEqual([['Zaliczka', 800], ['Przed dostawą', 1000], ['Reszta', 200]]);
    } else expect(after).toEqual(before);
  });
}
