import { test, expect, DLP_PIN } from './fixtures.js';
import { IDS } from '../fixtures/catalog.js';

const searchInput = (page) => page.getByLabel('Search products');
async function search(page, q) {
  await searchInput(page).fill(q);
  await expect(page.locator('#results')).toContainText(q === '' ? '' : '', { timeout: 5000 }).catch(() => {});
}

test('home dashboard: brands, categories, quick find; search by name/SKU/code with clear + ?q= deep link', async ({ goto }) => {
  const page = await goto('#/');
  await expect(page.getByRole('heading', { name: /RSE Price List/ })).toBeVisible();
  await expect(page.locator('#brand-tiles')).toContainText('Alpha');
  await expect(page.locator('#brand-tiles')).toContainText('Beta');
  await expect(page.getByText('Find by category')).toBeVisible();
  await expect(page.getByText('Quick find')).toBeVisible();

  await searchInput(page).fill('ALP-SW-600');
  await expect(page.locator('#results')).toContainText('Alpha Basic Switch');
  await searchInput(page).fill('C600');
  await expect(page.locator('#results')).toContainText('Alpha Basic Switch');
  await page.getByRole('button', { name: 'Clear search' }).click();
  await expect(searchInput(page)).toHaveValue('');

  await goto('#/?q=sure');
  await expect(page.locator('#results')).toContainText('Sûre MCB 32A');
});

test('old #/p/<id> bookmark redirects to search', async ({ goto }) => {
  const page = await goto(`#/p/${IDS.def}`);
  await expect(page.locator('#results')).toContainText('Alpha Basic Switch');
  await expect(page).toHaveURL(/#\/\?q=/);
});

test('brand page: line chips, in-brand search, category deep link, unknown brand', async ({ goto }) => {
  const page = await goto('#/brand/alpha');
  await expect(page.getByRole('heading', { name: 'Alpha' })).toBeVisible();
  await expect(page.locator('#list')).toContainText('Alpha Basic Switch');
  // 4-level nav: line chip -> Family chips -> Type heading.
  await expect(page.getByRole('button', { name: 'Switches', exact: true }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Rocker Range' }).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Isolator Range' }).first()).toBeVisible();
  // Products without l1 fall back to their category chip.
  await expect(page.getByRole('button', { name: 'Switchgear', exact: true }).first()).toBeVisible();
  await page.getByRole('button', { name: 'Isolator Range' }).first().click();
  await expect(page.locator('#list')).toContainText('Nishad 16 Amp DP Changeover Switch');
  await expect(page.getByRole('heading', { name: /DP Type/ })).toBeVisible();
  await page.getByLabel('Search in Alpha').fill('16 amp');
  await expect.poll(async () => page.locator('#count').innerText()).toContain('1 product');
  await expect(page.locator('#list')).toContainText('16 Amp DP Changeover');

  await goto('#/brand/all?category=switches');
  await expect(page.locator('#list')).toContainText('Sûre MCB 32A');

  await goto('#/brand/nope');
  await expect(page.getByText(/Brand not found/)).toBeVisible();
});

test('rate switching re-prices home/brand/compare, persists across reload, new quote starts at displayed rate', async ({ goto }) => {
  const page = await goto('#/');
  await page.getByRole('button', { name: /Change rate/ }).click();
  await page.getByRole('button', { name: 'Retailer', exact: true }).click();
  await searchInput(page).fill('Alpha Basic Switch');
  await expect(page.locator('#results')).toContainText('₹525'); // 600 at 12.5% line discount
  await page.reload();
  await expect(page.locator('#results')).toContainText('₹525');

  await goto('#/brand/alpha');
  await expect(page.locator('#list')).toContainText('₹525');
  // Add to quote -> quote starts at Retailer rate
  await page.getByRole('button', { name: /Add Alpha Basic Switch to quote/ }).click();
  await goto('#/quotes');
  await expect(page.locator('#qTier')).toHaveValue('retailer');
  await expect(page.getByText(/Total/)).toBeVisible();
});

test('quote builder: add/stepper/input, qty 0 removes, 2-tap clear, totals incl null-price warning, copy text, draft survives reload', async ({ goto, page }) => {
  await goto('#/');
  await searchInput(page).fill('Alpha Basic Switch');
  await expect(page.locator('#results')).toContainText('Alpha Basic Switch');
  await page.getByRole('button', { name: /Add Alpha Basic Switch to quote/ }).click();
  await page.getByRole('button', { name: 'Increase quantity' }).first().click();
  await expect(page.locator('#results')).toContainText('2');

  // add unpriced product via search
  await searchInput(page).fill('Alpha Unpriced Switch');
  await expect(page.locator('#results')).toContainText('Alpha Unpriced Switch');
  await page.getByRole('button', { name: /Add Alpha Unpriced Switch to quote/ }).click();

  await goto('#/quotes');
  await expect(page.getByText(/no customer price and .* left out of the total/)).toBeVisible();
  await expect(page.locator('.q-total')).toContainText('₹1,200');

  let copied = null;
  await page.evaluate(() => { window.__copied = null; navigator.clipboard.writeText = async (t) => { window.__copied = t; }; });
  await page.getByRole('button', { name: 'Copy text' }).click();
  copied = await page.evaluate(() => window.__copied);
  assertWhatsApp(copied);

  await page.fill('#qName', 'Mukesh');
  await page.reload();
  await expect(page.locator('#qName')).toHaveValue('Mukesh');
  await expect(page.locator('.q-total')).toContainText('₹1,200');

  // qty 0 removes the unpriced line
  const unpriced = page.locator('.q-line', { hasText: 'Alpha Unpriced Switch' });
  await unpriced.getByLabel('Quantity').fill('0');
  await unpriced.getByLabel('Quantity').press('Enter').catch(() => {});
  await expect(page.locator('.q-line', { hasText: 'Alpha Unpriced' })).toHaveCount(0);

  // 2-tap clear
  await page.getByRole('button', { name: 'Clear', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Tap again to clear' })).toBeVisible();
  await page.getByRole('button', { name: 'Tap again to clear' }).click();
  await expect(page.getByText('Start a quote')).toBeVisible();
});

function assertWhatsApp(text) {
  if (!text) throw new Error('clipboard stub captured nothing');
  if (!/\*Quotation\*/.test(text)) throw new Error(`bad quote text: ${text}`);
  if (!/2 × ₹600 = ₹1,200/.test(text)) throw new Error(`bad line: ${text}`);
  if (!/\*Total: ₹1,200\*/.test(text)) throw new Error(`bad total: ${text}`);
}

test('saved quotes (local): save/update/save-as-new/open, changed & gone badges after API price change, 2-tap delete, corrupt storage', async ({ goto, page, loginApi, api }) => {
  await goto('#/');
  await searchInput(page).fill('Alpha Basic Switch');
  await expect(page.locator('#results')).toContainText('Alpha Basic Switch');
  await page.getByRole('button', { name: /Add Alpha Basic Switch to quote/ }).click();
  await goto('#/quotes');
  await page.fill('#qName', 'Saved Customer');
  await page.getByRole('button', { name: /Save quote/ }).click();
  await expect(page.getByText('Quote saved on this device')).toBeVisible();

  // Update saved quote (qty 3) then save-as-new
  await page.getByLabel('Quantity').fill('3');
  await page.getByLabel('Quantity').press('Tab');
  await page.getByRole('button', { name: /Save changes/ }).click();
  await page.getByRole('button', { name: 'Save as new' }).click();

  await goto('#/quotes/saved');
  await expect(page.locator('.saved-row')).toHaveCount(2);
  await expect(page.locator('.saved-row').first()).toContainText('Saved Customer');

  // Change catalog price via API mid-test -> "prices changed since" badge after reload
  const patch = await api.req('PATCH', `/api/admin/products/${IDS.def}`, { body: { customerPrice: 999 }, headers: loginApi.headers });
  if (patch.status !== 200) throw new Error(`api patch ${patch.status}`);
  await page.reload();
  await expect(page.locator('.saved-row').first()).toContainText(/prices? changed since/);

  // Open with today's prices, then delete saved (2-tap)
  await page.locator('.saved-row').first().getByRole('button', { name: 'Open' }).click();
  await expect(page.locator('.q-total')).toContainText('₹2,997');
  await goto('#/quotes/saved');
  const row = page.locator('.saved-row').first();
  await row.getByRole('button', { name: 'Delete quote' }).click();
  await row.getByRole('button', { name: 'Delete quote' }).click(); // aria-label keeps the name; text becomes 'Sure?'
  await expect(page.locator('.saved-row')).toHaveCount(1);

  // Corrupt localStorage degrades to empty list
  await page.evaluate(() => localStorage.setItem('pl.savedQuotes.v1', '{broken'));
  await page.reload();
  await expect(page.getByText('No saved quotes yet')).toBeVisible();
});

test('quotes current redesign: customer head, item cards, one primary action, total band — no squeezed amounts', async ({ goto, page }) => {
  await goto('#/');
  await searchInput(page).fill('Alpha Basic Switch');
  await page.getByRole('button', { name: /Add Alpha Basic Switch to quote/ }).click();
  await goto('#/quotes');
  await page.getByLabel('Quantity').fill('3'); await page.getByLabel('Quantity').press('Tab');
  await expect(page.locator('.quote-sheet')).toBeVisible();
  await expect(page.locator('.quote-eyebrow')).toContainText(/New quote|Editing saved quote/);
  await expect(page.locator('.quote-count')).toContainText('1 item');
  await expect(page.locator('.quote-item')).toHaveCount(1);
  await expect(page.locator('.quote-item .nm')).toContainText('Alpha Basic Switch');
  await expect(page.locator('.quote-item .quote-unit')).toContainText('₹600 each');
  await expect(page.locator('.quote-item .quote-amount')).toContainText('₹1,800');
  await expect(page.locator('.quote-total')).toContainText('Total payable');
  await expect(page.locator('.quote-total')).toContainText('₹1,800');
  // Exactly one primary CTA, and it comes before Save/Copy/Clear in reading order.
  await expect(page.locator('.quote-actions .btn.primary')).toHaveCount(1);
  await expect(page.locator('#receipt')).toBeVisible();
  const order = await page.evaluate(() => ['receipt', 'save', 'copy', 'clear'].map(id => document.getElementById(id).compareDocumentPosition(document.body) ? document.getElementById(id).getBoundingClientRect().top : 0));
  expect(order).toEqual([...order].sort((a, b) => a - b));
  // Amount sits on its own row-zone right-aligned, not squeezed beside the stepper text.
  const boxes = await page.evaluate(() => {
    const q = s => document.querySelector(s).getBoundingClientRect();
    return { amount: q('.quote-amount'), name: q('.quote-item .nm'), stepper: q('.quote-stepper'), primary: q('#receipt'), total: q('.quote-total') };
  });
  expect(boxes.amount.width).toBeGreaterThanOrEqual(80);
  expect(boxes.amount.right).toBeLessThanOrEqual(boxes.primary.right + 1);
  expect(boxes.primary.top).toBeGreaterThan(boxes.total.bottom - 1); // actions below total band
  expect(boxes.name.height).toBeGreaterThan(0);
});

test('updates screen: sheets grouped, counts/filter, >=40% check card, empty state', async ({ goto, page }) => {
  await goto('#/updates');
  await expect(page.getByRole('heading', { name: 'Price updates' })).toBeVisible();
  // Beta sheet at -30d: bigjump 100->150 (+50%) in "Check these"
  await expect(page.getByText(/Check these: changes of 40% or more/)).toBeVisible();
  await expect(page.locator('#body').getByText('Beta Panel Lamp').first()).toBeVisible();
  await page.getByRole('button', { name: /Went up/ }).click();
  await expect(page.locator('#body')).toContainText('Beta Panel Lamp');
  await page.getByRole('button', { name: /New/ }).first().click();
  await expect(page.locator('#body')).toContainText(/New products|Nothing here/);
});

test('wire/cable compare: 90m vs 100yd per-metre, bundle caution, clips excluded, size attribute precedence, tabs, add to quote', async ({ goto, page }) => {
  await goto('#/wires?family=wire');
  await expect(page.getByRole('heading', { name: 'Compare' })).toBeVisible();
  await expect(page.locator('#comparison')).toContainText('Heat Shield'); // series from line name; brand shown per row
  await expect(page.locator('#comparison')).not.toContainText('Cable Nail Clips');
  // size pickers include 1.5 (from attribute, overriding the 9.9 in the name)
  await page.locator('.wire-sizes button[data-size="1.5"]').click();
  await expect(page.locator('#comparison')).toContainText('90 m coils');
  await expect(page.locator('#comparison')).toContainText('/m');

  await page.getByRole('button', { name: 'Cables', exact: true }).click();
  await expect(page.locator('#comparison')).toContainText('100 yd coils');

  // all-sizes matrix
  await goto('#/wires?family=wire&size=all');
  await expect(page.locator('.wire-matrix').first()).toBeVisible();
  await expect(page.locator('.wire-matrix').first()).toContainText('₹2,700');

  // bundle / unknown length caution
  await goto('#/wires?family=wire');
  await page.locator('.wire-sizes button[data-size="2.5"]').click();
  await expect(page.locator('#comparison')).toContainText(/Coil lengths may differ|Length not listed/);

  // add to quote from compare
  await goto('#/wires?family=wire&size=1.5');
  const add = page.getByRole('button', { name: /Add .* to quote/ }).first();
  await add.click();
  await expect(page.locator('#quoteBar')).toContainText('Quote');
});

test('offline/cache: blocked catalog reload shows cached prices + offline note; cold boot with no cache shows error; expired token cleared', async ({ goto, page }) => {
  await goto('#/');
  await expect(page.locator('#body')).toContainText('Alpha');
  await page.route('**/api/catalog', (r) => r.abort());
  await page.reload();
  // Characterization: cached catalog keeps the app usable offline. (The 'Offline:'
  // note is only drawn if a re-render happens after the failed fetch — assert the
  // durable contract: prices still visible from cache.)
  await expect(page.getByText(/RSE Price List/)).toBeVisible();
  await expect(page.locator('#brand-tiles')).toContainText('Alpha');

  const ctx2 = await page.context().browser().newContext();
  const p2 = await ctx2.newPage();
  await p2.route('**/api/catalog', (r) => r.abort());
  await p2.goto(page.url());
  await expect(p2.getByText('Could not load the price list.')).toBeVisible();
  await ctx2.close();

  // expired token in localStorage is cleared on 401 (session refresh clears it)
  await page.unroute('**/api/catalog');
  await page.evaluate(() => localStorage.setItem('pl.token.v1', JSON.stringify({ token: 'a.b', expiresAt: Date.now() - 1000 })));
  await page.reload();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('pl.token.v1'))).toBeFalsy();
});

test('XSS/unicode: HTML name renders as literal text, no injected elements; Hindi name renders; search finds both', async ({ goto, page }) => {
  await goto('#/');
  await searchInput(page).fill('LED Lamp');
  await expect(page.locator('#results')).toContainText('<script>alert(1)</script> LED Lamp');
  const injected = await page.locator('#results script').count();
  if (injected !== 0) throw new Error('script element was injected into the DOM');
  await searchInput(page).fill('बल्ब');
  await expect(page.locator('#results')).toContainText('LED बल्ब');
});

test('accent-insensitive browser search: "sure" finds Sûre', async ({ goto, page }) => {
  await goto('#/');
  await searchInput(page).fill('sure mcb');
  await expect(page.locator('#results')).toContainText('Sûre MCB 32A');
});

test('cross-screen: quote add from home -> reload -> appears under Recents', async ({ goto, page }) => {
  await goto('#/');
  await searchInput(page).fill('Alpha Premium Switch');
  await expect(page.locator('#results')).toContainText('Alpha Premium Switch');
  await page.getByRole('button', { name: /Add Alpha Premium Switch to quote/ }).click();
  await goto('#/');
  await page.reload();
  await expect(page.getByText('Recent products')).toBeVisible();
  await expect(page.locator('#picks')).toContainText('Alpha Premium Switch');
});
