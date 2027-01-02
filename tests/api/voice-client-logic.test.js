import { test } from 'node:test';
import assert from 'node:assert/strict';
import { trimSilence, isSilent, encodeWav } from '../../public/js/voiceAudio.js';
import { applyVoiceOps, applyVoiceTurn, revertVoiceTurn } from '../../public/js/voiceOps.js';

const line = (over = {}) => ({ id: 'l1', text: 'Wire', size: null, qty: 6, qtyRaw: '6', productId: null, freeText: null, freePrice: null, qtyAvailable: null, reviewed: false, ...over });
const purchase = () => ({ customer: 'Mukesh', tier: 'customer', stage: 'review', lines: [line({ id: 'l1', text: 'Wire', qty: 6 }), line({ id: 'l2', text: 'Plate', qty: 1 }), line({ id: 'l3', text: 'Holder', qty: 3 })] });

test('trimSilence cuts quiet ends, keeps padding, keeps loud middle', () => {
  const rate = 16000;
  const quiet = new Float32Array(rate * 0.5); // 500ms silence
  const loud = new Float32Array(rate).fill(0.5);
  const samples = new Float32Array([...quiet, ...loud, ...quiet]);
  const trimmed = trimSilence(samples, rate);
  // 250ms padding kept on each side of the loud part, silence beyond cut
  assert.ok(trimmed.length < samples.length, 'shorter than original');
  assert.ok(trimmed.length >= rate, 'at least the loud second');
  assert.ok(Math.abs(trimmed[rate]) > 0.4);
  // all-silent stays small (padding only around nothing)
  const allQuiet = trimSilence(new Float32Array(rate), rate);
  assert.ok(allQuiet.length <= rate * 0.26, `all-quiet trims to padding, got ${allQuiet.length}`);
});

test('isSilent: quiet and short clips are silent, loud clip is not', () => {
  const rate = 16000;
  assert.equal(isSilent(new Float32Array(rate * 2), rate), true);
  assert.equal(isSilent(new Float32Array(rate * 0.2).fill(0.9), rate), true, 'under 500ms counts silent');
  assert.equal(isSilent(new Float32Array(rate).fill(0.5), rate), false);
  assert.equal(isSilent(new Float32Array(rate).fill(0.005), rate), true, 'below RMS threshold');
});

test('encodeWav: RIFF header, fmt, data length matches samples', async () => {
  const samples = new Float32Array([0, 0.5, -0.5, 1, -1]);
  const blob = encodeWav(samples, 16000);
  assert.equal(blob.type, 'audio/wav');
  const buf = Buffer.from(await blob.arrayBuffer());
  assert.equal(buf.length, 44 + samples.length * 2);
  assert.equal(buf.toString('ascii', 0, 4), 'RIFF');
  assert.equal(buf.toString('ascii', 8, 12), 'WAVE');
  assert.equal(buf.readUInt32LE(24), 16000);
  assert.equal(buf.readUInt32LE(40), samples.length * 2);
  assert.equal(buf.readInt16LE(44), 0);
  assert.ok(buf.readInt16LE(44 + 2) > 16000, '0.5 encodes positive');
  assert.ok(buf.readInt16LE(44 + 4) < -16000, '-0.5 encodes negative');
});

test('applyVoiceOps: setQty/setAvailable/setRate/pickProduct/addLine.productId/remove/setText', () => {
  const lines = [line({ id: 'l1', qty: 6 }), line({ id: 'l2', text: 'Bracket', qty: 2 })];
  const { lines: out, changes } = applyVoiceOps(lines, [
    { op: 'setQty', lineId: 'l1', qty: 4 },
    { op: 'setAvailable', lineId: 'l1', qty: 3 },
    { op: 'setRate', lineId: 'l2', rate: 50 },
    { op: 'pickProduct', lineId: 'l1', productId: 'prod-1' },
    { op: 'addLine', text: 'Switch', qty: 2, productId: 'prod-2' },
  ], () => true);
  assert.equal(out[0].qty, 4);
  assert.equal(out[0].qtyAvailable, 3);
  assert.equal(out[1].freePrice, 50);
  assert.equal(out[1].freeText, 'Bracket', 'setRate sets freeText from line text when empty');
  assert.equal(out[0].productId, 'prod-1');
  assert.equal(out[2].productId, 'prod-2');
  assert.ok(changes.length >= 5);
  // missing product skipped
  const r2 = applyVoiceOps(lines, [{ op: 'pickProduct', lineId: 'l1', productId: 'gone' }], () => false);
  assert.equal(r2.lines[0].productId, null);
  assert.equal(r2.changes[0].kind, 'missingProduct');
  // input not mutated
  assert.equal(lines[0].qty, 6);
});

test('applyVoiceTurn + revertVoiceTurn: undo after unrelated manual edit keeps that edit', () => {
  const p = purchase();
  const turn = applyVoiceTurn(p, [{ op: 'setQty', lineId: 'l1', qty: 4 }, { op: 'removeLine', lineId: 'l2' }, { op: 'setCustomer', text: 'Ramesh' }], () => true);
  assert.equal(turn.patch.lines.length, 2);
  assert.equal(turn.patch.customer, 'Ramesh');
  // later manual edit to untouched l3
  const edited = { ...p, ...turn.patch, lines: turn.patch.lines.map((l) => l.id === 'l3' ? { ...l, qty: 99 } : l) };
  const revert = revertVoiceTurn(edited, turn.undo);
  const byId = Object.fromEntries(revert.lines.map((l) => [l.id, l]));
  assert.equal(byId.l1.qty, 6, 'touched line restored');
  assert.equal(byId.l3.qty, 99, 'unrelated manual edit survives undo');
  assert.equal(revert.customer, 'Mukesh');
});

test('revertVoiceTurn: removal restores original position; added line removed', () => {
  const p = purchase();
  const turn = applyVoiceTurn(p, [
    { op: 'removeLine', lineId: 'l2' },
    { op: 'addLine', text: 'Tape', qty: 1 },
    { op: 'setQty', lineId: 'l3', qty: 7 },
  ], () => true);
  assert.deepEqual(turn.patch.lines.map((l) => l.text), ['Wire', 'Holder', 'Tape']);
  const revert = revertVoiceTurn({ ...p, lines: turn.patch.lines }, turn.undo);
  assert.deepEqual(revert.lines.map((l) => l.id), ['l1', 'l2', 'l3']);
  assert.equal(revert.lines[2].qty, 3);
  // stage/tier restored too
  const t2 = applyVoiceTurn({ ...p, stage: 'review', tier: 'customer' }, [{ op: 'goTo', stage: 'godown' }, { op: 'setTier', tier: 'retailer' }], () => true);
  assert.equal(t2.patch.stage, 'godown');
  const rev2 = revertVoiceTurn({ ...p, ...t2.patch }, t2.undo);
  assert.equal(rev2.stage, 'review');
  assert.equal(rev2.tier, 'customer');
});

test('regression: undo scope — later customer/stage/rate/other-field edits survive voice undo', () => {
  const p = purchase();
  const turn = applyVoiceTurn(p, [{ op: 'setQty', lineId: 'l1', qty: 4 }], () => true);
  assert.equal('customer' in turn.undo, false, 'customer not saved when turn did not change it');
  assert.equal('stage' in turn.undo, false);
  assert.equal('tier' in turn.undo, false);
  // Later manual edits: customer typed, stage moved, other field on same line.
  const edited = {
    ...p, ...turn.patch, customer: 'Later ji', stage: 'godown',
    lines: turn.patch.lines.map((l) => (l.id === 'l1' ? { ...l, freePrice: 123 } : l)),
  };
  const revert = revertVoiceTurn(edited, turn.undo);
  assert.equal(revert.customer, undefined, 'typed customer kept');
  assert.equal(revert.stage, undefined, 'later step kept');
  const l1 = revert.lines.find((l) => l.id === 'l1');
  assert.equal(l1.qty, 6, 'voice-changed field restored');
  assert.equal(l1.freePrice, 123, 'later edit to another field kept');
});
