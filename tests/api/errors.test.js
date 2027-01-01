import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers/fakes.js';
import { IDS } from '../fixtures/catalog.js';

test('unknown API route -> 404 JSON', async () => {
  const a = makeApp();
  const r = await a.api.get('/api/nope');
  assert.equal(r.status, 404);
  assert.equal(r.json.error, 'Not found');
});

test('invalid JSON body -> 400; wrong content-type -> 415', async () => {
  const a = makeApp();
  const bad = await a.api.handle('POST', '/api/login', { rawBody: '{oops', contentType: 'application/json' });
  assert.equal(bad.status, 400);
  const wt = await a.api.handle('POST', '/api/login', { rawBody: '{}', contentType: 'text/plain' });
  assert.equal(wt.status, 415);
});

test('oversized JSON -> 413 at default 256KB limit (login probe); import limit is larger', async () => {
  const a = makeApp(); await a.login();
  const big = JSON.stringify({ pin: 'x'.repeat(300 * 1024) });
  const r = await a.api.handle('POST', '/api/login', { rawBody: big, contentType: 'application/json' });
  assert.equal(r.status, 413);
  // same size is fine for import (8MB limit) -> reaches handler (ok:false, no rows)
  const imp = await a.api.handle('POST', '/api/admin/import', {
    rawBody: JSON.stringify({ csv: 'x'.repeat(300 * 1024), dryRun: true }),
    contentType: 'application/json', headers: a.auth(),
  });
  assert.equal(imp.status, 200);
  assert.equal(imp.json.ok, false);
});

test('hidden product: public 404, admin visible; malformed scan job id -> generic 404 (no Sarvam call)', async () => {
  const a = makeApp(); await a.login();
  assert.equal((await a.api.get(`/api/products/${IDS.inactive}`)).status, 404);
  const admin = await a.api.get('/api/admin/products', { headers: a.auth() });
  assert.ok(admin.json.items.some(p => p.id === IDS.inactive));
  const before = a.sarvam.calls.length;
  const job = await a.api.get('/api/scan/jobs/!!!bad');
  assert.equal(job.status, 404);
  assert.equal(a.sarvam.calls.length, before, 'malformed job id never reaches Sarvam');
});

test('empty catalog edge: fixture with zero products serves empty shapes', async () => {
  const a = makeApp({ catalogOpts: { empty: true } });
  const cat = await a.api.get('/api/catalog');
  assert.equal(cat.status, 200);
  assert.equal(cat.json.products.length, 0);
  const list = await a.api.get('/api/products?q=anything');
  assert.equal(list.status, 200);
  assert.equal(list.json.total, 0);
  assert.deepEqual(list.json.items, []);
});
