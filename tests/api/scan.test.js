import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fakeSarvam, TEST_SARVAM_KEY } from '../helpers/fakes.js';
import { assertSecretAbsent } from '../helpers/expectations.js';

const page = (type = 'jpeg') => ({ dataUrl: `data:image/${type};base64,${Buffer.from('fake-image-bytes').toString('base64')}` });
const submit = (a, p = '/api/scan/extract', body = { pages: [page()] }) => a.api.post(p, body);

test('config reflects key presence and SCAN_MODE; no key -> submit 503 not_configured', async () => {
  const a = makeApp();
  const c = await a.api.get('/api/scan/config');
  assert.deepEqual({ e: c.json.enabled, m: c.json.mode }, { e: true, m: 'extract' });
  const parseMode = makeApp({ scanMode: 'parse' });
  assert.equal((await parseMode.api.get('/api/scan/config')).json.mode, 'parse');

  const off = makeApp({ sarvamApiKey: '' });
  assert.equal((await off.api.get('/api/scan/config')).json.enabled, false);
  const r = await submit(off);
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'not_configured');
});

test('CHARACTERIZATION: scan endpoints work with NO admin token (shop decision); key never in responses', async () => {
  const a = makeApp(); // never logged in
  const r = await submit(a);
  assert.equal(r.status, 200, 'no PIN required for /api/scan/* (README discrepancy — flip this test if that changes)');
  assertSecretAbsent(r.text, TEST_SARVAM_KEY);
  // the fake received the test key on the submit call
  assert.ok(a.sarvam.calls.some(c => c.headers['api-subscription-key'] === TEST_SARVAM_KEY));
  assert.ok(a.sarvam.calls.some(c => c.url.endsWith('/job/extract')));
});

test('extract happy path: ditto expansion, 4+1=5, size extraction, customer name', async () => {
  const a = makeApp();
  const r = await submit(a);
  assert.equal(r.status, 200);
  assert.equal(r.json.customer, 'Mukesh Kumar');
  const texts = r.json.lines.map(l => l.text);
  assert.ok(texts[1].startsWith('12 module'), `ditto expanded: ${texts}`);
  assert.equal(r.json.lines[2].qty, 5, '4+1=5 corrected');
  assert.equal(r.json.lines[0].size, '12 module');
  assert.equal(r.json.lines[2].size, '6A');
  assertSecretAbsent(r.text, TEST_SARVAM_KEY);
});

test('parse happy path: markdown nested payload, customer from Name row, boilerplate filtered', async () => {
  const sarvam = fakeSarvam({
    parseMarkdown: 'SAHI CHUNO\nMukesh Kumar\nName: ___ Date: ___\n| 1 | Holder | 18 |\n| 2 | 6A switch | 5 |\nestimate quotation\n',
  });
  const a = makeApp({ sarvam });
  const r = await submit(a, '/api/scan/parse');
  assert.equal(r.status, 200);
  assert.equal(r.json.customer, 'Mukesh Kumar');
  assert.ok(r.json.lines.some(l => l.text === 'Holder' && l.qty === 18));
  assert.ok(!r.json.lines.some(l => /Mukesh/.test(l.text)), 'name line not a line item');
  assert.ok(sarvam.calls.some(c => c.url.endsWith('/job/parse')));
});

test('godown extract returns lines via extract kind', async () => {
  const sarvam = fakeSarvam({ extractResult: { line_items: [{ description: 'Holder', quantity: 12 }] } });
  const a = makeApp({ sarvam });
  const r = await submit(a, '/api/scan/godown');
  assert.equal(r.status, 200);
  assert.equal(r.json.lines[0].qty, 12);
});

test('pending past timeout -> 202 {pending, jobId}; job polling transitions pending->done (both kinds), failed->502', async () => {
  const sarvam = fakeSarvam({ pendingTimes: 100 });
  const a = makeApp({ sarvam, scanTimeoutMs: 20 });
  const r = await submit(a);
  assert.equal(r.status, 202);
  assert.equal(r.json.pending, true);
  const jobId = r.json.jobId;
  const poll = await a.api.get(`/api/scan/jobs/${jobId}`);
  assert.equal(poll.status, 200);
  assert.equal(poll.json.done, false);

  // Server-side wait: fake completes after 2 polls via submit path (fresh app, longer timeout)
  const sarvam2 = fakeSarvam({ pendingTimes: 2 });
  const b = makeApp({ sarvam: sarvam2, scanTimeoutMs: 5000 });
  const r2 = await submit(b, '/api/scan/parse');
  assert.equal(r2.status, 200);
  assert.ok(r2.json.lines.length >= 1);

  // Failed job: submits pending (202), then the job fails -> polling returns 502.
  // (A job already failed on the first server-side poll surfaces 502 at submit instead.)
  const script3 = { pendingTimes: 100, finalStatus: 'failed' };
  const sarvam3 = fakeSarvam(script3);
  const c = makeApp({ sarvam: sarvam3, scanTimeoutMs: 20 });
  const r3 = await submit(c);
  assert.equal(r3.status, 202);
  script3.pendingTimes = 0; // job now reports its final (failed) status
  const failed = await c.api.get(`/api/scan/jobs/${r3.json.jobId}?kind=extract`);
  assert.equal(failed.status, 502);
});

test('error mapping: 402 credits, 401/403 bad-key 503, 429 rate-limited, 500/no-job_id/network -> 502', async () => {
  const cases = [
    [{ submitStatus: 402 }, 402, /credits finished/],
    [{ submitStatus: 401 }, 503, /missing or invalid/],
    [{ submitStatus: 403 }, 503, /missing or invalid/],
    [{ submitStatus: 429 }, 429, /rate limit/],
    [{ submitStatus: 500 }, 502, /failed \(500\)/],
    [{ submitNoJobId: true }, 502, /no job_id/],
    [{ networkError: true }, 502, /request failed/],
  ];
  for (const [script, status, re] of cases) {
    const a = makeApp({ sarvam: fakeSarvam(script) });
    const r = await submit(a);
    assert.equal(r.status, status, JSON.stringify(script));
    assert.match(r.json.error, re);
    assertSecretAbsent(r.text, TEST_SARVAM_KEY);
  }
});

test('request validation: 0/>10 pages 400, GIF 400, types accepted, >5MB 413, missing content-type 415; data field alias', async () => {
  const a = makeApp();
  assert.equal((await submit(a, '/api/scan/extract', { pages: [] })).status, 400);
  assert.equal((await submit(a, '/api/scan/extract', { pages: Array.from({ length: 11 }, () => page()) })).status, 400);
  assert.equal((await submit(a, '/api/scan/extract', { pages: [page('gif')] })).status, 400);
  for (const t of ['jpeg', 'png', 'webp']) {
    assert.equal((await submit(a, '/api/scan/extract', { pages: [page(t)] })).status, 200, t);
  }
  const big = Buffer.alloc(5 * 1024 * 1024 + 1).toString('base64');
  assert.equal((await submit(a, '/api/scan/extract', { pages: [{ dataUrl: `data:image/jpeg;base64,${big}` }] })).status, 413);
  const noCt = await a.api.handle('POST', '/api/scan/extract', { rawBody: JSON.stringify({ pages: [page()] }), contentType: 'text/plain' });
  assert.equal(noCt.status, 415);
  const alias = await a.api.post('/api/scan/extract', { pages: [{ data: page().dataUrl }] });
  assert.equal(alias.status, 200, 'data field accepted');
});

test('extract normalization edges: size variants from text, bare-result payload, duplicate/boilerplate markdown filtered', async () => {
  const sarvam = fakeSarvam({
    bareResults: true,
    extractResult: {
      line_items: [
        { description: '12-way MCB box', quantity: 1 },
        { description: '2.5 inch plate', quantity: '2½' },
        { description: '16 Amp socket', quantity: 3 },
      ],
    },
  });
  const a = makeApp({ sarvam });
  const r = await submit(a);
  assert.equal(r.status, 200);
  assert.equal(r.json.raw, false, 'bare payload has no result wrapper');
  assert.equal(r.json.lines[0].size, '12-way');
  assert.equal(r.json.lines[1].size, '2.5 inch');
  assert.equal(r.json.lines[1].qty, 2.5);
  assert.equal(r.json.lines[2].size, '16A');

  const parseSarvam = fakeSarvam({
    parseMarkdown: 'Estimate\n| 1 | Holder | 18 |\n| 1 | Holder | 18 |\nhttps://example.com/x.jpg\n| 2 | 6A switch | 5 |\n',
  });
  const b = makeApp({ sarvam: parseSarvam });
  const pr = await submit(b, '/api/scan/parse');
  assert.equal(pr.json.lines.filter(l => l.text === 'Holder').length, 1, 'duplicate parse lines deduped');
  assert.ok(!pr.json.lines.some(l => /https|Estimate/.test(l.text)), 'boilerplate filtered');
});

test('regression: formatted quotation "6 Bundle (3 Red+ 3 Black)" is never 633 — parse path splits per colour with spec kept', async () => {
  const sarvam = fakeSarvam({
    parseMarkdown: [
      '| S. No | Item | Specification | Brand/ Company | Rate per Bundle | Required quantity | Remark |',
      '| 1 | Wire | 2.5 MM | | | 6 Bundle (3 Red+ 3 Black) | |',
      '| 2 | Wire | 1.5 MM | | | 14 Bundle (4 White+ 4Red+ 6 Black) | |',
      '| 3 | Wire | 1 MM | | | 20 Bundle (10 Yellow+ 2 Blue+4 Green+ 4 Black) | |',
      '| 4 | Spring wire | 1 pc | | | 1 pc | |',
      '| 5 | TAPE | 20 Pc | | | 20 Pc | |',
    ].join('\n'),
  });
  const a = makeApp({ sarvam });
  const r = await submit(a, '/api/scan/parse');
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.lines.map(l => [l.text, l.qty]), [
    ['Wire 2.5 MM Red', 3], ['Wire 2.5 MM Black', 3],
    ['Wire 1.5 MM White', 4], ['Wire 1.5 MM Red', 4], ['Wire 1.5 MM Black', 6],
    ['Wire 1 MM Yellow', 10], ['Wire 1 MM Blue', 2], ['Wire 1 MM Green', 4], ['Wire 1 MM Black', 4],
    ['Spring wire 1 pc', 1], ['TAPE 20 Pc', 20],
  ]);
  assert.ok(!r.json.lines.some(l => l.qty === 633 || l.text === 'Item'), 'no 633 concatenation, no header-row leak');
});

test('regression: extract model returning concatenated 633 beside a breakdown in the description is rescued to 3+3', async () => {
  const sarvam = fakeSarvam({
    extractResult: { line_items: [{ description: 'Wire 2.5 MM (3 Red+ 3 Black)', quantity: 633 }] },
  });
  const a = makeApp({ sarvam });
  const r = await submit(a);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.lines.map(l => [l.text, l.qty]), [['Wire 2.5 MM Red', 3], ['Wire 2.5 MM Black', 3]]);
});

test('extract quantity string carrying the breakdown verbatim splits per colour; mismatch keeps leading total with a warning', async () => {
  const sarvam = fakeSarvam({
    extractResult: {
      line_items: [
        { description: 'Wire 2.5 MM', quantity: '6 Bundle (3 Red+ 3 Black)' },
        { description: 'Tape', quantity: '10 Bundle (3 Red+ 3 Black)' },
      ],
    },
  });
  const a = makeApp({ sarvam });
  const r = await submit(a);
  assert.deepEqual(r.json.lines.map(l => [l.text, l.qty]), [
    ['Wire 2.5 MM Red', 3], ['Wire 2.5 MM Black', 3], ['Tape', 10],
  ]);
  assert.match(r.json.lines[2].warnings.join(' '), /does not add up to 10/);
});

test('job polling kind param honored (parse family polled)', async () => {
  const sarvam = fakeSarvam({ parseMarkdown: '| 1 | Holder | 3 |\n' });
  const a = makeApp({ sarvam, scanTimeoutMs: 20 });
  // submit via parse endpoint with pending fake -> 202, then poll parse kind
  const slow = fakeSarvam({ pendingTimes: 100, parseMarkdown: '| 1 | Holder | 3 |\n' });
  const b = makeApp({ sarvam: slow, scanTimeoutMs: 20 });
  const r = await submit(b, '/api/scan/parse');
  assert.equal(r.status, 202);
  assert.equal(r.json.kind, 'parse');
  const done = await b.api.get(`/api/scan/jobs/${r.json.jobId}?kind=parse`);
  // still pending server-side (pendingTimes huge) -> done:false, kind echoed
  assert.equal(done.json.kind, 'parse');
  assert.ok(slow.calls.some(c => c.url.includes('/status')));
});
