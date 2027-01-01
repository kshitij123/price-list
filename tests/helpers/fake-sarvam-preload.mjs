// Preload (--import) for spawned servers in browser tests: replaces global
// fetch for api.sarvam.ai URLs with a deterministic fake. Scenario comes from
// env FAKE_SARVAM_SCENARIO: '' (default extract, completes immediately),
// 'pending' (stays pending; server timeout returns 202, client polls),
// 'godown' (availability extract), 'parse'.
const scenario = process.env.FAKE_SARVAM_SCENARIO || '';
const realFetch = globalThis.fetch;
const jobs = new Map();
let seq = 0;

const EXTRACT = {
  customer_name: 'Mukesh Kumar',
  line_items: [
    { description: '12 module plate', size: '12 module', quantity: 2 },
    { description: '6A switch', size: '6A', quantity: 5 },
    { description: 'Holder', size: null, quantity: 18 },
  ],
};
const GODOWN = {
  line_items: [
    { description: '12 module plate', quantity: 2 },
    { description: '6A switch', quantity: 3 },
    { description: 'Holder', quantity: 18 },
  ],
};
const PARSE_MD = 'Mukesh Kumar\nName: ___\n| 1 | Holder | 18 |\n| 2 | 6A switch | 5 |\n';

function resp(obj, status = 200) {
  return new Response(typeof obj === 'string' ? obj : JSON.stringify(obj), {
    status, headers: { 'content-type': 'application/json' },
  });
}

globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  if (!u.includes('api.sarvam.ai')) return realFetch(url, init);
  const method = (init.method || 'GET').toUpperCase();
  let m = u.match(/\/job\/(extract|parse)$/);
  if (m && method === 'POST') {
    const id = `job-${m[1]}-${++seq}`;
    jobs.set(id, { kind: m[1], polls: 0 });
    return resp({ job_id: id, status: 'pending' }, 201);
  }
  m = u.match(/\/job\/([\w-]+)\/status$/);
  if (m) {
    const job = jobs.get(m[1]);
    if (job) job.polls++;
    const st = scenario === 'pending' ? 'pending' : 'completed';
    return resp({ status: st });
  }
  m = u.match(/\/job\/([\w-]+)\/results$/);
  if (m) {
    const job = jobs.get(m[1]);
    if (scenario === 'parse' || job?.kind === 'parse') return resp({ pages: [{ blocks: [{ markdown: PARSE_MD }] }] });
    if (scenario === 'godown') return resp({ result: GODOWN, annotations: {} });
    return resp({ result: EXTRACT, annotations: {} });
  }
  return resp({}, 404);
};
