import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests/browser',
  workers: 2,
  fullyParallel: false,
  retries: 0,
  timeout: 30000,
  expect: { timeout: 5000 },
  use: { trace: 'retain-on-failure' },
  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
      testIgnore: /mobile\.spec\.js/,
    },
    {
      name: 'iphone',
      use: { ...devices['iPhone 13'] },
      testMatch: /(scan|voice|mobile)\.spec\.js/,
    },
    {
      name: 'iphone-small',
      use: { ...devices['iPhone SE'] },
      testMatch: /mobile\.spec\.js/,
    },
    {
      name: 'android',
      use: { ...devices['Pixel 7'] },
      testMatch: /(scan|voice|mobile)\.spec\.js/,
    },
  ],
});
