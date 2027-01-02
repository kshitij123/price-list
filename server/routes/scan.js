/**
 * Scan-to-Parchi routes (Sarvam proxy; key stays server-side, no PIN —
 * shop decision): config, parse/extract/godown submit, job polling.
 */
import { decodePages } from '../lib/http.js';

function createScanRoutes(ctx) {
  const { scan, config, json, readJson } = ctx;
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;

    if (p === '/api/scan/config' && m === 'GET') {
      return json(200, { enabled: scan.enabled(), mode: config.scanMode }, { 'Cache-Control': 'no-store' });
    }
    if (m === 'POST' && (p === '/api/scan/parse' || p === '/api/scan/extract' || p === '/api/scan/godown')) {
      const body = readJson(req, 8 * 1024 * 1024);
      const files = decodePages(body.pages);
      const kind = p === '/api/scan/parse' ? 'parse' : 'extract';
      const result = p === '/api/scan/parse' ? await scan.parse(files)
        : p === '/api/scan/godown' ? await scan.extractAvailable(files)
        : await scan.extract(files);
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
