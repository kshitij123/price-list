// Sarvam read-out normalisation: text cleaning, size extraction, ditto
// resolution, and turning Extract/Parse payloads into wizard lines.
import { parseQty, expandBreakdownLines } from './qty.js';

export const DIGIT = /[0-9]/;

export function cleanText(s) {
  return String(s ?? '').replace(/[“”″]/g, '"').replace(/[‘’]/g, "'").replace(/\s+/g, ' ').trim();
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
const isDittoText = (t) => DITTO_RE.test(cleanText(t));

/**
 * Resolve ditto lines (" = same as above, different size/qty") against the
 * previous real line. Handles the shop's handwriting forms:
 *   "8 ___ 11"  -> leading number is the new size, rest is ditto
 *   '"' alone   -> inherit previous text wholesale
 * Returns new lines { text, size, qty, qtyRaw, confidence, warnings }.
 */
function resolveDittos(lines) {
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
  return expandBreakdownLines(resolveDittos(rawLines || [])).map(({ _base, ...l }) => l);
}

/**
 * Parse Markdown (Sarvam Parse output) into raw lines. Works on table rows
 * (`| 1 | 12 module plate | 6 |`), on `Description = 6` handwriting
 * transcriptions, and on plain "item — 6" lines.
 */
export function parseMarkdownText(md, pageIndex = 0) {
  const lines = [];
  const seen = new Set();
  let tableHeader = null; // column map from a printed quotation header row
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
    // Formatted quotation tables (the printed "Quotation" parchi): map
    // columns from the header row so Specification joins the item text and
    // the Required-quantity cell (not the trailing Remark cell, and never
    // the Rate cell) is the quantity. Header-aware rows were previously
    // misread as an item line and the spec/breakdown columns were dropped.
    const hdr = cells.map((c) => c.toLowerCase());
    const qtyCol = hdr.findIndex((c) => /required quantity|^quantity$|^qty$/.test(c));
    if (qtyCol >= 0 && hdr.some((c) => /^(item|description)$/.test(c))) {
      tableHeader = {
        item: hdr.findIndex((c) => /^(item|description)$/.test(c)),
        spec: hdr.findIndex((c) => /specification/.test(c)),
        qty: qtyCol,
      };
      continue;
    }
    if (cells.length >= 3) {
      if (tableHeader) {
        text = [cells[tableHeader.item], cells[tableHeader.spec]].filter(Boolean).join(' ');
        qtyRaw = cells[tableHeader.qty] || '';
      } else {
        // [sr, ...description cells..., qty]: join every descriptive cell
        // between the serial and the quantity so specs are not dropped;
        // the quantity cell is the last digit-led cell (Remark cells are
        // text/empty in these parchis, a digit-led trailing cell is qty).
        const start = /^[0-9]{1,3}[.)]?$/.test(cells[0]) ? 1 : 0;
        let qtyIdx = -1;
        for (let ci = cells.length - 1; ci >= start; ci--) if (/^[0-9]/.test(cells[ci])) { qtyIdx = ci; break; }
        if (qtyIdx < 0) { text = cells.slice(start).filter(Boolean).join(' '); }
        else { text = cells.slice(start, qtyIdx).filter(Boolean).join(' '); qtyRaw = cells[qtyIdx]; }
      }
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
function cleanCustomer(raw) {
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
