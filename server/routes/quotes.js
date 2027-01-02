/**
 * Saved-quote routes (PIN-gated in app.js before dispatch):
 * collection GET/POST and item GET/PUT/DELETE by 16-hex-char id.
 */

function createQuoteRoutes(ctx) {
  const { quotes, json, readJson } = ctx;
  return async (req) => {
    const p = req.url.pathname;
    const m = req.method;

    if (p === '/api/quotes') {
      if (m === 'GET') return json(200, { items: await quotes.list() }, { 'Cache-Control': 'no-store' });
      if (m === 'POST') return json(201, await quotes.create(readJson(req)));
    }

    const mm = p.match(/^\/api\/quotes\/([a-f0-9]{16})$/);
    if (mm) {
      if (m === 'GET') { const q = await quotes.get(mm[1]); return q ? json(200, q) : json(404, { error: 'Not found' }); }
      if (m === 'PUT') { const q = await quotes.update(mm[1], readJson(req)); return q ? json(200, q) : json(404, { error: 'Not found' }); }
      if (m === 'DELETE') return (await quotes.delete(mm[1])) ? json(204) : json(404, { error: 'Not found' });
    }

    return undefined;
  };
}

export { createQuoteRoutes };
