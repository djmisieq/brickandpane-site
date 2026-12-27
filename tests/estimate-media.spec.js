import { readFile } from 'node:fs/promises';
import { test, expect } from './fixtures.js';

test('a drawing and photo stay on one estimate line and Word preserves the drawing size', async ({ page }) => {
  test.slow();
  await page.goto('/admin.html#/quotes');
  await page.locator('[data-demo-login="staff"]').click();
  await page.locator('[data-act="sample"]').click();
  await page.locator('[data-act=step][data-v=products]').click();
  const item = page.locator('.q-stack > [data-pid]').first();
  const drawing = item.locator('[data-estimate-file=drawing]');
  const photo = item.locator('[data-estimate-file=photo]');
  const picture = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 200;
    canvas.height = 100;
    const context = canvas.getContext('2d');
    context.fillStyle = '#e05149';
    context.fillRect(0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png').split(',')[1];
  });
  const file = (name) => ({ name, mimeType: 'image/png', buffer: Buffer.from(picture, 'base64') });

  await drawing.setInputFiles(file('internal-drawing.png'));
  await expect(item).toContainText('internal-drawing.png');
  await photo.setInputFiles(file('internal-photo.png'));
  await expect(item).toContainText('internal-photo.png');
  await item.locator('[data-b$=":drawingMm"]').fill('100');
  await page.locator('[data-act=step][data-v=offer]').click();
  await expect(page.locator('#offer img[data-estimate-image]')).toHaveCount(2);
  await expect(page.locator('#offer img[alt=Drawing]')).toHaveAttribute('data-mm-width', '100');
  await expect(page.locator('#offer img[alt=Drawing]')).toHaveAttribute('data-mm-height', '50');

  await page.reload();
  await expect(page.locator('#offer img[alt=Drawing]')).toBeVisible();
  const download = page.waitForEvent('download');
  await page.locator('[data-act=word]').click();
  const saved = await download;
  expect(saved.suggestedFilename()).toMatch(/\.docx$/);
  const bytes = await readFile(await saved.path());
  expect(bytes.includes(Buffer.from(picture, 'base64'))).toBe(true);
  expect(bytes.toString()).toContain('cx="3600000" cy="1800000"');
  expect(bytes.toString()).toContain('Target="media/estimate-2.png"');
  expect(bytes.toString()).not.toContain('internal-drawing.png');

  await page.locator('[data-act=step][data-v=products]').click();
  const remove = item.locator('.q-media').first().getByRole('button', { name: 'Remove image' });
  await remove.click();
  await page.locator('[data-act=step][data-v=offer]').click();
  await expect(page.locator('#offer img[data-estimate-image]')).toHaveCount(1);
  await expect(page.locator('#offer img[alt="Product photo"]')).toBeVisible();
});
