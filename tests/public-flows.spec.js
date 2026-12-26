import { test, expect } from './fixtures.js';

const next = (page) => page.locator('.form-step:visible [data-next]').click();
const fillDetails = async (page) => {
  await page.fill('#f-name', 'Test Visitor');
  await page.fill('#f-email', 'visitor@example.test');
  await next(page);
};

test('a malformed campaign link leaves the form usable and focuses the missing choice', async ({ page }) => {
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto('/contact.html?role=%22&system=%5D%22&topic=unknown#100%');
  await next(page);
  await expect(page.locator('input[name=role]').first()).toBeFocused();
  await expect(page.locator('#f-topic')).toHaveValue('quote');
  expect(errors).toEqual([]);
});

for (const prefix of ['', '/pl']) {
  test(`${prefix || '/en'} keeps an unconfirmed enquiry and sends only the selected role’s answers`, async ({ page }) => {
    const sent = [];
    await page.route('**/functions/v1/contact-submit', (route) => {
      sent.push(route.request().postData());
      return route.fulfill({ json: sent.length === 1 ? { ok: true } : { ok: true, ref: 'BP-TEST' } });
    });
    await page.goto(`${prefix}/contact.html?role=architect`);
    await page.fill('#f-company', 'Example practice');
    await fillDetails(page);
    await page.selectOption('#f-stage', { index: 1 });
    await page.locator('#step-2 [data-prev]').click();
    await page.locator('label.choice:has([value="homeowner"])').click();
    await next(page);
    await page.selectOption('#f-topic', 'question');
    await page.fill('#f-loc', 'SE22');
    await next(page);
    await page.fill('#f-link', 'https://example.test/drawings');
    await page.check('[name=consent]');
    await page.locator('#step-3 [type=submit]').click();
    await expect(page.locator('[data-form-status].is-error')).toBeVisible();
    expect(sent[0]).not.toMatch(/name="(company|riba_stage)"/);
    await page.goto(`${prefix}/contact.html`);
    await expect(page.locator('[value=homeowner]')).toBeChecked();
    await next(page);
    await expect(page.locator('#f-topic')).toHaveValue('question');
    await next(page);
    await expect(page.locator('#f-link')).toHaveValue('https://example.test/drawings');
    await expect(page.locator('[name=consent]')).not.toBeChecked();
    await page.check('[name=consent]');
    await page.locator('#step-3 [type=submit]').click();
    await expect(page).toHaveURL(new RegExp(`${prefix}/thank-you.html[?]ref=BP-TEST$`));
    expect(sent).toHaveLength(2);
  });
}

test('file count errors clear as soon as the excess attachment is removed', async ({ page }) => {
  await page.goto('/contact.html?role=homeowner');
  await fillDetails(page);
  await page.fill('#f-loc', 'SE22');
  await next(page);
  const input = page.locator('#f-files');
  await input.setInputFiles(Array.from({ length: 21 }, (_, i) => ({
    name: `plan-${i}.pdf`, mimeType: 'application/pdf', buffer: Buffer.from('%PDF'),
  })));
  await expect(input).toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('#step-3 .has-error .error')).toContainText('20 files');
  await page.locator('[data-file-remove]').last().click();
  await expect(input).not.toHaveAttribute('aria-invalid', 'true');
  await expect(page.locator('[data-file-remove]')).toHaveCount(20);
});

test('invalid attachments and oversized links stay local and can be corrected', async ({ page }) => {
  const sent = [];
  await page.route('**/functions/v1/contact-submit', (route) => {
    sent.push(route.request().postData());
    return route.fulfill({ json: { ok: true, ref: 'BP-TEST' } });
  });
  await page.goto('/pl/contact.html?role=homeowner');
  await fillDetails(page);
  await page.fill('#f-loc', 'SE22');
  await next(page);
  await page.check('[name=consent]');
  const submit = page.locator('#step-3 [type=submit]');
  const files = page.locator('#f-files');
  await files.setInputFiles([
    { name: 'empty.pdf', mimeType: 'application/pdf', buffer: Buffer.alloc(0) },
    { name: 'extra.txt', mimeType: 'text/plain', buffer: Buffer.from('hi') },
    { name: 'plan.PDF', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') },
  ]);
  await submit.click();
  await expect(files).toBeFocused();
  await expect(page.locator('#step-3 .has-error .error')).toContainText('extra.txt');
  await page.locator('[data-file-remove]').nth(1).click();
  await expect(page.locator('#step-3 .has-error .error')).toContainText('empty.pdf');
  await page.locator('[data-file-remove]').first().click();
  const link = 'https://example.test/'.padEnd(1000, 'a');
  await page.fill('#f-link', link + '1');
  await submit.click();
  await expect(page.locator('#step-3 .has-error .error')).toContainText('1000');
  expect(sent).toHaveLength(0);
  await page.fill('#f-link', link);
  await submit.click();
  await expect(page).toHaveURL(/thank-you.html/);
  expect(sent[0]).toContain(link);
  expect(sent[0]).toContain('plan.PDF');
  expect(sent[0]).not.toMatch(/extra.txt|empty.pdf/);
  expect(await page.evaluate(async () => (await import('/js/file-draft.js')).loadFiles())).toHaveLength(0);
});

test('one submission stays locked during upload and keeps newer drafts', async ({ page, context }) => {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });
  let count = 0;
  await page.route('**/functions/v1/contact-submit', async (route) => {
    count++;
    await wait;
    await route.fulfill({ json: { ok: true, ref: 'BP-TEST' } });
  });
  await page.goto('/contact.html?role=homeowner');
  await fillDetails(page);
  await page.fill('#f-loc', 'SE22');
  await next(page);
  await page.check('[name=consent]');
  await page.locator('#step-3 [type=submit]').click();
  await expect(page.locator('#step-3 [data-prev]')).toBeDisabled();
  await expect(page.locator('#f-msg')).toBeDisabled();
  await page.locator('[data-quote-form]').evaluate((form) => form.requestSubmit());
  const tab = await context.newPage();
  await tab.goto('/contact.html');
  await tab.fill('#f-name', 'Different visitor');
  await tab.evaluate(async () => {
    const { saveFiles } = await import('/js/file-draft.js');
    await saveFiles([new File(['test'], 'new.pdf')]);
    const { addToList } = await import('/js/openings-list.js');
    addToList({ system: 'windows', width_mm: 1200, height_mm: 1600 });
  });
  release();
  await expect(page).toHaveURL(/thank-you.html/);
  expect(count).toBe(1);
  await tab.reload();
  await expect(tab.locator('#f-name')).toHaveValue('Different visitor');
  await expect(tab.locator('[data-file-list]')).toContainText('new.pdf');
  await expect(tab.locator('[data-op] [data-k=width_mm]')).toHaveValue('1200');
});
