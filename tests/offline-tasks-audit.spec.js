import { test, expect } from '@playwright/test';
import { fakeLive } from './fake-live.js';

async function openQueue(tab) {
  await fakeLive(tab);
  await tab.route('**/queue-fixture.html', (route) => route.fulfill({ contentType: 'text/html', body: '<!doctype html><script src="/js/vendor/supabase-js-2.45.4.js"></script>' }));
  await tab.goto('/queue-fixture.html');
  await tab.evaluate(async () => {
    window.crm = (await import('/js/portal/store.js')).store;
    await crm.getUser();
  });
}

test('replaying an old task preserves concurrent additions and sends each once across tabs', async ({ page, context }) => {
  const other = await context.newPage();
  for (const tab of [page, other]) await openQueue(tab);
  await page.evaluate(async () => {
    localStorage.setItem('bp-crm-queue', JSON.stringify([{ name: 'addTask', args: [{ title: 'A' }], at: '2025-01-01T00:00:00Z' }]));
    let started;
    const ready = new Promise((resolve) => { started = resolve; });
    fake.on = ({ name, kind, values }) => {
      if (name !== 'tasks' || kind !== 'upsert') return;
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

test('a lost save reply can be retried once by the account that started it', async ({ page }) => {
  await openQueue(page);
  const result = await page.evaluate(async () => {
    fake.on = ({ kind, name }) => kind === 'upsert' && ['tasks', 'messages'].includes(name) ? { lost: true } : null;
    const saved = [await crm.addTask({ title: 'Follow up' }), await crm.addMessage('p0', 'Synthetic update')];
    const pending = crm.queued();
    const ids = [fake.tables.tasks[0].id, fake.tables.messages[0].id];

    fake.signInAs('u2');
    const otherSaved = await crm.addTask({ title: 'Different account' });
    fake.on = null;
    const other = [crm.queued(), await crm.flushQueue(), crm.queued()];

    fake.signInAs('u1');
    const original = [crm.queued(), await crm.flushQueue(), crm.queued()];
    const attempts = ids.map((id) => fake.log.filter((entry) => entry.kind === 'upsert' && entry.values.id === id).length);
    return {
      saved, pending, otherSaved, other, original, attempts,
      tasks: fake.tables.tasks.map(({ title, created_by }) => [title, created_by]),
      messages: fake.tables.messages.map(({ body, author_id }) => [body, author_id]),
    };
  });
  expect(result).toEqual({
    saved: [null, null], pending: 2, otherSaved: null, other: [1, 1, 0], original: [2, 2, 0], attempts: [2, 2],
    tasks: [['Follow up', 'u1'], ['Different account', 'u2']], messages: [['Synthetic update', 'u1']],
  });
});
