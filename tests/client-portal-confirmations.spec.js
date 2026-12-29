import { test, expect } from './fixtures.js';

test.use({ autoConfirmClientDelivery: false });

test.beforeEach(async ({ page }) => {
  await page.goto('/admin.html#/board');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('.kcard', { hasText: 'Hartley Road' }).click();
});

async function review(page, text, cancel = false) {
  const dialog = page.locator('[data-client-confirm]');
  await expect(dialog).toHaveAttribute('data-client-confirm', '1');
  await expect(dialog).toContainText(text);
  await dialog.locator('[data-client-next]').click();
  await expect(dialog).toHaveAttribute('data-client-confirm', '2');
  await dialog.locator(cancel ? '[data-client-cancel]' : '[data-client-next]').press('Enter');
  await expect(dialog).toHaveCount(0);
}

test('internal notes are immediate, portal messages need two confirmations and keep cancelled drafts', async ({ page }) => {
  await page.locator('[data-tab="messages"]').click();
  const submit = page.locator('[data-message] button[type="submit"]');
  await page.fill('#msg-body', 'Internal pricing note');
  await submit.click();
  await expect(page.locator('.thread .is-internal')).toContainText(['Internal pricing note']);
  await expect(page.locator('[data-client-confirm]')).toHaveCount(0);
  await page.locator('.composer-mode input[value="client"]').check();
  await page.fill('#msg-body', 'Your new sash sample');
  await submit.click();
  await review(page, 'Your new sash sample', true);
  await expect(page.locator('#msg-body')).toHaveValue('Your new sash sample');
  await expect(page.locator('.thread')).not.toContainText('Your new sash sample');
  await submit.click();
  await review(page, 'Your new sash sample');
  await expect(page.locator('.thread .msg-body', { hasText: 'Your new sash sample' })).toHaveCount(1);
});

test('portal proposal and withdrawal require review', async ({ page }) => {
  await page.locator('[data-tab="changes"]').click();
  await page.fill('#ch-title', 'Synthetic handle');
  await page.fill('#ch-impact', 'No extra charge');
  await page.locator('[data-raise] button').click();
  await review(page, 'No extra charge', true);
  await expect(page.locator('#ch-title')).toHaveValue('Synthetic handle');
  await page.locator('[data-raise] button').click();
  await review(page, 'Synthetic handle');
  const withdrawal = page.locator('.doc', { hasText: 'Synthetic handle' }).locator('[data-withdraw]');
  await withdrawal.click();
  await review(page, 'Synthetic handle', true);
  await expect(withdrawal).toBeVisible();
});

test('project access and a later invitation email are separate reviewed actions', async ({ page }) => {
  await page.locator('[data-tab="overview"]').click();
  const address = 'new-reader@example.test';
  await page.fill('#inv-email', address);
  await page.locator('[data-invite] input[name="mail"]').uncheck();
  await page.locator('[data-invite] button').click();
  await review(page, address, true);
  await expect(page.locator('.team')).not.toContainText(address);
  await page.locator('[data-invite] button').click();
  await review(page, address);
  const invite = page.locator('.team li', { hasText: address });
  await invite.locator('[data-invite-send]').click();
  await review(page, address, true);
  await expect(invite).not.toContainText('invited by email');
  await invite.locator('[data-invite-send]').click();
  await review(page, address);
  await expect(invite).toContainText('invited by email');
  await invite.locator('[data-invite-send]').click();
  await review(page, address, true);
});

test('the access review explains when a portal notification or invitation email goes out', async ({ page }) => {
  await page.locator('[data-tab="overview"]').click();
  await page.fill('#inv-email', 'invitation@example.test');
  await page.locator('[data-invite] input[name="mail"]').check();
  await page.locator('[data-invite] button').click();
  const dialog = page.locator('[data-client-confirm]');
  const checkChannels = async () => {
    await expect(dialog).toContainText('If this person already has an account, they will receive a notification in the portal.');
    await expect(dialog).toContainText('Email an invitation if this person has no account.');
  };
  await checkChannels();
  await dialog.locator('[data-client-next]').click();
  await checkChannels();
  await expect(page.locator('.team li', { hasText: 'invitation@example.test' })).toHaveCount(0);
  await dialog.locator('[data-client-next]').click();
  await expect(page.locator('.toast').last()).toContainText('The invitation is on its way.');
});

test('a queued portal message shows a pending receipt until it reaches the portal', async ({ page }) => {
  await page.locator('[data-tab="messages"]').click();
  await page.locator('.composer-mode input[value="client"]').check();
  await page.evaluate(async () => {
    const { store } = await import('/js/portal/store.js');
    const add = store.addMessage.bind(store);
    store.addMessage = async (...args) => {
      window.retryPortalMessage = () => add(...args);
      return null;
    };
  });
  const body = 'Synthetic queued portal message';
  await page.fill('#msg-body', body);
  await page.locator('[data-message] button[type="submit"]').click();
  const dialog = page.locator('[data-client-confirm]');
  await expect(dialog).toContainText('Project members will receive a notification in the portal.');
  await expect(dialog).toContainText(body);
  await expect(dialog).toContainText('Portal recipients:');
  await dialog.locator('[data-client-next]').click();
  expect(await page.evaluate(() => typeof window.retryPortalMessage)).toBe('undefined');
  await dialog.locator('[data-client-next]').click();
  await expect(page.locator('.toast').last()).toContainText('Message queued on this device.');
  await expect(page.locator('#msg-body')).toHaveValue('');
  await expect(page.locator('.thread')).not.toContainText(body);
  await page.evaluate(() => window.retryPortalMessage());
  await expect(page.locator('.thread .msg-body', { hasText: body })).toHaveCount(1);
});
