// Server-side validation of agent/local changes -> final ops.
// Drops unknown lines/products, clamps quantities, applies big-delete rule.

const clamp = (v, fb = null) => {
  const n = Number(v);
  if (!Number.isFinite(n)) return fb;
  return Math.min(999, Math.max(0, Math.round(n)));
};
const mapGet = (m, k) => {
  if (!m) return undefined;
  if (m instanceof Map) return m.get(k);
  return m[k];
};

export function bigDeleteCheck(ops, lines) {
  const removes = ops.filter((o) => o.op === 'removeLine').length;
  if (removes >= 3 || (removes >= 2 && lines.length && removes >= lines.length / 2)) {
    return {
      status: 'ask',
      question: `${removes} items hata doon?`,
      options: [
        { label: 'Haan, hata do', ops },
        { label: 'Nahi', ops: [] },
      ],
    };
  }
  return null;
}

/**
 * finalizeChanges({changes|ops, lines, stage, inventory, maps})
 * maps: { lineMap?, productMap? } — L1/P1 -> real ids (Map or plain object).
 * Returns { ops, unmatched, status?, question?, options? }
 */
export function finalizeChanges({ changes, ops: inputOps, lines = [], stage, inventory, maps } = {}) {
  const unmatched = [];
  const isFinalOps = Array.isArray(inputOps);
  const rawChanges = isFinalOps ? inputOps : (Array.isArray(changes) ? changes : []);
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const resolveLine = (ref) => {
    if (ref == null) return null;
    const mapped = mapGet(maps?.lineMap, String(ref));
    if (mapped && lineById.has(mapped)) return mapped;
    if (lineById.has(String(ref))) return String(ref);
    // sequential L numbers without map: L1 -> lines[0]? No — never guess without map. But local path uses real ids.
    return null;
  };
  const resolveProduct = (ref) => {
    if (ref == null) return null;
    const mapped = mapGet(maps?.productMap, String(ref));
    if (mapped) return mapped;
    if (inventory?.has?.(String(ref))) return String(ref);
    return null;
  };

  // undo must be the only op
  const hasUndo = rawChanges.some((c) => (c?.type === 'undo' || c?.op === 'undo'));
  if (hasUndo) {
    if (rawChanges.length > 1) unmatched.push('Could not understand more changes with undo');
    return { ops: [{ op: 'undo' }], unmatched };
  }

  const ops = [];
  const workingQty = new Map(lines.map((l) => [l.id, l.qty == null ? null : Number(l.qty)]));
  const workingAvail = new Map(lines.map((l) => [l.id, l.qtyAvailable == null ? null : Number(l.qtyAvailable)]));

  const push = (op) => { if (ops.length < 20) ops.push(op); else unmatched.push('Too many changes at once — some were left out'); };

  const qtyOpFor = (lineId, absoluteQty) => {
    const line = lineById.get(lineId);
    if ((stage === 'godown' || stage === 'final') && line?.qtyAvailable != null) {
      return { op: 'setAvailable', lineId, qty: absoluteQty };
    }
    return { op: 'setQty', lineId, qty: absoluteQty };
  };

  for (const c of rawChanges) {
    if (!c || typeof c !== 'object') continue;
    // Final-op passthrough (local parser)
    if (isFinalOps || c.op) {
      const op = String(c.op || '');
      if (op === 'addLine') {
        const text = String(c.text || '').trim().slice(0, 120);
        if (!text) { unmatched.push('Could not understand the new line name'); continue; }
        const out = { op, text, size: c.size == null ? null : String(c.size).slice(0, 40), qty: clamp(c.qty, 1) };
        if (c.productId) out.productId = String(c.productId);
        push(out); continue;
      }
      const lineId = resolveLine(c.lineId);
      if (!lineId) { unmatched.push(`Line nahi mili: ${c.lineId || '?'}`); continue; }
      if (op === 'setQty') {
        const q = clamp(c.qty);
        if (q == null) { unmatched.push('Could not understand the quantity'); continue; }
        const useAvail = (stage === 'godown' || stage === 'final') && lineById.get(lineId)?.qtyAvailable != null;
        if (useAvail) { workingAvail.set(lineId, q); push({ op: 'setAvailable', lineId, qty: q }); }
        else { workingQty.set(lineId, q); push({ op: 'setQty', lineId, qty: q }); }
      } else if (op === 'removeLine') push({ op, lineId });
      else if (op === 'setText') push({ op, lineId, text: String(c.text || '').slice(0, 120), size: c.size == null ? null : String(c.size).slice(0, 40) });
      else if (op === 'pickProduct') push({ op, lineId, productId: resolveProduct(c.productId) || String(c.productId) });
      else if (op === 'setRate') push({ op, lineId, rate: Number(c.rate) });
      else if (op === 'setAvailable') push({ op, lineId, qty: clamp(c.qty) });
      else unmatched.push(`Didn't understand: ${op}`);
      continue;
    }

    const type = String(c.type || '');
    switch (type) {
      case 'set_qty': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        const q = clamp(c.qty);
        if (q == null) { unmatched.push('Could not understand the quantity'); break; }
        workingQty.set(lineId, q); workingAvail.set(lineId, q);
        push(qtyOpFor(lineId, q));
        break;
      }
      case 'change_qty': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        const line = lineById.get(lineId);
        const useAvail = (stage === 'godown' || stage === 'final') && line?.qtyAvailable != null;
        const cur = useAvail ? (workingAvail.get(lineId) ?? line.qtyAvailable) : (workingQty.get(lineId) ?? line.qty);
        if (cur == null || !Number.isFinite(Number(cur))) { unmatched.push('Could not understand the quantity'); break; }
        const by = Number(c.by);
        if (!Number.isFinite(by)) { unmatched.push('Could not understand the quantity'); break; }
        const q = clamp(Number(cur) + by);
        if (useAvail) workingAvail.set(lineId, q); else workingQty.set(lineId, q);
        push(qtyOpFor(lineId, q));
        break;
      }
      case 'remove': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        push({ op: 'removeLine', lineId });
        break;
      }
      case 'add': {
        const text = String(c.text || '').trim().slice(0, 120);
        if (!text && !c.product) { unmatched.push('Could not understand the new line name'); break; }
        const out = { op: 'addLine', text: text || '', size: c.size == null ? null : String(c.size).slice(0, 40), qty: clamp(c.qty, 1) };
        if (c.product) {
          const pid = resolveProduct(c.product);
          if (pid) out.productId = pid;
          else unmatched.push(`Product nahi mila: ${c.product}`);
          if (!out.text) {
            const prod = inventory?.get?.(pid);
            if (prod) out.text = prod.name;
          }
        }
        push(out);
        break;
      }
      case 'rename': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        push({ op: 'setText', lineId, text: String(c.text || '').slice(0, 120), size: c.size == null ? null : String(c.size).slice(0, 40) });
        break;
      }
      case 'pick_product': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        const pid = resolveProduct(c.product);
        if (!pid) { unmatched.push(`Product nahi mila: ${c.product}`); break; }
        push({ op: 'pickProduct', lineId, productId: pid });
        break;
      }
      case 'set_rate': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        const line = lineById.get(lineId);
        if (line?.productId) { unmatched.push('Catalog item ka rate yahan nahi badalta'); break; }
        const rate = Number(c.rate);
        if (!Number.isFinite(rate) || rate < 0) { unmatched.push('Could not understand the rate'); break; }
        push({ op: 'setRate', lineId, rate });
        break;
      }
      case 'set_available': {
        const lineId = resolveLine(c.line);
        if (!lineId) { unmatched.push(`Line nahi mili: ${c.line}`); break; }
        const q = clamp(c.qty);
        if (q == null) { unmatched.push('Could not understand the quantity'); break; }
        push({ op: 'setAvailable', lineId, qty: q });
        break;
      }
      case 'set_customer':
        push({ op: 'setCustomer', text: String(c.text || '').slice(0, 160) });
        break;
      case 'set_tier': {
        const tier = String(c.tier || c.value || '');
        if (!['customer', 'retailer', 'distributor', 'premium'].includes(tier)) { unmatched.push('Could not understand the rate'); break; }
        push({ op: 'setTier', tier });
        break;
      }
      case 'go_to': {
        const st = String(c.stage || c.value || '');
        if (!['capture', 'review', 'map', 'godown', 'final'].includes(st)) { unmatched.push('Could not understand the step'); break; }
        push({ op: 'goTo', stage: st });
        break;
      }
      case 'undo':
        push({ op: 'undo' });
        break;
      default:
        unmatched.push(`Didn't understand: ${type || 'change'}`);
    }
  }

  const big = bigDeleteCheck(ops, lines);
  if (big) return { ops: [], unmatched, ...big };
  return { ops, unmatched };
}
