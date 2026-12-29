// The life of a record (0068; final comprehensive test 29.11.2026, BP-K-50/52/55/16/45): documents shown or hidden,
// deleted with a way back; quotations withdrawn with a reason; projects archived, restored, duplicated and deleted.
import { test, expect } from './fixtures.js';

const open = async (page) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await expect(page.locator('h1')).toContainText('Hartley Road');
};

test('documents: the client sees it or not, a document goes with a way back, a quotation is withdrawn with a reason', async ({ page }) => {
  await open(page);
  await page.locator('[data-tab="documents"]').click();
  const vis = page.locator('[data-doc-vis]').first();
  const was = await vis.isChecked();
  await vis.click();
  await expect(page.locator('.toast').last()).toContainText(was ? 'Hidden from the client' : 'The client sees this document now');
  const docs = page.locator('.doc');
  const n = await docs.count();
  await page.locator('[data-doc-del]').first().click();
  await expect(page.locator('.toast').last()).toContainText('Document deleted');
  await page.locator('.toast [data-undo], .toast button').last().click();
  await expect(docs.filter({ visible: true })).toHaveCount(n);
  const w = page.locator('[data-doc-withdraw]').first();
  await w.click();
  await page.locator('dialog.ask-text input').fill('Wrong price');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Quotation withdrawn');
  await expect(page.locator('.doc', { hasText: 'Withdrawn: Wrong price' })).toBeVisible();
});

test('projects: archive and restore, duplicate with the openings, delete only with the reference typed', async ({ page }) => {
  test.slow();
  await page.addInitScript(() => { window.manualClientDelivery = true; });
  await open(page);
  // Open the More menu for sure (a redraw may have closed it), then the action.
  const menu = (k) => expect(async () => { await page.locator('details.ph-more').first().evaluate((d) => { d.open = true; }); await page.locator(`[data-life="${k}"]`).click({ timeout: 2000 }); }).toPass({ timeout: 15000 });
  await menu('archive');
  await expect(page.locator('.toast').last()).toContainText('Archived');
  await page.goto('/admin.html#/board');
  await expect(page.locator('.kcard', { hasText: 'Hartley Road' })).toHaveCount(0);
  await page.locator('a[href="#/board?archive=1"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await menu('archive');
  await expect(page.locator('.toast').last()).toContainText('Back on the board');
  await menu('duplicate');
  await page.locator('dialog.ask-text button[type="submit"]').click(); // what goes with the copy (BP-R3-28)
  await expect(page.locator('.toast').last()).toContainText('Copy made');
  await expect(page.locator('h1')).toContainText('(copy)');
  const ref = (await page.locator('.ph-ref').textContent()).trim();
  await menu('delete');
  await page.locator('dialog.ask-text input').fill('BP-0000-0000');
  await page.locator('dialog.ask-text button[type="submit"]').click();
  await expect(page.locator('.toast').last()).toContainText('Type the reference');
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  await menu('delete');
  await page.locator('dialog.ask-text input').fill(ref);
  await page.locator('dialog.ask-text button[type="submit"]').click();
  const approval = page.locator('[data-client-confirm]');
  await expect(approval).toContainText(ref);
  await approval.locator('[data-client-next]').click();
  await expect(approval).toHaveAttribute('data-client-confirm', '2');
  await expect(page.locator('h1')).toContainText('(copy)');
  await approval.locator('[data-client-next]').click();
  await expect(page.locator('.toast').last()).toContainText('Project deleted');
});

test('recovery: restore from the bin after reopening the project', async ({ page }) => {
  await open(page);
  await page.locator('[data-tab="documents"]').click();
  const del = page.locator('[data-doc-del]').first();
  const id = await del.getAttribute('data-doc-del');
  await del.click();
  await expect(page.locator('[data-doc-bin]')).toBeVisible({ timeout: 16000 });
  await page.reload();
  await page.locator('[data-tab="documents"]').click();
  await page.locator('[data-doc-bin] summary').click();
  await page.locator(`[data-restore-doc="${id}"]`).click();
  await expect(page.locator(`[data-doc-vis="${id}"]`)).toBeVisible();
  await expect(page.locator(`[data-doc-vis="${id}"]`)).not.toBeChecked();
});

test('recovery adapter: truncated file cannot be restored, complete file stays byte-identical', async ({ page }) => {
  await page.goto('/login.html');
  const result = await page.evaluate(async () => {
    const file = await (await fetch('/assets/demo/sample-drawing.pdf')).blob();
    const item = { id: 'proof', path: 'example/drawing.pdf', bytes: file.size };
    let bytes = file.slice(0, -1), restored = false;
    const client = {
      auth: { onAuthStateChange() {} },
      storage: { from: (bucket) => ({ download: async (path) => {
        if (bucket !== 'project-files' || path !== item.path) throw new Error('Wrong file');
        return { data: bytes };
      } }) },
      rpc: async (name, args) => { restored = name === 'move_document' && args.restore && args.doc === item.id; return {}; },
      from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: restored ? { storage_path: item.path } : null }) }) }) }),
    };
    window.supabase = { createClient: () => client };
    const { store } = await import('/js/portal/store-supabase.js');
    let rejected = false;
    try { await store.restoreDocument(item); } catch { rejected = !restored; }
    bytes = file;
    await store.restoreDocument(item);
    const actual = new Uint8Array(await (await store.documentBlob(item.id)).arrayBuffer());
    const expected = new Uint8Array(await file.arrayBuffer());
    return { rejected, pdf: (await file.slice(0, 4).text()) === '%PDF', equal: actual.length === expected.length && expected.every((v, i) => actual[i] === v) };
  });
  expect(result).toEqual({ rejected: true, pdf: true, equal: true });
});
