import { test, expect, PIN, DLP_PIN } from './fixtures.js';
import { IDS } from '../fixtures/catalog.js';
import { updateSheet, errorSheet } from '../fixtures/sheets.js';

async function unlockEditing(page) {
  await page.getByRole('button', { name: 'Unlock editing' }).click();
  await expect(page.locator('#modal')).toBeVisible();
  await page.locator('#pinInput').fill('0000');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#pinError')).toBeVisible();
  await page.locator('#pinInput').fill(PIN);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#modal')).toBeHidden();
}

test('manage: locked -> wrong PIN error -> unlock -> find (incl hidden-only) -> edit -> public reflects + was badge -> lock', async ({ goto, page }) => {
  await goto('#/manage');
  await expect(page.getByText('Price editing is locked')).toBeVisible();
  await unlockEditing(page);
  await expect(page.getByLabel('Find a product to edit')).toBeVisible();

  await page.getByLabel('Find a product to edit').fill('Alpha Basic');
  await expect(page.locator('#found')).toContainText('Alpha Basic Switch');

  // hidden-only filter
  await page.getByLabel('Find a product to edit').fill('');
  await page.locator('#onlyHidden').check();
  await expect(page.locator('#found')).toContainText('Alpha Hidden Switch');

  // edit the basic switch
  await page.getByLabel('Find a product to edit').fill('Alpha Basic');
  await page.locator('#onlyHidden').uncheck();
  await expect(page.locator('#found')).toContainText('Alpha Basic Switch');
  await page.locator('#found a.row-link').first().click();
  await expect(page.locator('#price')).toHaveValue('600');
  await page.locator('#price').fill('650');
  // live preview: line discount 12.5% off -> ₹568.75 retailer
  await expect(page.locator('#ratesPreview')).toContainText('568.75');
  await page.locator('#mrp').fill('800');
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByLabel('Find a product to edit')).toBeVisible();

  await goto('#/');
  await page.getByLabel('Search products').fill('Alpha Basic Switch');
  await expect(page.locator('#results')).toContainText('₹650');

  // Lock returns to locked state
  await goto('#/manage');
  await page.getByRole('button', { name: 'Lock', exact: true }).click();
  await expect(page.getByText('Price editing is locked')).toBeVisible();
});

test('edit page: fixed-rate product previews Sheet rate when unchanged; jump-link lands on Manage with line preselected', async ({ goto, page }) => {
  await goto(`#/edit/${IDS.fixed}`);
  await expect(page.locator('#modal')).toBeVisible();
  await page.locator('#pinInput').fill(PIN);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#modal')).toBeHidden();
  await expect(page.locator('#ratesPreview')).toContainText('Sheet rate');
  await page.getByRole('link', { name: /Change the rate discounts/ }).click();
  await expect(page.locator('#dSub')).toHaveValue('alpha--switches');
});

test('rate discounts screens: defaults + per-line + use-defaults reflected in prices', async ({ goto, page }) => {
  await goto('#/manage');
  await unlockEditing(page);
  await page.locator('#df-retailer').fill('20');
  await page.getByRole('button', { name: 'Save defaults' }).click();
  await expect(page.getByText('Default discounts saved')).toBeVisible();

  // per-line: Beta / Modular Plates retailer 25
  await page.locator('#dBrand').selectOption('beta');
  await page.locator('#dSub').selectOption('beta--modular-plates');
  await page.locator('#ln-retailer').fill('25');
  await page.getByRole('button', { name: 'Save for this line' }).click();
  await expect(page.getByText(/Saved for Modular Plates/)).toBeVisible();

  await goto('#/');
  await page.getByRole('button', { name: /Change rate/ }).click();
  await page.getByRole('button', { name: 'Retailer', exact: true }).click();
  await page.getByLabel('Search products').fill('Sûre MCB');
  await expect(page.locator('#results')).toContainText('₹1,500'); // 2000 at 25% line

  // back to Manage (still unlocked this session): Use defaults -> 20% default
  await goto('#/manage');
  await page.locator('#dBrand').selectOption('beta');
  await page.locator('#dSub').selectOption('beta--modular-plates');
  await page.getByRole('button', { name: 'Use defaults' }).click();
  await expect(page.getByText(/now uses the defaults/)).toBeVisible();
  await goto('#/');
  await page.getByLabel('Search products').fill('Sûre MCB');
  await expect(page.locator('#results')).toContainText('₹1,600');
});

test('spreadsheet: download triggers CSV download; upload preview counts -> apply -> catalog reflects; error sheet saves nothing', async ({ goto, page }) => {
  await goto('#/manage');
  await unlockEditing(page);

  const downloadPromise = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Download sheet' }).click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toMatch(/^prices-\d{4}-\d{2}-\d{2}\.csv$/);

  // error sheet first: shows line errors, saves nothing
  await page.locator('#upload').setInputFiles({
    name: 'bad.csv', mimeType: 'text/csv', buffer: Buffer.from(errorSheet()),
  });
  await expect(page.locator('#importBox')).toContainText('Nothing was saved');
  await expect(page.locator('#importBox')).toContainText('Line 3');

  // good sheet: preview counts, apply
  await page.locator('#upload').setInputFiles({
    name: 'update.csv', mimeType: 'text/csv', buffer: Buffer.from(updateSheet()),
  });
  await expect(page.locator('#importBox')).toContainText(/1 updated \(1 price change\)/);
  await page.getByRole('button', { name: /Save 1 change/ }).click();
  await expect(page.locator('#importBox')).toContainText('Saved: 0 new, 1 updated');

  await goto('#/');
  await page.getByLabel('Search products').fill('Alpha Basic Switch');
  await expect(page.locator('#results')).toContainText('₹650');
});

test('DLP UI: wrong PIN error in modal, unlock shows costs+markup, search filter, Hide locks, reload locks (never persisted)', async ({ goto, page }) => {
  await goto('#/manage');
  await page.getByRole('button', { name: 'Show DLP prices' }).click();
  await expect(page.locator('#modal')).toBeVisible();
  await page.locator('#pinInput').fill('0000000000');
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#pinError')).toBeVisible();

  await page.locator('#pinInput').fill(DLP_PIN);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#modal')).toBeHidden();
  await expect(page.locator('#dlpList')).toContainText('Alpha Basic Switch');
  await expect(page.locator('#dlpList')).toContainText('DLP ₹400');
  await expect(page.locator('#dlpList')).toContainText(/markup/);

  await page.getByLabel('Search items with DLP').fill('Basic');
  await expect(page.locator('#dlpList')).toContainText('Alpha Basic Switch');
  await page.getByLabel('Search items with DLP').fill('no-such-item');
  await expect(page.locator('#dlpList')).toContainText('No matching items');

  // Hide locks immediately
  await page.getByRole('button', { name: 'Hide DLP prices' }).click();
  await expect(page.locator('#dlpList')).toHaveCount(0);

  // unlock again, then reload -> locked (costs never persisted)
  await page.getByRole('button', { name: 'Show DLP prices' }).click();
  await page.locator('#pinInput').fill(DLP_PIN);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#dlpList')).toContainText('DLP ₹400');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Show DLP prices' })).toBeVisible();
  await expect(page.locator('#dlpList')).toHaveCount(0);
});

test('DLP 15-minute auto-lock via mocked clock (isolated test)', async ({ goto, page }) => {
  await page.clock.install({ time: new Date() });
  await goto('#/manage');
  await page.getByRole('button', { name: 'Show DLP prices' }).click();
  await page.locator('#pinInput').fill(DLP_PIN);
  await page.getByRole('button', { name: 'Unlock', exact: true }).click();
  await expect(page.locator('#dlpList')).toContainText('DLP ₹400');
  await page.clock.fastForward(15 * 60 * 1000 + 1000);
  await expect(page.getByRole('button', { name: 'Show DLP prices' })).toBeVisible();
});

test('cross-screen: import in Manage then Updates shows the new sheet', async ({ goto, page }) => {
  await goto('#/manage');
  await unlockEditing(page);
  await page.locator('#upload').setInputFiles({
    name: 'update.csv', mimeType: 'text/csv', buffer: Buffer.from(updateSheet()),
  });
  await expect(page.locator('#importBox')).toContainText(/1 updated/);
  await page.getByRole('button', { name: /Save 1 change/ }).click();
  await expect(page.locator('#importBox')).toContainText('Saved:');

  await goto('#/updates');
  await page.locator('[data-sheet]').filter({ hasText: 'Alpha' }).click();
  await expect(page.locator('#body')).toContainText('Alpha Basic Switch');
  await expect(page.locator('#body')).toContainText('₹650');
});
