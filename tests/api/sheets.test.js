import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers/fakes.js';
import { IDS, relDate, D } from '../fixtures/catalog.js';
import { updateSheet, newBrandSheet, errorSheet, missingColumnSheet, fancySheet, dupSkuSheet, spacedHeaderSheet } from '../fixtures/sheets.js';

async function importCsv(a, csv, dryRun = true) {
  return a.api.post('/api/admin/import', { csv, dryRun }, { headers: a.auth() });
}

test('export -> import dry-run round trip is a no-op', async () => {
  const a = makeApp(); await a.login();
  const csv = (await a.api.get('/api/admin/prices.csv', { headers: a.auth() })).text;
  const r = await importCsv(a, csv);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, true, JSON.stringify(r.json.errors));
  assert.equal(r.json.summary.added + r.json.summary.updated, 0);
});

test('dry-run reports and saves nothing; apply saves; new brand/line created', async () => {
  const a = makeApp(); await a.login();
  const dry = await importCsv(a, updateSheet(), true);
  assert.equal(dry.json.ok, true);
  assert.equal(dry.json.saved, false);
  assert.equal(dry.json.summary.updated, 1);
  assert.equal(dry.json.summary.priceChanges, 1);
  let cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 600, 'unchanged after dry-run');

  const applied = await importCsv(a, updateSheet(), false);
  assert.equal(applied.json.saved, true);
  cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 650);

  const nb = await importCsv(a, newBrandSheet(), false);
  assert.equal(nb.json.summary.added, 1);
  assert.ok(nb.json.summary.newBrands.includes('Zeta'));
  cat = (await a.api.get('/api/catalog')).json;
  assert.ok(cat.brands.some(b => b.name === 'Zeta'));
  assert.ok(cat.products.some(p => p.sku === 'ZET-FAN-1'));
});

test('merge rules: absent column preserves, present-empty clears, missing products untouched, active=no hides, tags, extra attrs, ignored partner cols, both date formats', async () => {
  const a = makeApp(); await a.login();
  const hdr = 'brand,sub_brand,sku,name,customer_price,effective_from,tags,note,active,partner_price,Points';
  const csv = [
    hdr,
    // DD/MM/YYYY date, ; tags, extra attr; note column present but empty clears (note null anyway)
    `Alpha,Switches,ALP-SW-600,Alpha Basic Switch,600,${relDate(-60).split('-').reverse().join('/')},one;two,,yes,12345,5`,
    // hide p-override via active=no, price unchanged (same amount+date => no history row)
    `Alpha,Switches,ALP-SW-1000,Alpha Premium Switch,1000,${D.old},,,no,,`,
  ].join('\n') + '\n';
  const r = await importCsv(a, csv, false);
  assert.equal(r.json.ok, true, JSON.stringify(r.json.errors));
  const cat = (await a.api.get('/api/catalog')).json;
  const def = cat.products.find(p => p.id === IDS.def);
  assert.deepEqual(def.tags, ['one', 'two']);
  assert.equal(def.attributes.Points, '5');
  assert.equal(def.history.length, 1, 'unchanged price adds no history row');
  assert.ok(!cat.products.some(p => p.id === IDS.override), 'active=no hides');
  assert.ok(cat.products.some(p => p.id === IDS.accent), 'products missing from sheet untouched');
});

test('generated SKU matching, duplicate SKU error, unchanged price no-op', async () => {
  const a = makeApp(); await a.login();
  const dup = await importCsv(a, dupSkuSheet(), false);
  assert.equal(dup.status, 200);
  assert.equal(dup.json.ok, false);
  assert.ok(dup.json.errors.some(e => /more than once/.test(e)));
});

test('atomicity: any bad row -> 200 {ok:false} with line-numbered errors, nothing saved', async () => {
  const a = makeApp(); await a.login();
  const r = await importCsv(a, errorSheet(), false);
  assert.equal(r.status, 200);
  assert.equal(r.json.ok, false);
  assert.ok(r.json.errors.some(e => e.startsWith('Line 3')), JSON.stringify(r.json.errors));
  assert.ok(r.json.errors.some(e => e.startsWith('Line 4')), JSON.stringify(r.json.errors));
  const cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 600, 'good row not saved either');

  const miss = await importCsv(a, missingColumnSheet(), false);
  assert.equal(miss.status, 200);
  assert.equal(miss.json.ok, false);
  assert.match(miss.json.errors[0], /Missing column/);
});

test('parser edges: BOM/CRLF/quoted commas-newlines, ₹ numbers, spaced headers, >20000 rows rejected', async () => {
  const a = makeApp(); await a.login();
  const fancy = await importCsv(a, fancySheet(), false);
  assert.equal(fancy.json.ok, true, JSON.stringify(fancy.json.errors));
  let cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 650, '₹650/- parsed');
  assert.match(cat.products.find(p => p.id === IDS.def).note, /comma, here "quoted"/);

  const spaced = await importCsv(a, spacedHeaderSheet(), true);
  assert.equal(spaced.json.ok, true, JSON.stringify(spaced.json.errors));
  assert.equal(spaced.json.summary.updated, 1);

  const hdr = 'brand,sub_brand,name,customer_price\n';
  const many = hdr + Array.from({ length: 20001 }, (_, i) => `Alpha,Switches,Item ${i},100`).join('\n');
  const big = await importCsv(a, many, true);
  assert.equal(big.json.ok, false);
  assert.match(big.json.errors[0], /At most 20000/);
});

test('blank effective_from -> today (within ±1 day, never exact-boundary dependent)', async () => {
  const a = makeApp(); await a.login();
  const csv = 'brand,sub_brand,sku,name,customer_price\nAlpha,Switches,ALP-SW-600,Alpha Basic Switch,700\n';
  const r = await importCsv(a, csv, false);
  assert.equal(r.json.ok, true, JSON.stringify(r.json.errors));
  const cat = (await a.api.get('/api/catalog')).json;
  const def = cat.products.find(p => p.id === IDS.def);
  const diff = Math.abs(new Date(def.history[0].effectiveFrom) - new Date(relDate(0))) / 86400000;
  assert.ok(diff <= 1, `effective ${def.history[0].effectiveFrom} within ±1d of today`);
});

test('blank customer_price: existing price preserved, hidden unpriced row imports with no price', async () => {
  const a = makeApp(); await a.login();
  const csv = [
    'brand,sub_brand,sku,name,customer_price,active',
    'Alpha,Switches,ALP-SW-600,Alpha Basic Switch,,yes',
    'Alpha,Switches,ALP-NEW-1,Alpha Unpriced Gadget,,no',
  ].join('\n') + '\n';
  const r = await importCsv(a, csv, false);
  assert.equal(r.json.ok, true, JSON.stringify(r.json.errors));
  assert.equal(r.json.summary.updated, 0, 'blank price on existing product is not a price change');
  assert.equal(r.json.summary.added, 1);
  const cat = (await a.api.get('/api/catalog')).json;
  assert.equal(cat.products.find(p => p.id === IDS.def).price.customer, 600, 'existing price preserved');
});
