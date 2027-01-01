#!/usr/bin/env node
// Spike: run Sarvam Parse AND Extract on receipt1-3.jpg, score vs ground truth.
// Usage: node scripts/scan-spike.mjs [--parse-only|--extract-only] [--no-write]
// Photos stay local (gitignored); only scores + lines are printed/written.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../server/config.js';
import { createScanService } from '../server/services/scanService.js';
import { scoreLines } from '../public/js/scanParse.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const mode = process.argv.includes('--parse-only') ? 'parse' : process.argv.includes('--extract-only') ? 'extract' : 'both';
if (!config.sarvamApiKey) { console.error('No SARVAM_API_KEY (check .env.local or env)'); process.exit(1); }
const files = [1, 2, 3].map((n) => {
  const p = path.join(root, `receipt${n}.jpg`);
  return { name: `receipt${n}.jpg`, buffer: fs.readFileSync(p), type: 'image/jpeg' };
});
const expected = JSON.parse(fs.readFileSync(path.join(root, 'scripts/scan-ground-truth.json'), 'utf8')).lines;
const svc = createScanService({ apiKey: config.sarvamApiKey, pollMs: 4000, timeoutMs: 300000 });
const out = { at: new Date().toISOString(), modes: {} };

for (const kind of mode === 'both' ? ['parse', 'extract'] : [mode]) {
  console.log(`\n=== ${kind.toUpperCase()} (3 pages) ===`);
  try {
    const r = kind === 'parse' ? await svc.parse(files) : await svc.extract(files);
    if (r.pending) { console.log('still pending after timeout, jobId', r.jobId); out.modes[kind] = { pending: r.jobId }; continue; }
    console.log('lines:\n' + r.lines.map((l, i) => `${i + 1}. ${l.text} [${l.size || ''}] qty=${l.qty} ${l.warnings.join(',')}`).join('\n'));
    if (r.markdown) console.log('--- markdown (first 1500) ---\n' + r.markdown.slice(0, 1500));
    const score = scoreLines(r.lines, expected);
    console.log(`SCORE ${kind}: name ${score.nameMatch}/${score.expected} qty ${score.qtyMatch}/${score.expected} pct ${score.pct}%`);
    out.modes[kind] = { lines: r.lines, score: { nameMatch: score.nameMatch, qtyMatch: score.qtyMatch, pct: score.pct, predicted: score.predicted } };
  } catch (e) {
    console.log(`SCORE ${kind}: FAILED ${e.status || ''} ${e.message}`);
    out.modes[kind] = { error: e.message, code: e.code };
  }
}
const winner = ['parse', 'extract'].filter((k) => out.modes[k]?.score)
  .sort((a, b) => out.modes[b].score.pct - out.modes[a].score.pct)[0] || null;
out.winner = winner;
console.log('\nWINNER:', winner || 'none');
if (!process.argv.includes('--no-write')) {
  fs.writeFileSync(path.join(root, 'scripts/scan-spike-results.json'), JSON.stringify(out, null, 2));
  console.log('wrote scripts/scan-spike-results.json');
}
