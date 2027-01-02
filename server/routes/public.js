/**
 * Public routes (no login): health, session, PIN login, the catalog,
 * product search/detail, and the DLP cost check.
 * Each handler returns a response, or undefined when the path is not ours.
 */
import { clampInt } from '../lib/http.js';

function createPublicRoutes(ctx) {
  const { catalog, auth, checkDlp, json, readJson } = ctx;
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;

    if (m === 'GET' && p === '/api/health') return json(200, { ok: true });

    if (m === 'GET' && p === '/api/session') {
      return json(200, { editingEnabled: auth.enabled, editingNote: auth.disabledReason, authenticated: auth.verify(req) }, { 'Cache-Control': 'no-store' });
    }

    if (m === 'POST' && p === '/api/login') {
      const body = readJson(req);
      const r = auth.login(String(body.pin || ''), req.ip || '');
      return r.ok ? json(200, { token: r.token, expiresAt: r.expiresAt }) : json(r.status, { error: r.error });
    }

    if (m === 'GET' && p === '/api/catalog') {
      const meta = await catalog.getMeta();
      const etag = `"${meta.version}"`;
      if (req.headers['if-none-match'] === etag) return json(304, undefined, { ETag: etag });
      return json(200, await catalog.getCatalog(), { ETag: etag, 'Cache-Control': 'no-cache' });
    }

    if (m === 'GET' && p === '/api/products') {
      const q = req.url.searchParams;
      const limit = clampInt(q.get('limit'), 1, 500, 100);
      const offset = clampInt(q.get('offset'), 0, 1e6, 0);
      const result = await catalog.listProducts({
        brandId: q.get('brandId') || undefined,
        subBrandId: q.get('subBrandId') || undefined,
        q: (q.get('q') || '').slice(0, 100),
        limit, offset,
      });
      return json(200, { ...result, limit, offset });
    }

    const mm = p.match(/^\/api\/products\/([\w.-]+)$/);
    if (m === 'GET' && mm) {
      const product = await catalog.getProduct(mm[1]);
      return product ? json(200, product) : json(404, { error: 'Not found' });
    }

    if (m === 'POST' && p === '/api/dlp') {
      const status = await checkDlp(readJson(req, 512)?.pin, req.ip || '');
      const headers = { 'Cache-Control': 'no-store' };
      if (status !== 200) {
        const error = status === 429 ? 'Too many attempts. Try again in 15 minutes.'
          : status === 503 ? 'Please try again shortly.' : 'Wrong DLP PIN';
        return json(status, { error }, headers);
      }
      return json(200, { costs: await catalog.listCosts() }, headers);
    }

    return undefined;
  };
}

export { createPublicRoutes };
