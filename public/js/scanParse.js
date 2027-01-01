// Pure helpers for turning Sarvam read-outs of handwritten parchis into
// clean lines. Shared by the server (scanService), the browser wizard
// (views/scan.js) and the tests — no DOM, no storage, no network here.

const DIGIT = /[0-9]/;

export function cleanText(s) {
  return String(s ?? '').replace(/[“”″]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
}

/** "4+1=5" -> 5 (corrected), "160" -> 160, "2½" -> 2.5, "" -> null. */
export function parseQty(raw) {
  if (raw == null || raw === '') return { qty: null, corrected: false };
  if (typeof raw === 'number') return { qty: Number.isFinite(raw) ? raw : null, corrected: false };
  const s = String(raw).replace(/[½]/g, '.5').replace(/[¼]/g, '.25').replace(/[¾]/g, '.75');
  const eq = s.match(/=\s*([0-9]+(?:\.[0-9]+)?)\s*$/);
  if (/[+＋]/.test(s) && eq) return { qty: parseFloat(eq[1]), corrected: true };
  const m = s.match(/[0-9]+(?:\.[0-9]+)?/);
  if (!m) return { qty: null, corrected: false };
  // A lone trailing crossed-out digit ("16" over "160") is ambiguous: the
  // caller flags low confidence instead of guessing.
  return { qty: parseFloat(m[0]), corrected: false };
}

/**
 * Pull a size out of a description: "12 module plate", "12-way MCB box",
 * "6A switch", "16 Amp socket", "10Amp MCB", `2½ inch`, `2"` plate.
 * Returns { size: "6A"|"12-way"|"2.5 inch"|null, rest: text without size }.
 */
export function extractSize(text) {
  let t = cleanText(text);
  const patterns = [
    [/([0-9]+(?:\.[0-9]+)?)\s*[- ]?way\b/i, (n) => `${trimNum(n)}-way`],
    [/([0-9]+(?:\.[0-9]+)?)\s*(?:module|modular)\b/i, (n) => `${trimNum(n)} module`],
    [/([0-9]+(?:\.[0-9]+)?)\s*(?:amp|amps|a)\b/i, (n) => `${trimNum(n)}A`],
    [/([0-9]+(?:\.[0-9]+)?)\s*(?:inch|in)\b/i, (n) => `${trimNum(n)} inch`],
    [/([0-9]+(?:\.[0-9]+)?)\s*["”″]/, (n) => `${trimNum(n)} inch`],
    [/([0-9]+\s*[½¼¾])\s*(?:inch)?/i, (n) => `${trimNum(n.replace(/\s/g, ''))} inch`],
  ];
  for (const [re, fmt] of patterns) {
    const m = t.match(re);
    if (m) {
      const rest = cleanText(t.replace(re, ' '));
      return { size: fmt(m[1]), rest: rest || t };
    }
  }
  return { size: null, rest: t };
}

function trimNum(n) {
  const s = String(n).trim();
  const frac = s.match(/^([0-9]+)([½¼¾])$/);
  if (frac) return `${frac[1]}.${{ '½': '5', '¼': '25', '¾': '75' }[frac[2]]}`;
  const f = parseFloat(s.replace(/\s/g, ''));
  return Number.isFinite(f) ? String(f % 1 === 0 ? f : f) : s;
}

const DITTO_RE = /^\s*(?:"|""|''|11|,,|ditto|same|__+\s*11|—+\s*11|-+\s*11)\s*$/i;
export const isDittoText = (t) => DITTO_RE.test(cleanText(t));

/**
 * Resolve ditto lines (" = same as above, different size/qty") against the
 * previous real line. Handles the shop's handwriting forms:
 *   "8 ___ 11"  -> leading number is the new size, rest is ditto
 *   '"' alone   -> inherit previous text wholesale
 * Returns new lines { text, size, qty, qtyRaw, confidence, warnings }.
 */
export function resolveDittos(lines) {
  const out = [];
  let prevBase = null; // { base, size }
  for (const raw of lines) {
    let text = cleanText(raw.text ?? raw.description ?? raw.name ?? '');
    const warnings = [...(raw.warnings || [])];
    // Leading size + ditto marks, e.g. `8 ___ 11`, `6 "`, `2½ "`
    const lead = text.match(/^([0-9]+(?:\s*[½¼¾])?\.?[0-9]*)\s*(?:[-_—]+\s*)?(?:"{1,2}|11|''|,)\s*$/);
    if (lead && prevBase) {
      const replaced = prevBase.full
        ? prevBase.full.replace(/^[0-9]+(?:\s*[½¼¾])?(?:\.[0-9]+)?/, lead[1])
        : `${lead[1]} ${prevBase.base}`;
      const sized = extractSize(replaced);
      out.push(mkLine({ ...raw, text: cleanText(replaced), size: sized.size, _base: sized.rest || prevBase.base }, warnings));
      continue;
    }
    if (isDittoText(text) && prevBase) {
      out.push(mkLine({ ...raw, text: prevBase.size ? `${prevBase.size} ${prevBase.base}` : prevBase.base, size: prevBase.size, _base: prevBase.base }, warnings));
      continue;
    }
    // Strip a trailing ditto token ("plate 11") but keep the real words.
    const stripped = text.replace(/\s+(?:"{1,2}|11)\s*$/, (m) => { warnings.push('ditto'); return ' '; });
    text = cleanText(stripped);
    const sized = extractSize(text);
    const size = raw.size ?? sized.size;
    const base = sized.size ? sized.rest : text;
    if (base && !isDittoText(base)) prevBase = { base, size, full: text };
    out.push(mkLine({ ...raw, text: text || base, size, _base: base }, warnings));
  }
  return out;
}

function mkLine(raw, warnings) {
  const parsed = parseQty(raw.qtyRaw ?? raw.qty ?? raw.quantity ?? null);
  const qty = raw.qty != null && Number.isFinite(Number(raw.qty)) ? Number(raw.qty) : parsed.qty;
  const w = [...warnings];
  if (parsed.corrected) w.push('corrected quantity (e.g. 4+1=5)');
  if (qty == null) w.push('quantity not read');
  return {
    text: cleanText(raw.text),
    size: raw.size ?? null,
    qty: qty == null ? null : (Number.isInteger(qty) ? qty : qty),
    qtyRaw: raw.qtyRaw ?? (qty == null ? '' : String(qty)),
    confidence: raw.confidence ?? (w.length ? 0.6 : 0.9),
    warnings: w,
    pageIndex: raw.pageIndex ?? 0,
  };
}

/** Normalise any list of raw Sarvam lines into wizard lines. */
export function normalizeLines(rawLines) {
  return resolveDittos(rawLines || []).map(({ _base, ...l }) => l);
}

/**
 * Parse Markdown (Sarvam Parse output) into raw lines. Works on table rows
 * (`| 1 | 12 module plate | 6 |`), on `Description = 6` handwriting
 * transcriptions, and on plain "item — 6" lines.
 */
export function parseMarkdownText(md, pageIndex = 0) {
  const lines = [];
  const seen = new Set();
  const rawArr = String(md || '').replace(/<[^>]+>/g, '\n').split(/\r?\n/);
  for (let ri = 0; ri < rawArr.length; ri++) {
    const rawLine = rawArr[ri];
    // Handwritten customer name sits above the printed "Name:" row — it is
    // the customer (see customerFromMarkdown), not a line item.
    if (!/[0-9]/.test(rawLine) && /Name\s*:/i.test(rawArr[ri + 1] || '')) continue;
    let s = rawLine.trim();
    if (!s || /^[-=:\s|]+$/.test(s)) continue;
    if (/^\|?[\s:-]+(\|[\s:-]+)+\|?$/.test(s)) continue; // md separator
    s = s.replace(/^\|/, '').replace(/\|$/, '');
    const cells = s.split('|').map((c) => cleanText(c));
    let text = '', qtyRaw = '';
    if (cells.length >= 3) {
      // [sr, description, rate/qty, ...] — last numeric cell is the qty column in these parchis
      text = cells[1] || cells[0];
      qtyRaw = cells[cells.length - 1] || cells[cells.length - 2] || '';
      if (/^(sr\.?|description|rate|amount|quantity|qty)$/i.test(text)) continue;
    } else if (cells.length === 2) {
      [text, qtyRaw] = cells;
    } else {
      const m = s.match(/^(.*?)\s*(?:=|—|-|×|x)\s*([0-9][0-9\s+½¼¾.=]*)$/i);
      if (m && DIGIT.test(m[1])) { text = m[1]; qtyRaw = m[2]; }
      else if (m) { text = m[1]; qtyRaw = m[2]; }
      else text = s;
    }
    text = cleanText(text).replace(/^[0-9]{1,3}[.)]\s*/, ''); // leading serial
    if (!text || /^(description|rate|amount|total|sr\.? no\.?)$/i.test(text)) continue;
    if (/estimate|quotation|authorised dealer|sahi chuno|superex|rr kabel/i.test(text) && !DIGIT.test(text)) continue;
    // Sarvam Parse boilerplate/metadata that rides along in the results payload.
    if (/^(https?:\/\/|[0-9a-f]{8}-[0-9a-f-]{27,}|completed|partially_completed|failed|digitise|paragraph|p\d+-b\d+|[\w-]+\.(jpg|jpeg|png|pdf)$|en-IN|hi-IN|indic|total\s*:?\s*\d*$)/i.test(text)) continue;
    if (/^TRULY GREEN|^WITH HEAT GUARD|^INDIA'S NO|^OF WIRES|^Name\s*:/i.test(text)) continue;
    const key = `${pageIndex}|${text.toLowerCase()}|${qtyRaw}`;
    if (seen.has(key)) continue; // Parse results repeat the page in several formats
    seen.add(key);
    lines.push({ text, qtyRaw, pageIndex });
  }
  return lines;
}

/** Map a Sarvam Extract result ({line_items:[...]}) to raw lines. */
export function linesFromExtract(result, annotations) {
  const items = result?.line_items || result?.items || result?.lines || [];
  return (Array.isArray(items) ? items : []).map((it, i) => {
    const conf = annotations?.[`line_items.${i}`]?.confidence
      ?? annotations?.line_items?.confidence ?? null;
    return {
      text: cleanText(it.description ?? it.name ?? it.item ?? ''),
      qtyRaw: it.quantity ?? it.qty ?? '',
      size: it.size ?? null,
      confidence: conf ?? undefined,
      pageIndex: 0,
    };
  }).filter((l) => l.text);
}

/** Tidy a read-out customer name; '' when it is not a plausible name. */
export function cleanCustomer(raw) {
  const s = cleanText(raw).replace(/[|_]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 160);
  if (!s || !/[\p{L}]/u.test(s)) return '';
  if (/^(estimate|quotation|authorised|name|date)\b/i.test(s)) return '';
  if (/^https?:\/\//i.test(s)) return '';
  return s;
}

/** Customer name from a Sarvam Extract result ({customer_name}). */
export function customerFromExtract(result) {
  return cleanCustomer(result?.customer_name ?? result?.customer ?? '');
}

/**
 * Customer name from Parse markdown: text after "Name:" on its line, or —
 * when the handwriting sits above the printed Name row (as in the sample
 * parchis) — the line just before it.
 */
export function customerFromMarkdown(md) {
  const lines = String(md || '').replace(/<[^>]+>/g, '\n').split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  for (let i = 0; i < lines.length; i++) {
    const flat = lines[i].replace(/\|/g, ' ');
    const m = flat.match(/Name\s*:\s*(.+?)(?:\bDate\s*:.*)?$/i);
    if (!m) continue;
    const after = cleanCustomer(m[1]);
    if (after) return after;
    for (let j = i - 1; j >= 0 && j >= i - 2; j--) {
      const prev = cleanCustomer(lines[j]);
      if (prev && !/estimate|quotation|sahi chuno|superex|rr kabel|india's no|of wires/i.test(prev)) return prev;
    }
    return '';
  }
  return '';
}

/** Recursively collect human text from a Sarvam Parse `results` payload. */
export function textFromSarvamResult(payload) {
  const parts = [];
  const walk = (v) => {
    if (v == null) return;
    if (typeof v === 'string') { if (v.trim()) parts.push(v); return; }
    if (Array.isArray(v)) { v.forEach(walk); return; }
    if (typeof v === 'object') {
      for (const k of ['markdown', 'md', 'text', 'content', 'value']) {
        if (typeof v[k] === 'string' && v[k].trim()) parts.push(v[k]);
      }
      for (const val of Object.values(v)) walk(val);
    }
  };
  walk(payload);
  return parts.join('\n');
}

/**
 * Is a scan API response finished? A direct extract/parse success carries
 * `lines` (no `done` flag); a polled job carries `done: true`; a queued job
 * is `{ pending: true, jobId }`. (Regression: the wizard once required
 * `done` on every response and discarded successful direct reads.)
 */
export function scanResultDone(res) {
  return !!res && (res.done === true || Array.isArray(res.lines));
}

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
    const m = t.match(/^([0-9]+)a$/);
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
  const qText = `${line.text || ''} ${line.size || ''}`.trim();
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
