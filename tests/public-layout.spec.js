import { test, expect } from './fixtures.js';

for (const url of ['/index.html', '/pl/index.html']) {
  test(`${url} saved openings fit narrow phones with the menu open or closed`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'phone only');
    await page.addInitScript(() => localStorage.setItem('bp-openings-list', JSON.stringify([
      { ref: 'D01', system: 'lift-slide', width_mm: 11200, height_mm: 2800, qty: 123, note: 'A'.repeat(80) },
    ])));
    await page.goto(url);
    await page.evaluate(() => document.fonts.ready);
    const menu = page.locator('.menu-toggle');
    for (const width of [320, 360, 390]) {
      await page.setViewportSize({ width, height: 640 });
      await expect(menu).toBeInViewport({ ratio: 1 });
      await menu.click();
      await expect(menu).toHaveAttribute('aria-expanded', 'true');
      await expect(menu).toBeInViewport({ ratio: 1 });
      await menu.click();
      await page.locator('.site-header .list-btn').click();
      const drawer = page.locator('.list-drawer');
      await expect(drawer).toBeVisible();
      expect(await drawer.evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
      // Allow for padding, five digits and the browser's number stepper.
      expect((await drawer.locator('[data-k="width_mm"]').boundingBox()).width).toBeGreaterThanOrEqual(90);
      await drawer.locator('[data-list-close]').click();
    }
  });

  test(`${url} last product link stays reachable on a short desktop screen`, async ({ page, viewport }) => {
    test.skip(viewport.width < 1100, 'desktop only');
    await page.setViewportSize({ width: 1200, height: 320 });
    await page.goto(url);
    await page.locator('.sub-toggle').click();
    const last = page.locator('#sub-products a').last();
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
    await page.keyboard.press('Escape');
    await expect(page.locator('.sub-toggle')).toBeFocused();
  });
}

test('sizing controls stay clear of sticky bars in portrait and landscape', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'phone only');
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const prefix of ['', '/pl']) {
    await page.goto(`${prefix}/lift-and-slide-doors.html`);
    await page.evaluate(() => document.fonts.ready);
    for (const [width, height] of [[568, 320], [390, 840]]) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => window.scrollTo(0, 0));
      await page.locator('#t-w').focus();
      for (const selector of ['#t-w', '#t-h', '#t-c', '#t-g', '#t-a', '.tool-note summary']) {
        if (selector !== '#t-w') await page.keyboard.press('Tab');
        const field = page.locator(selector);
        await expect(field).toBeFocused();
        const visible = await field.evaluate(el => {
          const r = el.getBoundingClientRect();
          return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
        });
        expect(visible, `${prefix} ${selector} at ${width}×${height}`).toBe(true);
      }
    }
  }
});

test('guide contents stay reachable on short screens', async ({ page, viewport }) => {
  test.skip(viewport.width < 1100, 'desktop only');
  await page.setViewportSize({ width: 1100, height: 320 });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const prefix of ['', '/pl']) {
    await page.goto(`${prefix}/guide-large-sliding-doors-london.html`);
    await page.evaluate(() => document.fonts.ready);
    const last = page.locator('.toc a').last();
    await last.focus();
    await expect(last).toBeInViewport({ ratio: 1 });
  }
});

test('quote choices show native selected states in high contrast', async ({ page }) => {
  await page.emulateMedia({ forcedColors: 'active' });
  await page.goto('/contact.html');
  const role = page.locator('input[name="role"]').first();
  await role.check();
  await role.blur();
  await expect(role).toBeChecked();
  await expect(role).toHaveCSS('opacity', '1');
});
