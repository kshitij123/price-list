// Single-builder hierarchy (Phase 1): buildHierarchy over catalogTree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIERARCHY_LEVELS, buildHierarchy, hierarchyChildren,
  normalizeSelection, pruneSelection, productsFor,
} from '../../public/js/catalogHierarchy.js';

const brandById = new Map([
  ['nishad', { id: 'nishad', name: 'Nishad' }],
  ['unbranded', { id: 'unbranded', name: 'Unbranded' }],
]);
const subById = new Map([
  ['n--sw', { id: 'n--sw', brandId: 'nishad', name: 'Switches & Sockets' }],
  ['n--wire', { id: 'n--wire', brandId: 'nishad', name: 'Wire & Cable' }],
  ['u--sw', { id: 'u--sw', brandId: 'unbranded', name: 'Switches & Sockets' }],
]);
const products = [
  { id: 'n1', name: 'Nishad Switch A', subBrandId: 'n--sw', category: 'Switches & Sockets', attributes: { l1: 'Modular Switches', l2: 'One-Way / Modular Switch' } },
  { id: 'n2', name: 'Nishad Wire', subBrandId: 'n--wire', category: 'Wire & Cable', attributes: { l1: 'Building Wire', l2: 'Multistrand House Wire' } },
  { id: 'n3', name: 'Nishad Switch B', subBrandId: 'n--sw', category: 'Switches & Sockets', attributes: { l1: 'Modular Switches', l2: 'Two-Way Switch' } },
  { id: 'u1', name: '10am Switch', subBrandId: 'u--sw', category: 'Switches & Sockets', attributes: {} },
  { id: 'u2', name: 'Mystery Part', subBrandId: 'u--sw', category: null, attributes: {} },
];
const root = buildHierarchy(products, subById, brandById);

test('levels are Brand, L0, L1, L2', () => {
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.key), ['brand', 'l0', 'l1', 'l2']);
});

test('parent-equal level skipped: l1 named like l0 collapses', () => {
  const prods = [
    { id: 'a1', subBrandId: 'n--sw', name: 'A', category: 'X', attributes: { l1: 'Switches & Sockets', l2: 'One-Way' } },
  ];
  const r = buildHierarchy(prods, subById, brandById);
  // Brand -> Switches & Sockets (l0) -> One-Way should appear as l1 key (depth-shifted)
  const brands = hierarchyChildren(r);
  assert.equal(brands[0].value, 'Nishad');
  const cats = hierarchyChildren(r, { brand: 'Nishad' });
  assert.deepEqual(cats.map(o => o.value), ['Switches & Sockets']);
  const fams = hierarchyChildren(r, { brand: 'Nishad', l0: 'Switches & Sockets' });
  assert.deepEqual(fams.map(o => o.value), ['One-Way']);
  assert.equal(fams[0].key, 'l1');
});

test('cascade narrows, Other last for direct products, counts', () => {
  assert.equal(root.count, 5);
  assert.deepEqual(hierarchyChildren(root).map(o => o.value), ['Nishad', 'Unbranded']);
  assert.deepEqual(hierarchyChildren(root, { brand: 'Nishad' }).map(o => o.value), ['Switches & Sockets', 'Wire & Cable']);
  assert.deepEqual(hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable' }).map(o => o.value), ['Building Wire']);
  const ubCats = hierarchyChildren(root, { brand: 'Unbranded' });
  assert.deepEqual(ubCats.map(o => o.value), ['Switches & Sockets']);
  const others = hierarchyChildren(root, { brand: 'Unbranded', l0: 'Switches & Sockets' });
  assert.deepEqual(others, []);
  assert.equal(productsFor(root, { brand: 'Unbranded', l0: 'Switches & Sockets' }).length, 2);
});

test('duplicate sibling names merged', () => {
  const subs2 = new Map([
    ['b1--x', { id: 'b1--x', brandId: 'nishad', name: 'Same Line' }],
    ['b2--x', { id: 'b2--x', brandId: 'unbranded', name: 'Same Line' }],
  ]);
  // Two brands each with "Same Line" are different parents, not siblings.
  // Duplicate within same brand:
  const subs3 = new Map([
    ['n--a', { id: 'n--a', brandId: 'nishad', name: 'Dup' }],
    ['n--b', { id: 'n--b', brandId: 'nishad', name: 'Dup' }],
  ]);
  const prods = [
    { id: 'd1', subBrandId: 'n--a', name: 'D1', category: 'C', attributes: { l1: 'F1' } },
    { id: 'd2', subBrandId: 'n--b', name: 'D2', category: 'C', attributes: { l1: 'F2' } },
  ];
  const r = buildHierarchy(prods, subs3, brandById);
  const cats = hierarchyChildren(r, { brand: 'Nishad' });
  assert.deepEqual(cats.map(o => o.value), ['Dup']);
  assert.equal(cats[0].count, 2);
  assert.deepEqual(productsFor(r, { brand: 'Nishad', l0: 'Dup' }).map(p => p.id).sort(), ['d1', 'd2']);
});

test('productsFor happy, empty and missing paths', () => {
  assert.equal(productsFor(root, {}).length, 5);
  assert.deepEqual(productsFor(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire' }).map(p => p.id), ['n2']);
  assert.deepEqual(productsFor(root, { brand: 'Nope' }), []);
  assert.deepEqual(productsFor(root, { brand: 'Nishad', l0: 'Gone' }), []);
});

test('normalizeSelection / pruneSelection', () => {
  assert.deepEqual(normalizeSelection({ brand: 'Nishad', l0: 'Wire & Cable', series: 'Ebem' }), { brand: 'Nishad', l0: 'Wire & Cable' });
  assert.deepEqual(normalizeSelection({ l0: 'Wire & Cable' }), {});
  assert.deepEqual(pruneSelection(root, { brand: 'Nishad', l0: 'Gone', l1: 'Building Wire' }), { brand: 'Nishad' });
  assert.deepEqual(pruneSelection(root, { brand: 'Gone' }), {});
});

test('empty catalog yields empty tree', () => {
  const empty = buildHierarchy([], subById, brandById);
  assert.equal(empty.count, 0);
  assert.deepEqual(hierarchyChildren(empty), []);
  assert.deepEqual(productsFor(empty, { brand: 'Nishad' }), []);
  assert.deepEqual(pruneSelection(empty, { brand: 'Nishad' }), {});
});

test('category fallback when no l1/l2', () => {
  const prods = [{ id: 'c1', subBrandId: 'n--sw', name: 'C1', category: 'FallbackCat', attributes: {} }];
  const r = buildHierarchy(prods, subById, brandById);
  const cats = hierarchyChildren(r, { brand: 'Nishad' });
  assert.deepEqual(cats.map(o => o.value), ['Switches & Sockets']);
  const fams = hierarchyChildren(r, { brand: 'Nishad', l0: 'Switches & Sockets' });
  assert.deepEqual(fams.map(o => o.value), ['FallbackCat']);
});
