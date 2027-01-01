import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp } from '../helpers/fakes.js';
import { GistSarvamUsageRepository } from '../../server/repositories/GistSarvamUsageRepository.js';
import { createRepositories } from '../../server/repositories/index.js';
import { createCreditsService } from '../../server/services/creditsService.js';
import { emptyUsageTotals } from '../../server/lib/creditEstimate.js';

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

// Behaviour: stored state is the source of truth; env only seeds a brand-new
// store. Same env after a restart/redeploy must not resurrect spent credits,
// and a CHANGED env must not override the stored starting point either
// (recalibrate by editing the stored state, e.g. the Gist).
test('regression: redeploy with SAME baseline env does not reset tracked spend', async () => {
  const first = makeApp({ creditsBaselineRupees: 500 });
  await first.api.post('/api/scan/extract', { pages: [page()] });
  await creditsWhen(first, (x) => x.totals?.scanExtractPages === 1);
  assert.equal((await first.api.get('/api/credits')).json.estimatedRupees, 499);

  // New process instance, same usage file, same env baseline (a redeploy):
  const second = makeApp({ tmpDir: first.tmpDir, creditsBaselineRupees: 500 });
  const c = await second.api.get('/api/credits');
  assert.equal(c.json.totals.scanExtractPages, 1);
  assert.equal(c.json.estimatedRupees, 499);
});

test('regression: CHANGED baseline env is ignored once stored state has a baseline', async () => {
  const first = makeApp({ creditsBaselineRupees: 500 });
  await first.api.post('/api/scan/extract', { pages: [page()] });
  await creditsWhen(first, (x) => x.totals?.scanExtractPages === 1);

  // Same usage file, env changed to 1000 (e.g. stale Render env): stored wins.
  const second = makeApp({ tmpDir: first.tmpDir, creditsBaselineRupees: 1000 });
  const c = await second.api.get('/api/credits');
  assert.equal(c.json.baselineRupees, 500);
  assert.equal(c.json.totals.scanExtractPages, 1);
  assert.equal(c.json.estimatedRupees, 499);

  // Env removed entirely: stored baseline still drives the estimate.
  const third = makeApp({ tmpDir: first.tmpDir, creditsBaselineRupees: null });
  const c3 = await third.api.get('/api/credits');
  assert.equal(c3.json.baselineRupees, 500);
  assert.equal(c3.json.estimatedRupees, 499);
});

// In-memory fake of the GitHub Gist API (GET/PATCH one file) — the persistent
// store that survives an ephemeral-disk redeploy.
function fakeGist(initial = {}) {
  const store = { content: JSON.stringify(initial) };
  const calls = [];
  const fetchImpl = async (url, opts = {}) => {
    calls.push({ url, method: opts.method || 'GET', auth: opts.headers?.Authorization, body: opts.body });
    assert.equal(url, 'https://api.github.com/gists/test-gist-id');
    return {
      ok: true,
      json: async () => opts.method === 'PATCH'
        ? {}
        : { files: { 'sarvam-usage.json': { content: store.content } } },
    };
  };
  // PATCH mutates on call (fetchImpl above returns lazily-read json for GET only)
  const wrapped = async (url, opts = {}) => {
    if (opts.method === 'PATCH') store.content = JSON.parse(opts.body).files['sarvam-usage.json'].content;
    return fetchImpl(url, opts);
  };
  return { store, calls, fetchImpl: wrapped };
}

test('regression: gist-backed spend survives redeploy (new service instance, same env)', async () => {
  const gist = fakeGist();
  const repo = () => new GistSarvamUsageRepository({ gistId: 'test-gist-id', token: 'test-token', fetchImpl: gist.fetchImpl });
  const first = createCreditsService({ repo: repo(), baselineRupees: 960 });
  await first.snapshot(); // seeds anchor 960 in the gist
  await first.record({ type: 'scanExtract', pages: 40 }); // ₹40 spent
  assert.equal((await first.snapshot()).estimatedRupees, 920);
  const gistWritesAfterSpend = gist.calls.filter((c) => c.method === 'PATCH').length;

  // Redeploy: brand-new service instance (fresh cache), same env 960, gist intact.
  const second = createCreditsService({ repo: repo(), baselineRupees: 960 });
  const snap = await second.snapshot();
  assert.equal(snap.baselineRupees, 960);
  assert.equal(snap.usedRupees, 40);
  assert.equal(snap.estimatedRupees, 920);
  assert.equal(snap.totals.scanExtractPages, 40);
  // Snapshot/resolve made no gist writes beyond the seed+spend ones:
  assert.equal(gist.calls.filter((c) => c.method === 'PATCH').length, gistWritesAfterSpend);
  assert.ok(gist.calls.every((c) => c.auth === 'Bearer test-token'));
});

test('gist repo: empty/missing file -> empty state; bad API response degrades to empty (ticker still answers)', async () => {
  const empty = new GistSarvamUsageRepository({
    gistId: 'test-gist-id', token: 't',
    fetchImpl: async () => ({ ok: true, json: async () => ({ files: {} }) }),
  });
  assert.deepEqual(await empty.getState(), { baselineRupees: null, anchorBaselineRupees: null, totals: emptyUsageTotals(), updatedAt: null });

  const down = new GistSarvamUsageRepository({
    gistId: 'test-gist-id', token: 't',
    fetchImpl: async () => { throw new Error('network down'); },
  });
  assert.equal((await down.getState()).baselineRupees, null);
});

test('wiring: USAGE_GIST_ID+GITHUB_TOKEN selects gist repo, unset falls back to JSON file repo', async () => {
  const base = { dataSource: 'json', catalogPath: '/tmp/c.json', quotesPath: '/tmp/q.json', usagePath: '/tmp/u.json' };
  const gist = createRepositories({ ...base, usageGistId: 'test-gist-id', githubToken: 'tok' });
  assert.ok(gist.usage instanceof GistSarvamUsageRepository);
  const file = createRepositories({ ...base, usageGistId: '', githubToken: '' });
  assert.ok(!(file.usage instanceof GistSarvamUsageRepository));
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
