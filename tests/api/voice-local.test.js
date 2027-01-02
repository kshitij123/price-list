import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseLocal } from '../../server/services/voice/localParser.js';

const LINES = [
  { id: 'line-1', text: 'Wire 2.5mm', size: '2.5mm', qty: 6, productId: null, freeText: null },
  { id: 'line-2', text: '12 module plate', size: '12 module', qty: 1, productId: null, freeText: null },
  { id: 'line-3', text: '6 amp switch', size: '6 amp', qty: 2, productId: null, freeText: null },
  { id: 'line-4', text: 'Holder batten', size: null, qty: 3, productId: null, freeText: null },
];
const FOCUS = 'line-3';
const run = (transcript, over = {}) => parseLocal({ transcript, lines: LINES, focusLineId: FOCUS, stage: 'review', ...over });

// [transcript, expectedOps|null]
const CASES = [
  // set_qty — English / Hinglish / Hindi
  ['wire 4 kar do', [{ op: 'setQty', lineId: 'line-1', qty: 4 }]],
  ['wire 6 se 4 kar do', [{ op: 'setQty', lineId: 'line-1', qty: 4 }]],
  ['make it 5', [{ op: 'setQty', lineId: 'line-3', qty: 5 }]],
  ['pehli line 3 kar do', [{ op: 'setQty', lineId: 'line-1', qty: 3 }]],
  ['switch 2 se 5 kar do', [{ op: 'setQty', lineId: 'line-3', qty: 5 }]],
  ['holder teen kar do', [{ op: 'setQty', lineId: 'line-4', qty: 3 }]],
  ['वायर 4 कर दो', [{ op: 'setQty', lineId: 'line-1', qty: 4 }]],
  ['होल्डर तीन कर दो', [{ op: 'setQty', lineId: 'line-4', qty: 3 }]],
  ['dusri line 7 kar do', [{ op: 'setQty', lineId: 'line-2', qty: 7 }]],
  // increase
  ['switch badha do', [{ op: 'setQty', lineId: 'line-3', qty: 3 }]],
  ['usme chaar aur badhao', [{ op: 'setQty', lineId: 'line-3', qty: 6 }]],
  ['3 aur badhao', [{ op: 'setQty', lineId: 'line-3', qty: 5 }]],
  ['add 2 of that item', [{ op: 'setQty', lineId: 'line-3', qty: 4 }]],
  ['wire increase', [{ op: 'setQty', lineId: 'line-1', qty: 7 }]],
  // decrease
  ['holder kam karo', [{ op: 'setQty', lineId: 'line-4', qty: 2 }]],
  ['isey ghata do', [{ op: 'setQty', lineId: 'line-3', qty: 1 }]],
  ['plate kam karo', [{ op: 'setQty', lineId: 'line-2', qty: 0 }]],
  // remove
  ['plate hata do', [{ op: 'removeLine', lineId: 'line-2' }]],
  ['remove holder', [{ op: 'removeLine', lineId: 'line-4' }]],
  ['delete wire', [{ op: 'removeLine', lineId: 'line-1' }]],
  ['aakhri line hata do', [{ op: 'removeLine', lineId: 'line-4' }]],
  ['प्लेट हटा दो', [{ op: 'removeLine', lineId: 'line-2' }]],
  ['ye hata do', [{ op: 'removeLine', lineId: 'line-3' }]],
  ['switch nahi chahiye', [{ op: 'removeLine', lineId: 'line-3' }]],
  // undo
  ['undo', [{ op: 'undo' }]],
  ['wapas karo', [{ op: 'undo' }]],
  ['पुराना वापस लाओ', null], // Devanagari undo phrase form not in supported exact list after replacements -> agent
  ['purana wapas lao', [{ op: 'undo' }]],
];

test('local parser table: supported phrases in EN/Hinglish/Hindi', () => {
  for (const [phrase, expected] of CASES) {
    const r = run(phrase);
    if (expected === null) {
      assert.equal(r, null, `expected null for: ${phrase}`);
    } else {
      assert.ok(r, `expected ops for: ${phrase}`);
      assert.deepEqual(r.ops, expected, phrase);
      assert.ok(typeof r.reply === 'string' && r.reply.length > 0);
    }
  }
});

const NULL_CASES = [
  'wire 9 se 4 kar do',               // X != current qty
  'wire 4 kar do plate hata do',      // two commands
  'make it 5',                        // handled separately below (no focus)
  'plate 2 hata do',                  // extra number on remove
  'wire 4 kar do jaldi',              // leftover word
  'kuchh samajh nahi aaya',           // unknown command
  'switch ko retailer rate lagao',    // tier change not local
  'godown pe chalo',                  // navigation not local
  'naya 16 amp switch add karo Nishad wala', // add not local
  '',                                  // empty
  'wire badha do ghata do',           // two commands
  'pehli aur dusri line hata do',     // ambiguous/extra
];
test('local parser returns null on uncertainty (no guessing)', () => {
  for (const phrase of NULL_CASES) {
    if (phrase === 'make it 5') continue; // focus case below
    assert.equal(run(phrase), null, phrase);
  }
  assert.equal(parseLocal({ transcript: 'make it 5', lines: LINES, focusLineId: null }), null, 'no focus -> null');
  assert.equal(parseLocal({ transcript: 'ye hata do', lines: LINES, focusLineId: null }), null);
  // Ambiguous word match: two plate lines
  const dup = [...LINES, { id: 'line-5', text: 'plate white', qty: 1 }];
  assert.equal(parseLocal({ transcript: 'plate hata do', lines: dup, focusLineId: FOCUS }), null, 'two plate lines -> null');
  // Unknown extra word after remove
  assert.equal(run('plate hata do abhi'), null);
});

// Phase 2 (phone plan): numbered item names — the number inside the name
// must never be read as the quantity.
const NUMBERED = [
  { id: 'n1', text: '2 Module Light', size: '2 module', qty: 5, productId: null, freeText: null },
  { id: 'n2', text: '12 Module Light', size: '12 module', qty: 1, productId: null, freeText: null },
];
const runN = (t, focus = 'n1') => parseLocal({ transcript: t, lines: NUMBERED, focusLineId: focus, stage: 'review' });

test('regression: "2 module light को 4 piece कर दो।" sets 4, never a guessed number', () => {
  assert.deepEqual(runN('2 module light को 4 piece कर दो।')?.ops, [{ op: 'setQty', lineId: 'n1', qty: 4 }]);
});

test('numbered names: Hindi, "X se N", kam, aur badha, hata, 12-module disambiguation', () => {
  assert.deepEqual(runN('दो मॉड्यूल लाइट को चार पीस कर दो')?.ops, [{ op: 'setQty', lineId: 'n1', qty: 4 }]);
  assert.deepEqual(runN('2 module light ko 5 se 4 kar do')?.ops, [{ op: 'setQty', lineId: 'n1', qty: 4 }]);
  assert.deepEqual(runN('2 module light को 4 piece कम कर दो')?.ops, [{ op: 'setQty', lineId: 'n1', qty: 1 }]);
  assert.deepEqual(runN('2 module light mein 4 aur badha do')?.ops, [{ op: 'setQty', lineId: 'n1', qty: 9 }]);
  assert.deepEqual(runN('2 module light hata do')?.ops, [{ op: 'removeLine', lineId: 'n1' }]);
  assert.deepEqual(runN('12 module light 4 kar do')?.ops, [{ op: 'setQty', lineId: 'n2', qty: 4 }]);
  assert.equal(runN('module light 4 kar do'), null, 'partial name matching two lines -> null');
  // Without a focus line the name alone must still resolve.
  assert.deepEqual(runN('2 module light ko 4 piece kar do', null)?.ops, [{ op: 'setQty', lineId: 'n1', qty: 4 }]);
});
