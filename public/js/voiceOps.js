// Pure application of voice-edit ops to parchi lines (no DOM, no storage).
// Input lines are never mutated; returns new lines + a human-readable diff
// (`changes`) for the preview sheet. Unknown line ids are skipped (the server
// already validates, this is defence in depth).
import { blankLine } from './purchases.js';
import { extractSize } from './scanParse.js';

const labelOf = (l) => l?.freeText || l?.text || '(khaali line)';

export function applyVoiceOps(inputLines, ops = []) {
  const lines = inputLines.map((l) => ({ ...l }));
  const changes = [];
  const find = (id) => lines.find((l) => l.id === id);

  for (const op of ops) {
    if (op.op === 'addLine') {
      const line = blankLine({ text: String(op.text || '').slice(0, 120), size: op.size ?? null, qty: op.qty ?? 1, qtyRaw: String(op.qty ?? 1) });
      lines.push(line);
      changes.push({ lineId: line.id, kind: 'addLine', label: labelOf(line), before: null, after: line.qty });
      continue;
    }
    const line = find(op.lineId);
    if (!line) continue;
    if (op.op === 'setQty') {
      const before = line.qty;
      line.qty = op.qty;
      line.qtyRaw = String(op.qty ?? '');
      line.reviewed = true;
      changes.push({ lineId: line.id, kind: 'setQty', label: labelOf(line), before, after: line.qty });
    } else if (op.op === 'removeLine') {
      changes.push({ lineId: line.id, kind: 'removeLine', label: labelOf(line), before: line.qty, after: null });
      lines.splice(lines.indexOf(line), 1);
    } else if (op.op === 'setText') {
      const before = labelOf(line);
      line.text = String(op.text || '').slice(0, 120);
      line.size = op.size !== undefined ? op.size : extractSize(line.text).size;
      line.productId = null;
      line.freeText = null;
      line.reviewed = true;
      changes.push({ lineId: line.id, kind: 'setText', label: line.text, before, after: line.text });
    }
  }
  return { lines, changes };
}
