import { test, expect } from './fixtures.js';
import { makeServer } from '../helpers/fakes.js';
import { IDS } from '../fixtures/catalog.js';

// 1x1 JPEG (decodable by Chromium's createImageBitmap)
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEASABIAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFAABAAAAAAAAAAAAAAAAAAAACf/EABQQAQAAAAAAAAAAAAAAAAAAAAD/xAAUAQEAAAAAAAAAAAAAAAAAAAAA/8QAFBEBAAAAAAAAAAAAAAAAAAAAAP/aAAwDAQACEQMRAD8AvwH/2Q==',
  'base64');

let lineSeq = 0;
const line = (over = {}) => ({
  id: `line-${++lineSeq}-${Math.random().toString(16).slice(2, 8)}`,
  text: '', size: null, qty: null, qtyRaw: '', confidence: null, warnings: [],
  pageIndex: 0, productId: null, freeText: null, freePrice: null, qtyAvailable: null, reviewed: false,
  ...over,
});

async function seedParchi(page, goto, purchase) {
  await goto('#/');
  await page.evaluate((p) => {
    const list = JSON.parse(localStorage.getItem('pl.purchases.v1') || '[]');
    list.unshift(p);
    localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
  }, purchase);
  await goto(`#/scan/${purchase.id}`);
}


async function openSheet(page, card) {
  await card.locator('[data-choose-item]').click();
  return page.locator('dialog.cascade-sheet');
}
async function sheetPickBrand(dialog, brand) { await dialog.locator(`[data-hier-option="${brand}"]`).click(); }

const basePurchase = (over = {}) => ({
  id: `parchi-${Math.random().toString(16).slice(2, 12)}`,
  customer: 'Seeded Customer', tier: 'customer', stage: 'review', pages: [],
  lines: [line({ text: 'Holder', qty: 18 })],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
  ...over,
});

test('regression: capture offers BOTH take-photo (camera) and upload-from-device on any device', async ({ goto, page }) => {
  await goto('#/scan');
  await page.getByRole('button', { name: /New customer list/ }).click();
  await expect(page.getByRole('button', { name: /Take photo/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Choose from gallery/ })).toBeVisible();
  // Camera input forces the camera app; upload input must NOT carry capture
  // (that was the old single input — mobile skipped the gallery/file choice).
  await expect(page.locator('#photosCamera')).toHaveAttribute('capture', 'environment');
  expect(await page.locator('#photosCamera').evaluate(e => e.multiple)).toBe(false);
  expect(await page.locator('#photos').evaluate(e => e.hasAttribute('capture'))).toBe(false);
  expect(await page.locator('#photos').evaluate(e => e.multiple)).toBe(true);
  // The camera path feeds the same page list as upload.
  await page.locator('#photosCamera').setInputFiles([{ name: 'shot.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
  await expect(page.locator('#thumbs img')).toHaveCount(1);
  await expect(page.getByText('1 page(s) ready.')).toBeVisible();
});

test('capture: attach photos (4th ignored), remove page, draft persists across reload, manual type-it-myself', async ({ goto, page }) => {
  await goto('#/scan');
  await page.getByRole('button', { name: /New customer list/ }).click();
  await expect(page.locator('#snap')).toBeVisible();

  await page.locator('#photos').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: JPEG },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: JPEG },
    { name: 'c.jpg', mimeType: 'image/jpeg', buffer: JPEG },
    { name: 'd.jpg', mimeType: 'image/jpeg', buffer: JPEG },
  ]);
  await expect(page.locator('#thumbs img')).toHaveCount(3);

  await page.getByRole('button', { name: 'Remove page 2' }).click();
  await expect(page.locator('#thumbs img')).toHaveCount(2);

  await page.reload();
  await expect(page.locator('#thumbs img')).toHaveCount(2);
  await expect(page.getByText('2 page(s) ready.')).toBeVisible();

  await page.getByRole('button', { name: 'Type it myself instead' }).click();
  await expect(page.locator('.review-line')).toHaveCount(1);
});

test('photo path end-to-end (fake Sarvam): read -> review with customer auto-filled', async ({ goto, page }) => {
  await goto('#/scan');
  await page.getByRole('button', { name: /New customer list/ }).click();
  await page.locator('#photos').setInputFiles([{ name: 'parchi.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
  await expect(page.locator('#thumbs img')).toHaveCount(1);
  await page.getByRole('button', { name: /Read customer list/ }).click();
  await expect(page.locator('#revCustomer')).toHaveValue('Mukesh Kumar', { timeout: 15000 });
  await expect(page.locator('.review-line')).toHaveCount(3);
  await expect(page.locator('.review-line textarea[data-f="text"]').nth(2)).toHaveValue(/Holder/);
  await expect(page.locator('.review-line input[data-f="qty"]').nth(2)).toHaveValue('18');
});

test('check step: edit text/qty marks checked + size sync, add/delete lines, warnings + counts, photo viewer', async ({ goto, page }) => {
  const purchase = basePurchase({
    pages: ['data:image/jpeg;base64,' + JPEG.toString('base64')],
    lines: [
      line({ text: 'Holder', qty: null, warnings: [] }),
      line({ text: '6A switch', qty: 5, reviewed: true }),
    ],
  });
  await seedParchi(page, goto, purchase);
  await expect(page.getByText(/1 to check/)).toBeVisible();

  // qty missing warning visible; fill qty -> checked count updates
  await expect(page.getByText(/How many\? Enter qty/)).toBeVisible();
  await page.locator('[data-line] input[data-f="qty"]').first().fill('18');
  await expect(page.getByText(/0 to check/)).toBeVisible();

  // editing text syncs size (6A line): change first line text to '12 module plate'
  await page.locator('[data-line] textarea[data-f="text"]').first().fill('12 module plate');
  await page.getByRole('button', { name: 'Choose item' }).click();
  await expect(page.locator('.map-title').first()).toContainText('12 module');

  // back to check: add + delete a line
  await page.locator('#backReview').click();
  await page.getByRole('button', { name: '+ Add line' }).click();
  await expect(page.locator('.review-line')).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove line 3' }).click();
  await expect(page.locator('.review-line')).toHaveCount(2);

  // photo viewer opens/closes
  await page.getByRole('button', { name: 'View photo' }).first().click();
  await expect(page.getByRole('dialog', { name: /Customer list photo/ })).toBeVisible();
  await page.getByRole('dialog', { name: /Customer list photo/ }).getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog', { name: /Customer list photo/ })).toBeHidden();
});

test('models: sheet ranking, search keeps focus, pick prices, tier reprices, Change reopens sheet', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 2 }), line({ text: '12 Module Light', size: '12 module', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card1 = page.locator('.map-card').first();
  await expect(card1.locator('[data-pick]')).toHaveCount(0);
  await expect(card1.locator('[data-choose-item]')).toBeVisible();
  await expect(card1.locator('[data-sugg-one]')).toHaveCount(0);
  const dialog = await openSheet(page, card1);
  await sheetPickBrand(dialog, 'Alpha');
  await expect(dialog.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(dialog.locator('[data-pick]').first()).toContainText('Nishad 6 amp switch');
  const searchBox = dialog.locator('[data-sheet-q]');
  await searchBox.fill('16');
  await expect.poll(async () => dialog.locator('[data-sheet-q]').evaluate(e => document.activeElement === e)).toBe(true);
  await expect(dialog.locator('[data-pick]').first()).toContainText('Nishad 16 Amp DP Changeover Switch');
  await searchBox.fill('');
  await dialog.locator('[data-pick]').first().click();
  await expect(page.locator('.map-card').first()).toContainText('Nishad 6 amp switch');
  await expect(page.locator('.map-card').first()).toContainText('₹180 each');
  await expect(page.locator('[data-undo-pick]')).toBeVisible();
  await page.locator('[data-pur-tier]').selectOption('retailer');
  await expect(page.locator('.map-card').first()).toContainText('157.50');
  await page.locator('.map-card').first().getByRole('button', { name: 'Change' }).click();
  const d2 = page.locator('dialog.cascade-sheet');
  await expect(d2).toBeVisible();
  await expect(d2.locator('[data-clear-level="brand"]')).toHaveCount(0);
  await d2.locator('[data-picker-close]').click();
});

test('no-brand line: sheet search opens products', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'Holder', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await expect(card.locator('[data-choose-item]')).toBeVisible();
  await expect(card.locator('[data-sugg-one]')).toHaveCount(0);
  const dialog = await openSheet(page, card);
  await expect(dialog.locator('[data-pick]')).toHaveCount(0);
  expect(await dialog.locator('[data-hier-option]').count()).toBeGreaterThan(0);
  await dialog.locator('[data-sheet-q]').fill('module');
  await expect(dialog.locator('[data-pick]').first()).toBeVisible();
});

test('models: cascade sheet Brand -> Category -> Family -> Type narrows; chip clears below', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'switch', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  const dialog = await openSheet(page, card);
  await expect(dialog.locator('[data-pick]')).toHaveCount(0);
  await sheetPickBrand(dialog, 'Alpha');
  await expect(dialog.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(dialog.locator('[data-pick]').first()).toBeVisible();
  await dialog.locator('[data-hier-option="Switches"]').click();
  await dialog.locator('[data-hier-option="Rocker Range"]').click();
  await dialog.locator('[data-hier-option="One Way"]').click();
  await expect(dialog.locator('[data-pick="alp-sw-600"]')).toBeVisible();
  await expect(dialog.locator('[data-pick="bet-led-xss"]')).toHaveCount(0);
  await dialog.locator('[data-clear-level="l1"]').click();
  await expect(dialog.locator('[data-clear-level="l1"]')).toHaveCount(0);
  await expect(dialog.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await dialog.locator('[data-pick="alp-sw-600"]').click();
  await expect(page.locator('dialog.cascade-sheet')).toBeHidden();
  await expect(card).toContainText('Alpha Basic Switch');
  await card.getByRole('button', { name: 'Change' }).click();
  const d2 = page.locator('dialog.cascade-sheet');
  await expect(d2.locator('[data-clear-level="brand"]')).toHaveCount(0);
  await d2.locator('[data-picker-close]').click();
});

test('models: single-option level is auto-picked in sheet', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'wire', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  const dialog = await openSheet(page, card);
  await sheetPickBrand(dialog, 'Alpha');
  await dialog.locator('[data-hier-option="Heat Shield Wire"]').click();
  await expect(dialog.locator('[data-clear-level="l1"]')).toContainText('Switchgear');
  await dialog.locator('[data-picker-close]').click();
});

test('models: stale hierarchy picks pruned in sheet (brand kept)', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'switch', qty: 1, hierarchy: { brand: 'Alpha', l0: 'Removed Category' } })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  const dialog = await openSheet(page, card);
  await expect(dialog.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(dialog).not.toContainText('Removed Category');
  await expect(dialog.locator('[data-pick]').first()).toBeVisible();
  await dialog.locator('[data-picker-close]').click();
});

test('alias learning: re-picking same handwriting suggests same model in new parchi without sheet', async ({ goto, page }) => {
  const p1 = basePurchase({ stage: 'map', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 1 })] });
  await seedParchi(page, goto, p1);
  const d1 = await openSheet(page, page.locator('.map-card').first());
  await sheetPickBrand(d1, 'Alpha');
  await d1.locator('[data-pick]').first().click();
  await expect(page.locator('.map-card')).toContainText('Nishad 6 amp switch');
  const p2 = basePurchase({ stage: 'map', customer: 'Second', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 3 })] });
  await seedParchi(page, goto, p2);
  const card2 = page.locator('.map-card').first();
  await expect(card2.locator('[data-sugg-one]')).toBeVisible();
  await expect(card2.locator('[data-sugg-one]')).toContainText('Nishad 6 amp switch');
  await card2.locator('[data-accept]').click();
  await expect(card2).toContainText('Nishad 6 amp switch');
});

test('free-text line with free price works through map -> final total', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'Mystery part', qty: 2 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await card.locator('summary').click();
  await card.locator('[data-f="freeText"]').fill('Handmade bracket');
  await card.locator('[data-f="freePrice"]').fill('99');
  await page.locator('#toGodown').click();
  await page.locator('#markFull').click();
  await page.locator('#toFinal').click();
  await expect(page.locator('.final-total')).toContainText('₹198');
});

test('godown: quantities, steppers, Full/Mark-all-full, short highlighting + counts, photo slip fills quantities', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'godown',
    lines: [
      line({ text: 'Holder', qty: 18, productId: IDS.def }),
      line({ text: '6A switch', qty: 5, productId: IDS.sw6 }),
    ],
  });
  await seedParchi(page, goto, purchase);
  await expect(page.getByText('0 of 2 entered')).toBeVisible();
  // Both camera and upload-from-device are offered for the slip photo too.
  await expect(page.locator('#godownCamera')).toHaveAttribute('capture', 'environment');
  expect(await page.locator('#godownPhoto').evaluate(e => e.hasAttribute('capture'))).toBe(false);
  await page.locator('#godownSlipBtn').click();
  await expect(page.getByRole('button', { name: /Take photo of slip/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Upload slip photo/ })).toBeVisible();
  await page.locator('[data-slip-close]').click();

  const first = page.locator('.godown-line').first();
  // Full fills requested qty (button disappears once a qty is entered)
  await first.getByRole('button', { name: 'Full qty' }).click();
  await expect(first.getByLabel(/Available quantity/)).toHaveValue('18');

  // Short quantity on line 2: highlighting + counts
  const second = page.locator('.godown-line').nth(1);
  await second.getByLabel(/Available quantity/).fill('3');
  await expect(page.getByText(/1 short/)).toBeVisible();
  await expect(second).toHaveClass(/is-short/);

  // stepper increments available
  await second.locator('[data-d="1"]').click();
  await expect(second.getByLabel(/Available quantity/)).toHaveValue('4');
  await expect(page.getByText('2 of 2 entered')).toBeVisible();

  // photo of Rinku's slip fills quantities via fake godown extract (server preload)
  await page.locator('#godownPhoto').setInputFiles([{ name: 'slip.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
  await expect(page.getByText(/Available quantities filled/)).toBeVisible();
  await expect(page.locator('.godown-line').first().locator('[data-f="avail"]')).toHaveValue('2');
});

test('warehouse slip button opens picking-slip dialog (no prices in text path — covered in print suite)', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'godown', lines: [line({ text: 'Holder', qty: 18, productId: IDS.def })] });
  await seedParchi(page, goto, purchase);
  await page.locator('#godownSlipBtn').click();
  await page.locator('#slip').click();
  await expect(page.getByRole('dialog', { name: 'Warehouse slip' })).toBeVisible();
});

test('final: billable vs skipped breakdown with reasons, totals use available qty, Open-in-Quotes, copy text', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'final', customer: 'Final Customer',
    lines: [
      line({ text: 'Alpha Basic Switch', qty: 10, productId: IDS.def, qtyAvailable: 4 }),
      line({ text: 'Zero part', qty: 2, productId: IDS.accent, qtyAvailable: 0 }),
      line({ text: 'No qty part', qty: null, productId: IDS.accent }),
      line({ text: 'Unpicked', qty: 1, qtyAvailable: 1 }),
    ],
  });
  await seedParchi(page, goto, purchase);
  await expect(page.locator('.final-total-top')).toContainText('2 / 4 billed');
  await expect(page.locator('.final-total')).toContainText('₹2,400'); // 4 avail x 600

  await page.locator('.final-skipped summary').click();
  await expect(page.locator('.final-skipped')).toContainText('0 available');
  await expect(page.locator('.final-skipped')).toContainText('no quantity yet');

  let copied = null;
  await page.evaluate(() => { navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.locator('#copyText').click();
  copied = await page.evaluate(() => window.__copied);
  if (!/Final customer list/.test(copied) || !/× ₹600/.test(copied)) throw new Error(`bad final customer list text: ${copied}`);

  // Reaching Final auto-created the saved quote — before any button click.
  const savedQuotes = await page.evaluate(() => JSON.parse(localStorage.getItem('pl.savedQuotes.v1')));
  expect(savedQuotes).toHaveLength(1);
  expect(savedQuotes[0].name).toBe('Final Customer');
  expect(savedQuotes[0].total).toBe(2400);
  expect(savedQuotes[0].lines).toEqual([expect.objectContaining({ productId: IDS.def, qty: 4 })]);

  await page.locator('#openQuotes').click();
  await expect(page.locator('.q-total')).toContainText('₹2,400');
  // Open-in-Quotes reuses that same saved quote (no duplicate on repeat clicks).
  await goto('#/scan/' + purchase.id);
  await page.locator('#openQuotes').click();
  await expect(page.locator('.q-total')).toContainText('₹2,400');
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pl.savedQuotes.v1')))).toHaveLength(1);
});

test('journey: clicking Final customer list on Warehouse puts the purchase in Quotes → Saved (and opens in Current)', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'godown', customer: 'Journey Customer',
    lines: [line({ text: 'Alpha Basic Switch', qty: 10, productId: IDS.def, qtyAvailable: 4 })],
  });
  await seedParchi(page, goto, purchase);
  // No saved quote exists until the Final button is actually clicked.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pl.savedQuotes.v1') || '[]'))).toHaveLength(0);
  await page.locator('#toFinal').click();
  await expect(page.getByText(/Final customer list saved in Quotes/)).toBeVisible();
  // It lands in Quotes → Saved (not Current, which stays "Start a quote" until Open).
  await goto('#/quotes/saved');
  await expect(page.locator('.saved-row')).toContainText('Journey Customer');
  await expect(page.locator('.saved-row')).toContainText('₹2,400'); // 4 available × ₹600
  await page.locator('.saved-row [data-open]').click();
  await expect(page.locator('.q-total')).toContainText('₹2,400');
  // Re-entering Final for the same parchi updates the same quote, no duplicate.
  await goto('#/scan/' + purchase.id);
  await page.locator('[data-step="final"]').click();
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pl.savedQuotes.v1')))).toHaveLength(1);
});

test('list screen: stage labels, clone independent, 2-tap delete, bottom Scan tab is the entry point (badge = in-progress count), missing parchi deep link', async ({ goto, page }) => {
  const p1 = basePurchase({ stage: 'map', customer: 'List Customer', lines: [line({ text: 'Holder', qty: 2, productId: IDS.def })] });
  await seedParchi(page, goto, p1);

  await goto('#/');
  // The Scan entry point moved from the home hero card to the bottom nav,
  // right after Quotes; the in-progress count moved onto its badge.
  await expect(page.locator('.scan-card')).toHaveCount(0);
  await expect(page.locator('[data-scan-count]')).toHaveText('1');
  // Regression: nav grid must fit all four tabs (Home/Compare/Quotes/Scan) in
  // ONE row — a 3-column grid wrapped Scan onto a second row over Home.
  const boxes = await page.evaluate(() => {
    const nav = document.getElementById('nav').getBoundingClientRect();
    return [...document.querySelectorAll('#nav a')].map(a => {
      const b = a.getBoundingClientRect();
      return { tab: a.dataset.tab, x: b.x, y: b.y, w: b.width, bottom: b.bottom, navBottom: nav.bottom };
    });
  });
  expect(boxes.map(b => b.tab)).toEqual(['home', 'compare', 'quotes', 'scan']);
  for (const b of boxes) {
    expect(b.y).toBe(boxes[0].y);
    expect(b.bottom).toBeLessThanOrEqual(b.navBottom);
    expect(b.w).toBeGreaterThan(0);
  }
  expect(boxes[1].x).toBeGreaterThan(boxes[0].x);
  expect(boxes[2].x).toBeGreaterThan(boxes[1].x);
  expect(boxes[3].x).toBeGreaterThan(boxes[2].x);
  await page.locator('#nav [data-tab="scan"]').click();
  await expect(page.locator('.saved-row')).toContainText('Choosing models');
  // Quotes no longer carries its own Scan-parchi button.
  await goto('#/quotes/saved');
  await expect(page.locator('#body a[href="#/scan"]')).toHaveCount(0);

  await goto('#/scan');
  await expect(page.locator('.saved-row')).toContainText('Choosing models');
  await page.locator('.saved-row [data-menu]').first().click();
  await page.locator('.saved-row [data-copy]').click();
  await expect(page.getByText(/Copied — original untouched/)).toBeVisible();
  // clone opens at Models stage; go to Check and rename the customer there
  await page.locator('[data-step="review"]').click();
  await expect(page.locator('#revCustomer')).toBeVisible();
  await page.locator('#revCustomer').fill('Clone Customer');
  const stored = await page.evaluate(() => JSON.parse(localStorage.getItem('pl.purchases.v1')));
  const customers = stored.map(p => p.customer).sort();
  if (!customers.includes('List Customer') || !customers.includes('Clone Customer')) {
    throw new Error(`clone independence failed: ${customers}`);
  }

  await goto('#/scan');
  const row = page.locator('.saved-row').first();
  await row.locator('[data-menu]').click();
  await row.locator('[data-del]').click();
  await row.locator('[data-del]').click(); // aria-label keeps name; text is 'Sure?'
  await expect(page.locator('.saved-row')).toHaveCount(1);

  await goto('#/scan/does-not-exist');
  await expect(page.getByText(/not on this device/)).toBeVisible();
});

test.describe('pending scan polling (own server, fake stays pending)', () => {
  let srv;
  test.beforeAll(async () => { srv = await makeServer({ fakeSarvamPreload: 'pending', scanTimeoutMs: 1200 }); });
  test.afterAll(async () => { await srv.stop(); });

  test('submit returns 202 pending while fake never completes (client keeps reading state)', async ({ page }) => {
    await page.goto(`${srv.baseUrl}/#/scan`);
    await page.getByRole('button', { name: /New customer list/ }).click();
    await page.locator('#photos').setInputFiles([{ name: 'p.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
    const pending = page.waitForResponse(
      (r) => r.url().includes('/api/scan/extract') && r.status() === 202, { timeout: 15000 });
    await page.getByRole('button', { name: /Read customer list/ }).click();
    const res = await pending;
    const body = await res.json();
    if (!body.pending || !body.jobId) throw new Error(`expected pending payload, got ${JSON.stringify(body)}`);
    await expect(page.getByText(/Reading handwriting/)).toBeVisible();
  });
});

test('models UX: one open line, Choose item, sheet chips, progress + undo, pick advances', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 2 }), line({ text: '12 Module Light', size: '12 module', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.locator('.map-progress-count')).toContainText('0 / 2 chune');
  await expect(page.locator('.map-card.is-next')).toHaveCount(1);
  await expect(page.locator('.map-card').nth(1)).toContainText('Choose');
  await expect(card.locator('[data-choose-item]')).toBeVisible();
  const dialog = await openSheet(page, card);
  await sheetPickBrand(dialog, 'Alpha');
  await expect(dialog.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await dialog.locator('[data-clear-level="brand"]').click();
  await expect(dialog.locator('[data-pick]')).toHaveCount(0);
  await sheetPickBrand(dialog, 'Alpha');
  await dialog.locator('[data-pick]').first().click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '50');
  await expect(page.locator('[data-undo-pick]')).toBeVisible();
  await page.locator('[data-undo-pick]').click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '0');
  // Alias learned on pick wins after undo: suggestion row returns, Accept re-picks.
  await expect(page.locator('.map-card').first().locator('[data-sugg-one]')).toBeVisible();
  await page.locator('.map-card').first().locator('[data-accept]').click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '50');
  const card2 = page.locator('.map-card').nth(1);
  await expect(card2.locator('[data-choose-item]')).toBeVisible();
  const d3 = await openSheet(page, card2);
  await sheetPickBrand(d3, 'Beta');
  await expect(d3.locator('[data-pick]').first()).toContainText('12 modular sheet');
  await d3.locator('[data-pick]').first().click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '100');
  await expect(page.locator('.map-progress-count')).toContainText('2 / 2 chune');
  await expect(page.locator('[data-next-pending]')).toBeHidden();
});

test('layout: 360px has no sideways scroll and primary targets are at least 52px', async ({ goto, page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const purchase = basePurchase({
    stage: 'map',
    lines: [line({ text: '6 Amp Switch', size: '6A', qty: 2 })],
  });
  await seedParchi(page, goto, purchase);
  const scrollW = await page.evaluate(() => document.documentElement.scrollWidth);
  expect(scrollW).toBeLessThanOrEqual(361);
  const box = await page.locator('#toGodown').boundingBox();
  expect(box.height).toBeGreaterThanOrEqual(52);
  const vw = await page.evaluate(() => window.innerWidth);
  expect(vw).toBe(360);
});

test('screenshots: every scan step at 360px and 412px', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'capture', customer: 'Shot Customer',
    pages: ['data:image/jpeg;base64,' + JPEG.toString('base64')],
    lines: [
      line({ text: '6 Amp Switch', size: '6A', qty: 2, productId: IDS.sw6 }),
      line({ text: 'Holder', qty: 18, productId: IDS.def, qtyAvailable: 18 }),
    ],
  });
  await seedParchi(page, goto, purchase);
  const steps = ['capture', 'review', 'map', 'godown', 'final'];
  for (const width of [360, 412]) {
    await page.setViewportSize({ width, height: 800 });
    for (const step of steps) {
      await page.evaluate((st) => {
        const list = JSON.parse(localStorage.getItem('pl.purchases.v1'));
        const p = list.find((x) => x.stage === st || true);
        const target = list[0];
        target.stage = st;
        localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
        void p;
      }, step);
      await page.reload();
      await page.screenshot({ path: `test-results/scan-shots/${step}-${width}.png`, fullPage: false });
    }
  }
});

test.describe('picker sheet (own server with many brands)', () => {
  let srv;
  test.beforeAll(async () => { srv = await makeServer({ fakeSarvamPreload: true, catalogOpts: { manyBrands: 12 } }); });
  test.afterAll(async () => { srv?.stop(); });
  test('cascade sheet search filters, Escape closes and returns focus to the opener', async ({ page }) => {
    await page.goto(`${srv.baseUrl}/#/scan`);
    await page.getByRole('button', { name: /New customer list/ }).click();
    const id = await page.evaluate(() => JSON.parse(localStorage.getItem('pl.purchases.v1'))[0].id);
    // seed a map-stage parchi directly
    await page.evaluate((pid) => {
      const list = JSON.parse(localStorage.getItem('pl.purchases.v1'));
      const p = list.find((x) => x.id === pid);
      p.stage = 'map';
      p.lines = [{ id: 'pk-1', text: 'Widget', size: null, qty: 1, qtyRaw: '1', confidence: null, warnings: [], pageIndex: 0, productId: null, freeText: null, freePrice: null, hierarchy: {}, qtyAvailable: null, reviewed: false }];
      localStorage.setItem('pl.purchases.v1', JSON.stringify(list));
    }, id);
    await page.goto(`${srv.baseUrl}/#/scan/${id}`);
    const brandBtn = page.locator('[data-choose-item]');
    await brandBtn.click();
    await expect(page.locator('dialog.cascade-sheet')).toBeVisible();
    const search = page.locator('[data-sheet-q]');
    await expect(search).toBeVisible();
    await search.fill('Brand 10');
    await expect(page.locator('[data-hier-option="Brand 10"]')).toBeVisible();
    await expect(page.locator('[data-hier-option="Alpha"]')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('dialog.cascade-sheet')).toBeHidden();
    await expect.poll(async () => brandBtn.evaluate(e => document.activeElement === e)).toBe(true);
  });
});
test('cost: Get customer name hidden after a read (nameChecked), visible before', async ({ goto, page }) => {
  const unchecked = basePurchase({
    pages: ['data:image/jpeg;base64,' + JPEG.toString('base64')], customer: '',
    lines: [line({ text: 'Holder', qty: 1 })],
  });
  await seedParchi(page, goto, unchecked);
  await expect(page.locator('[data-fetch-name]')).toBeVisible();

  const checked = basePurchase({
    pages: ['data:image/jpeg;base64,' + JPEG.toString('base64')], customer: '', nameChecked: true,
    lines: [line({ text: 'Holder', qty: 1 })],
  });
  await seedParchi(page, goto, checked);
  await expect(page.locator('[data-fetch-name]')).toHaveCount(0);
});

test('cost: duplicate photos are uploaded once; re-read needs a confirming second tap with force', async ({ goto, page }) => {
  const bodies = [];
  await page.route('**/api/scan/extract', async (route) => {
    bodies.push(route.request().postDataJSON());
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ lines: [{ text: 'Holder', size: null, qty: 2, qtyRaw: '2', pageIndex: 0, warnings: [] }], customer: 'Mukesh Kumar' }) });
  });
  await goto('#/scan');
  await page.getByRole('button', { name: /New customer list/ }).click();
  await page.locator('#photos').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: JPEG },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: JPEG },
  ]);
  await expect(page.locator('#thumbs img')).toHaveCount(2);
  await page.getByRole('button', { name: /Read customer list/ }).click();
  await expect(page.locator('#revCustomer')).toHaveValue('Mukesh Kumar', { timeout: 15000 });
  expect(bodies[0].pages).toHaveLength(1);

  // Back on Photo with lines present: first tap only warns, second sends force.
  await page.locator('[data-step="capture"]').click();
  await page.getByRole('button', { name: /Read customer list/ }).click();
  await expect(page.locator('#readStatus')).toContainText('Read again? The old list will be replaced');
  expect(bodies).toHaveLength(1);
  await page.locator('#read').click();
  await expect(page.locator('#revCustomer')).toHaveValue('Mukesh Kumar', { timeout: 15000 });
  expect(bodies).toHaveLength(2);
  expect(bodies[1].force).toBe(true);
  expect(bodies[1].pages).toHaveLength(1);
});


test('compact rows: 24-line Check at 360px row height <=90 and >=6 visible', async ({ goto, page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  const purchase = basePurchase({ stage: 'review', lines: Array.from({length:24},(_,i)=>line({text:`Holder ${i+1}`, qty:1})) });
  await seedParchi(page, goto, purchase);
  const h = await page.locator('.review-line').first().boundingBox();
  expect(h.height).toBeLessThanOrEqual(90);
  const visible = await page.locator('.review-line').evaluateAll((els)=>els.filter(e=>{const r=e.getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0;}).length);
  expect(visible).toBeGreaterThanOrEqual(6);
});

test('suggestion: brand in parchi text shows one row; accept advances and learns alias; undo restores suggestion', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'Alpha Premium Switch', qty: 2 }), line({ text: 'Holder', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await expect(card.locator('[data-sugg-one]')).toHaveCount(1);
  await expect(card.locator('[data-sugg-one]')).toContainText('Alpha Premium Switch');
  await expect(card.locator('[data-sugg-one]')).toContainText('₹1,000');
  await expect(card.locator('[data-accept]')).toBeVisible();
  await expect(card.locator('[data-reject]')).toBeVisible();
  await expect(card.locator('[data-pick]')).toHaveCount(0);
  await card.locator('[data-accept]').click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '50');
  await expect(page.locator('[data-undo-pick]')).toBeVisible();
  await page.locator('[data-undo-pick]').click();
  await expect(page.locator('.map-card').first().locator('[data-sugg-one]')).toContainText('Alpha Premium Switch');
});

test('reject: remembered, sheet opens, card redraw shows Choose item not rejected product', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'map', lines: [line({ text: 'Alpha Premium Switch', qty: 1 })] });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await card.locator('[data-reject]').click();
  const dialog = page.locator('dialog.cascade-sheet');
  await expect(dialog).toBeVisible();
  await expect(dialog.locator('[data-hier-option="Alpha"]')).toBeVisible();
  await dialog.locator('[data-sheet-q]').fill('Alpha Basic');
  await expect(dialog.locator('[data-pick="alp-sw-600"]')).toBeVisible();
  await dialog.locator('[data-picker-close]').click();
  await expect(page.locator('.map-card').first().locator('[data-choose-item]')).toBeVisible();
  await expect(page.locator('.map-card').first().locator('[data-sugg-one]')).toHaveCount(0);
});

test('godown compact: row height <=64 and stepper works at 360px', async ({ goto, page }) => {
  await page.setViewportSize({ width: 360, height: 640 });
  const purchase = basePurchase({ stage: 'godown', lines: [line({ text: 'Alpha Basic Switch', qty: 5, productId: IDS.def })] });
  await seedParchi(page, goto, purchase);
  const row = page.locator('.godown-line').first();
  const box = await row.boundingBox();
  expect(box.height).toBeLessThanOrEqual(64);
  await row.locator('[data-d="1"]').click();
  await expect(row.locator('[data-f="avail"]')).toHaveValue('1');
});
