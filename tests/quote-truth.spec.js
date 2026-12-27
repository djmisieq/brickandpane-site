// One amount and one state of a quotation (final comprehensive test 29.11.2026, P0 BP-K-40/41/43/32): a quotation
// without VAT is shown as the amount to pay, a newer revision replaces the older one for the client, a closed project
// asks for nothing, the instalments follow the quotation in force.
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
// Two revisions of one quotation on Hartley Road: rev 00 at £5,000 without VAT, rev 01 at £6,250 + 20%.
const seed = (page, { stage = null } = {}) => page.evaluate(([k, stage]) => {
  const s = JSON.parse(localStorage.getItem(k));
  const p = s.projects.find((x) => /Hartley/.test(x.name));
  s.documents = s.documents.filter((d) => !(d.project_id === p.id && d.kind === 'quote'));
  const at = (h) => new Date(Date.now() - h * 3600e3).toISOString();
  s.documents.push({ id: 'qt-0', project_id: p.id, kind: 'quote', title: 'Quotation BP-2026-119', version: '', amount: 5000, vat_rate: 0, quote_id: 'Q119', approval: 'pending', visible_to_client: true, superseded_at: at(1), uploaded_by: 'u-tom', created_at: at(3) });
  s.documents.push({ id: 'qt-1', project_id: p.id, kind: 'quote', title: 'Quotation BP-2026-119', version: 'rev 01', amount: 6250, vat_rate: 20, quote_id: 'Q119', approval: 'pending', visible_to_client: true, uploaded_by: 'u-tom', created_at: at(1) });
  s.payments = s.payments.filter((x) => x.project_id !== p.id);
  s.payments.push({ id: 'pay-a', project_id: p.id, label: 'Deposit', amount: 2000, due_date: null, paid_at: null }, { id: 'pay-b', project_id: p.id, label: 'Balance', amount: 3100, due_date: null, paid_at: null });
  if (stage) p.stage = stage;
  localStorage.setItem(k, JSON.stringify(s));
  return p.id;
}, [KEY, stage]);

test('quotation: the client is asked about the revision in force only, with its own amount; the old one says it was replaced', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await seed(page);
  await page.reload();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="documents"]').click();
  const live = page.locator('.doc', { hasText: 'Tell us by email or phone if you accept it' });
  await expect(live).toHaveCount(1);
  await expect(live).toContainText('rev 01');
  await expect(live).toContainText('£7,500')
  await expect(live).not.toContainText(/\b(?:VAT|net|gross)\b/i);
  const old = page.locator('.doc', { hasText: '£5,000' });
  await expect(old).not.toContainText('VAT');
  await expect(old).toContainText('Replaced by a newer revision');
});

test('quotation: a closed project asks the client for nothing', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  await seed(page, { stage: 'closed' });
  await page.reload();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('#panel-documents')).not.toContainText('Tell us by email or phone');
  await expect(page.locator('.doc', { hasText: 'rev 01' })).toContainText('Not needed: the project is closed');
});

test('instalments: the team is warned when they do not add up to the quotation, and can match them', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.board')).toBeVisible();
  await seed(page);
  await page.reload();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const fold = page.locator('[data-fold="payment"]');
  await fold.locator('summary').click();
  await expect(fold.locator('.pay-warn')).toContainText('£5,100');
  await expect(fold.locator('.pay-warn')).toContainText('£7,500');
  await fold.locator('[data-pay-match]').click();
  await expect(page.locator('.toast').last()).toContainText('add up to the quotation');
  await expect(page.locator('[data-fold="payment"] .pay-warn')).toHaveCount(0);
  // An unpaid instalment can go, after a second click.
  const del = page.locator('[data-fold="payment"] [data-pay-del]').first();
  await del.click();
  await expect(del).toHaveText('Delete for good?');
  await del.click();
  await expect(page.locator('.toast').last()).toContainText('Instalment deleted');
});
