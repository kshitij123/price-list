// Quantity parsing: plain quantities, "4+1=5" corrections, and expanding
// "(3 Red+ 3 Black)" breakdowns into one line per segment.
import { cleanText, DIGIT } from './normalize.js';

/**
 * Colour/size breakdown segments in a quantity string or item text:
 * "6 Bundle (3 Red+ 3 Black)" -> [{qty:3,label:'Red'},{qty:3,label:'Black'}],
 * "3 Red + 3 Black" -> same. Returns [] when there is no '+' breakdown
 * with a word label after each number.
 */
export function breakdownSegments(s) {
  const str = cleanText(s);
  const paren = str.match(/\(([^)]*[+＋][^)]*)\)/);
  const body = paren ? paren[1] : (str.includes('+') || str.includes('＋') ? str : '');
  if (!body) return [];
  const segs = [];
  for (const m of body.matchAll(/([0-9]+(?:\.[0-9]+)?)\s*([A-Za-z][A-Za-z\s]*?)(?=\s*[+＋,)]|$)/g)) {
    const label = cleanText(m[2]).replace(/\s+/g, ' ');
    if (label) segs.push({ qty: parseFloat(m[1]), label });
  }
  return segs.length >= 2 ? segs : [];
}

/** "4+1=5" -> 5 (corrected), "160" -> 160, "2½" -> 2.5, "" -> null.
 *  "6 Bundle (3 Red+ 3 Black)" -> 6 (the leading total, never 633);
 *  "3 Red + 3 Black" (no total written) -> 6 (the segment sum). */
export function parseQty(raw) {
  if (raw == null || raw === '') return { qty: null, corrected: false };
  if (typeof raw === 'number') return { qty: Number.isFinite(raw) ? raw : null, corrected: false };
  const s = String(raw).replace(/[½]/g, '.5').replace(/[¼]/g, '.25').replace(/[¾]/g, '.75');
  const eq = s.match(/=\s*([0-9]+(?:\.[0-9]+)?)\s*$/);
  if (/[+＋]/.test(s) && eq) return { qty: parseFloat(eq[1]), corrected: true };
  const segs = breakdownSegments(s);
  if (segs.length) {
    const beforeParen = s.split('(')[0].match(/[0-9]+(?:\.[0-9]+)?/);
    // With a parenthetical breakdown the number written before '(' is the
    // total. Without parentheses ("3 Red + 3 Black") there is no total, so
    // the answer is the sum of the segments — never the first segment.
    if (s.includes('(') && beforeParen) return { qty: parseFloat(beforeParen[0]), corrected: false };
    return { qty: segs.reduce((a, x) => a + x.qty, 0), corrected: true };
  }
  if (/[+＋]/.test(s)) { // bare correction without '=': "4+1" -> 5
    const nums = s.match(/[0-9]+(?:\.[0-9]+)?/g);
    if (nums && nums.length >= 2) return { qty: nums.reduce((a, n) => a + parseFloat(n), 0), corrected: true };
  }
  const m = s.match(/[0-9]+(?:\.[0-9]+)?/);
  if (!m) return { qty: null, corrected: false };
  return { qty: parseFloat(m[0]), corrected: false };
}

/**
 * Expand "total (segment+segment)" quantities into one line per segment:
 * Wire 2.5 MM x6 "(3 Red+3 Black)" -> Wire 2.5 MM Red x3, ... Black x3.
 * The breakdown may ride in qtyRaw (Parse path), in the description text
 * (Extract path), or only as a concatenated model quantity (633) next to a
 * breakdown in the text — in that last case the segment sum wins over the
 * bogus 633. When the segments do not add up to the written total, keep a
 * single line at the written total and flag it for the checker instead of
 * guessing.
 */
export function expandBreakdownLines(lines) {
  const out = [];
  for (const l of lines) {
    const qtyStr = typeof l.qtyRaw === 'string' ? l.qtyRaw : '';
    const segs = breakdownSegments(qtyStr).length ? breakdownSegments(qtyStr) : breakdownSegments(l.text);
    if (!segs.length) { out.push(l); continue; }
    const sum = segs.reduce((a, x) => a + x.qty, 0);
    const leading = qtyStr.includes('(') ? qtyStr.split('(')[0].match(/[0-9]+(?:\.[0-9]+)?/) : null;
    const total = leading ? parseFloat(leading[0]) : sum;
    if (total !== sum) {
      out.push({
        ...l,
        qty: total,
        warnings: [...(l.warnings || []), `quantity breakdown (${segs.map(x => `${x.qty} ${x.label}`).join(' + ')}) does not add up to ${total} — please check`],
      });
      continue;
    }
    const baseText = cleanText(l.text).replace(/\s*\([^)]*[+＋][^)]*\)\s*$/, '').trim();
    for (const seg of segs) {
      const text = baseText.toLowerCase().includes(seg.label.toLowerCase()) ? baseText : cleanText(`${baseText} ${seg.label}`);
      out.push({
        ...l,
        text,
        qty: seg.qty,
        qtyRaw: String(seg.qty),
        warnings: [...(l.warnings || []), `split from "${qtyStr || l.text}" breakdown — please check`],
      });
    }
  }
  return out;
}
