// Plurals and the text the system writes, in Polish too (comprehensive test 29.11.2026, BP-K-03/14/15/16).
import { test, expect } from './fixtures.js';

test('plurals: one, few and many in Polish; one and other in English', async ({ page }) => {
  await page.goto('/pl/login.html');
  const pl = await page.evaluate(async () => { const { tr } = await import('/js/portal/i18n.js'); return [1, 2, 5, 12, 22].map((n) => tr('{n} d ago', { n })); });
  expect(pl).toEqual(['1 dzień temu', '2 dni temu', '5 dni temu', '12 dni temu', '22 dni temu']);
  await page.goto('/login.html');
  const en = await page.evaluate(async () => { const { tr } = await import('/js/portal/i18n.js'); return [tr('{n} tasks', { n: 1 }), tr('{n} tasks', { n: 3 }), tr('{n} quotes', { n: 1 })]; });
  expect(en).toEqual(['1 task', '3 tasks', '1 quote']);
});

test('system text in Polish: stage tasks, checklists, instalments, a quotation title', async ({ page }) => {
  await page.goto('/pl/login.html');
  const out = await page.evaluate(async () => {
    const { tr } = await import('/js/portal/i18n.js');
    const { taskTitle } = await import('/js/portal/tasks.js');
    const { docTitle } = await import('/js/portal/core.js');
    return [taskTitle({ title: 'Follow up the quotation', template_id: 'x' }), taskTitle({ title: 'Follow up the quotation' }), tr('Before delivery'), tr('Handover record signed'), docTitle('Quotation BP-2026-118'), docTitle('Quotation notes from Anna')];
  });
  expect(out).toEqual(['Dopytać o ofertę', 'Follow up the quotation', 'Przed dostawą', 'Protokół odbioru podpisany', 'Wycena BP-2026-118', 'Quotation notes from Anna']);
});
