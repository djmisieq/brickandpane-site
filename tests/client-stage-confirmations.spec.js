import { test, expect } from './fixtures.js';
test.use({ autoConfirmClientDelivery: false });

const snapshot = (page) => page.evaluate(() => {
  const data = JSON.parse(localStorage.getItem('bp-portal-demo-v5'));
  return { projects: data.projects.length, stage: data.projects.find((p) => p.name.includes('Hartley Road')).stage, events: data.events.length, invites: data.invites.length };
});

async function checkBothSteps(page, action, effect) {
  const before = await snapshot(page);
  const next = page.locator('[data-client-next]');
  for (const cancelAt of [1, 2, 0]) {
    await action.click();
    await expect(page.locator('[data-client-confirm="1"]')).toContainText(effect);
    expect(await snapshot(page)).toEqual(before);
    if (cancelAt !== 1) {
      await next.click();
      await expect(page.locator('[data-client-confirm="2"]')).toBeVisible();
      expect(await snapshot(page)).toEqual(before);
    }
    if (cancelAt) {
      await page.locator('[data-client-cancel]').click();
      await expect(action).toBeEnabled();
      expect(await snapshot(page)).toEqual(before);
    } else await next.click();
  }
  return before;
}

test('a private stage note still changes the stage the client sees', async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const form = page.locator('[data-stage]');
  await form.locator('#ctl-stage').selectOption('accepted');
  await expect(form.locator('#ctl-visible')).not.toBeChecked();
  await form.locator('#ctl-next').fill('Review the plans');
  const before = await checkBothSteps(page, form.locator('[type="submit"]'), 'Review the plans');
  await expect.poll(() => snapshot(page)).toEqual({ ...before, stage: 'accepted', events: before.events + 1 });
});

test('Escape cancels the confirmation without closing the project sheet on a phone', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'the project form opens as a sheet on phones');
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-next-stage]').click();
  const form = page.locator('[data-stage].e-sheet');
  await form.locator('#ctl-next').fill('Review the plans');
  const before = await snapshot(page);
  await form.locator('[type="submit"]').click();
  await page.locator('[data-client-next]').click();
  await expect(page.locator('[data-client-confirm="2"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  await expect(form.locator('#ctl-next')).toHaveValue('Review the plans');
  expect(await snapshot(page)).toEqual(before);
});

test('a double click advances only one step and leaving the project cancels the approval', async ({ page, isMobile }) => {
  await page.goto('/admin.html#/board', { waitUntil: 'domcontentloaded' });
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
  if (isMobile) await page.locator('[data-next-stage]').click();
  const form = page.locator('[data-stage]');
  await form.locator('#ctl-stage').selectOption('accepted');
  const before = await snapshot(page);
  await form.locator('[type="submit"]').click();
  await page.locator('[data-client-next]').dblclick();
  await expect(page.locator('[data-client-confirm="2"]')).toBeVisible();
  await expect(page.locator('[data-client-cancel]')).toBeFocused();
  await page.evaluate(() => { location.hash = '#/list'; });
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  await expect(page.locator('.g-table')).toBeVisible();
  expect(await snapshot(page)).toEqual(before);
});

for (const invite of [true, false]) test(`enquiry conversion requires both steps with invitation email ${invite ? 'on' : 'off'}`, async ({ page }) => {
  await page.goto('/admin.html#/enquiries');
  await page.locator('[data-demo-login="staff"]').click();
  const enq = page.locator('details.enq', { hasText: 'Jo Bennett' });
  await enq.locator('summary').click();
  await enq.locator('[data-req-invite]').setChecked(invite);
  const before = await checkBothSteps(page, enq.locator('[data-req-convert]'), invite ? 'An invitation email' : 'jo@example.com');
  await expect(page).toHaveURL(/#\/p\//);
  expect((await snapshot(page)).projects).toBe(before.projects + 1);
});
