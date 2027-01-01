import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers/fakes.js';
import { IDS } from '../fixtures/catalog.js';

test('create snapshots catalog prices (client prices ignored), invalid tier -> customer, 201', async () => {
  const a = makeApp(); await a.login();
  const r = await a.api.post('/api/quotes', {
    name: 'Test', tier: 'bogus',
    items: [{ productId: IDS.def, qty: 2, unitPrice: 1 }, { productId: IDS.accent, qty: 1 }],
  }, { headers: a.auth() });
  assert.equal(r.status, 201);
  assert.equal(r.json.tier, 'customer');
  const defLine = r.json.lines.find(l => l.productId === IDS.def);
  assert.equal(defLine.unitPrice, 600, 'server snapshot, not client 1');
  assert.equal(r.json.total, 600 * 2 + 2000);
  assert.match(r.json.id, /^[a-f0-9]{16}$/);
});

test('unknown/inactive products dropped; duplicates not deduped; null-price snapshots 0 contribution', async () => {
  const a = makeApp(); await a.login();
  const r = await a.api.post('/api/quotes', {
    name: 'X', tier: 'customer',
    items: [
      { productId: 'nope', qty: 1 },
      { productId: IDS.inactive, qty: 1 },
      { productId: IDS.def, qty: 1 },
      { productId: IDS.def, qty: 1 },
      { productId: IDS.noprice, qty: 3 },
    ],
  }, { headers: a.auth() });
  assert.equal(r.status, 201);
  assert.equal(r.json.lines.length, 3, 'unknown+inactive dropped, dup kept, noprice kept');
  const np = r.json.lines.find(l => l.productId === IDS.noprice);
  assert.equal(np.unitPrice, null);
  assert.equal(r.json.total, 1200);
});

test('validation: empty/all-unknown 400, qty bounds, fractional floors, 300-line cap', async () => {
  const a = makeApp(); await a.login();
  const bad = [
    { name: 'x', items: [] },
    { name: 'x', items: [{ productId: 'nope', qty: 1 }] },
    { name: 'x', items: [{ productId: IDS.def, qty: 0 }] },
    { name: 'x', items: [{ productId: IDS.def, qty: -2 }] },
    { name: 'x', items: [{ productId: IDS.def, qty: 'abc' }] },
    { name: 'x', items: [{ productId: IDS.def, qty: 100001 }] },
    { name: 'x', items: Array.from({ length: 301 }, () => ({ productId: IDS.def, qty: 1 })) },
  ];
  for (const b of bad) {
    assert.equal((await a.api.post('/api/quotes', b, { headers: a.auth() })).status, 400, JSON.stringify(b.items?.length));
  }
  const frac = await a.api.post('/api/quotes', { name: 'x', items: [{ productId: IDS.def, qty: 2.9 }] }, { headers: a.auth() });
  assert.equal(frac.status, 201);
  assert.equal(frac.json.lines[0].qty, 2, 'fractional qty floors');
});

test('update preserves id/createdAt, bumps updatedAt, re-snapshots; unknown id 404 even invalid body', async () => {
  const a = makeApp(); await a.login();
  const created = (await a.api.post('/api/quotes', { name: 'A', tier: 'retailer', items: [{ productId: IDS.def, qty: 1 }] }, { headers: a.auth() })).json;
  assert.equal(created.lines[0].unitPrice, 525);
  await a.api.patch(`/api/admin/products/${IDS.def}`, { customerPrice: 1000 }, { headers: a.auth() });
  const upd = await a.api.put(`/api/quotes/${created.id}`, { name: 'B', tier: 'retailer', items: [{ productId: IDS.def, qty: 3 }] }, { headers: a.auth() });
  assert.equal(upd.status, 200);
  assert.equal(upd.json.id, created.id);
  assert.equal(upd.json.createdAt, created.createdAt);
  assert.ok(upd.json.updatedAt >= created.updatedAt);
  assert.equal(upd.json.lines[0].unitPrice, 875, 're-snapshot at new price (12.5% line discount)');
  assert.equal((await a.api.put('/api/quotes/0123456789abcdef', {}, { headers: a.auth() })).status, 404);
});

test('CRUD round trip, newest first, delete 204 then 404, persistence across fresh app on same files', async () => {
  const a = makeApp(); await a.login();
  const q1 = (await a.api.post('/api/quotes', { name: 'First', items: [{ productId: IDS.def, qty: 1 }] }, { headers: a.auth() })).json;
  await new Promise(r => setTimeout(r, 10)); // distinct updatedAt so newest-first ordering is observable
  const q2 = (await a.api.post('/api/quotes', { name: 'Second', items: [{ productId: IDS.accent, qty: 1 }] }, { headers: a.auth() })).json;
  const list = await a.api.get('/api/quotes', { headers: a.auth() });
  assert.equal(list.headers['Cache-Control'], 'no-store');
  assert.equal(list.json.items[0].id, q2.id, 'newest first');
  assert.equal((await a.api.get(`/api/quotes/${q1.id}`, { headers: a.auth() })).status, 200);
  assert.equal((await a.api.del(`/api/quotes/${q1.id}`, { headers: a.auth() })).status, 204);
  assert.equal((await a.api.get(`/api/quotes/${q1.id}`, { headers: a.auth() })).status, 404);
  assert.equal((await a.api.del(`/api/quotes/${q1.id}`, { headers: a.auth() })).status, 404);

  const b = makeApp({ tmpDir: a.tmpDir, writeCatalog: false, catalog: undefined });
  await b.login();
  const list2 = await b.api.get('/api/quotes', { headers: b.auth() });
  assert.deepEqual(list2.json.items.map(q => q.id), [q2.id], 'quotes persisted on disk');
});
