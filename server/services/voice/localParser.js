// Local (₹0 chat) parser for simple voice commands. Returns null on ANY
// uncertainty — the agent handles those.
import { hindiToLatin, numberWord } from '../../../public/js/scanParse/hindi.js';

const FILLERS = new Set(['bhai', 'ji', 'please', 'zara', 'wala', 'wali', 'ko', 'ka', 'ki', 'ke', 'piece', 'pieces', 'pcs', 'nag', 'hai', 'hain', 'kar', 'karo', 'do', 'bhaiya']);
const ORDINALS = { pehli: 1, pehla: 1, pahalii: 1, first: 1, dusri: 2, dusra: 2, second: 2, teesri: 3, teesra: 3, third: 3, chauthi: 4, chautha: 4, fourth: 4, paanchvi: 5, fifth: 5, aakhri: -1, antim: -1, last: -1 };
const PRONOUNS = new Set(['ye', 'is', 'us', 'that', 'it', 'uska', 'iska', 'isse', 'use', 'isko', 'usme', 'isme', 'isey', 'usey', 'inhe', 'unhe', 'usi', 'isi', 'ismein', 'usmein']);

function tokensOf(transcript) {
  let t = String(transcript || '');
  t = t.replace(/कर\s+दो/g, ' kar do ').replace(/करो/g, ' karo ')
    .replace(/हटा\s+दो/g, ' hata do ').replace(/हटाओ/g, ' hatao ')
    .replace(/बढ़ा\s+दो/g, ' badha do ').replace(/बढ़ाओ/g, ' badhao ')
    .replace(/घटा\s+दो/g, ' ghata do ')
    .replace(/वापस\s+करो/g, ' wapas karo ');
  const s = hindiToLatin(t).toLowerCase().replace(/[.,!?;:()"']/g, ' ');
  return s.split(/\s+/).filter(Boolean);
}
const isNum = (t) => { const v = numberWord(t); return typeof v === 'number'; };
const numVal = (t) => numberWord(t);

function lineTextTokens(l) {
  const src = `${l.freeText || ''} ${l.text || ''} ${l.size || ''} ${l.productName || ''}`.toLowerCase();
  return new Set(src.split(/[^a-z0-9]+/).filter(Boolean));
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

export function parseLocal({ transcript, lines = [], focusLineId = null, stage } = {}) {
  const raw = tokensOf(transcript);
  if (!raw.length) return null;
  // Work on filler-stripped copy but keep 'kar do' phrase detection via raw-normalised set patterns below.
  let tokens = raw.filter((t) => !FILLERS.has(t));
  const joined = tokens.join(' ');

  // Undo (exact)
  if (['undo', 'wapas karo', 'purana wapas lao', 'wapas', 'purana wapas'].includes(joined) || joined === 'undo karo') {
    return { ops: [{ op: 'undo' }], reply: 'Wapas le liya gaya' };
  }
  if (tokens.includes('undo')) {
    if (tokens.length <= 2) return { ops: [{ op: 'undo' }], reply: 'Wapas le liya gaya' };
    return null;
  }

  // Detect simple imperative phrases on filler-stripped tokens.
  const REMOVE_PHRASES = ['hata', 'hatao', 'nikal', 'remove', 'delete', 'nahi chahiye', 'mat chahiye'];
  const INC_PHRASES = ['badha', 'badhao', 'increase'];
  const DEC_PHRASES = ['kam', 'ghata', 'decrease', 'reduce'];
  // Note: fillers removed 'karo/do' so 'hata do' -> 'hata', 'kam karo' -> 'kam'.

  let kind = null;
  let phrase = null;
  const countHit = (phrases) => phrases.filter((p) => findPhrase(tokens, [p])).length;
  const hitsRemove = countHit(REMOVE_PHRASES);
  const hitsInc = countHit(INC_PHRASES);
  const hitsDec = countHit(DEC_PHRASES);
  const hasMakeIt = findPhrase(tokens, ['make it']);
  const hasKarDo = findPhrase(raw.filter((t) => !FILLERS.has(t) || t === 'kar'), ['kar']) && raw.includes('kar');
  // Set detection on raw tokens: "N kar do" / "make it N" / "X se N kar do"
  const setLike = (() => {
    const r = raw.filter((t) => !FILLERS.has(t) || t === 'kar');
    if (findPhrase(r, ['make it'])) return true;
    // pattern: number ... kar (do)
    return r.some((t, i) => isNum(t) && findPhrase(r.slice(i), ['kar']));
  })();

  const addHit = (tokens.includes('add') && tokens.some(isNum) && tokens.some((t) => PRONOUNS.has(t))) ? 1 : 0;
  const totalHits = hitsRemove + hitsInc + hitsDec + (setLike ? 1 : 0) + addHit;
  if (totalHits !== 1) return null;
  if (hitsRemove > 1 || hitsInc > 1 || hitsDec > 1) return null;

  // Use filler-stripped tokens for removal/inc/dec; raw-ish (keep kar) for set.
  if (hitsRemove) { kind = 'remove'; phrase = REMOVE_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (hitsInc) { kind = 'increase'; phrase = INC_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (hitsDec) { kind = 'decrease'; phrase = DEC_PHRASES.find((p) => findPhrase(tokens, [p])); }
  else if (addHit) { kind = 'increase'; phrase = null; }
  else kind = 'set';

  // Build working token list
  let work;
  if (kind === 'set') {
    work = raw.filter((t) => !FILLERS.has(t) || t === 'kar');
    // filler kept 'kar' only; drop it for analysis but remember
    const makeIdx = findPhrase(work, ['make', 'it']);
    // remove 'make it' or 'kar do' remnants: drop 'make','it','kar'
    work = work.filter((t) => !['make', 'it', 'kar'].includes(t));
  } else {
    work = [...tokens];
    // remove the matched phrase tokens (first occurrence)
    const f = phrase ? findPhrase(work, [phrase]) : null;
    if (f) work.splice(f.index, f.len);
    // 'aur badhao' -> 'aur' remains; drop leading aur for increase
    work = work.filter((t) => t !== 'aur');
  }

  // Extract numbers
  const numbers = work.filter(isNum).map(numVal);
  // 'N more' increase: 'more' token consumed
  let consumedMore = false;
  if (kind === 'increase' && work.includes('more')) { work = work.filter((t) => t !== 'more'); consumedMore = true; }
  // 'add N of that item' increase
  let addFocus = false;
  if (kind === 'increase' && tokens.includes('add')) {
    // work currently has 'add' maybe; treat as focus increase
    addFocus = true;
    work = work.filter((t) => t !== 'add' && t !== 'of');
  }

  // Line resolution
  let line = null;
  let remaining = [...work];
  const ordinalTok = remaining.find((t) => t in ORDINALS);
  if (ordinalTok) {
    const idx = ORDINALS[ordinalTok];
    remaining = remaining.filter((t) => t !== ordinalTok);
    const target = idx === -1 ? lines[lines.length - 1] : lines[idx - 1];
    if (!target) return null;
    line = target;
  } else if (remaining.some((t) => PRONOUNS.has(t)) || addFocus) {
    remaining = remaining.filter((t) => !PRONOUNS.has(t) && t !== 'item' && t !== 'line');
    if (!focusLineId) return null;
    line = lines.find((l) => l.id === focusLineId) || null;
    if (!line) return null;
  } else {
    // word match: remaining non-number tokens must uniquely match one line
    const words = remaining.filter((t) => !isNum(t) && t !== 'se' && t !== 'line' && t !== 'wali');
    if (!words.length) {
      // No line words: only ok if focus exists (bare "badha do")
      if (focusLineId) line = lines.find((l) => l.id === focusLineId) || null;
      if (!line) return null;
    } else {
      const matches = lines.filter((l) => {
        const lt = lineTextTokens(l);
        return words.every((w) => lt.has(w));
      });
      let candidates = matches;
      if (!candidates.length) candidates = lines.filter((l) => { const lt = lineTextTokens(l); return words.some((w) => lt.has(w)); });
      if (candidates.length !== 1) return null;
      line = candidates[0];
      const lt = lineTextTokens(line);
      const consumed = words.filter((w) => lt.has(w));
      remaining = remaining.filter((t) => !(words.includes(t) && consumed.includes(t)));
    }
  }
  if (!line) return null;

  // Leftover check: remaining may only contain numbers and 'se' (set X se N)
  const leftover = remaining.filter((t) => !isNum(t) && t !== 'se' && t !== 'line');
  if (leftover.length) return null;

  const curQty = line.qty == null ? null : Number(line.qty);
  const label = line.freeText || line.text || 'item';

  if (kind === 'remove') {
    if (numbers.length) return null; // extra number uncertain
    return { ops: [{ op: 'removeLine', lineId: line.id }], reply: `Hata diya: ${label}` };
  }
  if (kind === 'increase') {
    if (curQty == null || !Number.isFinite(curQty)) return null;
    if (numbers.length > 1) return null;
    const by = numbers.length ? numbers[0] : 1;
    const qty = Math.min(999, Math.max(0, curQty + by));
    return { ops: [{ op: 'setQty', lineId: line.id, qty }], reply: `Ho gaya: ${label} ${qty} kar diya` };
  }
  if (kind === 'decrease') {
    if (curQty == null || !Number.isFinite(curQty)) return null;
    if (numbers.length > 1) return null;
    const by = numbers.length ? numbers[0] : 1;
    const qty = Math.min(999, Math.max(0, curQty - by));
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
