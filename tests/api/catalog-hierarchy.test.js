// In-memory Brand -> L0 -> L1 -> L2 -> Series -> Colour cascade tree
// (public/js/catalogHierarchy.js): blank levels read Unbranded / No Series /
// No Colour, each dropdown only offers values under the picks above it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  HIERARCHY_LEVELS, hierarchyPath, buildHierarchy, hierarchyChildren,
  filterByHierarchy, normalizeSelection,
} from '../../public/js/catalogHierarchy.js';

const brands = { nishad: { name: 'Nishad' }, unbranded: { name: 'Unbranded' } };
const subs = {
  'n--sw': { name: 'Modular Switches' },
  'n--wire': { name: 'Building Wire' },
  'u--sw': { name: 'Modular Switches' },
};
const ctxOf = p => ({
  brand: p.brandId === 'nishad' ? brands.nishad : brands.unbranded,
  sub: subs[p.subBrandId],
});

const products = [
  { id: 'n1', name: 'Nishad 10am Switch Plantinum Flat', brandId: 'nishad', subBrandId: 'n--sw',
    category: 'One-Way / Modular Switch',
    attributes: { brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches', l2: 'One-Way / Modular Switch', series: 'Plantinum', colour: 'No Colour' } },
  { id: 'n2', name: 'Nishad 1.0MM EBEM Wire Red', brandId: 'nishad', subBrandId: 'n--wire',
    category: 'Multistrand House Wire',
    attributes: { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire', series: 'Ebem', colour: 'Red' } },
  { id: 'u1', name: '10am Switch', brandId: 'unbranded', subBrandId: 'u--sw',
    category: 'One-Way / Modular Switch', attributes: {} },
  { id: 'u2', name: 'Mystery Part', brandId: 'unbranded', subBrandId: 'u--sw',
    category: null, attributes: { brand: 'Unidentified', series: '', colour: '' } },
];

const root = buildHierarchy(products, ctxOf);

test('levels are Brand, L0, L1, L2, Series, Colour with blank labels', () => {
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.key), ['brand', 'l0', 'l1', 'l2', 'series', 'colour']);
  assert.deepEqual(HIERARCHY_LEVELS.map(l => l.blank),
    ['Unbranded', 'Unbranded', 'Unbranded', 'Unbranded', 'No Series', 'No Colour']);
});

test('hierarchyPath uses attributes, falls back to brand/sub/category, labels blanks', () => {
  assert.deepEqual(hierarchyPath(products[0], ctxOf(products[0])), {
    brand: 'Nishad', l0: 'Switches & Sockets', l1: 'Modular Switches',
    l2: 'One-Way / Modular Switch', series: 'Plantinum', colour: 'No Colour',
  });
  // No attributes at all: brand/sub/category fill in, the rest get blank labels.
  assert.deepEqual(hierarchyPath(products[2], ctxOf(products[2])), {
    brand: 'Unbranded', l0: 'Unbranded', l1: 'Modular Switches',
    l2: 'One-Way / Modular Switch', series: 'No Series', colour: 'No Colour',
  });
  // 'Unidentified' brand and empty series/colour/l2 become the blank labels.
  const p = hierarchyPath(products[3], ctxOf(products[3]));
  assert.equal(p.brand, 'Unbranded');
  assert.equal(p.l2, 'Unbranded');
  assert.equal(p.series, 'No Series');
});

test('cascade: root offers both brands; children narrow level by level', () => {
  assert.equal(root.count, 4);
  assert.deepEqual(hierarchyChildren(root).map(o => o.value).sort(), ['Nishad', 'Unbranded']);
  assert.deepEqual(hierarchyChildren(root, { brand: 'Nishad' }).map(o => o.value).sort(),
    ['Switches & Sockets', 'Wire & Cable']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable' }).map(o => o.value),
    ['Building Wire']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire' }).map(o => o.value),
    ['Ebem']);
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire', series: 'Ebem' }).map(o => o.value),
    ['Red']);
  // Unbranded branch: series collapses to the single No Series option, count 2.
  const unbrandedSeries = hierarchyChildren(root, { brand: 'Unbranded', l0: 'Unbranded', l1: 'Modular Switches', l2: 'Unbranded' });
  assert.deepEqual(unbrandedSeries.map(o => [o.value, o.count]), [['No Series', 1]]);
});

test('filterByHierarchy matches the full prefix and nothing outside it', () => {
  assert.deepEqual(filterByHierarchy(products, {}, ctxOf).map(p => p.id),
    ['n1', 'n2', 'u1', 'u2']);
  assert.deepEqual(filterByHierarchy(products, { brand: 'Nishad' }, ctxOf).map(p => p.id), ['n1', 'n2']);
  assert.deepEqual(
    filterByHierarchy(products, { brand: 'Nishad', l0: 'Wire & Cable', l1: 'Building Wire', l2: 'Multistrand House Wire', series: 'Ebem', colour: 'Red' }, ctxOf).map(p => p.id),
    ['n2']);
  assert.deepEqual(filterByHierarchy(products, { brand: 'No Such Brand' }, ctxOf), []);
});

test('normalizeSelection keeps only the contiguous prefix (deeper picks reset)', () => {
  assert.deepEqual(normalizeSelection({ brand: 'Nishad', l0: 'Wire & Cable', series: 'Ebem' }),
    { brand: 'Nishad', l0: 'Wire & Cable' }); // series dropped: l1/l2 unset
  assert.deepEqual(normalizeSelection({ l0: 'Wire & Cable' }), {}); // brand unset -> nothing counts
  assert.deepEqual(normalizeSelection({}), {});
  // hierarchyChildren applies the same prefix rule to stray deeper values.
  assert.deepEqual(
    hierarchyChildren(root, { brand: 'Nishad', series: 'Ebem' }).map(o => o.value).sort(),
    ['Switches & Sockets', 'Wire & Cable']);
});

test('empty catalog yields an empty tree, not a crash', () => {
  const empty = buildHierarchy([], ctxOf);
  assert.equal(empty.count, 0);
  assert.deepEqual(hierarchyChildren(empty), []);
  assert.deepEqual(filterByHierarchy([], { brand: 'Nishad' }, ctxOf), []);
});
