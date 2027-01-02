// Catalog match scoring for the Models step: word/stem/synonym points with
// heavy penalties for conflicting size (amps, module/way count).
import { cleanText } from './normalize.js';
import { hindiToLatin } from './hindi.js';

export function normKey(text, size) {
  return `${cleanText(size || '')} ${cleanText(text).toLowerCase()}`.trim();
}

// ---------- catalog match scoring (Choose-model suggestions) ----------
//
// The old search required EVERY word of the handwritten line to appear in a
// product name, so "12 Module Light" / "LED Unit" / "Fan Kit" matched nothing
// and "6 Amp Switch" ranked a 16A switch first. Scoring instead: word and
// stem matches add points, synonyms help a little, and a *conflicting* size
// (different amps, different module/way count) is heavily penalized.
// Entries are { name, hay } with hay already lower-case normalized text
// (the browser's search index provides both).

const MATCH_SYNONYMS = {
  light: ['sheet', 'plate'], plate: ['sheet'], sheet: ['plate'],
  unit: ['bulb', 'lamp'], kit: ['set'], socket: ['skt', 'socket'],
  switch: ['sw'], box: ['db', 'distribution'], holder: ['batton'],
};
const matchToks = (s) => cleanText(s).toLowerCase().split(/[^a-z0-9½¼¾]+/).filter(Boolean);
const commonPrefix = (a, b) => {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
};
// "module" ~ "modular", "holder" ~ "holders": long common prefix counts as a stem hit.
const stemHit = (t, set) => [...set].some(w => commonPrefix(t, w) >= Math.min(5, Math.min(t.length, w.length)) && Math.abs(t.length - w.length) <= 3);

function ampsIn(tokens) {
  const out = new Set();
  tokens.forEach((t, i) => {
    if (/^[0-9]+$/.test(t) && ['amp', 'amps', 'a', 'am'].includes(tokens[i + 1] || '')) out.add(t);
    const m = t.match(/^([0-9]+)(a|am|amp|amps)$/);
    if (m) out.add(m[1]);
  });
  return out;
}
function countBefore(tokens, words) {
  for (let i = 0; i + 1 < tokens.length; i++) {
    if (/^[0-9]+$/.test(tokens[i]) && words.includes(tokens[i + 1])) return tokens[i];
  }
  return null;
}

/** Score one catalog entry for a scanned line. Higher is better; <=0 = no match. */
export function scoreForLine(line, entry) {
  const qText = hindiToLatin(`${line.text || ''} ${line.size || ''}`).trim();
  const qToks = [...new Set(matchToks(qText))];
  if (!qToks.length) return 0;
  const nameToks = new Set(matchToks(entry.name || ''));
  const hayArr = matchToks(entry.hay || entry.name || '');
  const hayToks = new Set(hayArr);
  const hayStr = ` ${hayArr.join(' ')} `;
  let score = 0;
  for (const t of qToks) {
    if (nameToks.has(t)) score += 4;
    else if (hayToks.has(t)) score += 3;
    else if (stemHit(t, nameToks)) score += 3;
    else if (stemHit(t, hayToks)) score += 2;
    else if ((MATCH_SYNONYMS[t] || []).some(s => nameToks.has(s) || hayToks.has(s))) score += 2;
    else if (hayStr.replace(/ /g, '').includes(t)) score += 1;
  }
  // Conflicting amps: "6 Amp Switch" must not rank a 16A switch on top.
  const qAmps = ampsIn(matchToks(qText));
  const hAmps = ampsIn(hayArr);
  if (qAmps.size && hAmps.size && ![...qAmps].some(a => hAmps.has(a))) score -= 100;
  // Wrong module / way count: "12 module" must not rank the 8-module sheet first.
  for (const words of [['module', 'modular'], ['way']]) {
    const qCount = countBefore(matchToks(qText), words);
    const hCount = countBefore(hayArr, words);
    if (qCount && hCount && qCount !== hCount) score -= 60;
    else if (qCount && qCount === hCount) score += 6;
  }
  return score;
}

/** Best-matching catalog entries for a line, best first (score > 0 only). */
export function rankMatches(line, entries, limit = 7) {
  return entries
    .map(e => ({ e, score: scoreForLine(line, e) }))
    .filter(x => x.score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
    .map(x => x.e);
}

/** Score predicted lines against hand-checked ground truth (for the spike). */
export function scoreLines(predicted, expected) {
  const toks = (s) => new Set(cleanText(s).toLowerCase().split(/[^a-z0-9½¼¾]+/).filter(Boolean));
  let qtyMatch = 0, nameMatch = 0, matched = 0;
  const details = expected.map((e) => {
    const p = predicted.find((x) => {
      const a = toks(x.text), b = toks(e.text);
      return [...b].some((t) => a.has(t)) || cleanText(x.size) === cleanText(e.size);
    });
    const nameOk = !!p && [...toks(e.text)].filter((t) => toks(p.text).has(t)).length >= Math.max(1, Math.ceil(toks(e.text).size / 2));
    const qtyOk = !!p && Number(p.qty) === Number(e.qty);
    if (p) { matched++; if (nameOk) nameMatch++; if (qtyOk) qtyMatch++; }
    return { expected: e, predicted: p ? { text: p.text, size: p.size, qty: p.qty } : null, nameOk, qtyOk };
  });
  return {
    expected: expected.length, predicted: predicted.length,
    matched, nameMatch, qtyMatch,
    pct: expected.length ? Math.round(((nameMatch + qtyMatch) / (2 * expected.length)) * 100) : 0,
    details,
  };
}
