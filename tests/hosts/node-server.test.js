import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { makeServer, makeApp, httpApi, respawnServer, TEST_PIN } from '../helpers/fakes.js';
import { buildCatalog, IDS } from '../fixtures/catalog.js';

function rawGet(port, p) {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: p }, (res) => {
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() }));
    });
    req.on('error', reject);
    req.end();
  });
}

test('static serving: shell, content types, cache policy, extensionless fallback, missing asset 404, traversal, HEAD, 405, security headers', async (t) => {
  const srv = await makeServer();
  t.after(() => srv.stop());
  const home = await fetch(`${srv.baseUrl}/`);
  assert.equal(home.status, 200);
  assert.match(home.headers.get('content-type'), /text\/html/);
  assert.ok((await home.text()).includes('id="view"'));
  assert.equal(home.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(home.headers.get('content-security-policy'));

  const js = await fetch(`${srv.baseUrl}/js/main.js`);
  assert.equal(js.status, 200);
  assert.match(js.headers.get('content-type'), /javascript/);
  assert.equal(js.headers.get('cache-control'), 'no-cache');

  const img = await fetch(`${srv.baseUrl}/images/rse-logo.png`);
  assert.equal(img.status, 200);
  assert.match(img.headers.get('cache-control'), /max-age=604800/);

  const spa = await fetch(`${srv.baseUrl}/some/deep/link`);
  assert.equal(spa.status, 200);
  assert.match(spa.headers.get('content-type'), /text\/html/, 'extensionless unknown -> app shell');
  assert.equal((await fetch(`${srv.baseUrl}/js/nope.js`)).status, 404);

  for (const p of ['/../package.json', '/%2e%2e/package.json', '/..%2fpackage.json']) {
    const r = await rawGet(srv.port, p);
    assert.ok([400, 403, 404].includes(r.status), `${p} -> ${r.status}`);
    assert.ok(!r.body.includes('"name": "price-list"'), 'traversal never serves repo files');
  }

  const head = await fetch(`${srv.baseUrl}/js/main.js`, { method: 'HEAD' });
  assert.equal(head.status, 200);
  assert.equal((await head.text()), '');
  // Characterization: HEAD on the API is a method mismatch (404), not 200.
  assert.equal((await fetch(`${srv.baseUrl}/api/health`, { method: 'HEAD' })).status, 404);
  assert.equal((await fetch(`${srv.baseUrl}/js/main.js`, { method: 'POST' })).status, 405);
});

test('gzip only above 1KB: real-catalog sized response gzips, tiny fixture does not', async (t) => {
  const tiny = await makeServer();
  t.after(() => tiny.stop());
  const r1 = await fetch(`${tiny.baseUrl}/api/health`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(r1.headers.get('content-encoding'), null, 'small payload under threshold is not gzipped');

  const realDoc = JSON.parse(fs.readFileSync(new URL('../../data/catalog.json', import.meta.url), 'utf8'));
  const big = await makeServer({ catalog: realDoc });
  t.after(() => big.stop());
  const r2 = await fetch(`${big.baseUrl}/api/catalog`, { headers: { 'accept-encoding': 'gzip' } });
  assert.equal(r2.headers.get('content-encoding'), 'gzip');
  assert.ok(r2.headers.get('vary')?.includes('Accept-Encoding'));
});

test('JSON persistence: edits + quotes survive restart on same files; token (fixed secret) stays valid', async (t) => {
  let srv = await makeServer();
  t.after(() => srv.stop());
  const api = httpApi(srv.baseUrl);
  const login = await api.req('POST', '/api/login', { body: { pin: TEST_PIN } });
  assert.equal(login.status, 200);
  const auth = { Authorization: `Bearer ${login.json.token}` };
  assert.equal((await api.req('PATCH', `/api/admin/products/${IDS.def}`, { body: { customerPrice: 654 }, headers: auth })).status, 200);
  const quote = await api.req('POST', '/api/quotes', { body: { name: 'Persist', items: [{ productId: IDS.def, qty: 2 }] }, headers: auth });
  assert.equal(quote.status, 201);

  srv = await respawnServer(srv);
  const api2 = httpApi(srv.baseUrl);
  const cat = await api2.req('GET', '/api/catalog');
  assert.equal(cat.json.products.find(p => p.id === IDS.def).price.customer, 654, 'edit survived restart');
  const quotes = await api2.req('GET', '/api/quotes', { headers: auth });
  assert.equal(quotes.status, 200, 'token still valid after restart (fixed SESSION_SECRET)');
  assert.deepEqual(quotes.json.items.map(q => q.id), [quote.json.id], 'quote survived restart');
});

test('parallel edits to different products both land; file still parses', async (t) => {
  const srv = await makeServer();
  t.after(() => srv.stop());
  const api = httpApi(srv.baseUrl);
  const login = await api.req('POST', '/api/login', { body: { pin: TEST_PIN } });
  const auth = { Authorization: `Bearer ${login.json.token}` };
  const [r1, r2] = await Promise.all([
    api.req('PATCH', `/api/admin/products/${IDS.def}`, { body: { customerPrice: 601 }, headers: auth }),
    api.req('PATCH', `/api/admin/products/${IDS.accent}`, { body: { customerPrice: 2001 }, headers: auth }),
  ]);
  assert.equal(r1.status, 200); assert.equal(r2.status, 200);
  const doc = JSON.parse(fs.readFileSync(srv.catalogPath, 'utf8'));
  assert.equal(doc.products.find(p => p.id === IDS.def).prices.at(-1).amount, 601);
  assert.equal(doc.products.find(p => p.id === IDS.accent).prices.at(-1).amount, 2001);
});

test('malformed catalog file -> API errors rather than serving garbage', async () => {
  const a = makeApp({ writeCatalog: false });
  fs.writeFileSync(a.catalogPath, '{not json');
  const r = await a.api.get('/api/catalog');
  assert.equal(r.status, 500);
});
