/**
 * Sarvam Document AI proxy for Scan-to-Parchi. The key never leaves the server.
 * Jobs are async at Sarvam: submit -> poll status -> fetch results.
 *   Parse   POST /doc-ai/v1/job/parse   (output_format=md, content_type=handwritten)
 *   Extract POST /doc-ai/v1/job/extract (schema below, basic mode)
 * Auth header is `api-subscription-key` (402 = out of credits, 401 = bad key).
 */
import { linesFromExtract, customerFromExtract, customerFromMarkdown, textFromSarvamResult, parseMarkdownText, normalizeLines } from '../../public/js/scanParse.js';

const BASE = 'https://api.sarvam.ai/doc-ai/v1';

export const LINE_SCHEMA = {
  type: 'object',
  properties: {
    customer_name: {
      type: 'string',
      description: 'The FULL handwritten identification written at the top of the parchi near the printed "Name:" field, in any script, exactly as written. This is the customer name PLUS any words written right beside/around it in the same handwriting — address, place, village, shop or plot words — because together they identify which person it is. E.g. for handwriting "Mukesh ji, Shalimar Gate 2012" return the whole string "Mukesh ji Shalimar Gate 2012", never just the first name. Do not include printed form text (Estimate/Quotation, SAHI CHUNO, RR Kabel) or item lines. Null/empty if nothing is handwritten there.',
    },
    line_items: {
      type: 'array',
      description: 'One entry per handwritten line of the list, in order. Include every line, even ones with ditto marks.',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string',       description: 'Item as written, expanding ditto marks (", 11) to the item above but keeping the new size. E.g. "8 module plate" for a ditto line under "12 module plate". On printed quotation tables use the Item column plus the Specification column (e.g. "Wire 2.5 MM"); ignore Brand/Rate/Remark columns. If the quantity has a parenthetical colour breakdown like "6 Bundle (3 Red+ 3 Black)", emit ONE line per colour segment with the colour in the description: "Wire 2.5 MM Red" and "Wire 2.5 MM Black".' },
          size: { type: 'string', description: 'Size/amperage if written, e.g. "6A", "16A", "12-way", "2.5 inch"; null if none' },
          quantity: { type: 'number', description: 'Quantity for THIS entry only. Take it from the Required quantity column (printed tables) or the right-hand number (handwritten lists). For corrections like 4+1=5 use the final 5. NEVER concatenate the numbers of a breakdown into one quantity: "6 Bundle (3 Red+ 3 Black)" is NOT 633 — either emit per-colour entries of 3 and 3, or one entry with quantity 6 and the breakdown kept verbatim in the description. The numbers in a parenthetical breakdown are colour splits of the leading total, not extra digits of it.' },
        },
      },
    },
  },
};

export const AVAIL_SCHEMA = {
  type: 'object',
  properties: {
    line_items: {
      type: 'array',
      description: 'One entry per line, in order, with the quantity actually available written against it.',
      items: {
        type: 'object',
        properties: {
          description: { type: 'string', description: 'Item text as written on the slip' },
          quantity: { type: 'number', description: 'Available quantity written against that line. If it is a total with a parenthetical breakdown like "6 Bundle (3 Red+ 3 Black)", use the leading total 6 — never concatenate the breakdown numbers (not 633).' },
        },
      },
    },
  },
};

export class ScanError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createScanService({ apiKey, pollMs = 4000, timeoutMs = 240000, fetchImpl = fetch } = {}) {
  const headers = () => ({ 'api-subscription-key': apiKey || '' });
  const enabled = () => !!apiKey;

  async function sarvamFail(res, what) {
    let body = '';
    try { body = await res.text(); } catch { /* ignore */ }
    let detail = body;
    try { const j = JSON.parse(body); detail = j.message || j.detail || j.code || detail; } catch { /* keep */ }
    if (res.status === 402) throw new ScanError(402, 'Sarvam credits finished. Photo-reading is paused — everything else still works.', 'insufficient_quota');
    if (res.status === 401 || res.status === 403) throw new ScanError(503, 'Sarvam key is missing or invalid on the server.', 'bad_key');
    if (res.status === 429) throw new ScanError(429, 'Sarvam is busy (rate limit). Try again in a few seconds.', 'rate_limited');
    throw new ScanError(502, `${what} failed (${res.status}): ${String(detail).slice(0, 200)}`, 'sarvam_error');
  }

  async function submit(kind, files, extra = {}) {
    if (!enabled()) throw new ScanError(503, 'Photo-reading is not set up on the server (SARVAM_API_KEY missing).', 'not_configured');
    const form = new FormData();
    for (const f of files) form.append('file', new Blob([f.buffer], { type: f.type || 'image/jpeg' }), f.name || 'page.jpg');
    for (const [k, v] of Object.entries(extra)) form.append(k, v);
    const res = await fetchImpl(`${BASE}/job/${kind}`, { method: 'POST', headers: headers(), body: form, signal: AbortSignal.timeout(60000) })
      .catch((e) => { throw new ScanError(502, `Sarvam ${kind} request failed: ${e.message}`, 'network'); });
    if (!res.ok) await sarvamFail(res, `Sarvam ${kind} submit`);
    const j = await res.json().catch(() => ({}));
    if (!j.job_id) throw new ScanError(502, `Sarvam ${kind} returned no job_id`, 'bad_response');
    return j.job_id;
  }

  async function getJson(path) {
    const res = await fetchImpl(`${BASE}${path}`, { headers: headers(), signal: AbortSignal.timeout(60000) })
      .catch((e) => { throw new ScanError(502, `Sarvam request failed: ${e.message}`, 'network'); });
    if (!res.ok) await sarvamFail(res, 'Sarvam status/results');
    return res.json();
  }

  const getStatus = (jobId) => getJson(`/job/${jobId}/status`);

  async function waitFor(jobId) {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const st = await getStatus(jobId);
      const s = String(st.status || '').toLowerCase();
      if (s === 'completed' || s === 'partially_completed') return st;
      if (s === 'failed' || s === 'rejected') throw new ScanError(502, `Sarvam job ${s}. Try a clearer photo.`, 'job_failed');
      if (Date.now() > deadline) return { status: 'pending', job_id: jobId };
      await sleep(pollMs);
    }
  }

  async function resultsFor(kind, jobId) {
    const payload = await getJson(`/job/${jobId}/results`);
    if (kind === 'extract') {
      const result = payload.result ?? payload;
      return { lines: normalizeLines(linesFromExtract(result, payload.annotations)), customer: customerFromExtract(result), raw: Boolean(payload.result) };
    }
    // Parse: results JSON carries text blocks; flatten to markdown-ish text, then lines.
    const md = textFromSarvamResult(payload);
    const perPage = [];
    // textFromSarvamResult joins pages with \n; page index unknown -> 0, wizard shows thumb hint only.
    const lines = normalizeLines(parseMarkdownText(md, 0));
    return { lines, customer: customerFromMarkdown(md), markdown: md.slice(0, 20000), pages: perPage };
  }

  async function run(kind, files, extra) {
    const jobId = await submit(kind, files, extra);
    const st = await waitFor(jobId);
    if (st.status === 'pending') return { pending: true, jobId, kind };
    return { jobId, kind, ...(await resultsFor(kind, jobId)) };
  }

  const parseExtra = { language: 'en-IN', output_format: 'md', content_type: 'handwritten' };
  const extractExtra = () => ({ language: 'en-IN', output_format: 'json', schema: JSON.stringify(LINE_SCHEMA) });
  const availExtra = () => ({ language: 'en-IN', output_format: 'json', schema: JSON.stringify(AVAIL_SCHEMA) });

  return {
    enabled,
    submit,
    getStatus,
    waitFor,
    resultsFor,
    /** One-shot: submit + poll to completion (or {pending}). */
    parse: (files) => run('parse', files, parseExtra),
    extract: (files) => run('extract', files, extractExtra()),
    extractAvailable: (files) => run('extract', files, availExtra()),
    parseExtra, extractExtra, availExtra,
  };
}

export { createScanService };
