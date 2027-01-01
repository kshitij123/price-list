import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers/fakes.js';

const page = () => ({ dataUrl: `data:image/jpeg;base64,${Buffer.from('fake-image').toString('base64')}` });
const audio = () => ({ dataUrl: `data:audio/webm;base64,${Buffer.from('fake-audio').toString('base64')}` });
const CONTEXT = { purchaseId: 'p1', stage: 'review', lines: [{ id: 'l1', text: 'Wire', size: null, qty: 6, productId: null, freeText: null }] };

// Recording is queued async server-side; poll the snapshot until it lands.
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

test('fresh app: baseline 500 configured, nothing used, estimated 500, not low', async () => {
  const a = makeApp();
  const r = await a.api.get('/api/credits');
  assert.equal(r.status, 200);
  assert.equal(r.json.enabled, true);
  assert.equal(r.json.configured, true);
  assert.equal(r.json.baselineRupees, 500);
  assert.equal(r.json.usedRupees, 0);
  assert.equal(r.json.estimatedRupees, 500);
  assert.equal(r.json.low, false);
  assert.equal(r.json.exhausted, false);
});

test('tracking: 1 extract page (₹1) + 30s STT (₹0.245) + chat 1000in/100out (₹0.0125) -> totals exact, estimated ≈ ₹498.74', async () => {
  const a = makeApp(); // fake Sarvam chat usage = 1000 prompt / 100 completion tokens
  assert.equal((await a.api.post('/api/scan/extract', { pages: [page()] })).status, 200);
  assert.equal((await a.api.post('/api/voice/edit', { audio: audio(), durationMs: 30000, context: CONTEXT })).status, 200);

  const c = await creditsWhen(a, (x) => x.totals?.scanExtractPages === 1 && x.totals?.sttSeconds === 30 && x.totals?.chatInputTokens === 1000);
  assert.deepEqual(
    { p: c.totals.scanParsePages, e: c.totals.scanExtractPages, s: c.totals.sttSeconds, i: c.totals.chatInputTokens, o: c.totals.chatOutputTokens },
    { p: 0, e: 1, s: 30, i: 1000, o: 100 });
  assert.ok(Math.abs(c.estimatedRupees - (500 - 1 - 0.245 - 0.0125)) < 0.02, `estimated ${c.estimatedRupees}`);
  assert.equal(c.low, false);
});

test('enabled reflects Sarvam key presence: no key -> enabled false (ticker hides)', async () => {
  const a = makeApp({ sarvamApiKey: '' });
  const r = await a.api.get('/api/credits');
  assert.equal(r.json.enabled, false);
});

test('transcript re-parse records chat tokens but no STT seconds', async () => {
  const a = makeApp();
  assert.equal((await a.api.post('/api/voice/edit', { transcript: 'wire 4 kar do', durationMs: 30000, context: CONTEXT })).status, 200);
  const c = await creditsWhen(a, (x) => x.totals?.chatInputTokens === 1000);
  assert.equal(c.totals.sttSeconds, 0);
});

test('no baseline configured: spend-only estimate (estimatedRupees null)', async () => {
  const a = makeApp({ creditsBaselineRupees: null });
  await a.api.post('/api/scan/parse', { pages: [page(), page()] });
  const c = await creditsWhen(a, (x) => x.totals?.scanParsePages === 2);
  assert.equal(c.configured, false);
  assert.equal(c.estimatedRupees, null);
  assert.equal(c.usedRupees, 1); // 2 pages × ₹0.50
});

test('low + exhausted flags: baseline ₹1 spent by one extract page -> estimated 0, low and exhausted', async () => {
  const a = makeApp({ creditsBaselineRupees: 1 });
  await a.api.post('/api/scan/extract', { pages: [page()] });
  const c = await creditsWhen(a, (x) => x.totals?.scanExtractPages === 1);
  assert.equal(c.estimatedRupees, 0);
  assert.equal(c.low, true);
  assert.equal(c.exhausted, true);
});

test('changing the baseline env (top-up) resets tracked totals on next use', async () => {
  const first = makeApp({ creditsBaselineRupees: 500 });
  await first.api.post('/api/scan/extract', { pages: [page()] });
  await creditsWhen(first, (x) => x.totals?.scanExtractPages === 1);

  // Same usage file, new baseline (as after a dashboard top-up + env update):
  const second = makeApp({ tmpDir: first.tmpDir, creditsBaselineRupees: 1000 });
  const c = await second.api.get('/api/credits');
  assert.equal(c.json.baselineRupees, 1000);
  assert.equal(c.json.totals.scanExtractPages, 0);
  assert.equal(c.json.estimatedRupees, 1000);
});

test('failed Sarvam calls are not tracked (402 scan submits nothing)', async () => {
  const a = makeApp({ sarvamScript: { submitStatus: 402 } });
  assert.equal((await a.api.post('/api/scan/extract', { pages: [page()] })).status, 402);
  // give any (wrong) recording a chance to land, then assert still zero
  await new Promise((r) => setTimeout(r, 150));
  const c = (await a.api.get('/api/credits')).json;
  assert.equal(c.totals.scanExtractPages, 0);
  assert.equal(c.usedRupees, 0);
});
