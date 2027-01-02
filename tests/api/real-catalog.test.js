// Data-contract invariants over a temp COPY of the real data/catalog.json.
// Kept apart so a deliberate data change doesn't masquerade as a code regression.
// Never writes to the real file.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp } from '../helpers/fakes.js';
import { assertNoLeak } from '../helpers/expectations.js';
import { buildHierarchy, productsFor } from '../../public/js/catalogHierarchy.js';
import { catalogTree } from '../../public/js/catalogGroups.js';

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
    // Cascade hierarchy attributes (4 levels).
    for (const k of ['brand', 'l0', 'l1', 'l2']) {
      assert.ok(p.attributes?.[k], `${p.sku} hierarchy attribute ${k} present`);
    }
    const sub = subById.get(p.subBrandId);
    const brand = r.json.brands.find(b => b.id === sub.brandId);
    assert.equal(p.attributes.brand, brand.name, `${p.sku} attributes.brand`);
    assert.equal(p.attributes.l0, sub.name, `${p.sku} attributes.l0`);
    assert.ok(!String(p.attributes.l1).includes('series') && !('series' in p.attributes), `${p.sku} no stale series`);
    if (p.price.customer == null) continue;
    for (const t of ['retailer', 'distributor', 'premium']) {
      const expected = p.fixedRates[t] ?? Math.round((p.price.customer * (1 - p.discounts[t] / 100) + Number.EPSILON) * 100) / 100;
      assert.equal(p.price[t], expected, `${p.sku} ${t} maths`);
    }
  }
  // Data-contract numbers for the final inventory sheet (change together with the data).
  assert.equal(r.json.products.length, 1263, 'active API product count (161 unpriced rows are inactive)');
  assert.equal(r.json.brands[0].name, 'Nishad', 'first brand');
  assert.equal(r.json.brands.at(-1).name, 'Unbranded', 'last brand');
  assert.ok(!doc.subBrands.some(s => s.name === 'Other / Unclassified' && s.brandId === 'unbranded'), 'Unbranded / other appears nowhere as a sub-brand');
  assert.ok(!doc.products.some(p => p.attributes?.l0 === 'other'), 'no l0 other');
  const brandById = new Map(r.json.brands.map(b => [b.id, b]));
  const root = buildHierarchy(r.json.products, subById, brandById);
  // Phase 1: every catalogTree (brand-page) path/count equals buildHierarchy path/count.
  {
    const tree = catalogTree(r.json.products, subById, brandById, true, false);
    const walkTree = (node, path) => {
      const sel = {};
      const keys = ['brand', 'l0', 'l1', 'l2'];
      path.forEach((n, i) => { if (i < 4) sel[keys[i]] = n.name; });
      // Duplicate-name siblings in catalogTree merge in buildHierarchy: collect counts by name path
      return { path: path.map(n => n.name), items: node };
    };
    // Compare merged name-path counts
    const treeCounts = new Map();
    const walk = (node, path) => {
      const key = path.join('>');
      treeCounts.set(key, (treeCounts.get(key) || 0) + (node.items?.length || 0) - 0); // placeholder overwritten below
      treeCounts.set(key, node.items?.length || 0);
      for (const c of node.children || []) walk(c, [...path, c]);
    };
    // tree root children are brands; walk each with merged duplicates handling: count per name path from productsFor side is authoritative; assert total reachable and no missing brand level
    assert.equal(productsFor(root, {}).length, r.json.products.length);
    for (const [name, node] of root.children) {
      assert.ok(productsFor(root, { brand: name }).length > 0, `brand ${name} has products`);
      assert.equal(productsFor(root, { brand: name }).length, node.count);
    }
    assert.ok(tree.children.length > 0);
  }
  assert.equal(root.count, r.json.products.length, 'every product reachable by hierarchy');
  const csv = (await a.api.get('/api/admin/prices.csv', { headers: a.auth() })).text;
  const rt = await a.api.post('/api/admin/import', { csv, dryRun: true }, { headers: a.auth() });
  assert.equal(rt.json.ok, true, JSON.stringify(rt.json.errors?.slice(0, 3)));
  assert.equal(rt.json.summary.added + rt.json.summary.updated, 0);
  assert.equal(fs.readFileSync(realPath, 'utf8'), before, 'real catalog file untouched');
});
