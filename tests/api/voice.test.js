import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fakeSarvam, TEST_SARVAM_KEY } from '../helpers/fakes.js';
import { assertSecretAbsent } from '../helpers/expectations.js';

const audio = (bytes = 'fake-audio-bytes') => ({ dataUrl: `data:audio/webm;base64,${Buffer.from(bytes).toString('base64')}` });
const CONTEXT = {
  purchaseId: 'parchi-1', stage: 'review',
  lines: [
    { id: 'line-1', text: 'Wire 2.5mm Red', size: '2.5mm', qty: 6, productId: null, freeText: null },
    { id: 'line-2', text: '12 module plate', size: '12 module', qty: 1, productId: null, freeText: null },
  ],
};
const edit = (a, body = { audio: audio(), context: CONTEXT }) => a.api.post('/api/voice/edit', body);
const HAPPY_OPS = {
  ops: [
    { op: 'setQty', lineId: 'line-1', qty: 4 },
    { op: 'removeLine', lineId: 'line-2' },
    { op: 'addLine', text: '16A switch', size: '16A', qty: 2 },
  ],
  unmatched: [],
};

test('config reflects key presence; no key -> edit 503 not_configured', async () => {
  const a = makeApp();
  assert.deepEqual((await a.api.get('/api/voice/config')).json, { enabled: true });
  const off = makeApp({ sarvamApiKey: '' });
  assert.equal((await off.api.get('/api/voice/config')).json.enabled, false);
  const r = await edit(off);
  assert.equal(r.status, 503);
  assert.equal(r.json.code, 'not_configured');
});

test('happy path (no PIN, shop decision): STT transcript + validated setQty/remove/add ops; prompt carried line ids; key never leaks', async () => {
  const sarvam = fakeSarvam({ voiceOps: HAPPY_OPS });
  const a = makeApp({ sarvam }); // never logged in
  const r = await edit(a);
  assert.equal(r.status, 200);
  assert.equal(r.json.transcript, 'wire 6 se 4 kar do, plate hata do, 16A switch aur add karo');
  assert.deepEqual(r.json.ops, HAPPY_OPS.ops);
  assert.deepEqual(r.json.unmatched, []);
  assertSecretAbsent(r.text, TEST_SARVAM_KEY);
  assert.ok(sarvam.calls.some((c) => c.url.includes('/speech-to-text') && c.headers['api-subscription-key'] === TEST_SARVAM_KEY));
  const chat = sarvam.calls.find((c) => c.url.includes('/v2/chat/completions'));
  assert.ok(chat, 'chat parse called');
  const prompt = String(chat.body);
  assert.ok(prompt.includes('line-1') && prompt.includes('line-2'), 'context line ids in prompt');
  assert.ok(prompt.includes('Wire 2.5mm Red'), 'context line text in prompt');
});

test('validation: unknown lineId and unknown op dropped to unmatched, absurd qty clamped to 999', async () => {
  const sarvam = fakeSarvam({
    voiceOps: {
      ops: [
        { op: 'setQty', lineId: 'line-1', qty: 99999 },
        { op: 'removeLine', lineId: 'no-such-line' },
        { op: 'setQty', lineId: 'line-2', qty: 'bahut' },
        { op: 'giftEverything', lineId: 'line-1' },
      ],
      unmatched: ['model bola: kuchh unmatched'],
    },
  });
  const a = makeApp({ sarvam });
  const r = await edit(a);
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.ops, [{ op: 'setQty', lineId: 'line-1', qty: 999 }]);
  assert.equal(r.json.unmatched.length, 4);
  assert.match(r.json.unmatched.join(' '), /model bola/);
  assert.match(r.json.unmatched.join(' '), /Line nahi mili/);
  assert.match(r.json.unmatched.join(' '), /giftEverything|did not understand/);
});

test('corrected transcript re-parse: transcript instead of audio skips STT', async () => {
  const sarvam = fakeSarvam({ voiceOps: HAPPY_OPS });
  const a = makeApp({ sarvam });
  const r = await edit(a, { transcript: 'wire 6 se 4 kar do', context: CONTEXT });
  assert.equal(r.status, 200);
  assert.equal(r.json.transcript, 'wire 6 se 4 kar do');
  assert.deepEqual(r.json.ops, HAPPY_OPS.ops);
  assert.ok(!sarvam.calls.some((c) => c.url.includes('/speech-to-text')), 'no STT call');
});

test('empty STT transcript -> 502 empty_transcript; garbage LLM reply -> 502 bad_response', async () => {
  const empty = makeApp({ sarvam: fakeSarvam({ voiceTranscript: '' }) });
  const r1 = await edit(empty);
  assert.equal(r1.status, 502);
  assert.equal(r1.json.code, 'empty_transcript');

  const garbage = makeApp({ sarvam: fakeSarvam({ chatText: 'sorry, no json here' }) });
  const r2 = await edit(garbage);
  assert.equal(r2.status, 502);
  assert.equal(r2.json.code, 'bad_response');
});

test('request validation: bad audio type 400, >6MB audio 413, empty/duplicate-id context 400', async () => {
  const a = makeApp();
  assert.equal((await edit(a, { audio: { dataUrl: 'data:image/jpeg;base64,AAAA' }, context: CONTEXT })).status, 400);
  assert.equal((await edit(a, { audio: { dataUrl: 'not-a-data-url' }, context: CONTEXT })).json.code, 'bad_audio');
  const big = Buffer.alloc(6 * 1024 * 1024 + 1, 1).toString('base64');
  const bigRes = await edit(a, { audio: { dataUrl: `data:audio/webm;base64,${big}` }, context: CONTEXT });
  assert.equal(bigRes.status, 413);
  assert.equal(bigRes.json.code, 'audio_too_large');
  assert.equal((await edit(a, { audio: audio(), context: { lines: [] } })).status, 400);
  const dup = { lines: [CONTEXT.lines[0], CONTEXT.lines[0]] };
  assert.equal((await edit(a, { audio: audio(), context: dup })).json.code, 'bad_context');
  assert.equal((await edit(a, {})).status, 400);
});

test('Sarvam error mapping: STT 429 rate-limited, chat 402 credits, chat 401 bad-key 503', async () => {
  const rl = makeApp({ sarvam: fakeSarvam({ sttStatus: 429 }) });
  const r1 = await edit(rl);
  assert.equal(r1.status, 429);
  assert.equal(r1.json.code, 'rate_limited');

  const credits = makeApp({ sarvam: fakeSarvam({ chatStatus: 402 }) });
  const r2 = await edit(credits);
  assert.equal(r2.status, 402);
  assert.equal(r2.json.code, 'insufficient_quota');

  const badKey = makeApp({ sarvam: fakeSarvam({ chatStatus: 401 }) });
  const r3 = await edit(badKey);
  assert.equal(r3.status, 503);
  assert.equal(r3.json.code, 'bad_key');
  assertSecretAbsent(r3.text, TEST_SARVAM_KEY);
});
