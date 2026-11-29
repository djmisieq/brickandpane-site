// The client's next step belongs to one stage (migration 0060; comprehensive test 29.11.2026, BP-K-01/02): a team
// instruction never reaches the portal as the client's "Your action", and an old text gives way to the stage's own.
import { test, expect } from './fixtures.js';

test('next step: blank at every move, a team-sounding text is flagged, the client sees the text of the stage', async ({ page, context }) => {
  const staff = await context.newPage();
  await staff.goto('/admin.html#/board');
  await staff.locator('[data-demo-login="staff"]').click();
  await staff.locator('.kcard', { hasText: 'Hartley Road' }).click();
  const f = staff.locator('[data-stage]');
  // The field starts empty (the old text is not carried over) and shows the new stage's text as its placeholder.
  await expect(f.locator('#ctl-next')).toHaveValue('');
  await f.locator('#ctl-stage').selectOption('clarification');
  await expect(f.locator('#ctl-next')).toHaveAttribute('placeholder', /need a few answers/);
  await f.locator('#ctl-next').fill('Call the client to discuss the project.');
  await expect(f.locator('[data-next-hint]')).toHaveClass(/is-warn/);
  await expect(f.locator('[data-next-hint]')).toContainText('task for the team');
  await f.locator('#ctl-next').fill('Please send us the drawings for the rear wall.');
  await expect(f.locator('[data-next-hint]')).not.toHaveClass(/is-warn/);
  await f.locator('button[type="submit"]').click();
  await expect(staff.locator('.now-card')).toContainText('Please send us the drawings');

  // The client reads that step at this stage …
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  const card = page.locator('.pcard', { hasText: 'Hartley Road' });
  await expect(card.locator('.pcard-next')).toContainText('Please send us the drawings');

  // … and after a move without a new step, the stage's own text, never the old one.
  await staff.reload();
  await staff.locator('[data-stage] #ctl-stage').selectOption('quote_issued');
  await staff.locator('[data-stage] button[type="submit"]').click();
  await expect(staff.locator('.now-card')).not.toContainText('Please send us the drawings');
  await page.reload();
  await expect(card.locator('.pcard-next')).toContainText('Your quotation is in Documents');
  await expect(card.locator('.pcard-next')).not.toContainText('Please send us the drawings');
});
