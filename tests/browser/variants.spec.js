// Server-variant journeys that need their own spawned server (many brands,
// editing off). These specs run with fullyParallel:false and start/stop their
// own servers in beforeAll/afterAll.
import { test, expect, PIN } from './fixtures.js';
import { makeServer } from '../helpers/fakes.js';

test.describe('many-brands home', () => {
  let srv;
  test.beforeAll(async () => { srv = await makeServer({ catalogOpts: { manyBrands: 15 } }); });
  test.afterAll(async () => { await srv.stop(); });

  test('brand tiles expand/collapse only when >12 brands', async ({ page }) => {
    await page.goto(`${srv.baseUrl}/#/`);
    await expect(page.locator('#brand-tiles .tile:visible')).toHaveCount(12);
    await page.getByRole('button', { name: /View all \d+ brands/ }).click();
    await expect(page.locator('#brand-tiles .tile:visible')).toHaveCount(17);
    await page.getByRole('button', { name: 'Show fewer brands' }).click();
    await expect(page.locator('#brand-tiles .tile:visible')).toHaveCount(12);
  });
});

test.describe('editing off', () => {
  let srv;
  test.beforeAll(async () => { srv = await makeServer({ adminPin: '' }); });
  test.afterAll(async () => { await srv.stop(); });

  test('Manage shows setup explanation + read-only discount table; #/edit redirects to Manage', async ({ page }) => {
    await page.goto(`${srv.baseUrl}/#/manage`);
    await expect(page.getByText('Price editing is off')).toBeVisible();
    await expect(page.locator('.dtable')).toContainText('Alpha');
    await expect(page.getByRole('button', { name: 'Unlock editing' })).toHaveCount(0);

    await page.goto(`${srv.baseUrl}/#/edit/alp-sw-600`);
    await expect(page.getByText('Price editing is off')).toBeVisible();
    await expect(page).toHaveURL(/#\/manage/);
  });
});
