/**
 * Admin routes (PIN-gated in app.js before dispatch): product list/edit,
 * tier-discounts, spreadsheet export/import, and the full backup.
 */
import { today } from '../lib/http.js';

function createAdminRoutes(ctx) {
  const { catalog, admin, sheets, quotes, repos, securityHeaders, json, readJson } = ctx;
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;
    let mm;

    if (m === 'GET' && p === '/api/admin/products') {
      return json(200, { items: await catalog.listAllProducts() }, { 'Cache-Control': 'no-store' });
    }

    mm = p.match(/^\/api\/admin\/products\/([\w.-]+)$/);
    if (m === 'PATCH' && mm) {
      const saved = await admin.updateProduct(mm[1], readJson(req));
      return saved ? json(200, saved) : json(404, { error: 'Not found' });
    }

    if (m === 'PUT' && p === '/api/admin/tier-discounts') {
      return json(200, await admin.setTierDiscounts(readJson(req)));
    }

    if (m === 'GET' && p === '/api/admin/prices.csv') {
      return {
        status: 200,
        headers: {
          ...securityHeaders,
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition': `attachment; filename="prices-${today()}.csv"`,
          'Cache-Control': 'no-store',
        },
        body: '﻿' + await sheets.exportCsv(), // BOM so Excel opens ₹ and accents correctly
      };
    }

    if (m === 'POST' && p === '/api/admin/import') {
      const body = readJson(req, 8 * 1024 * 1024);
      const result = await sheets.importCsv(body.csv, { dryRun: body.dryRun !== false });
      return json(200, result); // problems come back as { ok: false, errors } for the preview
    }

    if (m === 'GET' && p === '/api/admin/backup.json') {
      const backup = { exportedAt: new Date().toISOString(), catalog: await repos.products.getSnapshot(), quotes: await quotes.list() };
      return json(200, backup, { 'Content-Disposition': `attachment; filename="price-list-backup-${today()}.json"`, 'Cache-Control': 'no-store' });
    }

    return undefined;
  };
}

export { createAdminRoutes };
