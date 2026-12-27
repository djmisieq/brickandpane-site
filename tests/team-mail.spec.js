// The team inbox (migration 0061; comprehensive test 29.11.2026, C1/C5/B5/C2): read / unread for each person, who
// answers a conversation, "someone is writing a reply", one definition of the counters, and "Refresh now".
import { test, expect } from './fixtures.js';

const KEY = 'bp-portal-demo-v5';
const staffOn = async (page, hash = '#/mail') => {
  await page.goto(`/admin.html${hash}`);
  await page.locator('[data-demo-login="staff"]').click();
  await expect(page.locator('[data-mx]')).toBeVisible();
};

test('team inbox: a new email is unread until I open it; I can mark it unread again', async ({ page }) => {
  await staffOn(page);
  await page.locator('[data-mx-queue="all"]').click();
  const row = page.locator('.mx-row', { hasText: 'Offer for frames' });
  await expect(row).toHaveClass(/is-unread/);
  await expect(page.locator('[data-mx-toggle="unread"] .mx-tn')).toHaveText('1');
  await page.locator('[data-mx-toggle="unread"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(1);
  // Reload after turning the filter off while the next redraw is still waiting for pointer release.
  await page.evaluate(() => {
    dispatchEvent(new PointerEvent('pointerdown'));
    document.querySelector('[data-mx-toggle="unread"]').click();
  });
  await page.reload();
  await expect(page.locator('[data-mx-toggle="unread"]')).toHaveAttribute('aria-pressed', 'false');
  await row.click();
  await expect(row).not.toHaveClass(/is-unread/);
  await page.reload();
  await expect(page.locator('.mx-row', { hasText: 'Offer for frames' })).not.toHaveClass(/is-unread/);
  await expect(page.locator('.mx-msg-meta').last()).not.toContainText('read by'); // that I read it I know; a colleague is named (below)
  // Read for me only: the store keeps it per person.
  const reads = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mailReads['mail-3'], KEY);
  expect(reads).toEqual(['u-tom']);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mailReads['mail-3'].push('u-kate'); localStorage.setItem(k, JSON.stringify(s)); }, KEY); await page.reload();
  await expect(page.locator('.mx-msg-meta').last()).toContainText('read by Kate Nowak'); await expect(page.locator('.mx-msg-meta').last()).not.toContainText('Tom');
  await page.locator('.mx-more summary').click();
  await page.locator('[data-mx-unread]').click();
  await expect(page.locator('.toast').last()).toContainText('Marked as unread');
  await expect(page.locator('.mx-row', { hasText: 'Offer for frames' })).toHaveClass(/is-unread/);
});

test('team inbox: who answers a conversation; the colleague is told; "Mine" lists mine', async ({ page }) => {
  await staffOn(page, '#/mail/mail-3');
  const owner = page.locator('[data-mx-owner]');
  await owner.click(); await page.locator('[data-mc-who]', { hasText: 'Kate Nowak' }).click();
  await expect(page.locator('.toast').last()).toContainText('Kate Nowak answers this email');
  await expect(page.locator('.mx-row', { hasText: 'Offer for frames' }).locator('.mx-who')).toContainText('Kate');
  const notes = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).notifications.filter((n) => n.type === 'mail_assigned').map((n) => n.user_id), KEY);
  expect(notes).toEqual(['u-kate']);
  await owner.click(); await page.locator('[data-mc-who]', { hasText: 'Tom Reid (me)' }).click();
  await expect(owner).toContainText('Tom');
  await page.goto('/admin.html#/mail'); // on a phone the conversation covers the list
  await page.locator('[data-mx-who="mine"]').click();
  await expect(page.locator('.mx-row')).toHaveCount(1);
  await expect(page.locator('.mx-row')).toContainText('Offer for frames');
});

test('team inbox: a colleague writing a reply is shown on the conversation and when I start mine', async ({ page }) => {
  await staffOn(page);
  await page.evaluate((k) => { const s = JSON.parse(localStorage.getItem(k)); s.mailReplying = [{ thread_key: 'mail-3', user_id: 'u-kate', at: new Date().toISOString() }]; localStorage.setItem(k, JSON.stringify(s)); }, KEY);
  await page.goto('/admin.html#/mail/mail-3');
  await expect(page.locator('[data-mx-replying]')).toContainText('Kate Nowak is writing a reply');
  await page.locator('.mx-acts [data-mx-act="reply"]').click();
  await expect(page.locator('.toast').last()).toContainText('Someone else is writing a reply');
  // My open reply is seen by the others (the store keeps who is writing where).
  const mine = await page.evaluate((k) => JSON.parse(localStorage.getItem(k)).mailReplying.map((r) => `${r.thread_key}:${r.user_id}`).sort(), KEY);
  expect(mine).toEqual(['mail-3:u-kate', 'mail-3:u-tom']);
});

test('team inbox: the mailboxes add up to All; Today counts conversations the same way; Refresh now', async ({ page }) => {
  await staffOn(page);
  const loose = page.locator('[data-mx-queue="loose"] .mx-tn'), nLoose = (await loose.count()) ? +(await loose.textContent()) : 0;
  await page.locator('[data-mx-queue="all"]').click();
  await expect(page.locator('[data-mx-queue="all"]')).toHaveAttribute('aria-pressed', 'true');
  const n = () => page.locator('.mx-row').count();
  const all = await n();
  let sum = 0;
  for (const b of await page.locator('[data-mx-account]').all()) {
    if (!(await b.getAttribute('data-mx-account'))) continue;
    await b.click(); await expect(b).toHaveAttribute('aria-pressed', 'true'); sum += await n(); // the list is drawn with the button
  }
  expect(sum).toBe(all);
  await page.locator('[data-mx-account=""]').click();
  await page.locator('[data-mx-sync]').click();
  await expect(page.locator('.toast').last()).toContainText('up to date');
  await page.goto('/admin.html#/today');
  const link = page.locator('a[href="#/mail?queue=loose"]');
  await expect(link).toContainText(String(nLoose));
  await link.click();
  await expect(page.locator('[data-mx-queue="loose"]')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('.mx-row')).toHaveCount(nLoose);
});
