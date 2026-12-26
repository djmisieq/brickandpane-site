import { readFileSync, readdirSync } from 'node:fs';
import sharp from 'sharp';
import { test, expect } from './fixtures.js';

test('Public EN and PL pages agree on previews, canonical addresses and sitemap membership', async ({}, info) => {
  test.skip(info.project.name !== 'desktop', 'generated HTML is independent of viewport');
  const root = 'https://brickandpane.co.uk/';
  const sitemap = readFileSync('sitemap.xml','utf8');
  const urls = [...sitemap.matchAll(/<loc>(.*?)<\/loc>/g)].map(m => m[1]);
  const expected = [];
  for (const dir of ['', 'pl/']) {
    for (const file of readdirSync('src/' + dir + 'pages').filter(f => f.endsWith('.html'))) {
      const html = readFileSync(dir + file, 'utf8');
      if (html.includes('content="noindex,nofollow"')) continue;
      const slug = file === 'index.html' ? '' : file;
      const url = root + dir + slug;
      expected.push(url);
      expect(html).toContain(`rel="canonical" href="${url}"`);
      for (const [locale, prefix] of [['pl','pl/'],['en-GB',''],['x-default','']]) {
        expect(html).toContain(`hreflang="${locale}" href="${root}${prefix}${slug}"`);
      }
      const meta = key => html.match(new RegExp(`property="og:${key}" content="([^"]+)"`))[1];
      expect(meta('url')).toBe(url);
      const graph = JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/)[1])['@graph'];
      const image = graph.find(n => n['@type'] === 'WebPage').primaryImageOfPage;
      const hero = html.match(/<figure class="photo photo-hero">.*?<img src="([^"]+)"/);
      if (hero && slug) expect(meta('image')).toBe(new URL(hero[1], url).href);
      expect(image.url).toBe(meta('image'));
      expect(image.caption.length).toBeGreaterThan(0);
      const {width,height} = await sharp(new URL(image.url).pathname.slice(1)).metadata();
      expect([width,height]).toEqual([Number(meta('image:width')),Number(meta('image:height'))]);
      expect([image.width,image.height]).toEqual([width,height]);
      const article = graph.find(n => n['@type'] === 'Article');
      if (article) expect(article.image).toBe(image.url);
    }
  }
  expect(urls.sort()).toEqual(expected.sort());
});

for (const prefix of ['', '/pl']) {
  test(`${prefix || '/en'} a homeowner following a drawing review link keeps the request and product`, async ({page}) => {
    await page.goto(prefix + '/facades.html');
    await page.locator('a[href*="system=rooflights"][href*="topic=review"]').first().click();
    await page.locator('label.choice:has([value="homeowner"])').click();
    await page.fill('#f-name','Example Visitor');
    await page.fill('#f-email','visitor@example.test');
    await page.locator('#step-1 [data-next]').click();
    await expect(page.locator('#f-topic')).toHaveValue('review');
    await expect(page.locator('[name=systems][value=rooflights]')).toBeChecked();
  });
}

test('If the form script fails, both contact pages offer usable phone and email links', async ({page}) => {
  await page.route('**/js/main.js', route => route.abort());
  for (const prefix of ['', '/pl']) {
    await page.goto(prefix + '/contact.html');
    await expect(page.locator('[data-quote-form]')).toBeHidden();
    const fallback = page.locator('[data-contact-fallback]');
    await expect(fallback.locator('a[href="mailto:contact@brickandpane.co.uk"]')).toBeVisible();
    await expect(fallback.locator('a[href="tel:+447575626775"]')).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  }
});
