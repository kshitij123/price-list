#!/usr/bin/env node
// Checks for the scan-to-parchi helpers (no network, no photos).
//   node scripts/scan-test.js   (also run by `npm test`)
import assert from 'node:assert';
import { parseQty, extractSize, normalizeLines, parseMarkdownText, linesFromExtract, customerFromExtract, customerFromMarkdown, scoreLines, scanResultDone, rankMatches } from '../public/js/scanParse.js';

// scan completion check: direct success has lines but no `done` (regression: wizard discarded it)
assert.strictEqual(scanResultDone({ jobId: 'j1', kind: 'extract', lines: [{ text: 'Holder', qty: 18 }] }), true);
assert.strictEqual(scanResultDone({ jobId: 'j1', done: true, lines: [] }), true);
assert.strictEqual(scanResultDone({ pending: true, jobId: 'j1' }), false);
assert.strictEqual(scanResultDone({ jobId: 'j1', done: false }), false);
assert.strictEqual(scanResultDone(null), false);
import { createScanService, ScanError, LINE_SCHEMA } from '../server/services/scanService.js';

// quantities: corrections, plain numbers
assert.deepStrictEqual(parseQty('4+1=5'), { qty: 5, corrected: true });
assert.strictEqual(parseQty('160').qty, 160);
assert.strictEqual(parseQty('').qty, null);
assert.strictEqual(parseQty(20).qty, 20);

// sizes hidden inside names
assert.strictEqual(extractSize('6Amp switch').size, '6A');
assert.strictEqual(extractSize('16 A socket').size, '16A');
assert.strictEqual(extractSize('MCB Box 12 way').size, '12-way');
assert.strictEqual(extractSize('12 module plate').size, '12 module');
assert.strictEqual(extractSize('Black Pearl 2½').size, '2.5 inch');
assert.strictEqual(extractSize('holder').size, null);

// ditto marks: `8 "` and `6 ___ 11` under "12 module plate"
const dittoed = normalizeLines([
  { text: '12 module plate', qtyRaw: '6' },
  { text: '8 "', qtyRaw: '11' },
  { text: '6 ___ 11', qtyRaw: '11' },
  { text: '6Amp switch', qtyRaw: '160' },
]);
assert.strictEqual(dittoed[1].text, '8 module plate');
assert.strictEqual(dittoed[1].size, '8 module');
assert.strictEqual(dittoed[1].qty, 11);
assert.strictEqual(dittoed[2].size, '6 module');
assert.strictEqual(dittoed[3].size, '6A');
assert.strictEqual(dittoed[3].qty, 160);

// markdown: table rows, `desc = qty` lines, boilerplate filtered, dupes removed
const md = [
  '| Sr. No. | Description | Rate |', '|---|---|---|', '| 1 | Bell switch | 20 |',
  'Fan kit = 10', 'receipt1.jpg', 'https://example.com/x?X-Amz=1', 'Bell switch = 20',
].join('\n');
const fromMd = parseMarkdownText(md);
assert(fromMd.some(l => l.text === 'Bell switch' && l.qtyRaw === '20'), 'table row parsed');
assert.strictEqual(fromMd.filter(l => l.text === 'Bell switch').length, 1, 'duplicate parse lines removed');
assert(!fromMd.some(l => /receipt1|http/.test(l.text)), 'boilerplate filtered');

// extract payload -> lines with confidence
const fromExtract = linesFromExtract(
  { line_items: [{ description: 'MCB 20 Amp', quantity: 5 }, { description: 'Holder', quantity: 18 }] },
  { 'line_items.0': { confidence: 0.87 } },
);
assert.strictEqual(fromExtract[0].confidence, 0.87);
assert.strictEqual(normalizeLines(fromExtract)[0].qty, 5);
assert(LINE_SCHEMA.properties.line_items.items.properties.quantity, 'schema shape');
assert(LINE_SCHEMA.properties.customer_name, 'schema asks Sarvam for the customer name');
// customer name from the parchi: extract field, and parse-mode Name: row
assert.strictEqual(customerFromExtract({ customer_name: '  Mukesh   Kumar ' }), 'Mukesh Kumar');
assert.strictEqual(customerFromExtract({ customer_name: 'Estimate / Quotation' }), '', 'printed header is not a name');
assert.strictEqual(customerFromExtract({}), '');
assert.strictEqual(customerFromExtract({ customer_name: 'मुकेश जी शालीमार गेट 2012' }), 'मुकेश जी शालीमार गेट 2012', 'name + address words kept together');
assert(customerFromExtract({ customer_name: 'A '.repeat(60) }).length > 80, 'long name+address not clipped at 80');
assert.strictEqual(customerFromMarkdown('SAHI CHUNO\nMukesh Kumar\nName: ___ Date: ___\n| 1 | Holder | 18 |'), 'Mukesh Kumar');
assert.strictEqual(customerFromMarkdown('Name: Sita Devi Date: 01/01/2027\n| 1 | Holder | 18 |'), 'Sita Devi');
assert(!parseMarkdownText('Mukesh Kumar\nName: ___ Date: ___\n| 1 | Holder | 18 |').some(l => /Mukesh/.test(l.text)), 'name line is not a line item');

// catalog match scoring: vocabulary gaps and wrong sizes
const catEntries = [
  { id: 's12', name: '12 modular sheet', hay: '12 modular sheet polycarbonate black line sheet plate' },
  { id: 's8', name: '8 modular sheet', hay: '8 modular sheet polycarbonate black line sheet plate' },
  { id: 'sw6', name: 'Nishad 6 amp switch', hay: 'nishad 6 amp switch s class' },
  { id: 'sw16', name: 'Nishad 16 Amp DP Changeover Switch', hay: 'nishad 16 amp dp changeover switch' },
  { id: 'bulb', name: 'LED BULB ASTRON PLUS 12W B22', hay: 'led bulb astron plus 12w b22 lighting' },
];
assert.strictEqual(rankMatches({ text: '12 Module Light', size: '12 module' }, catEntries)[0].id, 's12', 'module-light finds 12 modular sheet first');
assert.strictEqual(rankMatches({ text: '6 Amp Switch', size: '6A' }, catEntries)[0].id, 'sw6', '6A line ranks 6A switch above 16A');
assert.strictEqual(rankMatches({ text: 'LED Unit' }, catEntries)[0].id, 'bulb', 'LED Unit finds LED bulb');

// scoring (spike helper)
const score = scoreLines([{ text: 'Holder', qty: 18 }], [{ text: 'Holder', qty: 18 }, { text: 'Fan kit', qty: 10 }]);
assert.strictEqual(score.qtyMatch, 1);
assert.strictEqual(score.pct, 50);

// purchases store: CRUD, clone independence, alias learning (in-memory localStorage)
const mem = new Map();
globalThis.localStorage = {
  getItem: (k) => (mem.has(k) ? mem.get(k) : null),
  setItem: (k, v) => mem.set(k, String(v)),
  removeItem: (k) => mem.delete(k),
};
const { purchases, aliases, blankLine } = await import('../public/js/purchases.js');
const p = purchases.create({ customer: 'Mukesh', lines: [blankLine({ text: 'Holder', qty: 18, productId: 'prod1' })] });
assert.strictEqual(purchases.get(p.id).customer, 'Mukesh');
const copy = purchases.clone(p.id);
assert.strictEqual(copy.stage, 'map');
copy.lines[0].productId = 'prod2';
purchases.update(copy.id, { lines: copy.lines });
assert.strictEqual(purchases.get(p.id).lines[0].productId, 'prod1', 'clone is independent');
aliases.learn('12 module plate', '8 module', 'prodX');
assert.strictEqual(aliases.get('12 Module Plate', '8 module'), 'prodX', 'alias remembered (case-insensitive)');
assert.strictEqual(purchases.inProgressCount(), 2);
purchases.delete(p.id);
assert.strictEqual(purchases.get(p.id), null);

// scanService with a fake Sarvam: submit -> poll -> results, and 402 mapping
const calls = [];
const fakeFetch = async (url, init) => {
  calls.push(url);
  const json = (obj, status = 200) => ({ ok: status < 400, status, json: async () => obj, text: async () => JSON.stringify(obj) });
  if (url.endsWith('/job/extract')) return json({ job_id: 'job1', status: 'pending' }, 201);
  if (url.endsWith('/job/job1/status')) return json({ status: 'completed' });
  if (url.endsWith('/job/job1/results')) return json({ result: { customer_name: 'Mukesh Kumar', line_items: [{ description: 'Holder', quantity: 18 }] }, annotations: {} });
  if (url.endsWith('/job/parse')) return json({ error: 'no credits' }, 402);
  return json({}, 404);
};
const svc = createScanService({ apiKey: 'test-key', pollMs: 1, fetchImpl: fakeFetch });
const res = await svc.extract([{ name: 'p.jpg', buffer: Buffer.from('x'), type: 'image/jpeg' }]);
assert.strictEqual(res.lines[0].text, 'Holder');
assert.strictEqual(res.lines[0].qty, 18);
assert.strictEqual(res.customer, 'Mukesh Kumar', 'extract returns the customer name');
await assert.rejects(() => svc.parse([{ name: 'p.jpg', buffer: Buffer.from('x') }]),
  (e) => e instanceof ScanError && e.status === 402 && /credits finished/.test(e.message));
assert(!svc.enabled() === false);

console.log('OK: scanParse (ditto/size/qty), purchases store, scanService fake-Sarvam flow');
