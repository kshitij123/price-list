// Local (₹0 chat) parser for simple voice commands. Returns null on ANY
// uncertainty — the agent handles those.
// Numbered names ("2 module light") are matched as a whole phrase BEFORE
// numbers are read as quantities, so the "2" in the name can never be
// mistaken for the quantity (the screenshot bug: "…ko 4 piece kar do" -> 3).
import { hindiToLatin, numberWord } from '../../../public/js/scanParse/hindi.js';

const FILLERS = new Set([
  'bhai', 'ji', 'please', 'zara', 'wala', 'wali', 'ko', 'ka', 'ki', 'ke', 'piece', 'pieces', 'pcs', 'nag',
  'hai', 'hain', 'bhaiya', 'mein', 'me', 'mai', 'pey', 'pe',
  'को', 'का', 'की', 'के', 'पीस', 'नग', 'वाला', 'वाली', 'भाई', 'जी',
]);
const ORDINALS = { pehli: 1, pehla: 1, pahalii: 1, first: 1, dusri: 2, dusra: 2, second: 2, teesri: 3, teesra: 3, third: 3, chauthi: 4, chautha: 4, fourth: 4, paanchvi: 5, fifth: 5, aakhri: -1, antim: -1, last: -1 };
const PRONOUNS = new Set(['ye', 'is', 'us', 'that', 'it', 'uska', 'iska', 'isse', 'use', 'isko', 'usme', 'isme', 'isey', 'usey', 'inhe', 'unhe', 'usi', 'isi', 'ismein', 'usmein']);
const SIZE_UNITS = new Set(['module', 'modular', 'amp', 'a', 'way', 'mm', 'inch', 'meter', 'metre', 'm']);

export function tokensOf(transcript) {
  let t = String(transcript || '');
  // Verb pairs first, so the "do/दो" inside "kar do" is never read as 2.
  t = t.replace(/कर\s+दो/g, ' kar do ').replace(/हटा\s+दो/g, ' hata do ')
    .replace(/बढ़ा\s+दो/g, ' badha do ').replace(/घटा\s+दो/g, ' ghata do ')
    .replace(/वापस\s+करो/g, ' wapas karo ');
  t = t.replace(/हटाओ/g, ' hatao ').replace(/बढ़ाओ/g, ' badhao ').replace(/करो/g, ' karo ')
    .replace(/कम/g, ' kam ').replace(/बढ़ा/g, ' badha ').replace(/बढ़ाओ/g, ' badhao ')
    .replace(/घटा/g, ' ghata ').replace(/हटा/g, ' hata ');
  const s = hindiToLatin(t).toLowerCase().replace(/[.,!?;:()"']|।|॥|\|/g, ' ');
  return s.split(/\s+/).filter(Boolean);
}
const isNum = (t) => typeof numberWord(t) === 'number';
export const numVal = (t) => numberWord(t);

// Token sequence for a line's name with number words folded to digits.
export function lineNameTokens(l) {
  const base = `${l.freeText || ''} ${l.text || ''}`.trim();
  const size = l.size && !base.toLowerCase().includes(String(l.size).toLowerCase()) ? ` ${l.size}` : '';
  const prod = l.productName || '';
  const toks = hindiToLatin(`${base}${size} ${prod}`).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean)
    .map((t) => (isNum(t) ? String(numVal(t)) : t));
  return toks;
}
function normTokens(tokens) {
  return tokens.map((t) => (isNum(t) ? String(numVal(t)) : t));
}

function findPhrase(tokens, phrases) {
  for (const ph of phrases) {
    const pt = ph.split(' ');
    for (let i = 0; i + pt.length <= tokens.length; i++) {
      if (pt.every((w, j) => tokens[i + j] === w)) return { phrase: ph, index: i, len: pt.length };
    }
  }
  return null;
}
const removePhrase = (tokens, phrases) => {
  const f = findPhrase(tokens, phrases);
  if (f) tokens.splice(f.index, f.len);
  return f;
};

/**
 * Longest whole-token match of any line's name inside `tokens`.
 * -> { line, start, length } | null. Two different lines tied for longest
 * -> null (ambiguous). Whole tokens only: "2 module light" never matches
 * inside "12 module light" because "12" !== "2".
 */
export function matchLineName(tokens, lines = []) {
  const norm = normTokens(tokens);
  const perLine = [];
  for (const line of lines) {
    const seq = lineNameTokens(line);
    if (!seq.length) continue;
    // Longest contiguous slice of this line's name present in the transcript.
    for (let len = seq.length; len >= 1; len--) {
      let found = null;
      for (let s = 0; s + len <= seq.length && !found; s++) {
        // A slice must contain a word: a bare number match is a quantity/size.
        if (!seq.slice(s, s + len).some((w) => !/^[0-9.]+$/.test(w))) continue;
        for (let i = 0; i + len <= norm.length; i++) {
          if (seq.slice(s, s + len).every((w, j) => norm[i + j] === w)) { found = { line, start: i, length: len }; break; }
        }
      }
      if (found) { perLine.push(found); break; }
    }
  }
  if (!perLine.length) return null;
  const maxLen = Math.max(...perLine.map((p) => p.length));
  const winners = perLine.filter((p) => p.length === maxLen);
  // Two different lines tied for the longest match -> ambiguous.
  if (new Set(winners.map((w) => w.line.id)).size > 1) return null;
  return winners[0];
}

export function parseLocal({ transcript, lines = [], focusLineId = null, stage } = {}) {
  const raw = tokensOf(transcript);
  if (!raw.length) return null;

  // Undo (exact)
  const joinedRaw = raw.join(' ');
  if (['undo', 'wapas karo', 'purana wapas lao', 'wapas', 'purana wapas'].includes(joinedRaw) || joinedRaw === 'undo karo') {
    return { ops: [{ op: 'undo' }], reply: 'Wapas le liya gaya' };
  }

  const tokens = raw.filter((t) => !FILLERS.has(t));
  if (tokens.join(' ') === 'undo' || (tokens.includes('undo') && tokens.length <= 2)) {
    return { ops: [{ op: 'undo' }], reply: 'Wapas le liya gaya' };
  }
  if (tokens.includes('undo')) return null;

  const REMOVE_PHRASES = ['hata', 'hatao', 'nikal', 'remove', 'delete', 'nahi chahiye', 'mat chahiye'];
  const INC_PHRASES = ['badha', 'badhao', 'increase'];
  const DEC_PHRASES = ['kam', 'ghata', 'decrease', 'reduce'];
  const hitsRemove = REMOVE_PHRASES.filter((p) => findPhrase(tokens, [p])).length;
  const hitsInc = INC_PHRASES.filter((p) => findPhrase(tokens, [p])).length;
  const hitsDec = DEC_PHRASES.filter((p) => findPhrase(tokens, [p])).length;
  const hasMakeIt = !!findPhrase(tokens, ['make it']);
  // "N kar do" is a set command only when no inc/dec/remove verb is present:
  // "kam kar do" / "badha kar do" are one command, not two.
  const setLike = !hitsRemove && !hitsInc && !hitsDec && (hasMakeIt
    || tokens.some((t, i) => isNum(t) && findPhrase(tokens.slice(i), ['kar', 'karo'])));
  const addHit = (tokens.includes('add') && tokens.some(isNum) && tokens.some((t) => PRONOUNS.has(t))) ? 1 : 0;
  const totalHits = hitsRemove + hitsInc + hitsDec + (setLike ? 1 : 0) + addHit;
  if (totalHits !== 1) return null;

  let kind; let phrase = null;
  if (hitsRemove) { kind = 'remove'; phrase = REMOVE_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (hitsInc) { kind = 'increase'; phrase = INC_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (hitsDec) { kind = 'decrease'; phrase = DEC_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (addHit) { kind = 'increase'; }
  else kind = 'set';

  // Remove verb phrases (incl. trailing kar do) before reading numbers.
  let work = [...tokens];
  // Verb pairs first so a leftover "do" is never read as the number 2.
  removePhrase(work, ['kar do', 'hata do', 'badha do', 'ghata do']);
  if (kind === 'remove') removePhrase(work, REMOVE_PHRASES);
  else if (kind === 'increase' && phrase) removePhrase(work, INC_PHRASES);
  else if (kind === 'decrease' && phrase) removePhrase(work, DEC_PHRASES);
  removePhrase(work, ['kar', 'karo', 'make it']);
  if (kind === 'increase') work = work.filter((t) => t !== 'aur');
  if (addHit) work = work.filter((t) => t !== 'add' && t !== 'of');

  // ---- line resolution ----
  let line = null;
  let remaining = [...work];
  const ordinalTok = remaining.find((t) => t in ORDINALS);
  if (ordinalTok) {
    const idx = ORDINALS[ordinalTok];
    remaining = remaining.filter((t) => t !== ordinalTok && t !== 'line');
    const target = idx === -1 ? lines[lines.length - 1] : lines[idx - 1];
    if (!target) return null;
    line = target;
  } else {
    const m = matchLineName(remaining, lines);
    if (m) {
      line = m.line;
      remaining = [...remaining.slice(0, m.start), '@line', ...remaining.slice(m.start + m.length)];
    } else if (remaining.some((t) => PRONOUNS.has(t)) || addHit || hasMakeIt) {
      remaining = remaining.filter((t) => !PRONOUNS.has(t) && t !== 'item' && t !== 'line');
      if (!focusLineId) return null;
      line = lines.find((l) => l.id === focusLineId) || null;
      if (!line) return null;
    } else {
      // Fallback: non-number words must uniquely match one line.
      const words = remaining.filter((t) => !isNum(t) && t !== 'se' && t !== 'line');
      if (!words.length) {
        if (focusLineId) line = lines.find((l) => l.id === focusLineId) || null;
        if (!line) return null;
      } else {
        const seqOf = (l) => lineNameTokens(l);
        let candidates = lines.filter((l) => words.every((w) => seqOf(l).includes(normTokens([w])[0])));
        if (!candidates.length) candidates = lines.filter((l) => words.some((w) => seqOf(l).includes(normTokens([w])[0])));
        if (candidates.length !== 1) return null;
        line = candidates[0];
        const lt = new Set(seqOf(line));
        remaining = remaining.filter((t) => !(words.includes(t) && lt.has(normTokens([t])[0])));
      }
    }
  }
  if (!line) return null;

  // ---- sizes: a number followed by a size unit is never a quantity ----
  const lineSeq = lineNameTokens(line);
  for (let i = 0; i < remaining.length - 1; i++) {
    if (isNum(remaining[i]) && SIZE_UNITS.has(remaining[i + 1])) {
      const sizeNum = String(numVal(remaining[i]));
      // If the line carries a different number for the same unit, ambiguous.
      for (let j = 0; j < lineSeq.length - 1; j++) {
        if (lineSeq[j + 1] === remaining[i + 1] && lineSeq[j] !== sizeNum) return null;
      }
      remaining.splice(i, 2);
      i -= 2;
    }
  }

  const leftover = remaining.filter((t) => !isNum(t) && t !== 'se' && t !== 'line' && t !== '@line' && t !== 'aur');
  if (leftover.length) return null;

  const numbers = remaining.filter(isNum).map(numVal);
  const curQty = line.qty == null ? null : Number(line.qty);
  const label = line.freeText || line.text || 'item';

  if (kind === 'remove') {
    if (numbers.length) return null;
    return { ops: [{ op: 'removeLine', lineId: line.id }], reply: `Hata diya: ${label}` };
  }
  if (kind === 'increase' || kind === 'decrease') {
    if (curQty == null || !Number.isFinite(curQty)) return null;
    if (numbers.length > 1) return null;
    const by = numbers.length ? numbers[0] : 1;
    const qty = Math.min(999, Math.max(0, kind === 'increase' ? curQty + by : curQty - by));
    return { ops: [{ op: 'setQty', lineId: line.id, qty }], reply: `Ho gaya: ${label} ${qty} kar diya` };
  }
  // set
  if (numbers.length === 1) {
    return { ops: [{ op: 'setQty', lineId: line.id, qty: Math.min(999, Math.max(0, numbers[0])) }], reply: `Ho gaya: ${label} ${numbers[0]} kar diya` };
  }
  if (numbers.length === 2 && remaining.includes('se')) {
    const [x, n] = numbers;
    if (curQty == null || x !== curQty) return null;
    return { ops: [{ op: 'setQty', lineId: line.id, qty: Math.min(999, Math.max(0, n)) }], reply: `Ho gaya: ${label} ${n} kar diya` };
  }
  return null;
}
