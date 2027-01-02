import { test, expect } from './fixtures.js';

// Sarvam credits ticker: slim strip pinned at the top on EVERY page (outside
// #view, so route changes don't remove it). Server-side estimate maths is
// covered in tests/api/credits.test.js; here we intercept /api/credits and
// assert exactly what the shopkeeper sees.
const fulfill = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

test('ticker shows estimated balance and stays visible across page navigation', async ({ goto, page }) => {
  await page.route('**/api/credits', (route) => fulfill(route, {
    enabled: true, configured: true, baselineRupees: 500, usedRupees: 12.5, estimatedRupees: 487.5,
    low: false, exhausted: false, totals: {}, updatedAt: null,
  }));
  await goto('#/');
  const ticker = page.locator('#creditsTicker');
  await expect(ticker).toBeVisible();
  await expect(ticker).toContainText('Sarvam AI credits remaining ≈ ₹487.5');
  // Very slim strip: 14px tall (30% slimmer than the previous 20px).
  const box = await ticker.boundingBox();
  expect(box.height).toBeLessThanOrEqual(15);
  expect(box.height).toBeGreaterThanOrEqual(13);
  await expect(ticker).not.toHaveClass(/is-low/);
  // Static (no blink — strobing hurt eyes): bright-red glowing dot only,
  // no animation on dot or strip; strip stays a steady deep red.
  const dot = ticker.locator('.credits-alert-dot');
  await expect(dot).toBeVisible();
  await expect(dot).toContainText('●');
  const still = await dot.evaluate((el) => {
    const s = getComputedStyle(el);
    const strip = getComputedStyle(el.closest('.credits-ticker'));
    return { color: s.color, dotAnim: s.animationName, stripAnim: strip.animationName, stripBg: strip.backgroundColor, opacity: s.opacity };
  });
  expect(still.color).toBe('rgb(255, 59, 48)');
  expect(still.dotAnim).toBe('none');
  expect(still.stripAnim).toBe('none');
  expect(still.stripBg).toBe('rgb(157, 13, 41)');
  expect(still.opacity).toBe('1');

  // Navigate to another page — ticker (outside #view) is still there.
  await page.getByRole('link', { name: /Quotes/ }).first().click();
  await expect(page.getByRole('heading', { name: 'Quotes' })).toBeVisible();
  await expect(ticker).toBeVisible();
  await expect(ticker).toContainText('₹487.5');
});

test('low balance: amber ticker warns "kam ho raha hai"', async ({ goto, page }) => {
  await page.route('**/api/credits', (route) => fulfill(route, {
    enabled: true, configured: true, baselineRupees: 500, usedRupees: 460, estimatedRupees: 40,
    low: true, exhausted: false, totals: {}, updatedAt: null,
  }));
  await goto('#/');
  const ticker = page.locator('#creditsTicker');
  await expect(ticker).toBeVisible();
  await expect(ticker).toHaveClass(/is-low/);
  await expect(ticker).toContainText('₹40');
  await expect(ticker).toContainText('kam!');
});

test('exhausted estimate: red ticker says credits exhausted', async ({ goto, page }) => {
  await page.route('**/api/credits', (route) => fulfill(route, {
    enabled: true, configured: true, baselineRupees: 500, usedRupees: 500, estimatedRupees: 0,
    low: true, exhausted: true, totals: {}, updatedAt: null,
  }));
  await goto('#/');
  const ticker = page.locator('#creditsTicker');
  await expect(ticker).toHaveClass(/is-exhausted/);
  await expect(ticker).toContainText('Sarvam AI credits exhausted');
});

test('no baseline yet but Sarvam enabled: ticker visible showing tracked spend ₹0', async ({ goto, page }) => {
  await page.route('**/api/credits', (route) => fulfill(route, {
    enabled: true, configured: false, baselineRupees: null, usedRupees: 0, estimatedRupees: null,
    low: false, exhausted: false, totals: {}, updatedAt: null,
  }));
  await goto('#/');
  const ticker = page.locator('#creditsTicker');
  await expect(ticker).toBeVisible();
  await expect(ticker).toContainText('Sarvam AI credits used ≈ ₹0');
});

test('Sarvam not enabled on server: ticker hidden', async ({ goto, page }) => {
  await page.route('**/api/credits', (route) => fulfill(route, {
    enabled: false, configured: false, baselineRupees: null, usedRupees: 0, estimatedRupees: null,
    low: false, exhausted: false, totals: {}, updatedAt: null,
  }));
  await goto('#/');
  await expect(page.locator('#creditsTicker')).toBeHidden();
});
