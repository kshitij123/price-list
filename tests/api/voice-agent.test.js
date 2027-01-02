import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, fakeSarvam, TEST_SARVAM_KEY } from '../helpers/fakes.js';
import { finalizeChanges } from '../../server/services/voice/validate.js';
import { runVoiceAgent } from '../../server/services/voice/agent.js';

const LINES = [
  { id: 'line-1', text: 'Wire 2.5mm', size: '2.5mm', qty: 6, productId: null, freeText: null },
  { id: 'line-2', text: '12 module plate', size: '12 module', qty: 1, productId: 'prod-6', freeText: null },
  { id: 'line-3', text: 'Bracket patti', size: null, qty: 4, productId: null, freeText: 'Bracket patti' },
];
const ctx = (over = {}) => ({ stage: 'review', tier: 'customer', customer: 'Mukesh', focusLineId: 'line-1', lines: LINES, history: [], ...over });
const agent = (a, transcript, context = ctx()) => a.api.post('/api/voice/agent', { transcript, context });
const applyReply = (changes, extra = {}) => ({ toolCalls: [{ name: 'apply_changes', arguments: { changes, reply: 'Ho gaya', not_understood: [], ...extra } }] });

// ---------- finalizeChanges: every change type ----------
const stubInv = {
  has: (id) => ['prod-16', 'prod-6'].includes(id),
  get: (id) => ({ 'prod-16': { id, name: 'Nishad 16 amp switch' }, 'prod-6': { id, name: 'Nishad 6 amp switch' } }[id] || null),
};
const maps = { lineMap: new Map([['L1', 'line-1'], ['L2', 'line-2'], ['L3', 'line-3']]), productMap: new Map([['P1', 'prod-16'], ['P2', 'prod-6']]) };

test('finalizeChanges: every change type maps to a final op', () => {
  const cases = [
    [[{ type: 'set_qty', line: 'L1', qty: 4 }], [{ op: 'setQty', lineId: 'line-1', qty: 4 }]],
    [[{ type: 'change_qty', line: 'L1', by: 2 }], [{ op: 'setQty', lineId: 'line-1', qty: 8 }]],
    [[{ type: 'remove', line: 'L2' }], [{ op: 'removeLine', lineId: 'line-2' }]],
    [[{ type: 'add', text: '16 amp switch', qty: 2, product: 'P1' }], [{ op: 'addLine', text: '16 amp switch', size: null, qty: 2, productId: 'prod-16' }]],
    [[{ type: 'rename', line: 'L1', text: 'Wire 4mm' }], [{ op: 'setText', lineId: 'line-1', text: 'Wire 4mm', size: null }]],
    [[{ type: 'pick_product', line: 'L1', product: 'P1' }], [{ op: 'pickProduct', lineId: 'line-1', productId: 'prod-16' }]],
    [[{ type: 'set_rate', line: 'L3', rate: 50 }], [{ op: 'setRate', lineId: 'line-3', rate: 50 }]],
    [[{ type: 'set_available', line: 'L1', qty: 3 }], [{ op: 'setAvailable', lineId: 'line-1', qty: 3 }]],
    [[{ type: 'set_customer', text: 'Mukesh ji' }], [{ op: 'setCustomer', text: 'Mukesh ji' }]],
    [[{ type: 'set_tier', tier: 'retailer' }], [{ op: 'setTier', tier: 'retailer' }]],
    [[{ type: 'go_to', stage: 'godown' }], [{ op: 'goTo', stage: 'godown' }]],
    [[{ type: 'undo' }], [{ op: 'undo' }]],
  ];
  for (const [changes, expected] of cases) {
    const r = finalizeChanges({ changes, lines: LINES, stage: 'review', inventory: stubInv, maps });
    assert.deepEqual(r.ops, expected, JSON.stringify(changes));
  }
});

test('finalizeChanges: order-dependent qty, final-stage qtyAvailable, fake L99/P99 dropped, catalog rate refused, clamp', () => {
  const order = finalizeChanges({ changes: [{ type: 'set_qty', line: 'L1', qty: 2 }, { type: 'change_qty', line: 'L1', by: 3 }], lines: LINES, stage: 'review', inventory: stubInv, maps });
  assert.deepEqual(order.ops, [{ op: 'setQty', lineId: 'line-1', qty: 2 }, { op: 'setQty', lineId: 'line-1', qty: 5 }]);
  const godLines = LINES.map((l) => ({ ...l, qtyAvailable: 5 }));
  const god = finalizeChanges({ changes: [{ type: 'change_qty', line: 'L1', by: 1 }], lines: godLines, stage: 'godown', inventory: stubInv, maps });
  assert.deepEqual(god.ops, [{ op: 'setAvailable', lineId: 'line-1', qty: 6 }]);
  const fake = finalizeChanges({ changes: [{ type: 'remove', line: 'L99' }, { type: 'pick_product', line: 'L1', product: 'P99' }], lines: LINES, stage: 'review', inventory: stubInv, maps });
  assert.deepEqual(fake.ops, []);
  assert.equal(fake.unmatched.length, 2);
  const rate = finalizeChanges({ changes: [{ type: 'set_rate', line: 'L2', rate: 50 }], lines: LINES, stage: 'review', inventory: stubInv, maps });
  assert.deepEqual(rate.ops, []);
  assert.match(rate.unmatched.join(' '), /Catalog item ka rate/);
  const clamp = finalizeChanges({ changes: [{ type: 'set_qty', line: 'L1', qty: 5000 }], lines: LINES, stage: 'review', inventory: stubInv, maps });
  assert.equal(clamp.ops[0].qty, 999);
});

// ---------- agent loop (stub chat) ----------
const stubInventory = {
  search: async (q) => q.includes('16') ? [{ id: 'prod-16', name: 'Nishad 16 amp switch', path: 'Nishad > Switches', unit: 'Pcs' }] : [{ id: 'prod-6', name: 'Nishad 6 amp switch', path: 'Nishad > Switches', unit: 'Pcs' }],
  has: (id) => ['prod-16', 'prod-6'].includes(id),
  get: (id) => stubInv.get(id),
};
function stubChat(replies) {
  const calls = [];
  const fn = async (messages, tools) => {
    calls.push({ messages: JSON.parse(JSON.stringify(messages)), tools });
    const r = replies[calls.length - 1] || replies.at(-1);
    if (r?.toolCalls) return { message: { content: '', tool_calls: r.toolCalls.map((tc, i) => ({ id: `c${calls.length}-${i}`, type: 'function', function: { name: tc.name, arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments) } })) } };
    return { message: { content: r?.content || '' } };
  };
  return { fn, calls };
}

test('agent: find_items then apply (2 calls); prompt has no real ids/prices; that-item focus in prompt', async () => {
  const { fn, calls } = stubChat([
    { toolCalls: [{ name: 'find_items', arguments: { query: '16 amp switch' } }] },
    applyReply([{ type: 'add', text: '16 amp switch', qty: 2, product: 'P2' }]),
  ]);
  const r = await runVoiceAgent({ transcript: 'usme 16 amp switch lagao', context: ctx(), inventory: stubInventory, chat: fn });
  assert.equal(calls.length, 2);
  assert.equal(r.status, 'done');
  // initial search for transcript gives P1=prod-6 (no '16'... actually transcript has 16) — P2 from find_items is prod-16
  assert.ok(r.ops.some((o) => o.op === 'addLine'), JSON.stringify(r.ops));
  const prompt = JSON.stringify(calls[0].messages);
  assert.ok(!prompt.includes('prod-16') && !prompt.includes('line-1'), 'no real ids in prompt');
  assert.ok(prompt.includes('Focus line: L1'));
  assert.ok(prompt.includes('usme 16 amp switch lagao'));
});

test('agent: ask_user returns options with validated ops', async () => {
  const { fn } = stubChat([{ toolCalls: [{ name: 'ask_user', arguments: { question: 'Kaunsa wala?', options: [{ label: '6 amp', changes: [{ type: 'rename', line: 'L1', text: '6 amp switch' }] }, { label: '16 amp', changes: [{ type: 'rename', line: 'L1', text: '16 amp switch' }] }] } }] }]);
  const r = await runVoiceAgent({ transcript: 'switch wala badlo', context: ctx(), inventory: stubInventory, chat: fn });
  assert.equal(r.status, 'ask');
  assert.equal(r.options.length, 2);
  assert.equal(r.options[0].ops[0].op, 'setText');
});

test('agent: 3-call cap, bad JSON and plain-text retries end as none', async () => {
  const loop = stubChat([{ toolCalls: [{ name: 'find_items', arguments: { query: 'switch' } }] }]);
  const r1 = await runVoiceAgent({ transcript: 'switch lao', context: ctx(), inventory: stubInventory, chat: loop.fn });
  assert.equal(loop.calls.length, 3);
  assert.equal(r1.status, 'none');
  const bad = stubChat([{ toolCalls: [{ name: 'apply_changes', arguments: '{bad json' }] }]);
  const r2 = await runVoiceAgent({ transcript: 'wire 4 kar do bhai', context: ctx(), inventory: stubInventory, chat: bad.fn });
  assert.equal(r2.status, 'none');
  assert.match(r2.reply, /did not understand/i);
  const plain = stubChat([{ content: 'theek hai bhai' }]);
  const r3 = await runVoiceAgent({ transcript: 'wire 4 kar do bhai', context: ctx(), inventory: stubInventory, chat: plain.fn });
  assert.equal(r3.status, 'none');
});

// ---------- HTTP route ----------
test('HTTP agent: local path makes zero chat calls', async () => {
  const sarvam = fakeSarvam({ chatReplies: [applyReply([{ type: 'set_qty', line: 'L1', qty: 99 }])] });
  const a = makeApp({ sarvam });
  const r = await agent(a, 'wire 4 kar do');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.source, 'local');
  assert.deepEqual(r.json.ops, [{ op: 'setQty', lineId: 'line-1', qty: 4 }]);
  assert.ok(!sarvam.calls.some((c) => c.url.includes('/v2/chat/completions')), 'no chat call');
  assert.ok(!sarvam.calls.some((c) => c.url.includes('/speech-to-text')), 'transcript path: no STT');
});

test('HTTP agent: one-call add with matched product; prompt has no real ids, price or key', async () => {
  const sarvam = fakeSarvam({ chatReplies: [applyReply([{ type: 'add', text: '16 amp switch', qty: 2, product: 'P1' }])] });
  const a = makeApp({ sarvam });
  const r = await agent(a, 'do Nishad 16 amp switch add karo');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.source, 'agent');
  assert.equal(r.json.ops[0].op, 'addLine');
  assert.equal(r.json.ops[0].productId, 'alp-sw-16a');
  assert.ok(!r.text.includes(TEST_SARVAM_KEY));
  const chat = sarvam.calls.find((c) => c.url.includes('/v2/chat/completions'));
  const prompt = String(chat.body);
  assert.ok(!prompt.includes('alp-sw-16a'), 'no real product id in prompt');
  assert.ok(!prompt.includes(TEST_SARVAM_KEY));
  assert.ok(!/dlp/i.test(prompt), 'no DLP in prompt');
});

test('HTTP agent: empty parchi add works; do nahi teen correction arrives as qty 3', async () => {
  const sarvam = fakeSarvam({ chatReplies: [applyReply([{ type: 'add', text: 'holder', qty: 3 }])] });
  const a = makeApp({ sarvam });
  const r = await agent(a, 'holder do nahi teen add karo', { stage: 'capture', tier: 'customer', customer: '', focusLineId: null, lines: [], history: [] });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.ops, [{ op: 'addLine', text: 'holder', size: null, qty: 3 }]);
});

test('HTTP agent: big delete asks first (3 removes)', async () => {
  const sarvam = fakeSarvam({ chatReplies: [applyReply([{ type: 'remove', line: 'L1' }, { type: 'remove', line: 'L2' }, { type: 'remove', line: 'L3' }])] });
  const a = makeApp({ sarvam });
  const r = await agent(a, 'sab hata do');
  assert.equal(r.status, 200, r.text);
  assert.equal(r.json.status, 'ask');
  assert.deepEqual(r.json.ops, []);
  assert.equal(r.json.options[0].label, 'Haan, hata do');
  assert.equal(r.json.options[0].ops.length, 3);
  assert.deepEqual(r.json.options[1].ops, []);
});

test('HTTP agent: hidden/inactive fixture product never offered in prompt', async () => {
  const sarvam = fakeSarvam({ chatReplies: [applyReply([{ type: 'set_qty', line: 'L1', qty: 2 }])] });
  const a = makeApp({ sarvam });
  const r = await agent(a, 'Alpha Hidden Switch 300 wala add karo');
  assert.equal(r.status, 200, r.text);
  const chat = sarvam.calls.find((c) => c.url.includes('/v2/chat/completions'));
  const body = JSON.parse(chat.body);
  const userText = body.messages.map((m) => m.content || '').join('\n');
  const invSection = (userText.split('Inventory matches:')[1] || '').split('Shopkeeper said:')[0];
  assert.ok(!invSection.includes('Alpha Hidden Switch'), 'hidden (inactive) product not offered as inventory match');
});

test('HTTP agent: Sarvam 402 maps through; rate limit 429 after limit', async () => {
  const credits = makeApp({ sarvam: fakeSarvam({ chatStatus: 402 }) });
  const r1 = await agent(credits, 'kuchh ajeeb sa badlav karo isme abhi');
  assert.equal(r1.status, 402);
  const limited = makeApp({ config: { rateLimits: { voice: { limit: 2, windowMs: 60000 } } } });
  const call = (t) => limited.api.post('/api/voice/agent', { transcript: t, context: ctx() }, { ip: 'rate-test-ip' });
  assert.equal((await call('wire 4 kar do')).status, 200);
  assert.equal((await call('wire 5 kar do')).status, 200);
  const r3 = await call('wire 6 kar do');
  assert.equal(r3.status, 429);
  assert.equal(r3.json.code, 'rate_limited');
});

// Phase 2 (phone plan): schema lists all 12 change types; wrong quantity asks.
test('agent schema: apply_changes and ask_user share the full 12-type CHANGE_SCHEMA', async () => {
  const { TOOLS, CHANGE_SCHEMA, CHANGE_TYPES } = await import('../../server/services/voice/agent.js');
  assert.equal(CHANGE_TYPES.length, 12);
  assert.deepEqual(CHANGE_SCHEMA.properties.type.enum, CHANGE_TYPES);
  assert.deepEqual(CHANGE_SCHEMA.required, ['type']);
  for (const k of ['line', 'qty', 'by', 'text', 'size', 'product', 'rate', 'tier', 'stage']) {
    assert.ok(k in CHANGE_SCHEMA.properties, k);
  }
  const apply = TOOLS.find((t) => t.function.name === 'apply_changes');
  assert.equal(apply.function.parameters.properties.changes.items, CHANGE_SCHEMA);
  const ask = TOOLS.find((t) => t.function.name === 'ask_user');
  assert.equal(ask.function.parameters.properties.options.items.properties.changes.items, CHANGE_SCHEMA);
});

test('regression: fake AI returning 3 for spoken "4 piece" changes nothing and asks', async () => {
  const lines = [{ id: 'line-1', text: '2 Module Light', qty: 5, productId: null, freeText: null }];
  const { fn } = stubChat([applyReply([{ type: 'set_qty', line: 'L1', qty: 3 }])]);
  const r = await runVoiceAgent({
    transcript: '2 module light को 4 piece कर दो।',
    context: { stage: 'review', tier: 'customer', customer: '', focusLineId: 'line-1', lines, history: [] },
    inventory: stubInventory, chat: fn,
  });
  assert.equal(r.status, 'ask');
  assert.deepEqual(r.ops, []);
  assert.deepEqual(r.options.map((o) => o.label), ['2 Module Light: 5 → 4', 'Nahi']);
  assert.deepEqual(r.options[0].ops, [{ op: 'setQty', lineId: 'line-1', qty: 4 }]);
});
