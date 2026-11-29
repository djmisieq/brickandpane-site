// File viewer (js/portal/viewer.js): a document opens in place, with switching between the files of the list.
// Demo mode: the documents show the sample files in assets/demo (tests/fixtures/make-viewer-samples.cjs).
import fs from 'fs';
import { test, expect } from './fixtures.js';

test.beforeEach(async ({ page }) => {
  await page.goto('/login.html');
  await page.evaluate(() => { localStorage.clear(); sessionStorage.clear(); });
});

const errorsOf = (page) => {
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && /Content Security Policy|Refused/i.test(m.text())) errors.push(m.text()); });
  return errors;
};

async function clientDocuments(page) {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await page.locator('.pcard', { hasText: 'Hartley Road' }).click();
  await page.locator('[data-tab="documents"]').click();
  await expect(page.locator('.doc-list .doc')).toHaveCount(3);
}

test('a PDF opens from the documents list, an arrow switches to the Word file, Esc closes', async ({ page }) => {
  const errors = errorsOf(page);
  await clientDocuments(page);
  const opener = page.locator('.doc-list [data-preview].btn').first();
  await opener.click();

  const v = page.locator('dialog.fv');
  await expect(v).toBeVisible();
  await expect(v.locator('.fv-name')).toHaveText('Quotation Q1 — Hartley Road');
  await expect(v.locator('.fv-count')).toHaveText('1 / 3');
  // pdf.js draws the first page onto a canvas; the sample has three pages.
  await expect(v.locator('.fv-pdf-page')).toHaveCount(3);
  await expect(v.locator('.fv-pdf-page canvas').first()).toBeVisible();
  const painted = await v.locator('.fv-pdf-page canvas').first().evaluate((c) => {
    const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let dark = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) dark += 1;
    return dark;
  });
  expect(painted).toBeGreaterThan(200); // text and lines, not a blank sheet
  await expect(v.locator('.fv-page')).toHaveText('Page 1 / 3');

  // → goes to the Word file, drawn as pages in its own shadow root.
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('.fv-name')).toHaveText('Hartley Rd — specification notes.docx');
  await expect(v.locator('.fv-count')).toHaveText('2 / 3');
  await expect(v.locator('.fv-docx')).toBeVisible();
  await expect(v.locator('.fv-docx section.docx')).toContainText('Sample specification (demo)');
  await expect(v.locator('.fv-docx table')).toContainText('Lift and slide door');
  await expect(v.locator('.fv-chip.is-on')).toContainText('specification notes');

  // ← back, then a chip picks the third file.
  await page.keyboard.press('ArrowLeft');
  await expect(v.locator('.fv-count')).toHaveText('1 / 3');
  await v.locator('.fv-chip', { hasText: 'GA plans' }).click();
  await expect(v.locator('.fv-count')).toHaveText('3 / 3');
  await expect(v.locator('.fv-pdf-page canvas').first()).toBeVisible();

  // Zoom (desktop and tablet show the buttons).
  if ((page.viewportSize()?.width || 0) > 640) {
    const w0 = await v.locator('.fv-pdf-page').first().evaluate((n) => n.offsetWidth);
    await v.locator('[data-fv="in"]').click();
    await expect(v.locator('.fv-pct')).toContainText('125%');
    expect(await v.locator('.fv-pdf-page').first().evaluate((n) => n.offsetWidth)).toBeGreaterThan(w0);
  }

  await page.keyboard.press('Escape');
  await expect(v).toHaveCount(0);
  await expect(page.locator('.doc-list [data-preview]').first()).toBeVisible();
  // The focus is back on the button that opened the viewer.
  await expect(opener).toBeFocused();
  expect(errors).toEqual([]);
});

test('staff CRM: the project documents open in the viewer, Download hands over the file', async ({ page }) => {
  await page.goto('/admin.html');
  await page.locator('[data-demo-login="staff"]').click();
  await page.goto('/admin.html#/board');
  await page.locator('.kcard', { hasText: 'Hartley Road' }).first().click();
  await page.locator('[data-tab="documents"]').first().click();
  await page.locator('.doc-list .doc-open', { hasText: 'specification notes' }).click();
  const v = page.locator('dialog.fv');
  await expect(v.locator('.fv-docx section.docx')).toContainText('Sample specification (demo)');
  const [dl] = await Promise.all([page.waitForEvent('download'), v.locator('[data-fv="download"]').click()]);
  expect(dl.suggestedFilename()).toBe('Hartley Rd — specification notes.docx');
  await v.locator('[data-fv="close"]').click();
  await expect(v).toHaveCount(0);
});

test('every kind of file: spreadsheet tabs, CSV, text, DWG and a failed load', async ({ page }) => {
  const errors = errorsOf(page);
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  const xlsx = fs.readFileSync(new URL('./fixtures/viewer-schedule.xlsx', import.meta.url)).toString('base64');
  await page.evaluate(async (b64) => {
    const { openViewer } = await import('/js/portal/viewer.js');
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const blob = (parts, type) => async () => new Blob(parts, { type });
    openViewer([
      { name: 'Schedule.xlsx', load: blob([bytes]) },
      { name: 'Openings.csv', load: blob(['Ref,Width\nD01,5600\n"W01, side",1200\n'], 'text/csv') },
      { name: 'Note.txt', load: blob(['<b>not html</b>\nsecond line'], 'text/plain') },
      { name: 'Plan.dwg', load: blob(['AC1027'], 'application/acad') },
      { name: 'Broken.pdf', load: async () => { throw new Error('Signed link expired.'); } },
      { name: 'Corrupt.pdf', load: blob(['not a pdf'], 'application/pdf') },
    ]);
  }, xlsx);
  const v = page.locator('dialog.fv');
  await expect(v.locator('.fv-tab')).toHaveText(['Openings', 'Notes']);
  await expect(v.locator('.fv-table')).toContainText('Lift and slide');
  await v.locator('.fv-tab', { hasText: 'Notes' }).click();
  await expect(v.locator('.fv-table')).toContainText('Second sheet');

  await v.locator('[data-fv="next"]').click();
  await expect(v.locator('.fv-table')).toContainText('W01, side');
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('.fv-text')).toHaveText('<b>not html</b>\nsecond line');
  await expect(v.locator('.fv-text b')).toHaveCount(0);
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('.fv-card')).toContainText('DWG or DXF');
  await expect(v.locator('.fv-card [data-fv="download"]')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('.fv-card[role=alert]')).toContainText('Signed link expired.');
  await expect(v.locator('.fv-card [data-fv="retry"]')).toBeVisible();
  await page.keyboard.press('ArrowRight');
  await expect(v.locator('.fv-card[role=alert]')).toContainText('could not be read');
  await expect(v.locator('.fv-card')).toContainText('Download instead');
  expect(errors).toEqual([]);
});

test('a Word file cannot run script or style the page', async ({ page }) => {
  await page.goto('/portal.html');
  await page.locator('[data-demo-login="client"]').click();
  await expect(page.locator('.pcard').first()).toBeVisible();
  const hostile = await page.evaluate(async () => {
    // A .docx whose text and hyperlink try HTML and javascript: (docx-preview writes text as text; the link is dropped).
    if (!window.JSZip) await new Promise((ok) => { const s = document.createElement('script'); s.src = '/js/vendor/jszip-3.10.2.min.js'; s.onload = ok; document.head.append(s); });
    const z = new window.JSZip();
    const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    z.file('[Content_Types].xml', '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    z.file('_rels/.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    z.file('word/_rels/document.xml.rels', '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId9" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="javascript:window.__pwned=1" TargetMode="External"/></Relationships>');
    z.file('word/document.xml', `<?xml version="1.0"?><w:document ${W}><w:body><w:p><w:r><w:t>&lt;img src=x onerror="window.__pwned=1"&gt;&lt;style&gt;body{display:none}&lt;/style&gt;</w:t></w:r></w:p><w:p><w:hyperlink r:id="rId9"><w:r><w:t>click</w:t></w:r></w:hyperlink></w:p></w:body></w:document>`);
    const blob = await z.generateAsync({ type: 'blob' });
    const { openViewer } = await import('/js/portal/viewer.js');
    openViewer([{ name: 'Hostile.docx', load: async () => blob }]);
    return true;
  });
  expect(hostile).toBe(true);
  const v = page.locator('dialog.fv');
  await expect(v.locator('.fv-docx section.docx')).toContainText('onerror');
  await expect(v.locator('.fv-docx img')).toHaveCount(0);
  await expect(v.locator('.fv-docx a[href^="javascript"]')).toHaveCount(0);
  expect(await page.evaluate(() => window.__pwned)).toBeUndefined();
  await expect(page.locator('body')).toBeVisible();
});

test('phone: a swipe switches the file and the strip shows where you are', async ({ page }, info) => {
  test.skip(info.project.name !== 'mobile', 'touch gestures on the phone project');
  await clientDocuments(page);
  await page.locator('.doc-list .doc-open').first().click();
  const v = page.locator('dialog.fv');
  await expect(v.locator('.fv-pdf-page canvas').first()).toBeVisible();
  // The page is fitted to the phone's width: no sideways scroll at 100%.
  expect(await v.locator('.fv-stage').evaluate((s) => s.scrollWidth - s.clientWidth)).toBeLessThanOrEqual(1);
  const swipe = (x0, x1) => v.locator('.fv-stage').evaluate((s, [a, b]) => {
    const t = (x) => new Touch({ identifier: 1, target: s, clientX: x, clientY: 300 });
    s.dispatchEvent(new TouchEvent('touchstart', { touches: [t(a)], changedTouches: [t(a)], bubbles: true }));
    s.dispatchEvent(new TouchEvent('touchend', { touches: [], changedTouches: [t(b)], bubbles: true }));
  }, [x0, x1]);
  await swipe(320, 60);
  await expect(v.locator('.fv-count')).toHaveText('2 / 3');
  await expect(v.locator('.fv-docx section.docx')).toBeVisible();
  // The Word page is scaled to the phone's width.
  const w = await v.locator('.fv-docx').evaluate((n) => n.getBoundingClientRect().width);
  expect(w).toBeLessThanOrEqual(page.viewportSize().width);
  await swipe(60, 320);
  await expect(v.locator('.fv-count')).toHaveText('1 / 3');
  await v.locator('[data-fv="close"]').click();
  await expect(v).toHaveCount(0);
});

// BP-K-25 (final comprehensive test 29.11.2026): a PDF's text can be selected and found, over the picture of the page.
test('PDF: the page carries its text, to select and find', async ({ page }) => {
  await clientDocuments(page);
  await page.locator('.doc', { hasText: '.pdf' }).first().locator('[data-preview].btn').click();
  const dlg = page.locator('dialog.fv[open], dialog[open].fv, dialog[open]').first();
  await expect(dlg.locator('.fv-pdf-page canvas').first()).toBeVisible();
  await expect(dlg.locator('.fv-text span').first()).toBeAttached();
  const text = await dlg.locator('.fv-text').first().textContent();
  expect(text.trim().length).toBeGreaterThan(5);
});
