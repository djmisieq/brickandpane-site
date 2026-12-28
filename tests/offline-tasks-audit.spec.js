import { test, expect } from '@playwright/test';
import { fakeLive } from './fake-live.js';

test('replaying an old task preserves concurrent additions and sends each once across tabs', async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) {
    await fakeLive(tab);
    await tab.goto('/admin.html#/mail');
    await tab.evaluate(async () => { window.crm = (await import('/js/portal/store.js')).store; });
  }
  await page.evaluate(async () => {
    localStorage.setItem('bp-crm-queue', JSON.stringify([{ name: 'addTask', args: [{ title: 'A' }], at: '2025-01-01T00:00:00Z' }]));
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    fake.on = ({ name, kind, values }) => {
      if (name !== 'tasks' || kind !== 'insert') return;
      if (values.title === 'B') return { error: fake.drop };
      started();
      return new Promise((resolve) => { window.release = resolve; });
    };
    window.sending = crm.flushQueue();
    await ready;
  });
  const parallel = await other.evaluate(() => crm.flushQueue());
  const result = await page.evaluate(async () => {
    const second = await crm.flushQueue();
    await crm.addTask({ title: 'B' });
    release();
    return [await sending, second, crm.queued()];
  });
  expect(parallel).toBe(0);
  expect(result).toEqual([1, 0, 1]);
  expect(await page.evaluate(async () => {
    fake.on = null;
    await Promise.all([crm.flushQueue(), crm.flushQueue()]);
    return [crm.queued(), fake.tables.tasks.map((t) => t.title)];
  })).toEqual([0, ['A', 'B']]);
  expect(await other.evaluate(() => fake.tables.tasks)).toEqual([]);
});
