// Run: npm test  (builds the site, serves it locally and runs all specs on desktop, tablet and mobile)
import { defineConfig, devices } from '@playwright/test';

// Two working copies can test at the same time, each on its own port: PW_PORT=4181 npx playwright test
const PORT = process.env.PW_PORT || 4173;

export default defineConfig({
  testDir: './tests',
  testIgnore: ['db/**'],
  fullyParallel: true,
  reporter: [['list']],
  use: { baseURL: `http://127.0.0.1:${PORT}`, trace: 'retain-on-failure' },
  webServer: { command: `node tests/serve.mjs ${PORT}`, url: `http://127.0.0.1:${PORT}/index.html`, reuseExistingServer: true },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'tablet', use: { ...devices['Desktop Chrome'], viewport: { width: 900, height: 1100 }, hasTouch: true } },
    { name: 'mobile', use: { ...devices['Pixel 5'] } },
  ],
});
