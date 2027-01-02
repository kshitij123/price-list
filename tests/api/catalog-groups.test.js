// Pure navigation modules: catalogGroups (subgroups/catalogTree),
// categories.categoryOf shelves, wires.wireInfo classification.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { subgroups, catalogTree } from '../../public/js/catalogGroups.js';
import { categoryOf } from '../../public/js/categories.js';
import { wireInfo } from '../../public/js/wires.js';

test('subgroups: l1+l2 in order; only category fallback; neither -> []; whitespace trimmed', () => {
  assert.deepEqual(subgroups({ attributes: { l1: 'Modular Switches', l2: 'One-Way' }, category: 'Switches & Sockets' }),
    ['Modular Switches', 'One-Way']);
  assert.deepEqual(subgroups({ attributes: { l1: '  Modular Switches  ' }, category: 'Switches' }), ['Modular Switches']);
  assert.deepEqual(subgroups({ attributes: {}, category: ' Building Wire ' }), ['Building Wire']);
  assert.deepEqual(subgroups({ attributes: {}, category: '' }), []);
  assert.deepEqual(subgroups({ category: null }), []);
  assert.deepEqual(subgroups({ attributes: { l1: '   ', l2: '' }, category: 'Cat' }), ['Cat']);
});

test('catalogTree: Brand > line > l1 > l2, parent-equal skipped, early-ending Other, product order', () => {
  const brands = new Map([
    ['ba', { id: 'ba', name: 'BrandA' }],
    ['bb', { id: 'bb', name: 'BrandB' }],
  ]);
  const lines = new Map([
    ['ba--sw', { id: 'ba--sw', name: 'Switches & Sockets', brandId: 'ba' }],
    ['ba--wire', { id: 'ba--wire', name: 'Wire & Cable', brandId: 'ba' }],
    ['bb--light', { id: 'bb--light', name: 'Lighting', brandId: 'bb' }],
  ]);
  const P = (id, subBrandId, attributes, category) => ({ id, subBrandId, attributes, category, name: id });
  const products = [
    P('p1', 'ba--sw', { l1: 'Fam1', l2: 'Type1' }, 'Switches & Sockets'),
    P('p2', 'ba--sw', { l1: 'Fam1', l2: 'Type2' }, 'Switches & Sockets'),
    P('p3', 'ba--sw', { l1: 'Fam2', l2: 'Type1' }, 'Switches & Sockets'),
    P('p4', 'ba--wire', {}, 'Building Wire'),
    P('p5', 'bb--light', { l1: 'Lighting', l2: 'Bulb' }, 'Lighting'),
    P('p6', 'ba--sw', {}, ''),
  ];
  const root = catalogTree(products, lines, brands, true, false);
  assert.deepEqual(root.children.map(c => c.name), ['BrandA', 'BrandB']);
  const brandA = root.children[0];
  assert.deepEqual(brandA.children.map(c => c.name), ['Switches & Sockets', 'Wire & Cable']);
  const sw = brandA.children[0];
  // Fam1, Fam2 in product order, then Other bucket for p6 which ends at line level.
  assert.deepEqual(sw.children.map(c => c.name), ['Fam1', 'Fam2', 'Other']);
  assert.deepEqual(sw.children[0].children.map(c => c.name), ['Type1', 'Type2']);
  assert.deepEqual(sw.children[0].children[0].items.map(p => p.id), ['p1']);
  assert.deepEqual(sw.children[2].items.map(p => p.id), ['p6']);
  // p5: l1 equals line name 'Lighting' -> skipped, so Bulb sits directly under Lighting line.
  const brandB = root.children[1];
  assert.equal(brandB.children[0].name, 'Lighting');
  assert.deepEqual(brandB.children[0].children.map(c => c.name), ['Bulb']);
  assert.deepEqual(brandB.children[0].children[0].items.map(p => p.id), ['p5']);
  // p4 fallback category becomes the level under Wire & Cable.
  const wire = brandA.children[1];
  assert.deepEqual(wire.children.map(c => c.name), ['Building Wire']);
});

test('categoryOf: L0 table', () => {
  const cases = [
    ['Wire & Cable', 'wires'],
    ['Switches & Sockets', 'switches'],
    ['Lighting – Bulb / Lamp', 'lighting'],
    ['Fans & Ventilation', 'appliances'],
    ['Distribution & Protection', 'switchgear'],
    ['Boards & Panels', 'switchgear'],
    ['Electrical Accessories', 'fixings'],
    ['Pipes & Conduit', 'fixings'],
    ['Tools & Hardware', 'fixings'],
    ['Heating Appliances', 'appliances'],
    ['Other Electrical Item', 'other'],
  ];
  for (const [l0, expected] of cases) {
    assert.equal(categoryOf({ attributes: { l0 } }, { name: l0 }), expected, l0);
  }
  // Decorative L1 under Wire & Cable wins over wires.
  assert.equal(categoryOf({ attributes: { l0: 'Wire & Cable', l1: 'Decorative Lighting' } }, { name: 'Wire & Cable' }), 'decorative');
  assert.equal(categoryOf({ attributes: { l0: 'Something', l2: 'Insulation Tape' } }, { name: 'Something' }), 'tape');
  // Fixture-style: no attributes, line name only.
  assert.equal(categoryOf({ attributes: {}, category: 'Switchgear' }, { name: 'Cable Nail Clips' }), 'fixings');
});

test('wireInfo: l1 Building Wire -> wire, size/metres, series=l2; management excluded; power cable; fixture-style', () => {
  const subWire = { name: 'Wire & Cable', brandId: 'nishad' };
  const w = wireInfo(
    { name: 'Finolux 1.5mm Multistand Wire', unit: '90 m coil', attributes: { l1: 'Building Wire', l2: 'House Wire' } },
    subWire);
  assert.equal(w.family, 'wire');
  assert.equal(w.size, 1.5);
  assert.equal(w.metres, 90);
  assert.equal(w.series, 'House Wire');

  assert.equal(wireInfo(
    { name: 'Cable Nail Clips 40 mm', unit: 'Pcs', attributes: { l1: 'Cable Management', l2: 'Clips' } },
    subWire), null);

  const c = wireInfo(
    { name: 'Finolux Armoured Cable 2.5 mm', unit: '100 m coil', attributes: { l1: 'Power Cable', l2: 'Armoured' } },
    subWire);
  assert.equal(c.family, 'cable');
  assert.equal(c.size, 2.5);
  assert.equal(c.series, 'Armoured');

  const f = wireInfo(
    { name: 'Beta Aluminium 2 Core Cable 1.5 mm²', unit: '100 yd coil', attributes: {} },
    { name: 'Aluminium 2 Core Cable', brandId: 'beta' });
  assert.equal(f.family, 'cable');
  assert.equal(f.size, 1.5);
  assert.equal(f.series, 'Aluminium 2 Core Cable');
  assert.ok(Math.abs(f.metres - 91.44) < 0.001);
});
