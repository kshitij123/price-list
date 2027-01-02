// Pure application of voice-agent ops to a parchi (no DOM, no storage).
// applyVoiceTurn captures a minimal undo snapshot (touched lines only), so a
// later manual edit to an untouched row survives Undo.
import { blankLine } from './purchases.js';
import { extractSize } from './scanParse.js';

const labelOf = (l) => l?.freeText || l?.text || '(khaali line)';
const clone = (o) => JSON.parse(JSON.stringify(o));

export function applyVoiceOps(inputLines, ops = [], hasProduct = () => true) {
  const lines = inputLines.map((l) => ({ ...l }));
  const changes = [];
  const find = (id) => lines.find((l) => l.id === id);

  for (const op of ops) {
    if (op.op === 'addLine') {
      if (op.productId && !hasProduct(op.productId)) {
        changes.push({ lineId: null, kind: 'missingProduct', label: op.text || 'item', before: null, after: null });
        continue;
      }
      const line = blankLine({
        text: String(op.text || '').slice(0, 120), size: op.size ?? null, qty: op.qty ?? 1, qtyRaw: String(op.qty ?? 1),
        ...(op.productId ? { productId: op.productId } : {}),
      });
      lines.push(line);
      changes.push({ lineId: line.id, kind: 'addLine', label: labelOf(line), before: null, after: line.qty });
      continue;
    }
    const line = find(op.lineId);
    if (!line) continue;
    if (op.op === 'setQty') {
      const before = line.qty;
      line.qty = op.qty; line.qtyRaw = String(op.qty ?? ''); line.reviewed = true;
      changes.push({ lineId: line.id, kind: 'setQty', label: labelOf(line), before, after: line.qty });
    } else if (op.op === 'setAvailable') {
      const before = line.qtyAvailable;
      line.qtyAvailable = op.qty;
      changes.push({ lineId: line.id, kind: 'setAvailable', label: labelOf(line), before, after: op.qty });
    } else if (op.op === 'removeLine') {
      changes.push({ lineId: line.id, kind: 'removeLine', label: labelOf(line), before: line.qty, after: null });
      lines.splice(lines.indexOf(line), 1);
    } else if (op.op === 'setText') {
      const before = labelOf(line);
      line.text = String(op.text || '').slice(0, 120);
      line.size = op.size !== undefined ? op.size : extractSize(line.text).size;
      line.productId = null; line.freeText = null; line.reviewed = true;
      changes.push({ lineId: line.id, kind: 'setText', label: line.text, before, after: line.text });
    } else if (op.op === 'pickProduct') {
      if (!hasProduct(op.productId)) {
        changes.push({ lineId: line.id, kind: 'missingProduct', label: labelOf(line), before: null, after: null });
        continue;
      }
      const before = labelOf(line);
      line.productId = op.productId; line.freeText = null; line.freePrice = null;
      changes.push({ lineId: line.id, kind: 'pickProduct', label: before, before, after: op.productId });
    } else if (op.op === 'setRate') {
      const before = line.freePrice;
      if (!line.freeText && line.text) line.freeText = line.text;
      line.freePrice = op.rate;
      changes.push({ lineId: line.id, kind: 'setRate', label: labelOf(line), before, after: op.rate });
    }
  }
  return { lines, changes };
}

/**
 * applyVoiceTurn(purchase, ops, hasProduct) -> {patch, changes, touchedIds, undo, skipped}
 * purchase: {lines, customer, tier, stage}. patch is save()-ready.
 * Non-line ops (setCustomer/setTier/goTo/undo) are reflected in patch; the
 * caller handles 'undo' itself via revertVoiceTurn.
 */
export function applyVoiceTurn(purchase, ops = [], hasProduct = () => true) {
  const before = purchase.lines.map((l) => ({ ...l }));
  const byIdBefore = new Map(before.map((l) => [l.id, l]));
  const indexBefore = new Map(before.map((l, i) => [l.id, i]));

  const lineOps = ops.filter((o) => ['setQty', 'removeLine', 'addLine', 'setText', 'pickProduct', 'setRate', 'setAvailable'].includes(o.op));
  const { lines, changes } = applyVoiceOps(purchase.lines, lineOps, hasProduct);
  const touchedIds = [...new Set(changes.map((c) => c.lineId).filter(Boolean))];
  const removed = changes.filter((c) => c.kind === 'removeLine')
    .map((c) => ({ line: clone(byIdBefore.get(c.lineId)), index: indexBefore.get(c.lineId) }))
    .filter((r) => r.line);
  const addedIds = changes.filter((c) => c.kind === 'addLine').map((c) => c.lineId);

  const patch = { lines };
  for (const op of ops) {
    if (op.op === 'setCustomer') { patch.customer = String(op.text || '').slice(0, 160); changes.push({ lineId: null, kind: 'setCustomer', label: 'Customer', before: purchase.customer || '', after: patch.customer }); }
    if (op.op === 'setTier') { patch.tier = op.tier; changes.push({ lineId: null, kind: 'setTier', label: 'Rate', before: purchase.tier, after: op.tier }); }
    if (op.op === 'goTo') { patch.stage = op.stage; changes.push({ lineId: null, kind: 'goTo', label: 'Step', before: purchase.stage, after: op.stage }); }
  }

  // Scoped undo: only fields this turn actually changed are saved, so a
  // later manual edit (typed customer name, step change, rate edit, or a
  // different field on the same line) survives the undo.
  const afterById = new Map(lines.map((l) => [l.id, l]));
  const touched = [];
  for (const id of touchedIds) {
    if (!byIdBefore.has(id) || !afterById.has(id)) continue;
    const beforeLine = byIdBefore.get(id);
    const afterLine = afterById.get(id);
    const fields = {};
    for (const k of new Set([...Object.keys(beforeLine), ...Object.keys(afterLine)])) {
      if (JSON.stringify(beforeLine[k]) !== JSON.stringify(afterLine[k])) fields[k] = clone(beforeLine[k]);
    }
    if (Object.keys(fields).length) touched.push({ id, fields });
  }
  const undo = { touched, removed, addedIds };
  if ('customer' in patch && patch.customer !== (purchase.customer ?? '')) undo.customer = purchase.customer ?? '';
  if ('tier' in patch && patch.tier !== (purchase.tier ?? 'customer')) undo.tier = purchase.tier ?? 'customer';
  if ('stage' in patch && patch.stage !== (purchase.stage ?? 'review')) undo.stage = purchase.stage ?? 'review';
  return { patch, changes, touchedIds, undo, skipped: changes.filter((c) => c.kind === 'missingProduct') };
}

/** revertVoiceTurn(currentPurchase, undo) -> patch. Only fields the turn
 * changed are restored; everything else (later edits included) is kept. */
export function revertVoiceTurn(purchase, undo) {
  if (!undo) return {};
  let lines = purchase.lines.map((l) => ({ ...l }));
  lines = lines.filter((l) => !(undo.addedIds || []).includes(l.id));
  const touchedIds = new Set((undo.touched || []).map((t) => t.id));
  lines = lines.map((l) => {
    const orig = (undo.touched || []).find((t) => t.id === l.id);
    if (!orig) return l;
    // New scoped format {id, fields}; legacy full-line clones also accepted.
    const fields = orig.fields || orig;
    const out = { ...l };
    for (const [k, v] of Object.entries(fields)) if (k !== 'id') out[k] = clone(v);
    return out;
  });
  for (const { line, index } of [...(undo.removed || [])].sort((a, b) => a.index - b.index)) {
    if (lines.some((l) => l.id === line.id)) continue;
    lines.splice(Math.min(index, lines.length), 0, clone(line));
  }
  const patch = { lines, _touchedIds: [...touchedIds] };
  if ('customer' in undo) patch.customer = undo.customer;
  if ('tier' in undo) patch.tier = undo.tier;
  if ('stage' in undo) patch.stage = undo.stage;
  return patch;
}
