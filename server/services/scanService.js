/**
 * Sarvam Document AI proxy for Scan-to-Parchi. The key never leaves the server.
 * Jobs are async at Sarvam: submit -> poll status -> fetch results.
 *   Parse   POST /doc-ai/v1/job/parse   (output_format=md, content_type=handwritten)
 *   Extract POST /doc-ai/v1/job/extract (schema below, basic mode)
 * Auth header is `api-subscription-key` (402 = out of credits, 401 = bad key).
 */
import { createHash } from 'node:crypto';
import { linesFromExtract, customerFromExtract, customerFromMarkdown, textFromSarvamResult, parseMarkdownText, normalizeLines } from '../../public/js/scanParse.js';
import { throwIfSarvamError } from '../lib/sarvamHttp.js';
import { ServiceError } from '../lib/errors.js';

const BASE = 'https://api.sarvam.ai/doc-ai/v1';

const LINE_SCHEMA = {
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

const AVAIL_SCHEMA = {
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

class ScanError extends ServiceError {
  constructor(status, message, code) { super(status, code, message); }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function createScanService({ apiKey, pollMs = 4000, timeoutMs = 240000, fetchImpl = fetch, onUsage } = {}) {
  const headers = () => ({ 'api-subscription-key': apiKey || '' });
  const enabled = () => !!apiKey;

  // Photo-result cache (Phase 7): same read type + same page bytes reuses the
  // result (or running job) and records no new usage. 50 entries, 24h, in-memory.
  const CACHE_MAX = 50, CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const photoCache = new Map(); // key -> {at, value}
  const jobKeyById = new Map(); // jobId -> cache key
  const cacheKeyFor = (kind, files, extra) => {
    const h = createHash('sha256');
    h.update(`${kind}|${JSON.stringify(extra || {})}|`);
    for (const f of files) { h.update(f.name || 'page.jpg'); h.update('\0'); h.update(f.buffer); h.update('\0'); }
    return h.digest('hex');
  };
  const cacheGet = (key) => {
    const hit = photoCache.get(key);
    if (!hit) return null;
    if (Date.now() - hit.at > CACHE_TTL_MS) { photoCache.delete(key); return null; }
    return hit.value;
  };
  const cachePut = (key, value) => {
    photoCache.delete(key);
    photoCache.set(key, { at: Date.now(), value });
    while (photoCache.size > CACHE_MAX) photoCache.delete(photoCache.keys().next().value);
  };
  const cacheable = (r) => r && ((r.lines && r.lines.length) || r.customer);

  const sarvamFail = (res, what) => throwIfSarvamError(res, what, ScanError, 'Photo-reading');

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
    jobKeyById.set(j.job_id, cacheKeyFor(kind, files, extra));
    try { onUsage?.({ type: kind === 'parse' ? 'scanParse' : 'scanExtract', pages: files.length }); } catch { /* tracking never breaks scanning */ }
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
    let result;
    if (kind === 'extract') {
      const raw = payload.result ?? payload;
      result = { lines: normalizeLines(linesFromExtract(raw, payload.annotations)), customer: customerFromExtract(raw), raw: Boolean(payload.result) };
    } else {
      // Parse: results JSON carries text blocks; flatten to markdown-ish text, then lines.
      const md = textFromSarvamResult(payload);
      const perPage = [];
      // textFromSarvamResult joins pages with \n; page index unknown -> 0, wizard shows thumb hint only.
      const lines = normalizeLines(parseMarkdownText(md, 0));
      result = { lines, customer: customerFromMarkdown(md), markdown: md.slice(0, 20000), pages: perPage };
    }
    // Save polled results into the photo cache too (failed/empty reads excluded by cacheable).
    const key = jobKeyById.get(jobId);
    if (key && cacheable(result)) cachePut(key, { jobId, kind, ...result });
    return result;
  }

  async function run(kind, files, extra, { force = false } = {}) {
    const key = cacheKeyFor(kind, files, extra);
    if (!force) {
      const hit = cacheGet(key);
      if (hit) return { ...hit, cached: true };
    }
    const jobId = await submit(kind, files, extra);
    jobKeyById.set(jobId, key);
    const st = await waitFor(jobId);
    if (st.status === 'pending') {
      cachePut(key, { pending: true, jobId, kind });
      return { pending: true, jobId, kind };
    }
    const result = { jobId, kind, ...(await resultsFor(kind, jobId)) };
    if (cacheable(result)) cachePut(key, result);
    return result;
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
    parse: (files, opts) => run('parse', files, parseExtra, opts),
    extract: (files, opts) => run('extract', files, extractExtra(), opts),
    extractAvailable: (files, opts) => run('extract', files, availExtra(), opts),
    parseExtra, extractExtra, availExtra,
  };
}

export { createScanService, ScanError };
