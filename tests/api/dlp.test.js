import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, TEST_DLP_PIN } from '../helpers/fakes.js';
import { IDS } from '../fixtures/catalog.js';

test('wrong/malformed PIN -> 401 no costs; correct -> costs only numeric dlp; no admin session; no-store', async () => {
  const a = makeApp();
  const wrong = await a.api.post('/api/dlp', { pin: '0000000000' });
  assert.equal(wrong.status, 401);
  assert.ok(!('costs' in wrong.json));
  const ok = await a.api.post('/api/dlp', { pin: TEST_DLP_PIN });
  assert.equal(ok.status, 200);
  assert.equal(ok.headers['Cache-Control'], 'no-store');
  assert.deepEqual(ok.json.costs, { [IDS.def]: 400 });
  // DLP success issues no admin session
  assert.equal((await a.api.get('/api/admin/products')).status, 401);
  const session = await a.api.get('/api/session');
  assert.equal(session.json.authenticated, false);
});

test('malformed PINs count toward lockout; 6th attempt -> 429 (sequence asserted)', async () => {
  const a = makeApp();
  const ip = 'ip-dlp-lock';
  for (let i = 0; i < 5; i++) {
    // mix: non-string and non-10-digit count (counter increments before format check)
    const body = i % 2 ? { pin: 123 } : { pin: 'short' };
    const r = await a.api.post('/api/dlp', body, { ip });
    assert.equal(r.status, 401, `malformed #${i + 1} counts`);
  }
  const locked = await a.api.post('/api/dlp', { pin: TEST_DLP_PIN }, { ip });
  assert.equal(locked.status, 429);
});

test('concurrency: two submissions same tick -> exactly one proceeds, other 503', async () => {
  const a = makeApp();
  const p1 = a.api.post('/api/dlp', { pin: TEST_DLP_PIN }, { ip: 'ip-conc-1' });
  const p2 = a.api.post('/api/dlp', { pin: TEST_DLP_PIN }, { ip: 'ip-conc-2' });
  const [r1, r2] = await Promise.all([p1, p2]);
  assert.deepEqual([r1.status, r2.status].sort(), [200, 503]);
});
