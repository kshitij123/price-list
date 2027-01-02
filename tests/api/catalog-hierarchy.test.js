// In-memory Brand -> L0 -> L1 -> L2 cascade tree
// (public/js/catalogHierarchy.js): blank levels read Unbranded / Other,
// each dropdown only offers values under the picks above it, in product order.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIERARCHY_LEVELS, hierarchyPath, buildHierarchy, hierarchyChildren,
  filterByHierarchy, normalizeSelection, pruneSelection,
} from '../../public/js/catalogHierarchy.js';

const brands = { nishad: { name: 'Nishad' }, unbranded: { name: 'Unbranded' } };
const subs = {
  'n--sw': { name: 'Switches & Sockets' },
  'n--wire': { name: 'Wire & Cable' },
  'u--sw': { name: 'Switches & Sockets' },
};
const ctxOf = p => ({
  brand: p.brandId === 'nishad' ? brands.nishad : brands.unbranded,
  sub: subs[p.subBrandId],
});

const products = [
  { id: 'n1', name: 'Nishad Switch A', brandId: 'nishad', subBrandId: 'n--sw',
    category: 'Switches & Sockets',
    attributes: { brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches', l2: 'One-Way / Modular Switch' } },
  { id: 'n2', name: 'Nishad Wire', brandId: 'nishad', subBrandId: 'n--wire',
    category: 'Wire & Cable',
    attributes: { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire' } },
  { id: 'n3', name: 'Nishad Switch B', brandId: 'nishad', subBrandId: 'n--sw',
    category: 'Switches & Sockets',
    attributes: { brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches', l2: 'Two-Way Switch' } },
  { id: 'u1', name: '10am Switch', brandId: 'unbranded', subBrandId: 'u--sw',
    category: 'One-Way / Modular Switch', attributes: {} },
  { id: 'u2', name: 'Mystery Part', brandId: 'unbranded', subBrandId: 'u--sw',
    category: null, attributes: { brand: 'Unidentified' } },
];

const root = buildHierarchy(products, ctxOf);

test('levels are Brand, L0, L1, L2 with blank labels', () => {
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.key), ['brand', 'l0', 'l1', 'l2']);
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.label), ['Brand', 'Category', 'Family', 'Type']);
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.blank), ['Unbranded', 'Other', 'Other', 'Other']);
});

test('hierarchyPath uses attributes, falls back to brand/sub, labels blanks', () => {
  assert.deepEqual(hierarchyPath(products[0], ctxOf(products[0])), {
    brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches', l2: 'One-Way / Modular Switch',
  });
  // No attributes at all: brand/sub fill in, l1/l2 get blank label (no category fallback).
  assert.deepEqual(hierarchyPath(products[3], ctxOf(products[3])), {
    brand: 'Unbranded', l0: 'Switches & Sockets', l1: 'Other', l2: 'Other',
  });
  // 'Unidentified' brand becomes Unbranded.
  assert.equal(hierarchyPath(products[4], ctxOf(products[4])).brand, 'Unbranded');
  assert.deepEqual(hierarchyPath(products[4], ctxOf(products[4])), {
    brand: 'Unbranded', l0: 'Switches & Sockets', l1: 'Other', l2: 'Other',
  });
  // Without ctx, attributes fill brand/l0.
  assert.deepEqual(hierarchyPath(products[1]), {
    brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire',
  });
});

test('cascade: root offers both brands; children narrow level by level; deepest returns []', () => {
  assert.equal(root.count, 5);
  assert.deepEqual(hierarchyChildren(root).map(o => o.value), ['Nishad', 'Unbranded']);
  assert.deepEqual(hierarchyChildren(root, { brand: 'Nishad' }).map(o => o.value),
    ['Switches & Sockets', 'Wire & Cable']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable' }).map(o => o.value),
    ['Building Wire']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire' }).map(o => o.value),
    ['Multistrand House Wire']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire' }),
    []);
  // Unbranded branch: l1/l2 collapse to Other.
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Unbranded', l0: 'Switches & Sockets' }).map(o => [o.value, o.count]),
    [['Other', 2]]);
});

test('order: hierarchyChildren returns first-appearance (product) order, not by count', () => {
  // Nishad (3 products) first because n1 appears first; within Nishad, Switches (2) before Wire (1) by appearance too.
  // Stronger check: L2 options under Modular Switches keep product order.
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches' }).map(o => o.value),
    ['One-Way / Modular Switch', 'Two-Way Switch']);
  // Root order is insertion order even though Nishad count > Unbranded would also win by count;
  // reverse-order mini tree proves it is not count-sorted:
  const rev = buildHierarchy([
    { id: 'x1', attributes: { brand: 'Rare', l0: 'A', l1: 'F', l2: 'T' } },
    { id: 'x2', attributes: { brand: 'Common', l0: 'A', l1: 'F', l2: 'T' } },
    { id: 'x3', attributes: { brand: 'Common', l0: 'A', l1: 'F', l2: 'T' } },
    { id: 'x4', attributes: { brand: 'Common', l0: 'A', l1: 'F', l2: 'T' } },
  ]);
  assert.deepEqual(hierarchyChildren(rev).map(o => [o.value, o.count]), [['Rare', 1], ['Common', 3]]);
});

test('filterByHierarchy matches the full prefix and nothing outside it', () => {
  assert.deepEqual(filterByHierarchy(products, {}, ctxOf).map(p => p.id),
    ['n1', 'n2', 'n3', 'u1', 'u2']);
  assert.deepEqual(filterByHierarchy(products, { brand: 'Nishad' }, ctxOf).map(p => p.id), ['n1', 'n2', 'n3']);
  assert.deepEqual(
    filterByHierarchy(products, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire' }, ctxOf).map(p => p.id),
    ['n2']);
  assert.deepEqual(filterByHierarchy(products, { brand: 'No Such Brand' }, ctxOf), []);
});

test('normalizeSelection keeps only the contiguous prefix (deeper picks reset); stale keys ignored', () => {
  assert.deepEqual(normalizeSelection({ brand: 'Nishad', l0: 'Wire & Cable', series: 'Ebem' }),
    { brand: 'Nishad', l0: 'Wire & Cable' });
  assert.deepEqual(normalizeSelection({ l0: 'Wire & Cable' }), {});
  assert.deepEqual(normalizeSelection({}), {});
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', series: 'Ebem' }).map(o => o.value),
    ['Switches & Sockets', 'Wire & Cable']);
});

test('pruneSelection keeps valid prefix and drops stale picks', () => {
  assert.deepEqual(pruneSelection(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire' }),
    { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire' });
  assert.deepEqual(pruneSelection(root, { brand: 'Nishad', l0: 'Gone', l1: 'Building Wire' }), { brand: 'Nishad' });
  assert.deepEqual(pruneSelection(root, { brand: 'Gone' }), {});
  assert.deepEqual(pruneSelection(root, { brand: 'Nishad', series: 'X', colour: 'Y' }), { brand: 'Nishad' });
  assert.deepEqual(pruneSelection(root, {}), {});
  assert.deepEqual(pruneSelection(root, { l0: 'Wire & Cable' }), {});
});

test('empty catalog yields an empty tree, not a crash', () => {
  const empty = buildHierarchy([], ctxOf);
  assert.equal(empty.count, 0);
  assert.deepEqual(hierarchyChildren(empty), []);
  assert.deepEqual(filterByHierarchy([], { brand: 'Nishad' }, ctxOf), []);
  assert.deepEqual(pruneSelection(empty, { brand: 'Nishad' }), {});
});
