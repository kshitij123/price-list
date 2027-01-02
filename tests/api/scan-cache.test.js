import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fakeSarvam } from '../helpers/fakes.js';
import { createScanService } from '../../server/services/scanService.js';
import { usageCost, emptyUsageTotals, SARVAM_PRICES_INR } from '../../server/lib/creditEstimate.js';

const page = () => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from('cache-photo-bytes').toString('base64')}` });
const submits = (sarvam) => sarvam.calls.filter((c) => /\/job\/(extract|parse)$/.test(c.url) && (c.method || 'GET') === 'POST').length;
const creditsOf = async (a) => (await a.api.get('/api/credits')).json;
async function creditsWhen(a, pred, ms = 3000) {
  const deadline = Date.now() + ms;
  let last = null;
  while (Date.now() < deadline) {
    last = (await a.api.get('/api/credits')).json;
    if (pred(last)) return last;
    await new Promise((r) => setTimeout(r, 25));
  }
  return last;
}

test('same photo twice: one submit, one charge, second marked cached', async () => {
  const a = makeApp();
  const r1 = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(r1.status, 200, r1.text);
  const r2 = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(r2.status, 200);
  assert.equal(r2.json.cached, true);
  assert.equal(r2.json.jobId, r1.json.jobId);
  assert.equal(submits(a.sarvam), 1);
  const c = await creditsWhen(a, (x) => x.totals?.scanExtractPages === 1);
  assert.equal(c.totals.scanExtractPages, 1);
});

test('godown and normal reads never share a result; force charges again', async () => {
  const a = makeApp();
  await a.api.post('/api/scan/extract', { pages: [page()] });
  const g = await a.api.post('/api/scan/godown', { pages: [page()] });
  assert.equal(g.status, 200);
  assert.notEqual(g.json.cached, true);
  assert.equal(submits(a.sarvam), 2);
  const f = await a.api.post('/api/scan/extract', { pages: [page()], force: true });
  assert.equal(f.status, 200);
  assert.notEqual(f.json.cached, true);
  assert.equal(submits(a.sarvam), 3);
  const c = await creditsWhen(a, (x) => x.totals?.scanExtractPages === 3);
  assert.equal(c.totals.scanExtractPages, 3);
  // after force, the fresh result is the cached one
  const again = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(again.json.cached, true);
  assert.equal(again.json.jobId, f.json.jobId);
  assert.equal(submits(a.sarvam), 3);
});

test('pending job is reused for a repeat submit', async () => {
  const sarvam = fakeSarvam({ pendingTimes: 10000 });
  const a = makeApp({ sarvam, scanTimeoutMs: 20 });
  const r1 = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(r1.status, 202);
  const r2 = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(r2.status, 202);
  assert.equal(r2.json.jobId, r1.json.jobId);
  assert.equal(r2.json.cached, true);
  assert.equal(submits(sarvam), 1);
});

test('failed and empty reads are not cached', async () => {
  const script = { submitStatus: 500 };
  const sarvam = fakeSarvam(script);
  const a = makeApp({ sarvam });
  const bad = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.ok(bad.status >= 400, `status ${bad.status}`);
  script.submitStatus = null;
  script.extractResult = { customer_name: '', line_items: [] };
  const empty = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(empty.status, 200);
  assert.deepEqual(empty.json.lines, []);
  const again = await a.api.post('/api/scan/extract', { pages: [page()] });
  assert.equal(again.status, 200);
  assert.notEqual(again.json.cached, true, 'empty read was not cached');
  assert.equal(submits(sarvam), 3); // 1 failed + 2 empty submits
});

test('results saved from job polling are cached for the next submit', async () => {
  const sarvam = fakeSarvam({ pendingTimes: 0 });
  const svc = createScanService({ apiKey: 'test-key', fetchImpl: sarvam.fetchImpl, pollMs: 1, timeoutMs: 5000 });
  const files = [{ buffer: Buffer.from('same-bytes'), type: 'image/jpeg', name: 'p.jpg' }];
  const jobId = await svc.submit('extract', files, svc.extractExtra());
  await svc.getStatus(jobId);
  const polled = await svc.resultsFor('extract', jobId);
  assert.ok(polled.lines.length >= 1);
  const before = submits(sarvam);
  const r = await svc.extract(files);
  assert.equal(r.cached, true);
  assert.equal(r.jobId, jobId);
  assert.equal(submits(sarvam), before);
});

test('cached-token maths: uncached billed at input rate, cached at cached rate; old totals default', () => {
  const totals = { ...emptyUsageTotals(), chatInputTokens: 1000000, chatCachedTokens: 400000, chatOutputTokens: 100000 };
  const cost = usageCost(totals);
  const expected = (600000 / 1e6) * SARVAM_PRICES_INR.chatInputPerMillionTokens
    + (400000 / 1e6) * SARVAM_PRICES_INR.chatCachedPerMillionTokens
    + (100000 / 1e6) * SARVAM_PRICES_INR.chatOutputPerMillionTokens;
  assert.equal(cost.chatRupees, Math.round(expected * 100) / 100);
  assert.equal(SARVAM_PRICES_INR.chatCachedPerMillionTokens, 0.25, 'live listed cached rate ₹0.25/1M');
  // old stored totals without chatCachedTokens cost the same as all-uncached
  const old = usageCost({ chatInputTokens: 1000000, chatOutputTokens: 0 });
  assert.equal(old.chatRupees, Math.round(SARVAM_PRICES_INR.chatInputPerMillionTokens * 100) / 100);
  assert.deepEqual(emptyUsageTotals().chatCachedTokens, 0);
});

test('HTTP: chat cached tokens accumulate into totals', async () => {
  const sarvam = fakeSarvam({ chatUsage: { prompt_tokens: 2000, completion_tokens: 100, prompt_tokens_details: { cached_tokens: 1500 } } });
  const a = makeApp({ sarvam });
  const r = await a.api.post('/api/voice/edit', {
    transcript: 'wire 4 kar do',
    context: { stage: 'review', lines: [{ id: 'line-1', text: 'Wire', qty: 6, productId: null, freeText: null }] },
  });
  assert.equal(r.status, 200, r.text);
  const c = await creditsWhen(a, (x) => x.totals?.chatCachedTokens === 1500);
  assert.equal(c.totals.chatInputTokens, 2000);
  assert.equal(c.totals.chatCachedTokens, 1500);
});
