/**
 * Scan-to-Parchi routes (Sarvam proxy; key stays server-side, no PIN —
 * shop decision): config, parse/extract/godown submit, job polling.
 */
import { decodePages } from '../lib/http.js';
import { createRateLimiter } from '../lib/rateLimit.js';

function createScanRoutes(ctx) {
  const { scan, config, json, readJson } = ctx;
  const limitCfg = (config && config.rateLimits && config.rateLimits.scan) || {};
  const scanLimit = createRateLimiter({ limit: limitCfg.limit ?? 20, windowMs: limitCfg.windowMs ?? 10 * 60 * 1000 });
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;

    if (p === '/api/scan/config' && m === 'GET') {
      return json(200, { enabled: scan.enabled(), mode: config.scanMode }, { 'Cache-Control': 'no-store' });
    }
    if (m === 'POST' && (p === '/api/scan/parse' || p === '/api/scan/extract' || p === '/api/scan/godown')) {
      const rl = scanLimit(req.ip);
      if (rl.limited) return json(429, { error: rl.message, code: 'rate_limited' });
      const body = readJson(req, 8 * 1024 * 1024);
      const files = decodePages(body.pages);
      const kind = p === '/api/scan/parse' ? 'parse' : 'extract';
      const opts = body.force ? { force: true } : {};
      const result = p === '/api/scan/parse' ? await scan.parse(files, opts)
        : p === '/api/scan/godown' ? await scan.extractAvailable(files, opts)
        : await scan.extract(files, opts);
      return json(result.pending ? 202 : 200, result, { 'Cache-Control': 'no-store' });
    }
    const mm = p.match(/^\/api\/scan\/jobs\/([\w-]+)$/);
    if (m === 'GET' && mm) {
      const kind = req.url.searchParams.get('kind') === 'parse' ? 'parse' : 'extract';
      const st = await scan.getStatus(mm[1]);
      const s = String(st.status || '').toLowerCase();
      if (s === 'completed' || s === 'partially_completed') {
        return json(200, { jobId: mm[1], kind, done: true, ...(await scan.resultsFor(kind, mm[1])) }, { 'Cache-Control': 'no-store' });
      }
      if (s === 'failed' || s === 'rejected') return json(502, { error: 'Sarvam could not read that photo. Try a clearer one.' });
      return json(200, { jobId: mm[1], kind, done: false, status: s }, { 'Cache-Control': 'no-store' });
    }

    return undefined;
  };
}

export { createScanRoutes };
