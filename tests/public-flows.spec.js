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

test('calculator changes replace stale dimensions and edited details survive a language switch', async ({ page }) => {
  await page.goto('/bifold-doors.html#sizing');
  await page.fill('#t-w', '');
  await expect(page.locator('[data-tool-add]')).toBeDisabled();
  await expect(page.locator('[data-tool-quote]')).toBeHidden();
  await expect(page.locator('[data-elevation] rect')).toHaveCount(0);
  await page.fill('#t-w', '4100');
  await page.selectOption('#t-s', 'in');
  await page.locator('[data-tool-quote]').click();
  await page.locator('label.choice:has([value="homeowner"])').click();
  await fillDetails(page);
  await expect(page.locator('#f-topic')).toHaveValue('review');
  await expect(page.locator('[data-op] [data-k=note]')).toHaveValue(/opens inwards/);
  await page.fill('[data-op] [data-k=width_mm]', '4350');
  await page.selectOption('#f-topic', 'quote');
  await page.reload();
  await expect(page.locator('[data-op]')).toHaveCount(1);
  await expect(page.locator('[data-op] [data-k=width_mm]')).toHaveValue('4350');
  const pl = page.locator('.lang-switch a[hreflang=pl]');
  if (!(await pl.isVisible())) await page.locator('.menu-toggle').click();
  await pl.click();
  await expect(page.locator('[data-op] [data-k=note]')).toHaveValue(/do środka/);
  await expect(page.locator('#f-topic')).toHaveValue('quote');
  await next(page);
  await page.locator('[data-op-remove]').click();
  await page.reload();
  await expect(page.locator('[data-op] [data-k=width_mm]')).toHaveValue('');
});

test('step three catches invalid quantities edited through the list drawer', async ({ page }) => {
  let count = 0;
  await page.route('**/functions/v1/contact-submit', (route) => {
    count++;
    return route.fulfill({ json: { ok: true, ref: 'BP-TEST' } });
  });
  await page.goto('/pl/contact.html?role=homeowner&system=sliding&w=3400&h=2200');
  await fillDetails(page);
  await page.fill('#f-loc', 'SE22');
  await next(page);
  await page.check('[name=consent]');
  await page.locator('[data-list-open]:visible').first().click();
  await page.fill('.list-row [data-k=qty]', '1000');
  await page.locator('[data-list-close]').click();
  await page.locator('#step-3 [type=submit]').click();
  await expect(page.locator('[data-op] [data-k=qty]')).toBeFocused();
  await expect(page.locator('[data-openings] .error')).toContainText('999');
  expect(count).toBe(0);
});

test('shared schedules preserve variants and repeated openings without duplicating them on reload', async ({ page }) => {
  await page.goto('/index.html');
  const code = await page.evaluate(async () => {
    const { encodeList } = await import('/js/openings-list.js');
    const door = { system: 'bifold', width_mm: 4000, height_mm: 2300, qty: 1, config: '4+1', glazing: 'd', swing: 'in', note: 'Patio' };
    return encodeList([{}, { swing: 'out' }, { glazing: 'tl' }, { qty: 2 }, { material: 'alu' }, { note: 'Dining room' }, {}]
      .map((variant, i) => ({ ...door, ref: 'D0' + (i + 1), ...variant })));
  });
  const url = '/pl/contact.html?list=' + code;
  await page.goto(url);
  await expect(page.locator('#list-share-info')).toContainText('notatkami');
  await expect(page.locator('[data-op]')).toHaveCount(7);
  const items = await page.evaluate(() => JSON.parse(localStorage.getItem('bp-openings-list')));
  expect(items.map(o => o.swing)).toEqual(['in', 'out', 'in', 'in', 'in', 'in', 'in']);
  await page.goto(url);
  await expect(page.locator('.list-drawer')).toBeHidden();
  await expect(page.locator('[data-op]')).toHaveCount(7);
});

test('corrections clear form errors and conflicting product choices stay cleared after reload', async ({ page }) => {
  await page.goto('/contact.html?role=homeowner&system=windows');
  await next(page);
  await expect(page.locator('#f-email')).toHaveAttribute('aria-invalid', 'true');
  await page.fill('#f-email', 'visitor@example.test');
  await expect(page.locator('#f-email')).not.toHaveAttribute('aria-invalid', 'true');
  await page.fill('#f-name', 'Test Visitor');
  await next(page);
  await expect(page.locator('#step-2 h2')).toBeFocused();
  const windows = page.locator('input[name=systems][value=windows]');
  const unsure = page.locator('input[name=systems][value=unsure]');
  await expect(windows).toBeChecked();
  await unsure.check();
  await expect(windows).not.toBeChecked();
  await page.reload();
  await next(page);
  await expect(unsure).toBeChecked();
  await windows.check();
  await expect(unsure).not.toBeChecked();
});

test('the enquiry page only confirms a receipt from the current session', async ({ page }) => {
  await page.goto('/pl/thank-you.html');
  await expect(page.locator('h1')).toHaveText('Twoje zapytanie');
  await expect(page.locator('[data-no-receipt] a')).toHaveAttribute('href', 'contact.html');
  await page.evaluate(() => sessionStorage.setItem('bp-enquiry', JSON.stringify({ ref: 'BP-TEST' })));
  await page.goto('/pl/thank-you.html?ref=BP-OTHER');
  await expect(page.locator('[data-ref-value]')).toHaveText('BP-OTHER');
  await expect(page.locator('[data-receipt-lead]')).toBeHidden();
  await page.goto('/pl/thank-you.html?ref=BP-TEST');
  await expect(page.locator('h1')).toContainText('Otrzymaliśmy');
  await expect(page.locator('[data-receipt-lead]')).toBeVisible();
});

test('mixed materials and the installation details reach the enquiry', async ({ page }) => {
  let payload;
  await page.route('**/functions/v1/contact-submit', (route) => {
    payload = route.request().postData();
    return route.fulfill({ json: { ok: true, ref: 'BP-DETAILS' } });
  });
  await page.goto('/contact.html?role=homeowner');
  await fillDetails(page);
  await page.fill('#f-loc', 'E11');
  await page.check('[name=systems][value=roof-windows]');
  await page.check('[name=material][value=alu]');
  await page.check('[name=material][value=pvc]');
  await page.selectOption('#f-service', 'installation');
  await page.selectOption('#f-removal', 'yes');
  await page.fill('#f-finish', 'RAL 7016');
  await page.fill('#f-ventilation', 'Acoustic');
  await page.fill('#f-thermal', '1.4');
  await next(page);
  await page.check('[name=consent]');
  await page.locator('#step-3 button[type=submit]').click();
  await expect(page).toHaveURL(/ref=BP-DETAILS/);
  expect(payload).toContain('name="material"\r\n\r\nalu');
  expect(payload).toContain('name="material"\r\n\r\npvc');
  expect(payload).toContain('roof-windows');
  expect(payload).toContain('Supply and installation');
  expect(payload).toContain('Removal: Yes');
  expect(payload).toContain('RAL 7016');
  expect(payload).toContain('Acoustic');
  expect(payload).toContain('1.4');
});
