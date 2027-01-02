// Build script (scripts/build-catalog-from-inventory.js) via CLI spawn in temp dirs,
// plus an in-app load check with the built catalog.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { inventoryCsv, inventoryRow, INVENTORY_HEADER } from '../fixtures/inventory.js';
import { makeApp } from '../helpers/fakes.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');

function tmp() { return fs.mkdtempSync(path.join(os.tmpdir(), 'pl-build-')); }

function runBuild(csvText, { previous, date = '2027-01-02' } = {}) {
  const dir = tmp();
  const csvPath = path.join(dir, 'inv.csv');
  const outPath = path.join(dir, 'out.json');
  const prevPath = path.join(dir, 'prev.json');
  fs.writeFileSync(csvPath, csvText);
  fs.writeFileSync(prevPath, JSON.stringify(previous ?? { dataRevision: 9, tierDiscounts: { retailer: 5, distributor: 10, premium: 12 }, brands: [{ id: 'nishad', logoUrl: '/images/nishad-logo.jpg' }], subBrands: [], products: [] }));
  const r = spawnSync(process.execPath, [path.join(root, 'scripts/build-catalog-from-inventory.js'), csvPath, '--out', outPath, '--previous', prevPath, '--date', date], { cwd: root, encoding: 'utf8' });
  const exists = fs.existsSync(outPath);
  return { ...r, outPath, dir, doc: exists ? JSON.parse(fs.readFileSync(outPath, 'utf8')) : null, exists };
}

test('happy path: brand order, ids, attributes, prices, revision, logo carry-over, Other group last', () => {
  const csv = inventoryCsv([
    inventoryRow({ 'Item Name': 'Nishad Wire A', 'SKU': 'NIS-1', 'Attr: Code': 'C1' }),
    inventoryRow({ 'Item Name': 'L&T Cable', 'SKU': 'LT-1', 'Brand': 'L&T', 'Customer price': '250' }),
    inventoryRow({ 'Item Name': 'Generic Thing', 'SKU': 'UNB-1', 'Brand': 'Unbranded', 'Customer price': '', 'Active': 'false' }),
    inventoryRow({ 'Item Name': 'Nishad Mystery', 'SKU': 'NIS-2', 'Level 3': 'Other / Unclassified', 'Level 4': 'Electrical Product – Manual Review', 'Customer price': '50' }),
  ]);
  const r = runBuild(csv);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /4 products \(3 priced, 1 hidden\)/);
  const doc = r.doc;
  assert.deepEqual(doc.brands.map(b => b.id), ['nishad', 'l-t', 'unbranded']);
  assert.equal(doc.brands[0].logoUrl, '/images/nishad-logo.jpg');
  assert.equal(doc.brands[1].logoUrl, null);
  assert.equal(doc.dataRevision, 10);
  assert.equal(doc.updatedAt, '2027-01-02');
  const sub = doc.subBrands.find(s => s.id === 'nishad--wire-cable');
  assert.ok(sub, 'subBrand nishad--wire-cable exists');
  assert.equal(sub.brandId, 'nishad');
  const p1 = doc.products.find(p => p.sku === 'NIS-1');
  assert.deepEqual(p1.attributes, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'House Wire', Code: 'C1' });
  assert.deepEqual(p1.prices, [{ tier: 'customer', amount: 100, effectiveFrom: '2027-01-02' }]);
  assert.deepEqual(p1.tags, ['House Wire']);
  const unpriced = doc.products.find(p => p.sku === 'UNB-1');
  assert.equal(unpriced.active, false);
  assert.deepEqual(unpriced.prices, []);
  // Other / Unclassified group sorts after Building Wire within Nishad.
  const nishadProducts = doc.products.filter(p => p.subBrandId.startsWith('nishad--'));
  assert.equal(nishadProducts.at(-1).sku, 'NIS-2');
});

test('errors exit 1, write nothing, message contains line number', () => {
  const cases = [
    ['missing header column', inventoryCsv([inventoryRow()], { header: INVENTORY_HEADER.filter(h => h !== 'Level 4') }), /Missing column: Level 4/],
    ['duplicate SKU', inventoryCsv([inventoryRow(), inventoryRow()]), /Line 3 \(W-1\): duplicate SKU/],
    ['blank Level 4', inventoryCsv([inventoryRow({ 'Level 4': '' })]), /Line 2 \(W-1\): Level 4 is empty/],
    ['price 0', inventoryCsv([inventoryRow({ 'Customer price': '0' })]), /Line 2 \(W-1\): Customer price/],
    ['non-numeric MRP', inventoryCsv([inventoryRow({ 'MRP': 'abc' })]), /Line 2 \(W-1\): MRP/],
  ];
  for (const [name, csv, pattern] of cases) {
    const r = runBuild(csv);
    assert.equal(r.status, 1, name);
    assert.equal(r.exists, false, name + ' writes nothing');
    assert.match(r.stderr, pattern, name);
  }
});

test('built catalog loads in the app: GET /api/catalog 200 with only active products', async () => {
  const csv = inventoryCsv([
    inventoryRow({ 'Item Name': 'Nishad Wire A', 'SKU': 'NIS-1' }),
    inventoryRow({ 'Item Name': 'Generic Thing', 'SKU': 'UNB-1', 'Brand': 'Unbranded', 'Customer price': '', 'Active': 'false' }),
  ]);
  const r = runBuild(csv);
  assert.equal(r.status, 0, r.stderr);
  const a = makeApp({ catalog: r.doc });
  const res = await a.api.get('/api/catalog');
  assert.equal(res.status, 200);
  assert.deepEqual(res.json.products.map(p => p.sku), ['NIS-1']);
});
