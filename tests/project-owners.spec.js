import { test, expect } from './fixtures.js';

test('staff can join and leave a project in the CRM preview', async ({ page }) => {
  await page.goto('/admin.html?mail-crm-preview=1#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const control = page.locator('[data-head-my-owner]');
  await expect(control).toBeVisible();
  const startingAction = await control.getAttribute('data-head-my-owner');
  await control.click();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction === 'join' ? 'leave' : 'join');
  await page.reload();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction === 'join' ? 'leave' : 'join');
  await control.click();
  await expect(control).toHaveAttribute('data-head-my-owner', startingAction);
});

test('a project shared with a colleague is among my projects, on the board and in My work', async ({ page }) => {
  await page.goto('/admin.html?mail-crm-preview=1#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('.kcard').first()).toBeVisible();
  // A colleague is the account manager; I join as the second owner.
  const { id, name } = await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    const me = await store.getUser(), other = (await store.listStaff()).find((s) => s.id !== me.id);
    const p = (await store.listProjects()).find((x) => !x.archived_at && !['completed', 'closed'].includes(x.stage));
    await store.updateProject(p.id, { assignee_id: other.id });
    await store.setMyProjectOwnership(p.id, true);
    return { id: p.id, name: p.name };
  });
  await page.reload();
  const card = page.locator(`.kcard[data-pid="${id}"]`);
  await expect(card.locator('.avatar')).toHaveCount(2);
  await page.locator('[data-board-mine="1"]').click();
  await expect(card).toBeVisible();
  await page.goto('/admin.html#/my');
  await expect(page.locator('#app')).toContainText(name);
  // Cleared on the board: I take the place instead of the board saying "unassigned".
  const after = await page.evaluate(async (pid) => {
    const { store } = await import('/js/portal/store.js');
    const me = await store.getUser();
    await store.updateProject(pid, { assignee_id: null });
    const p = (await store.listProjects()).find((x) => x.id === pid);
    return [p.assignee_id === me.id, p.owners.length];
  }, id);
  expect(after).toEqual([true, 1]);
});
