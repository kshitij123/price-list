import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, TEST_PIN } from '../helpers/fakes.js';
import { expectedPrices, assertNoLeak } from '../helpers/expectations.js';
import { IDS, D } from '../fixtures/catalog.js';

const DEF = { retailer: 5, distributor: 10, premium: 12 };
const LINE = { retailer: 12.5, distributor: 10, premium: 12 }; // alpha--switches (null -> default)

test('health + session in editing-on/off modes', async () => {
  const a = makeApp();
  assert.equal((await a.api.get('/api/health')).status, 200);
  const s = await a.api.get('/api/session');
  assert.equal(s.json.editingEnabled, true);
  assert.equal(s.json.authenticated, false);
  assert.equal(s.headers['Cache-Control'], 'no-store');

  const off = makeApp({ adminPin: '' });
  const so = await off.api.get('/api/session');
  assert.equal(so.json.editingEnabled, false);
  assert.ok(so.json.editingNote);
  assert.equal((await off.api.post('/api/login', { pin: TEST_PIN })).status, 503);
  assert.equal((await off.api.get('/api/admin/products')).status, 503);
});

test('catalog shape, tiers, meta defaults merged, hidden excluded', async () => {
  const a = makeApp();
  const r = await a.api.get('/api/catalog');
  assert.equal(r.status, 200);
  assert.ok(r.headers.etag, 'ETag present');
  assert.equal(r.headers['Cache-Control'], 'no-cache');
  assert.deepEqual(r.json.tiers.map(t => t.id), ['customer', 'retailer', 'distributor', 'premium']);
  assert.deepEqual(r.json.meta.tierDiscounts, DEF);
  assert.deepEqual(r.json.brands.map(b => b.id), ['alpha', 'beta']);
  const ids = r.json.products.map(p => p.id);
  assert.ok(!ids.includes(IDS.inactive), 'inactive product excluded');
  assert.ok(!ids.includes(IDS.hiddenLine), 'hidden line excluded');
  assert.ok(!ids.includes(IDS.hiddenBrand), 'hidden brand excluded');
  assertNoLeak(r.json, 'catalog');
});

test('resolved prices: defaults, line override + null fallback, paisa rounding', async () => {
  const a = makeApp();
  const cat = (await a.api.get('/api/catalog')).json;
  const byId = Object.fromEntries(cat.products.map(p => [p.id, p]));
  // p-default in alpha--switches: retailer override 12.5, distributor/premium defaults.
  assert.deepEqual(byId[IDS.def].price, expectedPrices(600, LINE));
  assert.deepEqual(byId[IDS.def].price, { customer: 600, retailer: 525, distributor: 540, premium: 528 });
  // p-accent in beta--modular-plates: all defaults.
  assert.deepEqual(byId[IDS.accent].price, expectedPrices(2000, DEF));
});

test('fixedRates win on latest row; superseded fixed row uses discount math + previousPrice', async () => {
  const a = makeApp();
  const cat = (await a.api.get('/api/catalog')).json;
  const byId = Object.fromEntries(cat.products.map(p => [p.id, p]));
  assert.deepEqual(byId[IDS.fixed].price, { customer: 924, retailer: 847, distributor: 770, premium: 770 });
  const sup = byId[IDS.superseded];
  assert.deepEqual(sup.price, expectedPrices(1000, LINE));
  assert.deepEqual(sup.previousPrice, { customer: 924, retailer: 847, distributor: 770, premium: 770 });
  assert.equal(sup.history[0].amount, 1000);
  assert.equal(sup.history[0].effectiveFrom, D.mid);
  assert.equal(sup.priceUpdatedOn, D.mid);
});

test('future price not current but upcoming in history; no-current-price product', async () => {
  const a = makeApp();
  const cat = (await a.api.get('/api/catalog')).json;
  const byId = Object.fromEntries(cat.products.map(p => [p.id, p]));
  const fut = byId[IDS.future];
  assert.equal(fut.price.customer, 500);
  assert.equal(fut.history.find(h => h.amount === 550).upcoming, true);
  assert.equal(fut.history.find(h => h.amount === 500).upcoming, false);
  assert.equal(byId[IDS.noprice].price.customer, null);
  assert.equal(byId[IDS.noprice].price.retailer, null);
});

test('products search: filters, multi-term, accent-insensitive, clamping, total', async () => {
  const a = makeApp();
  const byBrand = await a.api.get('/api/products?brandId=alpha');
  assert.ok(byBrand.json.total > 0 && byBrand.json.items.every(p => p.id !== IDS.accent));
  const bySub = await a.api.get('/api/products?subBrandId=beta--modular-plates');
  assert.ok(bySub.json.items.every(p => p.subBrandId === 'beta--modular-plates'));
  const sku = await a.api.get('/api/products?q=ALP-SW-600');
  assert.ok(sku.json.items.some(p => p.id === IDS.def));
  const multi = await a.api.get('/api/products?q=alpha%20basic');
  assert.ok(multi.json.items.some(p => p.id === IDS.def));
  const compact = await a.api.get('/api/products?q=alphabasicswitch');
  assert.ok(compact.json.items.some(p => p.id === IDS.def), 'compact-spacing match');
  // Server search is exact-substring (accent folding happens in the browser index,
  // covered by the Playwright suite); the accented spelling itself must match.
  const accent = await a.api.get('/api/products?q=sûre');
  assert.ok(accent.json.items.some(p => p.id === IDS.accent), 'sûre finds Sûre');
  const code = await a.api.get('/api/products?q=C600');
  assert.ok(code.json.items.some(p => p.id === IDS.def), 'attribute Code match');
  const clamped = await a.api.get('/api/products?limit=0&offset=-5');
  assert.equal(clamped.json.limit, 1); assert.equal(clamped.json.offset, 0);
  const abc = await a.api.get('/api/products?limit=abc');
  assert.equal(abc.json.limit, 100);
  const paged = await a.api.get('/api/products?limit=2&offset=1');
  assert.equal(paged.json.items.length, 2);
  assert.ok(paged.json.total >= 17);
  assertNoLeak(clamped.json, 'products');
});

test('product by id 200/404; hidden -> 404 publicly', async () => {
  const a = makeApp();
  const ok = await a.api.get(`/api/products/${IDS.def}`);
  assert.equal(ok.status, 200); assertNoLeak(ok.json);
  assert.equal((await a.api.get('/api/products/nope')).status, 404);
  assert.equal((await a.api.get(`/api/products/${IDS.inactive}`)).status, 404);
});

test('ETag: If-None-Match -> 304; after admin edit old ETag misses with new prices', async () => {
  const a = makeApp();
  const first = await a.api.get('/api/catalog');
  const etag = first.headers.etag;
  const cached = await a.api.get('/api/catalog', { headers: { 'if-none-match': etag } });
  assert.equal(cached.status, 304);
  await a.login();
  const patch = await a.api.patch(`/api/admin/products/${IDS.def}`, { customerPrice: 777 }, { headers: a.auth() });
  assert.equal(patch.status, 200);
  const after = await a.api.get('/api/catalog', { headers: { 'if-none-match': etag } });
  assert.equal(after.status, 200);
  const p = after.json.products.find(x => x.id === IDS.def);
  assert.equal(p.price.customer, 777);
});
