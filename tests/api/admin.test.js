import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, TEST_PIN } from '../helpers/fakes.js';
import { IDS, D, relDate } from '../fixtures/catalog.js';

test('login: correct PIN works, wrong 401, 5 wrong -> next (even correct) 429, correct resets', async () => {
  const a = makeApp();
  const ip = 'ip-lockout';
  assert.equal((await a.api.post('/api/login', { pin: '0000' }, { ip })).status, 401);
  assert.equal((await a.api.post('/api/login', { pin: TEST_PIN }, { ip })).status, 200);
  // counter reset by success: 4 more wrong are 401, 5th wrong is 401, 6th attempt 429 even correct
  for (let i = 0; i < 5; i++) assert.equal((await a.api.post('/api/login', { pin: '0000' }, { ip })).status, 401, `wrong ${i + 1}`);
  assert.equal((await a.api.post('/api/login', { pin: TEST_PIN }, { ip })).status, 429);
});

test('tampered/expired token rejected; editing-off protected routes 503; logged-out 401 table', async () => {
  const a = makeApp();
  await a.login();
  const tampered = await a.api.get('/api/admin/products', { headers: { Authorization: 'Bearer x.y' } });
  assert.equal(tampered.status, 401);
  const expired = makeApp({ sessionDays: -1 });
  const er = await expired.login();
  assert.equal(er.status, 200);
  assert.equal((await expired.api.get('/api/admin/products', { headers: expired.auth() })).status, 401);

  const routes = [
    ['GET', '/api/admin/products'], ['PATCH', `/api/admin/products/${IDS.def}`],
    ['PUT', '/api/admin/tier-discounts'], ['GET', '/api/admin/prices.csv'],
    ['POST', '/api/admin/import'], ['GET', '/api/admin/backup.json'],
    ['GET', '/api/quotes'], ['POST', '/api/quotes'], ['DELETE', '/api/quotes/0123456789abcdef'],
  ];
  for (const [m, p] of routes) {
    const r = await a.api.handle(m, p, { body: m === 'GET' || m === 'DELETE' ? undefined : {} });
    assert.equal(r.status, 401, `${m} ${p} unauthenticated`);
  }
  const off = makeApp({ adminPin: '' });
  assert.equal((await off.api.get('/api/admin/products')).status, 503);
  assert.equal((await off.api.get('/api/quotes')).status, 503);
});

test('PATCH price appends dated history; same-day reprice clears fixedRates only when amount differs', async () => {
  const a = makeApp(); await a.login();
  // p-fixed: latest row effective D.mid with fixedRates. Reprice same day, same amount -> keep fixed.
  let r = await a.api.patch(`/api/admin/products/${IDS.fixed}`, { customerPrice: 924, effectiveFrom: D.mid }, { headers: a.auth() });
  assert.equal(r.status, 200); assert.equal(r.json.price.retailer, 847);
  // Same day, different amount -> fixedRates cleared, discount math (line 12.5%).
  r = await a.api.patch(`/api/admin/products/${IDS.fixed}`, { customerPrice: 1000, effectiveFrom: D.mid }, { headers: a.auth() });
  assert.equal(r.json.price.retailer, 875);
  // New date appends history; previous becomes 1000.
  r = await a.api.patch(`/api/admin/products/${IDS.def}`, { customerPrice: 650, effectiveFrom: relDate(-10) }, { headers: a.auth() });
  assert.equal(r.json.price.customer, 650);
  assert.equal(r.json.previousPrice.customer, 600);
  assert.equal(r.json.history.length, 2);
  // Black-box verify via catalog.
  const cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 650);
});

test('PATCH mrp set/clear, active toggle hides publicly but stays in admin list; validations', async () => {
  const a = makeApp(); await a.login();
  let r = await a.api.patch(`/api/admin/products/${IDS.def}`, { mrp: 999 }, { headers: a.auth() });
  assert.equal(r.json.mrp, 999);
  r = await a.api.patch(`/api/admin/products/${IDS.def}`, { mrp: null }, { headers: a.auth() });
  assert.equal(r.json.mrp, null);
  r = await a.api.patch(`/api/admin/products/${IDS.def}`, { active: false }, { headers: a.auth() });
  assert.equal(r.status, 200);
  assert.equal((await a.api.get(`/api/products/${IDS.def}`)).status, 404);
  const adminList = await a.api.get('/api/admin/products', { headers: a.auth() });
  assert.ok(adminList.json.items.some(p => p.id === IDS.def));
  assert.equal(adminList.headers['Cache-Control'], 'no-store');

  for (const bad of [{ customerPrice: 0 }, { customerPrice: -5 }, { customerPrice: 100, effectiveFrom: 'nope' }, {}, { unknownOnly: 1 }]) {
    assert.equal((await a.api.patch(`/api/admin/products/${IDS.def}`, bad, { headers: a.auth() })).status, 400, JSON.stringify(bad));
  }
  assert.equal((await a.api.patch('/api/admin/products/nope', { customerPrice: 10 }, { headers: a.auth() })).status, 404);
});

test('PUT tier-discounts: defaults, per-line override, null resets, bounds, unknown line', async () => {
  const a = makeApp(); await a.login();
  let r = await a.api.put('/api/admin/tier-discounts', { discounts: { retailer: 20 } }, { headers: a.auth() });
  assert.equal(r.status, 200);
  let cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.meta.tierDiscounts.retailer, 20);
  // beta--modular-plates product follows new default
  assert.equal(cat.products.find(p => p.id === IDS.accent).price.retailer, 1600);

  r = await a.api.put('/api/admin/tier-discounts', { subBrandId: 'beta--modular-plates', discounts: { retailer: 25 } }, { headers: a.auth() });
  assert.equal(r.status, 200);
  cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.accent).price.retailer, 1500);
  // null removes line override -> back to (new) default 20%
  r = await a.api.put('/api/admin/tier-discounts', { subBrandId: 'beta--modular-plates', discounts: { retailer: null } }, { headers: a.auth() });
  cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.accent).price.retailer, 1600);

  assert.equal((await a.api.put('/api/admin/tier-discounts', { discounts: { retailer: 101 } }, { headers: a.auth() })).status, 400);
  assert.equal((await a.api.put('/api/admin/tier-discounts', { discounts: { retailer: -1 } }, { headers: a.auth() })).status, 400);
  assert.equal((await a.api.put('/api/admin/tier-discounts', { subBrandId: 'nope', discounts: { retailer: 5 } }, { headers: a.auth() })).status, 400);
});

test('backup.json: catalog+quotes, attachment pattern, no-store; prices.csv BOM/columns/hidden included', async () => {
  const a = makeApp(); await a.login();
  const bk = await a.api.get('/api/admin/backup.json', { headers: a.auth() });
  assert.equal(bk.status, 200);
  assert.equal(bk.headers['Cache-Control'], 'no-store');
  assert.match(bk.headers['Content-Disposition'], /attachment; filename="price-list-backup-\d{4}-\d{2}-\d{2}\.json"/);
  assert.ok(bk.json.catalog.products.length > 10);
  assert.ok(Array.isArray(bk.json.quotes));

  const csv = await a.api.get('/api/admin/prices.csv', { headers: a.auth() });
  assert.equal(csv.status, 200);
  assert.match(csv.headers['Content-Disposition'], /attachment; filename="prices-\d{4}-\d{2}-\d{2}\.csv"/);
  assert.ok(csv.text.startsWith('﻿'), 'BOM');
  const header = csv.text.replace(/^﻿/, '').split('\n')[0];
  for (const col of ['brand', 'sub_brand', 'sku', 'name', 'customer_price', 'retailer_price', 'distributor_price', 'premium_price', 'Size (sq mm)', 'Code']) {
    assert.ok(header.includes(col), `header has ${col}`);
  }
  assert.ok(csv.text.includes('ALP-SW-HIDDEN'), 'hidden product included in export');
  // fixed-rate product exports fixed retailer price 847
  const fixedRow = csv.text.split('\n').find(l => l.includes('ALP-SW-924'));
  assert.ok(fixedRow.includes('847'), `fixed rate in csv: ${fixedRow}`);
});
