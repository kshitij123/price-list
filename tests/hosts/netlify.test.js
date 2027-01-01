import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { makeHandler } from '../../netlify/functions/api.mjs';
import { fakeBlobStore, TEST_PIN } from '../helpers/fakes.js';
import { buildCatalog, IDS } from '../fixtures/catalog.js';

let savedEnv;
beforeEach(() => {
  savedEnv = { ...process.env };
  delete process.env.SESSION_SECRET;
  process.env.ADMIN_PIN = TEST_PIN;
  delete process.env.SESSION_DAYS;
});
afterEach(() => { process.env = savedEnv; });

const call = (handler, method, p, { body, headers = {}, ip = '1.2.3.4' } = {}) => handler(new Request(`http://localhost${p}`, {
  method,
  headers: body ? { 'content-type': 'application/json', ...headers } : headers,
  body: body === undefined ? undefined : JSON.stringify(body),
}), { ip });
async function json(res) { return res.json(); }

async function login(handler) {
  const r = await call(handler, 'POST', '/api/login', { body: { pin: TEST_PIN } });
  assert.equal(r.status, 200);
  return (await r.json()).token;
}

test('first request seeds; second instance does not re-seed (mutation survives)', async () => {
  const store = fakeBlobStore();
  const seed = buildCatalog();
  const h1 = makeHandler({ getStoreImpl: () => store, seed });
  const cat1 = await json(await call(h1, 'GET', '/api/catalog'));
  assert.equal(cat1.products.find(p => p.id === IDS.def).price.customer, 600);

  // Mutate stored catalog directly (as an in-app edit would persist it).
  const stored = await store.get('catalog', { type: 'json' });
  stored.products.find(p => p.id === IDS.def).prices = [{ tier: 'customer', amount: 4242, effectiveFrom: '2026-01-01' }];
  await store.setJSON('catalog', stored);

  const h2 = makeHandler({ getStoreImpl: () => store, seed });
  const cat2 = await json(await call(h2, 'GET', '/api/catalog'));
  assert.equal(cat2.products.find(p => p.id === IDS.def).price.customer, 4242, 'no re-seed on second instance');
});

test('dataRevision bump replaces catalog but preserves stored quotes; equal/lower leaves alone', async () => {
  const store = fakeBlobStore();
  const seed1 = buildCatalog();
  const h1 = makeHandler({ getStoreImpl: () => store, seed: seed1 });
  const token = await login(h1);
  const auth = { authorization: `Bearer ${token}` };
  const q = await call(h1, 'POST', '/api/quotes', { body: { name: 'Keep me', items: [{ productId: IDS.def, qty: 1 }] }, headers: auth });
  assert.equal(q.status, 201);
  const quoteId = (await q.json()).id;

  const seed2 = buildCatalog();
  seed2.dataRevision = 2;
  seed2.products.find(p => p.id === IDS.def).prices = [{ tier: 'customer', amount: 9999, effectiveFrom: '2026-01-01' }];
  const h2 = makeHandler({ getStoreImpl: () => store, seed: seed2 });
  const cat2 = await json(await call(h2, 'GET', '/api/catalog'));
  assert.equal(cat2.products.find(p => p.id === IDS.def).price.customer, 9999, 'higher revision replaces catalog');

  const token2 = await login(h2);
  const quotes = await json(await call(h2, 'GET', '/api/quotes', { headers: { authorization: `Bearer ${token2}` } }));
  assert.deepEqual(quotes.items.map(x => x.id), [quoteId], 'quotes preserved across catalog replacement');

  const seedLow = buildCatalog(); // dataRevision 1 < stored 2
  const h3 = makeHandler({ getStoreImpl: () => store, seed: seedLow });
  const cat3 = await json(await call(h3, 'GET', '/api/catalog'));
  assert.equal(cat3.products.find(p => p.id === IDS.def).price.customer, 9999, 'lower revision leaves stored catalog alone');
});

test('body over adapter 6MB limit -> 413 (stricter than Node 8MB)', async () => {
  const store = fakeBlobStore();
  const h = makeHandler({ getStoreImpl: () => store, seed: buildCatalog() });
  const big = JSON.stringify({ pin: 'x'.repeat(6 * 1024 * 1024) });
  const res = await h(new Request('http://localhost/api/login', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: big,
  }), { ip: '1.2.3.4' });
  assert.equal(res.status, 413);
});

test('session secret persisted in store when env absent: login on A verifies on B; onlyIfNew race path', async () => {
  const store = fakeBlobStore();
  const seed = buildCatalog();
  const hA = makeHandler({ getStoreImpl: () => store, seed });
  const token = await login(hA);
  assert.ok(await store.get('session-secret'), 'secret persisted in store');

  const hB = makeHandler({ getStoreImpl: () => store, seed });
  const r = await call(hB, 'GET', '/api/admin/products', { headers: { authorization: `Bearer ${token}` } });
  assert.equal(r.status, 200, 'token from instance A verifies on instance B');

  // Race: secret appears between get and set (onlyIfNew loses) -> handler must use the winner's secret.
  const raceStore = fakeBlobStore();
  const realGet = raceStore.get.bind(raceStore);
  let firstGet = true;
  raceStore.get = async (key, opts) => {
    if (key === 'session-secret' && firstGet) {
      firstGet = false;
      raceStore._data.set('session-secret', 'winner-secret-0123456789abcdef');
      return null; // as if we looked before the winner wrote
    }
    return realGet(key, opts);
  };
  const hRace = makeHandler({ getStoreImpl: () => raceStore, seed });
  const raceToken = await login(hRace);
  const hVerify = makeHandler({ getStoreImpl: () => raceStore, seed });
  // hVerify derives the same winner secret from the store
  const vr = await call(hVerify, 'GET', '/api/admin/products', { headers: { authorization: `Bearer ${raceToken}` } });
  assert.equal(vr.status, 200, 'race loser adopts winner secret via onlyIfNew + re-get');
});

test('blob quote repository CRUD across instances', async () => {
  const store = fakeBlobStore();
  const seed = buildCatalog();
  const h1 = makeHandler({ getStoreImpl: () => store, seed });
  const token = await login(h1);
  const auth = { authorization: `Bearer ${token}` };
  const created = await json(await call(h1, 'POST', '/api/quotes', { body: { name: 'X', items: [{ productId: IDS.def, qty: 1 }] }, headers: auth }));
  const h2 = makeHandler({ getStoreImpl: () => store, seed });
  const token2 = await login(h2);
  const auth2 = { authorization: `Bearer ${token2}` };
  const got = await call(h2, 'GET', `/api/quotes/${created.id}`, { headers: auth2 });
  assert.equal(got.status, 200);
  assert.equal((await call(h2, 'DELETE', `/api/quotes/${created.id}`, { headers: auth2 })).status, 204);
  assert.equal((await call(h2, 'GET', `/api/quotes/${created.id}`, { headers: auth2 })).status, 404);
});
