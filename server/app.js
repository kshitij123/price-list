/**
 * The JSON API, free of any hosting platform. Both the Node server (server/index.js)
 * and the Netlify Function (netlify/functions/api.mjs) wrap this.
 *
 * Public (read-only):
 *   GET  /api/health
 *   GET  /api/session                 { editingEnabled, authenticated }
 *   GET  /api/catalog                 everything the UI needs, in one call (ETag-cached)
 *   GET  /api/products?brandId=&subBrandId=&q=&limit=&offset=
 *   GET  /api/products/:id
 *   POST /api/dlp                     { pin } -> { costs } (independent read-only PIN)
 *   POST /api/login                   { pin } -> { token, expiresAt }
 *
 * Needs "Authorization: Bearer <token>" from /api/login:
 *   GET    /api/admin/products        all products, hidden ones too
 *   PATCH  /api/admin/products/:id    { customerPrice, effectiveFrom, mrp, active }
 *   PUT    /api/admin/tier-discounts  { subBrandId?, discounts: { retailer, distributor, premium } }
 *                                     no subBrandId: the defaults; with it: that line (null = default)
 *   GET    /api/admin/prices.csv      every product as a spreadsheet (built from the catalog)
 *   POST   /api/admin/import          { csv, dryRun } merge an edited sheet into the catalog
 *   GET    /api/admin/backup.json     the whole catalog + saved quotes, for safe keeping
 *   GET    /api/quotes                saved quotes
 *   POST   /api/quotes                { name, tier (customer|retailer|distributor|premium), items: [{ productId, qty }] }
 *   PUT    /api/quotes/:id
 *   DELETE /api/quotes/:id
 *
 *   POST /api/voice/agent   { audio?, transcript?, context } -> { transcript, status, ops, reply, question, options, unmatched, source }
 *
 * Route handlers live in server/routes/*.js and are tried in a fixed order:
 * public, then the PIN gate for /api/admin/ + /api/quotes, then admin,
 * quotes, scan, voice, credits. A handler returns undefined to fall through.
 *
 * handle() takes { method, url (URL), headers (lower-case keys), body (Buffer|string|null), ip }
 * and returns { status, headers, body }.
 */
import { createCatalogService } from './services/catalogService.js';
import { createAdminService } from './services/adminService.js';
import { createQuoteService } from './services/quoteService.js';
import { createSheetService } from './services/sheetService.js';
import { createScanService, ScanError } from './services/scanService.js';
import { createVoiceService, VoiceError } from './services/voiceService.js';
import { createVoiceInventory } from './services/voice/inventory.js';
import { createCreditsService } from './services/creditsService.js';
import { createDlpCheck } from './dlp.js';
import { createAuth } from './auth.js';
import { HttpError, ValidationError } from './lib/errors.js';
import { createPublicRoutes } from './routes/public.js';
import { createAdminRoutes } from './routes/admin.js';
import { createQuoteRoutes } from './routes/quotes.js';
import { createScanRoutes } from './routes/scan.js';
import { createVoiceRoutes } from './routes/voice.js';
import { createCreditsRoutes } from './routes/credits.js';

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'Content-Security-Policy': "default-src 'self'; img-src 'self' data: https:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
};

function createApp({ repos, config }) {
  const catalog = createCatalogService(repos.products);
  const admin = createAdminService(repos.products, catalog);
  const sheets = createSheetService(repos.products);
  const quotes = createQuoteService(repos.quotes, catalog);
  const checkDlp = createDlpCheck(config.dlpVerifier);
  const credits = repos.usage
    ? createCreditsService({ repo: repos.usage, baselineRupees: config.creditsBaselineRupees, enabled: !!config.sarvamApiKey })
    : null;
  const onUsage = (e) => { credits?.record(e); };
  const scan = createScanService({
    apiKey: config.sarvamApiKey, pollMs: config.scanPollMs, fetchImpl: config.scanFetchImpl, onUsage,
    // Netlify Functions time out fast; return {pending, jobId} and let the client poll.
    timeoutMs: process.env.NETLIFY ? 20000 : config.scanTimeoutMs,
  });
  const voiceInventory = createVoiceInventory(catalog);
  const voice = createVoiceService({
    apiKey: config.sarvamApiKey, fetchImpl: config.voiceFetchImpl,
    sttModel: config.sarvamSttModel, chatModel: config.sarvamVoiceModel, onUsage, inventory: voiceInventory,
  });
  const auth = createAuth({ pin: config.adminPin, secret: config.sessionSecret, ttlDays: config.sessionDays, requireSecret: !!config.requireSessionSecret });

  const json = (status, body, headers = {}) => ({
    status,
    headers: { ...SECURITY_HEADERS, ...(body === undefined ? {} : { 'Content-Type': 'application/json; charset=utf-8' }), ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  function readJson(req, limit = 256 * 1024) {
    if (!/application\/json/.test(req.headers['content-type'] || '')) throw new HttpError(415, 'Send JSON (Content-Type: application/json)');
    const text = req.body == null ? '' : Buffer.isBuffer(req.body) ? req.body.toString('utf8') : String(req.body);
    if (Buffer.byteLength(text) > limit) throw new HttpError(413, 'Request too large');
    try { return JSON.parse(text || '{}'); } catch { throw new HttpError(400, 'Invalid JSON'); }
  }

  const ctx = { catalog, admin, sheets, quotes, scan, voice, voiceInventory, credits, checkDlp, auth, config, repos, securityHeaders: SECURITY_HEADERS, json, readJson };
  const routeHandlers = [
    createPublicRoutes(ctx),
    createAdminRoutes(ctx),
    createQuoteRoutes(ctx),
    createScanRoutes(ctx),
    createVoiceRoutes(ctx),
    createCreditsRoutes(ctx),
  ];

  async function route(req) {
    const p = req.url.pathname;

    // Public routes first (same order as before the split).
    const pub = await routeHandlers[0](req);
    if (pub) return pub;

    // ---------- everything below the gate needs a login ----------
    if (p.startsWith('/api/admin/') || p.startsWith('/api/quotes')) {
      if (!auth.enabled) return json(503, { error: `Editing is turned off. ${auth.disabledReason}` });
      if (!auth.verify(req)) return json(401, { error: 'Please unlock with your PIN' });
    }

    for (const handler of routeHandlers.slice(1)) {
      const res = await handler(req);
      if (res) return res;
    }
    return json(404, { error: 'Not found' });
  }

  async function handle(req) {
    try {
      return await route(req);
    } catch (err) {
      if (err instanceof ScanError) return json(err.status, { error: err.message, code: err.code });
      if (err instanceof VoiceError) return json(err.status, { error: err.message, code: err.code });
      if (err instanceof ValidationError) return json(400, { error: err.message });
      if (err instanceof HttpError) return json(err.status, { error: err.message });
      console.error(err);
      return json(500, { error: 'Internal error' });
    }
  }

  return { handle, auth };
}

export { createApp, SECURITY_HEADERS };
