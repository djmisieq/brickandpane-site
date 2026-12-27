import { test, expect } from './fixtures.js';

async function openStaff(page, route) {
  await page.goto(`/admin.html#/${route}`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.side-nav')).toBeVisible();
}

test('Word and project drafts use the same estimate allocator', async ({ page }) => {
  await openStaff(page, 'quotes');
  const project = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    let number = 399;
    store.nextQuoteReference = async () => `BP-2026-${++number}`;
    return (await store.listProjects()).find((p) => p.name === 'Garden room, Dulwich').id;
  });
  const reference = page.locator('[data-b="q:reference"]');
  await page.getByRole('button', { name: 'Reserve a number for Word' }).click();
  await expect(reference).toHaveValue('BP-2026-400');
  await expect(page.locator('.toast')).toContainText('Reserved BP-2026-400');

  await page.goto(`/admin.html#/p/${project}?tab=money`);
  await page.locator('[data-new-quote]').click();
  await page.locator('[data-act="step"][data-v="client"]').click();
  await expect(reference).toHaveValue('BP-2026-401');
  await page.reload();
  await page.locator('[data-act="step"][data-v="client"]').click();
  await expect(reference).toHaveValue('BP-2026-401');
});

test('a contact can be removed from People after confirmation', async ({ page }) => {
  await openStaff(page, 'people');
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    await store.savePerson({ full_name: 'Contact for removal', email: 'remove@example.test' });
  });
  const row = page.locator('[data-person-row]').filter({ hasText: 'Contact for removal' });
  const remove = row.getByRole('button', { name: 'Remove person' });
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'Cancel' }).click();
  await expect(row).toBeVisible();
  await remove.click();
  await page.getByRole('dialog').getByRole('button', { name: 'OK' }).click();
  await expect(page.locator('.toast')).toContainText('Person removed.');
  await page.reload();
  await expect(page.locator('#pp-q')).toBeVisible();
  await expect(row).toHaveCount(0);
});

test('internal notes can be removed and undone from the project', async ({ page }) => {
  await openStaff(page, 'today');
  const project = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    return (await store.listProjects()).find((p) => p.name === 'Garden room, Dulwich').id;
  });
  await page.goto(`/admin.html#/p/${project}`);
  const quick = page.locator('[data-quick-note]');
  const note = page.locator('.feed-note').filter({ hasText: 'A new test note on the project' });
  const undo = page.locator('.toast').getByRole('button', { name: 'Undo' });
  await quick.locator('textarea').fill('A new test note on the project');
  await quick.getByRole('button', { name: 'Add update' }).click();
  await expect(note).toBeVisible();
  await undo.click();
  await expect(note).toHaveCount(0);

  await quick.locator('textarea').fill('A new test note on the project');
  await quick.getByRole('button', { name: 'Add update' }).click();
  await note.getByRole('button', { name: 'Remove note' }).click();
  await expect(note).toBeHidden();
  await expect(page.locator('.toast')).toContainText('Note removed.');
  await undo.click();
  await expect(note).toBeVisible();
  await page.reload();
  await expect(note).toBeVisible();
});
