import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rankMatches } from '../../public/js/scanParse/match.js';
import { hindiToLatin, numberWord } from '../../public/js/scanParse/hindi.js';

const entries = [
  { id: 'sw6', name: '6 am switch modular', hay: '6 am switch modular nishad switches sockets' },
  { id: 'sw16', name: '16 am switch modular', hay: '16 am switch modular nishad switches sockets' },
  { id: 'sw6plain', name: '6A Switch', hay: '6a switch' },
  { id: 'socket16', name: '16A socket', hay: '16a socket' },
];

test('regression: स्विच finds a switch', () => {
  const r = rankMatches({ text: 'स्विच', size: '6 amp' }, entries, 7);
  assert.ok(r.length >= 1);
  assert.ok(r[0].id.startsWith('sw6'));
  assert.equal(hindiToLatin('स्विच'), 'switch');
  assert.equal(hindiToLatin('सॉकेट'), 'socket');
});

test('regression: 6 amp query ranks a 6am product above 16am', () => {
  const r = rankMatches({ text: '6 amp switch', size: '' }, entries, 7);
  const ids = r.map(e => e.id);
  assert.ok(ids.indexOf('sw16') === -1 || ids.indexOf('sw6') < ids.indexOf('sw16'), `6am before 16am: ${ids}`);
  assert.equal(ids[0], 'sw6');
});

test('6am token in product name matches 6 amp query amps', () => {
  const r = rankMatches({ text: '6 amp switch' }, [{ id: 'x', name: '6am switch', hay: '6am switch' }, { id: 'y', name: '16am switch', hay: '16am switch' }], 7);
  assert.equal(r[0].id, 'x');
});

test('hindi item words convert', () => {
  assert.equal(hindiToLatin('तार'), 'wire');
  assert.equal(hindiToLatin('प्लेट'), 'plate');
  assert.equal(hindiToLatin('होल्डर'), 'holder');
  assert.equal(hindiToLatin('पंखा'), 'fan');
  assert.equal(hindiToLatin('बल्ब'), 'bulb');
  assert.equal(hindiToLatin('एमसीबी'), 'mcb');
  assert.ok(hindiToLatin('६ amp स्विच').includes('6'));
  assert.ok(hindiToLatin('६ amp स्विच').includes('switch'));
});

test('numberWord: devanagari, roman hindi, english, dozen; unknown unchanged', () => {
  assert.equal(numberWord('तीन'), 3);
  assert.equal(numberWord('teen'), 3);
  assert.equal(numberWord('three'), 3);
  assert.equal(numberWord('6'), 6);
  assert.equal(numberWord('darjan'), 12);
  assert.equal(numberWord('dozen'), 12);
  assert.equal(numberWord('sau'), 100);
  assert.equal(numberWord('pachees'), 25);
  assert.equal(numberWord('unknownword'), 'unknownword');
  assert.equal(numberWord('चालीस'), 40);
});
