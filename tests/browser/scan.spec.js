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


async function pickBrand(page, card, brand) {
  await card.locator('[data-hier="brand"]').click();
  await page.locator(`[data-hier-option="${brand}"]`).click();
}
async function pickLevel(page, card, key, value) {
  await card.locator(`[data-hier="${key}"]`).click();
  await page.locator(`[data-hier-option="${value}"]`).click();
}

const basePurchase = (over = {}) => ({
  id: `parchi-${Math.random().toString(16).slice(2, 12)}`,
  customer: 'Seeded Customer', tier: 'customer', stage: 'review', pages: [],
  lines: [line({ text: 'Holder', qty: 18 })],
  createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), doneAt: null,
  ...over,
});

test('regression: capture offers BOTH take-photo (camera) and upload-from-device on any device', async ({ goto, page }) => {
  await goto('#/scan');
  await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
  await expect(page.getByRole('button', { name: /Photo kheenchho/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Gallery se chuno/ })).toBeVisible();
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
  await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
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
  await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
  await page.locator('#photos').setInputFiles([{ name: 'parchi.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
  await expect(page.locator('#thumbs img')).toHaveCount(1);
  await page.getByRole('button', { name: /Parchi padho/ }).click();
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
  await expect(page.getByText(/1 dekhna hai/)).toBeVisible();

  // qty missing warning visible; fill qty -> checked count updates
  await expect(page.getByText(/Kitne piece/)).toBeVisible();
  await page.locator('[data-line] input[data-f="qty"]').first().fill('18');
  await expect(page.getByText(/0 dekhna hai/)).toBeVisible();

  // editing text syncs size (6A line): change first line text to '12 module plate'
  await page.locator('[data-line] textarea[data-f="text"]').first().fill('12 module plate');
  await page.getByRole('button', { name: 'Item chuno' }).click();
  await expect(page.locator('.map-title').first()).toContainText('12 module');

  // back to check: add + delete a line
  await page.locator('#backReview').click();
  await page.getByRole('button', { name: '+ Add line' }).click();
  await expect(page.locator('.review-line')).toHaveCount(3);
  await page.getByRole('button', { name: 'Remove line 3' }).click();
  await expect(page.locator('.review-line')).toHaveCount(2);

  // photo viewer opens/closes
  await page.getByRole('button', { name: 'View photo' }).first().click();
  await expect(page.getByRole('dialog', { name: /Customer parchi photo/ })).toBeVisible();
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.getByRole('dialog', { name: /Customer parchi photo/ })).toBeHidden();
});

test('models: ranking (6A beats 16A, 12 module first), Best match chip, pick prices line, Change clears, search refines keeping focus, free-text, tier selector reprices, alias learning', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [
      line({ text: '6 Amp Switch', size: '6A', qty: 2 }),
      line({ text: '12 Module Light', size: '12 module', qty: 1 }),
    ],
  });
  await seedParchi(page, goto, purchase);

  const card1 = page.locator('.map-card').first();
  // Gate: no products before brand or search (Phase 2/6 regression).
  await expect(card1.locator('[data-pick]')).toHaveCount(0);
  await expect(card1).toContainText('Pehle brand chuno, phir item dikhenge');
  await pickBrand(page, card1, 'Alpha');
  await expect(card1.locator('[data-pick]').first()).toContainText('Nishad 6 amp switch');
  await expect(card1.locator('[data-pick]').first()).toContainText('Best match');

  // Second line is a compact row until opened; open it, pick Beta, 12 module first.
  const card2 = page.locator('.map-card').nth(1);
  await card2.locator('[data-open-line]').click();
  await pickBrand(page, card2, 'Beta');
  await expect(card2.locator('[data-pick]').first()).toContainText('12 modular sheet');

  // Back to line 1: search refines without losing focus.
  await page.locator('.map-card').first().locator('[data-open-line]').click();
  const searchBox = page.locator('.map-card').first().locator('.map-search');
  await searchBox.click();
  await searchBox.fill('16');
  await expect.poll(async () => page.locator('.map-card').first().locator('.map-search').evaluate(e => document.activeElement === e)).toBe(true);
  await searchBox.fill('');
  await page.locator('.map-card').first().locator('[data-pick]').first().click();
  await expect(page.locator('.map-card').first()).toContainText('Nishad 6 amp switch');
  await expect(page.locator('.map-card').first()).toContainText('₹180 each');
  // Undo toast appears after a pick.
  await expect(page.locator('[data-undo-pick]')).toBeVisible();

  // per-parchi rate selector reprices picks (retailer 12.5% line -> 157.50)
  await page.locator('[data-pur-tier]').selectOption('retailer');
  await expect(page.locator('.map-card').first()).toContainText('157.50');

  // Change clears the pick and reopens the line.
  await page.locator('.map-card').first().getByRole('button', { name: 'Change' }).click();
  await expect(page.locator('.map-card').first().locator('[data-hier="brand"]')).toBeVisible();
});

test('regression: no product is shown before a brand or search; typed search opens suggestions', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [line({ text: '6 Amp Switch', size: '6A', qty: 1 })],
  });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await expect(card.locator('[data-pick]')).toHaveCount(0);
  await card.locator('.map-search').fill('Nishad 6 amp');
  await expect(card.locator('[data-pick]').first()).toContainText('Nishad 6 amp switch');
});


test('models: picker cascade Brand -> Category -> Family -> Type narrows suggestions; chips clear below', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [line({ text: 'switch', qty: 1 })],
  });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();

  // Only the Brand button exists before anything is picked; no native selects.
  await expect(card.locator('[data-hier="brand"]')).toBeVisible();
  await expect(card.locator('select[data-hier]')).toHaveCount(0);
  await expect(card.locator('[data-hier="l0"]')).toHaveCount(0);
  await expect(card.locator('[data-pick]')).toHaveCount(0);

  await pickBrand(page, card, 'Alpha');
  await expect(card.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(card.locator('[data-hier="l0"]')).toBeVisible();
  await expect(card.locator('[data-pick]').first()).toBeVisible();

  await pickLevel(page, card, 'l0', 'Switches');
  await expect(card.locator('[data-hier="l1"]')).toBeVisible();
  await pickLevel(page, card, 'l1', 'Rocker Range');
  await expect(card.locator('[data-hier="l2"]')).toBeVisible();
  await pickLevel(page, card, 'l2', 'One Way');
  await expect(card.locator('[data-pick="alp-sw-600"]')).toBeVisible();
  await expect(card.locator('[data-pick="bet-led-xss"]')).toHaveCount(0);
  await expect(card.locator('[data-pick="alp-sw-600"] .map-option-sub')).toContainText('Rocker Range');

  // Removing the l1 chip clears l1 and below, keeps brand+l0.
  await card.locator('[data-clear-level="l1"]').click();
  await expect(card.locator('[data-clear-level="l1"]')).toHaveCount(0);
  await expect(card.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(card.locator('[data-hier="l1"]')).toBeVisible();

  // Picking from the narrowed list works, and Change resets the cascade.
  await card.locator('[data-pick="alp-sw-600"]').click();
  await expect(card).toContainText('Alpha Basic Switch');
  await card.getByRole('button', { name: 'Change' }).click();
  await expect(card.locator('[data-clear-level="brand"]')).toHaveCount(0);
  await expect(card.locator('[data-hier="brand"]')).toBeVisible();
});

test('models: single-option level is auto-picked and continued', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [line({ text: 'wire', qty: 1 })],
  });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await pickBrand(page, card, 'Alpha');
  await pickLevel(page, card, 'l0', 'Heat Shield Wire');
  // Family has exactly one option (Switchgear category fallback) -> auto-picked chip.
  await expect(card.locator('[data-clear-level="l1"]')).toContainText('Switchgear');
});


test('models: stale hierarchy picks from an old parchi are pruned (brand kept, gone category dropped)', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [line({ text: 'switch', qty: 1, hierarchy: { brand: 'Alpha', l0: 'Removed Category' } })],
  });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();
  await expect(card.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(card.locator('[data-hier="l0"]')).toBeVisible();
  await expect(card).not.toContainText('Removed Category');
  await expect(card.locator('[data-pick]').first()).toBeVisible();
});


test('alias learning: re-picking same handwriting auto-suggests same model in a new parchi (after brand gate opens)', async ({ goto, page }) => {
  const p1 = basePurchase({ stage: 'map', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 1 })] });
  await seedParchi(page, goto, p1);
  await pickBrand(page, page.locator('.map-card').first(), 'Alpha');
  await page.locator('.map-card [data-pick]').first().click();
  await expect(page.locator('.map-card')).toContainText('Nishad 6 amp switch');

  const p2 = basePurchase({ stage: 'map', customer: 'Second', lines: [line({ text: '6 Amp Switch', size: '6A', qty: 3 })] });
  await seedParchi(page, goto, p2);
  const card2 = page.locator('.map-card').first();
  await expect(card2.locator('[data-pick]')).toHaveCount(0); // alias alone does not open the gate
  await pickBrand(page, card2, 'Alpha');
  await expect(card2.locator('[data-pick]').first()).toContainText('Nishad 6 amp switch');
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
  await first.getByRole('button', { name: 'Poora' }).click();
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

test('godown slip button opens picking-slip dialog (no prices in text path — covered in print suite)', async ({ goto, page }) => {
  const purchase = basePurchase({ stage: 'godown', lines: [line({ text: 'Holder', qty: 18, productId: IDS.def })] });
  await seedParchi(page, goto, purchase);
  await page.locator('#godownSlipBtn').click();
  await page.locator('#slip').click();
  await expect(page.getByRole('dialog', { name: 'Godown slip' })).toBeVisible();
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
  if (!/Final parchi/.test(copied) || !/× ₹600/.test(copied)) throw new Error(`bad parchi text: ${copied}`);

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

test('journey: clicking Final parchi on Godown puts the purchase in Quotes → Saved (and opens in Current)', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'godown', customer: 'Journey Customer',
    lines: [line({ text: 'Alpha Basic Switch', qty: 10, productId: IDS.def, qtyAvailable: 4 })],
  });
  await seedParchi(page, goto, purchase);
  // No saved quote exists until the Final button is actually clicked.
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('pl.savedQuotes.v1') || '[]'))).toHaveLength(0);
  await page.locator('#toFinal').click();
  await expect(page.getByText(/Final parchi saved in Quotes/)).toBeVisible();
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
    await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
    await page.locator('#photos').setInputFiles([{ name: 'p.jpg', mimeType: 'image/jpeg', buffer: JPEG }]);
    const pending = page.waitForResponse(
      (r) => r.url().includes('/api/scan/extract') && r.status() === 202, { timeout: 15000 });
    await page.getByRole('button', { name: /Parchi padho/ }).click();
    const res = await pending;
    const body = await res.json();
    if (!body.pending || !body.jobId) throw new Error(`expected pending payload, got ${JSON.stringify(body)}`);
    await expect(page.getByText(/Reading handwriting/)).toBeVisible();
  });
});

test('models UX: one open line, gate hint, progress + next-unpicked, chip clear resets, best-match total, pick advances', async ({ goto, page }) => {
  const purchase = basePurchase({
    stage: 'map',
    lines: [
      line({ text: '6 Amp Switch', size: '6A', qty: 2 }),
      line({ text: '12 Module Light', size: '12 module', qty: 1 }),
    ],
  });
  await seedParchi(page, goto, purchase);
  const card = page.locator('.map-card').first();

  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '0');
  await expect(page.locator('.map-progress-count')).toContainText('0 / 2 chune');
  // Only one line is open; the other is a compact Chuno row.
  await expect(page.locator('.map-card.is-next')).toHaveCount(1);
  await expect(page.locator('.map-card').nth(1)).toContainText('Chuno');
  await expect(card).toContainText('Pehle brand chuno, phir item dikhenge');
  await expect(card.locator('[data-hier="brand"]')).toBeVisible();

  // "Agla item" stays hidden while the next unpicked row is on screen
  // (phone plan); it appears when that row scrolls off-screen — covered in
  // mobile.spec.js. The search box itself keeps focus while typing below.

  await pickBrand(page, card, 'Alpha');
  await expect(card.locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await expect(card.locator('.map-option.is-best')).toContainText('Best match');
  await expect(card.locator('.map-option.is-best')).toContainText('₹360 for 2');

  // Removing the brand chip closes the gate again.
  await card.locator('[data-clear-level="brand"]').click();
  await expect(card.locator('[data-pick]')).toHaveCount(0);
  await expect(card).toContainText('Pehle brand chuno, phir item dikhenge');

  // Pick both models -> progress completes; picking line 1 auto-opens line 2.
  await pickBrand(page, card, 'Alpha');
  await card.locator('[data-pick]').first().click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '50');
  await expect(page.locator('[data-undo-pick]')).toBeVisible();
  await page.locator('[data-undo-pick]').click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '0');
  // Undo kept the brand chip, so suggestions are already open — pick again directly.
  await expect(page.locator('.map-card').first().locator('[data-clear-level="brand"]')).toContainText('Alpha');
  await page.locator('.map-card').first().locator('[data-pick]').first().click();
  await expect(page.locator('.map-progress')).toHaveAttribute('aria-valuenow', '50');
  const card2 = page.locator('.map-card').nth(1);
  await expect(card2.locator('[data-hier="brand"]')).toBeVisible();
  await pickBrand(page, card2, 'Beta');
  await card2.locator('[data-pick]').first().click();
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
  test('picker search filters, Escape closes and returns focus to the opener', async ({ page }) => {
    await page.goto(`${srv.baseUrl}/#/scan`);
    await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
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
    const brandBtn = page.locator('[data-hier="brand"]');
    await brandBtn.click();
    await expect(page.locator('.picker-sheet')).toBeVisible();
    const search = page.locator('[data-picker-q]');
    await expect(search).toBeVisible();
    await search.fill('Brand 10');
    await expect(page.locator('[data-hier-option="Brand 10"]')).toBeVisible();
    await expect(page.locator('[data-hier-option="Alpha"]')).toBeHidden();
    await page.keyboard.press('Escape');
    await expect(page.locator('.picker-sheet')).toBeHidden();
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
  await page.getByRole('button', { name: /Naya parchi scan karo/ }).click();
  await page.locator('#photos').setInputFiles([
    { name: 'a.jpg', mimeType: 'image/jpeg', buffer: JPEG },
    { name: 'b.jpg', mimeType: 'image/jpeg', buffer: JPEG },
  ]);
  await expect(page.locator('#thumbs img')).toHaveCount(2);
  await page.getByRole('button', { name: /Parchi padho/ }).click();
  await expect(page.locator('#revCustomer')).toHaveValue('Mukesh Kumar', { timeout: 15000 });
  expect(bodies[0].pages).toHaveLength(1);

  // Back on Photo with lines present: first tap only warns, second sends force.
  await page.locator('[data-step="capture"]').click();
  await page.getByRole('button', { name: /Parchi padho/ }).click();
  await expect(page.locator('#readStatus')).toContainText('Dobara padhein? Purani list badal jayegi');
  expect(bodies).toHaveLength(1);
  await page.locator('#read').click();
  await expect(page.locator('#revCustomer')).toHaveValue('Mukesh Kumar', { timeout: 15000 });
  expect(bodies).toHaveLength(2);
  expect(bodies[1].force).toBe(true);
  expect(bodies[1].pages).toHaveLength(1);
});

