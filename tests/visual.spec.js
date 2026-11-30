// Visual baselines for the key pages on desktop, tablet and phone. Tagged @visual: baselines are per OS (*-win32.png
// here, *-linux.png from CI, job "visual"). Refresh after an intended design change: npx playwright test --grep @visual
// --update-snapshots locally, and the Linux ones from the visual-baselines artifact of the CI run.
import { test, expect } from './fixtures.js';

const PAGES = ['index', 'products', 'lift-and-slide-doors', 'windows', 'contact', 'pl/bifold-doors'];

for (const name of PAGES) {
  test(`${name} looks as approved @visual`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto(`/${name}.html`);
    await page.evaluate(() => document.fonts.ready);
    // Every picture in, lazy ones too, so a shot never catches one half-loaded (the baselines flickered by 2–7%).
    await page.evaluate(async () => { const imgs = [...document.images]; imgs.forEach((i) => { i.loading = 'eager'; i.decoding = 'sync'; }); await Promise.all(imgs.map((i) => (i.complete && i.naturalWidth ? null : new Promise((r) => { i.addEventListener('load', r, { once: true }); i.addEventListener('error', r, { once: true }); setTimeout(r, 5000); })))); await Promise.all(imgs.map((i) => i.decode?.().catch(() => {}))); });
    // The fixed bar would be painted once per screen in a full-page shot; the year changes every January.
    await page.addStyleTag({ content: '.action-bar{display:none!important}' });
    await page.evaluate(() => document.querySelectorAll('[data-year]').forEach((el) => { el.textContent = '2026'; }));
    await expect(page).toHaveScreenshot(`${name.replace('/', '-')}.png`, { fullPage: true, scale: 'css', maxDiffPixelRatio: 0.01, animations: 'disabled' });
  });
}
