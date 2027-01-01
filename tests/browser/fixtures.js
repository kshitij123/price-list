// Playwright fixtures: one real Node server per worker (fixture catalog,
// test PINs, fake-Sarvam preload), catalog/quotes reset before every test.
import { test as base, expect } from '@playwright/test';
import fs from 'node:fs';
import { makeServer, httpApi, TEST_PIN, TEST_DLP_PIN } from '../helpers/fakes.js';
import { buildCatalog } from '../fixtures/catalog.js';

export { expect };
export const PIN = TEST_PIN;
export const DLP_PIN = TEST_DLP_PIN;

export const test = base.extend({
  server: [async ({}, use) => {
    const srv = await makeServer({ fakeSarvamPreload: true });
    await use(srv);
    await srv.stop();
  }, { scope: 'worker' }],

  // Reset mutable server state before each test (fresh catalog + empty quotes).
  resetServer: [async ({ server }, use) => {
    fs.writeFileSync(server.catalogPath, JSON.stringify(buildCatalog(), null, 2));
    fs.writeFileSync(server.quotesPath, JSON.stringify({ quotes: [] }, null, 2));
    // mtime-based cache invalidation is millisecond-granular; nudge into the future.
    const future = new Date(Date.now() + 5000);
    fs.utimesSync(server.catalogPath, future, future);
    const r = await fetch(`${server.baseUrl}/api/catalog`);
    await r.json().catch(() => {});
    await use(server);
  }, { scope: 'test', auto: true }],

  api: async ({ server }, use) => { await use(httpApi(server.baseUrl)); },

  loginApi: async ({ api }, use) => {
    const r = await api.req('POST', '/api/login', { body: { pin: TEST_PIN } });
    await use({ token: r.json.token, headers: { Authorization: `Bearer ${r.json.token}` } });
  },

  // Open the app at a hash route (absolute URL; server fixture owns the port).
  goto: async ({ page, server }, use) => {
    await use(async (route = '/') => {
      await page.goto(`${server.baseUrl}${route.startsWith('/') ? '' : '/'}${route}`);
      return page;
    });
  },
});

export async function pinUnlock(page) {
  await page.locator('#pinInput').fill(PIN);
  await page.getByRole('button', { name: /unlock/i }).click();
}
