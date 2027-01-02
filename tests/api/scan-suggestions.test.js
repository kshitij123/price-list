import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildHierarchy } from '../../public/js/catalogHierarchy.js';
import { buildCatalogIndex } from '../../public/js/catalogIndex.js';
import { suggestionsFor, likelyBrands } from '../../public/js/scanSuggestions.js';

const brandById = new Map([
  ['nishad', { id: 'nishad', name: 'Nishad' }],
  ['alpha', { id: 'alpha', name: 'Alpha' }],
]);
const subById = new Map([
  ['n--sw', { id: 'n--sw', brandId: 'nishad', name: 'Switches' }],
  ['n--wire', { id: 'n--wire', brandId: 'nishad', name: 'Wires' }],
  ['a--sw', { id: 'a--sw', brandId: 'alpha', name: 'Switches' }],
]);
const products = [
  { id: 'n1', name: 'Nishad 6 amp switch', subBrandId: 'n--sw', category: 'Switches', attributes: { l1: 'Modular', l2: 'One Way' } },
  { id: 'n2', name: 'Nishad 16 amp switch', subBrandId: 'n--sw', category: 'Switches', attributes: { l1: 'Modular', l2: 'Two Way' } },
  { id: 'n3', name: 'Nishad wire 1.5', subBrandId: 'n--wire', category: 'Wires', attributes: { l1: 'House Wire', l2: 'Single' } },
  { id: 'a1', name: 'Alpha 6 amp switch', subBrandId: 'a--sw', category: 'Switches', attributes: { l1: 'Modular', l2: 'One Way' } },
];
const root = buildHierarchy(products, subById, brandById);
const index = buildCatalogIndex(products, subById, brandById);
const entries = index.map((r) => ({ id: r.product.id, name: r.product.name, hay: r.hay, brandName: brandById.get(subById.get(r.product.subBrandId).brandId).name, product: r.product }));
const productById = new Map(products.map((p) => [p.id, p]));
const line = (over = {}) => ({ text: 'switch', size: '6 amp', hierarchy: {}, searchText: '', ...over });

test('closed with nothing picked, even with an alias', () => {
  const r = suggestionsFor({ line: line(), root, entries, productById, aliasId: 'n1' });
  assert.equal(r.open, false);
  assert.deepEqual(r.products, []);
});

test('open after brand; each level narrows', () => {
  const r1 = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad' } }), root, entries, productById });
  assert.equal(r1.open, true);
  assert.ok(r1.products.every((p) => ['n1', 'n2', 'n3'].includes(p.id)));
  const r2 = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad', l0: 'Switches' } }), root, entries, productById });
  assert.ok(r2.products.every((p) => ['n1', 'n2'].includes(p.id)) && r2.products.length >= 1);
  const r3 = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad', l0: 'Switches', l1: 'Modular', l2: 'Two Way' } }), root, entries, productById });
  assert.deepEqual(r3.products.map((p) => p.id), ['n2']);
});

test('search works without a brand and stays inside a picked brand', () => {
  const r = suggestionsFor({ line: line({ searchText: 'alpha switch' }), root, entries, productById });
  assert.equal(r.open, true);
  assert.equal(r.products[0].id, 'a1');
  const inside = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad' }, searchText: 'alpha switch' }), root, entries, productById });
  assert.ok(!inside.products.some((p) => p.id === 'a1'));
});

test('alias first only when open and no query; alias does not open gate alone', () => {
  const r = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad' } }), root, entries, productById, aliasId: 'n2' });
  assert.equal(r.products[0].id, 'n2');
  const withQuery = suggestionsFor({ line: line({ hierarchy: { brand: 'Nishad' }, searchText: '6 amp' }), root, entries, productById, aliasId: 'n2' });
  assert.notEqual(withQuery.products[0]?.id, 'n2');
});

test('no-match rules: typed query empty, handwriting whole pool', () => {
  const typed = suggestionsFor({ line: line({ searchText: 'zzzznope' }), root, entries, productById });
  assert.equal(typed.open, true);
  assert.deepEqual(typed.products, []);
  const hand = suggestionsFor({ line: line({ text: 'zzzznope', size: '', hierarchy: { brand: 'Nishad', l0: 'Switches' } }), root, entries, productById });
  assert.deepEqual(hand.products.map((p) => p.id).sort(), ['n1', 'n2']);
});

test('likelyBrands orders brand picker, limit 6, deduped', () => {
  const brands = likelyBrands({ line: { text: '6 amp switch' }, entries, root });
  assert.ok(brands.length >= 1 && brands.length <= 6);
  assert.equal(new Set(brands).size, brands.length);
  assert.ok(brands.includes('Nishad') || brands.includes('Alpha'));
});
