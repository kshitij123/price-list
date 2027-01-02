import { test } from 'node:test';
import assert from 'node:assert/strict';
import { checkQuantities, spokenQuantities } from '../../server/services/voice/quantityGuard.js';

const LINES = [
  { id: 'l1', text: '2 Module Light', qty: 5 },
  { id: 'l2', text: '12 Module Light', qty: 1 },
  { id: 'l3', text: '6 Amp Switch', qty: 2 },
];
const maps = { lineMap: new Map([['L1', 'l1'], ['L2', 'l2'], ['L3', 'l3']]) };
const check = (transcript, changes) => checkQuantities({ transcript, changes, lines: LINES, maps });

test('guard: correct spoken number passes, number in name is not the quantity', () => {
  assert.deepEqual(spokenQuantities('2 module light ko 4 piece kar do', LINES).numbers, [4]);
  assert.deepEqual(spokenQuantities('12 module light 4 kar do', LINES).numbers, [4]);
  assert.equal(check('2 module light ko 4 piece kar do', [{ type: 'set_qty', line: 'L1', qty: 4 }]).ok, true);
});

test('guard: wrong number asks with spoken option + Nahi, applies nothing', () => {
  const r = check('2 module light ko 4 piece kar do', [{ type: 'set_qty', line: 'L1', qty: 3 }]);
  assert.equal(r.ok, false);
  assert.equal(r.status, 'ask');
  assert.deepEqual(r.options.map((o) => o.label), ['2 Module Light: 5 → 4', 'Nahi']);
  assert.deepEqual(r.options[0].changes, [{ type: 'set_qty', line: 'L1', qty: 4 }]);
  assert.deepEqual(r.options[1].changes, []);
});

test('guard: change_qty needs the spoken delta; by 1/half/double/dozen allowed without', () => {
  assert.equal(check('2 module light 4 aur badha do', [{ type: 'change_qty', line: 'L1', by: 4 }]).ok, true);
  assert.equal(check('2 module light 4 aur badha do', [{ type: 'change_qty', line: 'L1', by: 3 }]).ok, false);
  assert.equal(check('2 module light badha do', [{ type: 'change_qty', line: 'L1', by: 1 }]).ok, true);
  assert.equal(check('2 module light aadha kar do', [{ type: 'set_qty', line: 'L1', qty: 2.5 }]).ok, true);
  assert.equal(check('2 module light double kar do', [{ type: 'set_qty', line: 'L1', qty: 10 }]).ok, true);
  assert.equal(check('2 module light ek darjan kar do', [{ type: 'set_qty', line: 'L1', qty: 12 }]).ok, true);
});

test('guard: no spoken number -> AI result shown as the single option plus Nahi', () => {
  const r = check('wo wala badal do', [{ type: 'set_qty', line: 'L1', qty: 7 }]);
  assert.equal(r.ok, false);
  assert.deepEqual(r.options.map((o) => o.label), ['2 Module Light: 5 → 7', 'Nahi']);
});

test('guard: set_available covered; non-quantity changes untouched', () => {
  assert.equal(check('6 amp switch 3 piece hai', [{ type: 'set_available', line: 'L3', qty: 3 }]).ok, true);
  assert.equal(check('6 amp switch 3 piece hai', [{ type: 'set_available', line: 'L3', qty: 9 }]).ok, false);
  assert.equal(check('kuchh bhi', [{ type: 'remove', line: 'L1' }, { type: 'set_customer', text: 'X' }]).ok, true);
});
