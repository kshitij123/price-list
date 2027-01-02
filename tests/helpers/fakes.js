// Shared test harness: fake Sarvam, fake Blob store, DLP verifier generator,
// makeApp (in-process createApp) and makeServer (spawned real Node server).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { randomBytes, scryptSync } from 'node:crypto';
import { createApp } from '../../server/app.js';
import { createRepositories } from '../../server/repositories/index.js';
import { buildCatalog } from '../fixtures/catalog.js';

export const TEST_PIN = '482913';
export const TEST_DLP_PIN = '1234567890';
export const TEST_SECRET = 'test-session-secret-0123456789abcdef';
export const TEST_SARVAM_KEY = 'test-key';

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));

// ---------- DLP verifier (same scrypt params as scripts/set-dlp-pin.js) ----------
let cachedDlp = null;
export function dlpVerifierFor(pin = TEST_DLP_PIN) {
  if (!cachedDlp || cachedDlp.pin !== pin) {
    const salt = randomBytes(16).toString('hex');
    const hash = scryptSync(pin, salt, 32, { N: 65536, maxmem: 128 * 1024 * 1024 }).toString('hex');
    cachedDlp = { pin, verifier: { salt, hash } };
  }
  return cachedDlp.verifier;
}

// ---------- fake Sarvam ----------
function fakeResponse(obj, status = 200) {
  return {
    ok: status < 400, status,
    json: async () => clone(obj),
    text: async () => (typeof obj === 'string' ? obj : JSON.stringify(obj)),
  };
}

/**
 * script: {
 *   pendingTimes (status polls before completed), finalStatus ('completed'|'failed'),
 *   submitStatus (error status for POST submit), submitNoJobId,
 *   networkError (throw on submit), statusErrorStatus (error on status poll),
 *   extractResult {customer_name, line_items}, parseMarkdown (string),
 *   resultsErrorStatus
 * }
 */
export function fakeSarvam(script = {}) {
  const calls = [];
  const jobs = new Map();
  let n = 0;
  const pendingTimes = () => script.pendingTimes ?? 0; // read live: tests may mutate the script
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    calls.push({ url: u, method: init.method || 'GET', headers: init.headers || {}, body: init.body });
    if (script.networkError) throw new Error('network boom');
    let m = u.match(/\/job\/(extract|parse)$/);
    if (m && (init.method || 'GET') === 'POST') {
      if (script.submitStatus) return fakeResponse({ message: script.submitBody || 'error' }, script.submitStatus);
      const jobId = `job-${m[1]}-${++n}`;
      jobs.set(jobId, { kind: m[1], polls: 0 });
      if (script.submitNoJobId) return fakeResponse({ status: 'pending' }, 201);
      return fakeResponse({ job_id: jobId, status: 'pending' }, 201);
    }
    m = u.match(/\/job\/([\w-]+)\/status$/);
    if (m) {
      if (script.statusErrorStatus) return fakeResponse({ message: 'status error' }, script.statusErrorStatus);
      const job = jobs.get(m[1]) || { kind: 'extract', polls: 0 };
      job.polls++;
      const st = job.polls <= pendingTimes() ? 'pending' : (script.finalStatus || 'completed');
      return fakeResponse({ status: st });
    }
    m = u.match(/\/job\/([\w-]+)\/results$/);
    if (m) {
      if (script.resultsErrorStatus) return fakeResponse({ message: 'results error' }, script.resultsErrorStatus);
      const job = jobs.get(m[1]);
      if (job?.kind === 'parse' || script.forceKind === 'parse') {
        const md = script.parseMarkdown ?? 'Holder — 2\n';
        return fakeResponse({ pages: [{ blocks: [{ markdown: md }] }] });
      }
      if (script.bareResults) return fakeResponse(script.extractResult ?? DEFAULT_EXTRACT);
      return fakeResponse({ result: script.extractResult ?? DEFAULT_EXTRACT, annotations: script.annotations || {} });
    }
    if (u.includes('/speech-to-text') && (init.method || 'GET') === 'POST') {
      if (script.sttStatus) return fakeResponse({ message: script.sttBody || 'stt error' }, script.sttStatus);
      return fakeResponse({ transcript: script.voiceTranscript ?? 'wire 6 se 4 kar do, plate hata do, 16A switch aur add karo' });
    }
    if (u.includes('/v2/chat/completions') && (init.method || 'GET') === 'POST') {
      if (script.chatStatus) return fakeResponse({ message: script.chatBody || 'chat error' }, script.chatStatus);
      if (Array.isArray(script.chatReplies) && script.chatReplies.length) {
        const reply = script.chatReplies.shift();
        const message = reply.toolCalls
          ? { content: reply.content || '', tool_calls: reply.toolCalls.map((tc, i) => ({ id: tc.id || `call-${i + 1}`, type: 'function', function: { name: tc.name, arguments: typeof tc.arguments === 'string' ? tc.arguments : JSON.stringify(tc.arguments || {}) } })) }
          : { content: reply.content ?? '' };
        return fakeResponse({ choices: [{ message }], usage: script.chatUsage ?? { prompt_tokens: 1500, completion_tokens: 120 } });
      }
      const content = script.chatText ?? JSON.stringify(script.voiceOps ?? { ops: [{ op: 'setQty', lineId: 'line-1', qty: 4 }], unmatched: [] });
      return fakeResponse({ choices: [{ message: { content } }], usage: script.chatUsage ?? { prompt_tokens: 1000, completion_tokens: 100 } });
    }
    return fakeResponse({}, 404);
  };
  return { fetchImpl, calls, jobs };
}

export const DEFAULT_EXTRACT = {
  customer_name: 'Mukesh Kumar',
  line_items: [
    { description: '12 module plate', size: '12 module', quantity: 2 },
    { description: '"', size: null, quantity: 1 },
    { description: '6A switch', size: '6A', quantity: '4+1=5' },
  ],
};

// ---------- fake Netlify Blob store (type-agnostic, deep-cloning) ----------
export function fakeBlobStore(seedData = {}) {
  const data = new Map(Object.entries(clone(seedData)));
  const etags = new Map();
  let seq = 0;
  const nextEtag = (k) => { const e = `"etag-${++seq}"`; etags.set(k, e); return e; };
  return {
    _data: data,
    async get(key) { return data.has(key) ? clone(data.get(key)) : null; },
    async set(key, value) { data.set(key, clone(value)); nextEtag(key); return etags.get(key); },
    async setJSON(key, value, opts = {}) {
      if (opts.onlyIfNew && data.has(key)) return; // first write wins
      data.set(key, clone(value)); nextEtag(key); return etags.get(key);
    },
    async getMetadata(key) { return data.has(key) ? { etag: etags.get(key) || nextEtag(key) } : null; },
    async delete(key) { data.delete(key); },
  };
}

// ---------- makeApp (in-process) ----------
let ipSeq = 0;
export function makeApp(overrides = {}) {
  const tmpDir = overrides.tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'pl-test-'));
  const catalogPath = path.join(tmpDir, 'catalog.json');
  const quotesPath = path.join(tmpDir, 'quotes.json');
  const catalogDoc = overrides.catalog ?? buildCatalog(overrides.catalogOpts || {});
  if (overrides.writeCatalog !== false) fs.writeFileSync(catalogPath, JSON.stringify(catalogDoc, null, 2));
  if (!fs.existsSync(quotesPath)) fs.writeFileSync(quotesPath, JSON.stringify({ quotes: [] }));

  const sarvam = overrides.sarvam ?? fakeSarvam(overrides.sarvamScript || {});
  const config = {
    dataSource: 'json', catalogPath, quotesPath,
    usagePath: path.join(tmpDir, 'sarvam-usage.json'),
    creditsBaselineRupees: 'creditsBaselineRupees' in overrides ? overrides.creditsBaselineRupees : 500,
    adminPin: overrides.adminPin ?? TEST_PIN,
    sessionSecret: overrides.sessionSecret ?? TEST_SECRET,
    sessionDays: overrides.sessionDays ?? 30,
    sarvamApiKey: overrides.sarvamApiKey ?? TEST_SARVAM_KEY,
    scanMode: overrides.scanMode ?? 'extract',
    scanPollMs: 1, scanTimeoutMs: overrides.scanTimeoutMs ?? 50,
    scanFetchImpl: sarvam.fetchImpl,
    voiceFetchImpl: sarvam.fetchImpl,
    dlpVerifier: overrides.dlpVerifier ?? dlpVerifierFor(),
    ...(overrides.config || {}),
  };
  const repos = createRepositories(config);
  const app = createApp({ repos, config });

  let token = null;
  const handle = async (method, p, { body, headers = {}, ip, rawBody, contentType } = {}) => {
    const url = new URL(p, 'http://localhost');
    const h = {};
    for (const [k, v] of Object.entries(headers)) h[k.toLowerCase()] = v;
    let b = rawBody ?? null;
    if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = contentType ?? 'application/json'; }
    else if (contentType) h['content-type'] = contentType;
    const res = await app.handle({ method, url, headers: h, body: b, ip: ip ?? `ip-${++ipSeq}` });
    const both = {};
    for (const [k, v] of Object.entries(res.headers || {})) { both[k] = v; both[k.toLowerCase()] = v; }
    return {
      status: res.status, headers: both,
      json: res.body === undefined ? null : safeParse(res.body),
      text: res.body === undefined ? '' : String(res.body),
    };
  };
  const api = {
    get: (p, o) => handle('GET', p, o),
    post: (p, body, o) => handle('POST', p, { ...o, body }),
    patch: (p, body, o) => handle('PATCH', p, { ...o, body }),
    put: (p, body, o) => handle('PUT', p, { ...o, body }),
    del: (p, o) => handle('DELETE', p, o),
    handle,
  };
  async function login(pin = TEST_PIN, ip) {
    const r = await api.post('/api/login', { pin }, { ip: ip ?? `ip-login-${++ipSeq}` });
    if (r.status === 200) token = r.json.token;
    return r;
  }
  const auth = () => ({ Authorization: `Bearer ${token}` });
  return { app, repos, config, api, handle, login, auth, sarvam, tmpDir, catalogPath, quotesPath, getToken: () => token };
}
function safeParse(s) { try { return JSON.parse(s); } catch { return null; } }

// ---------- makeServer (spawned real server/index.js) ----------
function freePort() {
  return new Promise((resolve, reject) => {
    import('node:net').then(({ default: net }) => {
      const s = net.createServer();
      s.once('error', reject);
      s.listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => resolve(p)); });
    });
  });
}

export async function makeServer(overrides = {}) {
  const tmpDir = overrides.tmpDir || fs.mkdtempSync(path.join(os.tmpdir(), 'pl-server-'));
  const catalogPath = path.join(tmpDir, 'catalog.json');
  const quotesPath = path.join(tmpDir, 'quotes.json');
  const catalogDoc = overrides.catalog ?? buildCatalog(overrides.catalogOpts || {});
  fs.writeFileSync(catalogPath, JSON.stringify(catalogDoc, null, 2));
  if (!fs.existsSync(quotesPath)) fs.writeFileSync(quotesPath, JSON.stringify({ quotes: [] }, null, 2));
  const port = await freePort();
  const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
  const env = {
    ...process.env,
    PORT: String(port), HOST: '127.0.0.1',
    ADMIN_PIN: overrides.adminPin ?? TEST_PIN,
    SESSION_SECRET: overrides.sessionSecret ?? TEST_SECRET,
    SARVAM_API_KEY: overrides.sarvamApiKey ?? TEST_SARVAM_KEY,
    SCAN_MODE: overrides.scanMode ?? 'extract',
    SCAN_POLL_MS: '1',
    SCAN_TIMEOUT_MS: String(overrides.scanTimeoutMs ?? 3000),
    CATALOG_PATH: catalogPath, QUOTES_PATH: quotesPath,
    USAGE_PATH: overrides.usagePath ?? path.join(tmpDir, 'sarvam-usage.json'),
    SARVAM_CREDITS_BASELINE_RUPEES: String(overrides.creditsBaselineRupees ?? 500),
    DATA_SOURCE: 'json',
    DLP_VERIFIER: JSON.stringify(overrides.dlpVerifier ?? dlpVerifierFor()),
  };
  if (overrides.fakeSarvamPreload) {
    env.NODE_OPTIONS = `--import ${path.join(root, 'tests/helpers/fake-sarvam-preload.mjs')}`;
    env.FAKE_SARVAM_SCENARIO = overrides.fakeSarvamPreload === true ? '' : String(overrides.fakeSarvamPreload);
  }
  const child = spawn(process.execPath, ['server/index.js'], { cwd: root, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let output = '';
  child.stdout.on('data', (d) => { output += d; });
  child.stderr.on('data', (d) => { output += d; });
  const baseUrl = `http://127.0.0.1:${port}`;
  const deadline = Date.now() + 15000;
  for (;;) {
    try { const r = await fetch(`${baseUrl}/api/health`); if (r.ok) break; } catch { /* retry */ }
    if (Date.now() > deadline) { child.kill('SIGKILL'); throw new Error(`server did not start: ${output}`); }
    await new Promise(r => setTimeout(r, 100));
  }
  let stopped = false;
  async function stop() {
    if (stopped) return; stopped = true;
    child.kill('SIGKILL');
    await new Promise(r => child.once('exit', r)).catch(() => {});
  }
  async function restart() { await stop(); stopped = false; /* callers re-spawn via makeServer with same tmpDir/catalog */ }
  return { baseUrl, port, tmpDir, catalogPath, quotesPath, child, stop, restart, output: () => output };
}

// HTTP sugar over a spawned server.
export function httpApi(baseUrl) {
  return {
    async req(method, p, { body, headers = {}, rawBody } = {}) {
      const h = { ...headers };
      let b = rawBody;
      if (body !== undefined) { b = JSON.stringify(body); h['content-type'] = 'application/json'; }
      const res = await fetch(`${baseUrl}${p}`, { method, headers: h, body: b });
      const text = await res.text();
      let json = null; try { json = JSON.parse(text); } catch { /* csv/html */ }
      return { status: res.status, headers: res.headers, json, text };
    },
  };
}

export function assertUnderTmp(p) {
  const t = fs.realpathSync(os.tmpdir());
  const rp = fs.realpathSync(path.dirname(p));
  if (!(rp === t || rp.startsWith(t + path.sep))) throw new Error(`path ${p} is not under tmp ${t}`);
}

// Restart a server on the same temp files (persistence tests).
export async function respawnServer(server, overrides = {}) {
  await server.stop();
  return makeServer({ tmpDir: server.tmpDir, catalog: JSON.parse(fs.readFileSync(server.catalogPath, 'utf8')), ...overrides, _reuse: true });
}
