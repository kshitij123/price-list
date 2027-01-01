// Data-contract invariants over a temp COPY of the real data/catalog.json.
// Kept apart so a deliberate data change doesn't masquerade as a code regression.
// Never writes to the real file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp } from '../helpers/fakes.js';
import { assertNoLeak } from '../helpers/expectations.js';

const realPath = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'data', 'catalog.json');

test('real catalog loads via API, price maths for every product, no leak, export->import dry-run no-op', async () => {
  const before = fs.readFileSync(realPath, 'utf8');
  const doc = JSON.parse(before);
  const a = makeApp({ catalog: doc });
  await a.login();
  const r = await a.api.get('/api/catalog');
  assert.equal(r.status, 200);
  assertNoLeak(r.json, 'real catalog');
  const subById = new Map(r.json.subBrands.map(s => [s.id, s]));
  for (const p of r.json.products) {
    assert.ok(subById.has(p.subBrandId), `${p.sku} sub-brand exists`);
    // Cascade hierarchy attributes: every level labelled, blanks read
    // Unbranded / No Series / No Colour (catalogHierarchy.js dropdowns).
    for (const k of ['brand', 'l0', 'l1', 'l2', 'series', 'colour']) {
      assert.ok(p.attributes?.[k], `${p.sku} hierarchy attribute ${k} present`);
    }
    if (p.price.customer == null) continue;
    for (const t of ['retailer', 'distributor', 'premium']) {
      const expected = p.fixedRates[t] ?? Math.round((p.price.customer * (1 - p.discounts[t] / 100) + Number.EPSILON) * 100) / 100;
      assert.equal(p.price[t], expected, `${p.sku} ${t} maths`);
    }
  }
  const csv = (await a.api.get('/api/admin/prices.csv', { headers: a.auth() })).text;
  const rt = await a.api.post('/api/admin/import', { csv, dryRun: true }, { headers: a.auth() });
  assert.equal(rt.json.ok, true, JSON.stringify(rt.json.errors?.slice(0, 3)));
  assert.equal(rt.json.summary.added + rt.json.summary.updated, 0);
  assert.equal(fs.readFileSync(realPath, 'utf8'), before, 'real catalog file untouched');
});
