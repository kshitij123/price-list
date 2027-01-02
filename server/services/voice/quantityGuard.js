// Quantity guard: an agent-proposed quantity must be a number the
// shopkeeper actually said (outside item names and sizes). If not, apply
// NOTHING and ask with one option per spoken quantity ("2 Module Light:
// 5 -> 4") plus "Nahi". This is the seatbelt for the screenshot bug where
// the AI set 3 after hearing "4 piece".
import { tokensOf, matchLineName, lineNameTokens } from './localParser.js';
import { numberWord } from '../../../public/js/scanParse/hindi.js';

const SIZE_UNITS = new Set(['module', 'modular', 'amp', 'a', 'way', 'mm', 'inch', 'meter', 'metre', 'm']);
const isNum = (t) => typeof numberWord(t) === 'number';
const mapGet = (m, k) => (m instanceof Map ? m.get(k) : m?.[k]);

/** Numbers spoken as quantities: verb pairs, matched item names and sizes removed. */
export function spokenQuantities(transcript, lines = []) {
  let toks = tokensOf(transcript);
  // Drop verb pairs so "kar do" does not contribute a spoken 2.
  const dropPair = (a, b) => {
    const i = toks.findIndex((t, j) => t === a && toks[j + 1] === b);
    if (i >= 0) toks.splice(i, 2);
  };
  dropPair('kar', 'do'); dropPair('hata', 'do'); dropPair('badha', 'do'); dropPair('ghata', 'do');
  dropPair('badal', 'do'); dropPair('badlo', 'do'); dropPair('lagao', 'do'); dropPair('karo', 'do'); dropPair('de', 'do');
  // Remove every line-name match (full or longest slice), repeatedly.
  for (let guard = 0; guard < lines.length + 2; guard++) {
    const m = matchLineName(toks, lines);
    if (!m) break;
    toks = [...toks.slice(0, m.start), ...toks.slice(m.start + m.length)];
  }
  // Numbers that are part of any line name (size numbers like "12 module").
  // Remove number+size-unit pairs.
  for (let i = 0; i < toks.length - 1; i++) {
    if (isNum(toks[i]) && SIZE_UNITS.has(toks[i + 1])) { toks.splice(i, 2); i -= 2; }
  }
  const words = new Set(toks);
  return {
    numbers: toks.filter(isNum).map((t) => numberWord(t)),
    words,
    half: ['aadha', 'aadhi', 'half'].some((w) => words.has(w)),
    double: ['double', 'dugna', 'duguna', 'doguna'].some((w) => words.has(w)),
    dozen: ['dozen', 'darjan', 'darzen'].some((w) => words.has(w)),
  };
}

function describeChange(c, line, lines) {
  const name = line?.freeText || line?.text || 'item';
  const cur = line?.qty == null ? '?' : Number(line.qty);
  const isBy = c.type === 'change_qty' || c.op === 'changeQty';
  const val = isBy ? Number(c.by) : Number(c.qty);
  const after = isBy ? (Number.isFinite(cur) && Number.isFinite(val) ? cur + val : '?') : val;
  return `${name}: ${cur} → ${after}`;
}

export function checkQuantities({ transcript = '', changes = [], lines = [], maps } = {}) {
  const relevant = (changes || []).filter((c) => c && ['set_qty', 'change_qty', 'set_available', 'setQty', 'setAvailable'].includes(c.type || c.op));
  if (!relevant.length) return { ok: true };
  const spoken = spokenQuantities(transcript, lines);
  const lineOf = (c) => {
    const ref = c.line ?? c.lineId;
    const mapped = mapGet(maps?.lineMap, String(ref));
    const id = mapped && lines.some((l) => l.id === mapped) ? mapped : ref;
    return lines.find((l) => l.id === id) || null;
  };

  for (const c of relevant) {
    const line = lineOf(c);
    const isBy = c.type === 'change_qty';
    const target = isBy ? Math.abs(Number(c.by)) : Number(c.qty);
    if (!Number.isFinite(target)) continue;
    if (spoken.numbers.includes(target)) continue;
    // Allowed without a spoken number:
    if (isBy && target === 1) continue;
    const cur = line?.qty == null ? null : Number(line.qty);
    if (spoken.half && cur != null && (isBy ? cur / 2 : target) === cur / 2) continue;
    if (spoken.double && cur != null && target === (isBy ? cur : cur * 2)) continue;
    if (spoken.dozen && target === 12) continue;

    // Mismatch -> ask, apply nothing.
    const question = 'Kitna karoon? Spoken number: ' + (spoken.numbers.length ? spoken.numbers.join(', ') : 'koi number pakka nahi');
    const options = [];
    const mkOption = (label, change) => ({
      label,
      changes: changes.map((x) => (x === c ? change : x)),
    });
    if (spoken.numbers.length) {
      for (const n of spoken.numbers) {
        const repl = isBy ? { ...c, by: Math.sign(Number(c.by) || 1) * n } : { ...c, qty: n };
        const shown = { ...repl, type: repl.type || (isBy ? 'change_qty' : 'set_qty') };
        options.push(mkOption(describeChange(shown, line, lines), repl));
      }
    } else {
      options.push(mkOption(describeChange(c, line, lines), c));
    }
    options.push({ label: 'Nahi', changes: [] });
    return { ok: false, status: 'ask', question, options };
  }
  return { ok: true };
}
