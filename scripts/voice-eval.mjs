#!/usr/bin/env node
// Live Sarvam eval (gate: >=47/52 with the 12 numbered-name cases, zero wrong deletes/quantities).
// Usage: node scripts/voice-eval.mjs [--model sarvam-105b] [--max-rupees 5]
// Reads SARVAM_API_KEY via server/config.js (.env.local or env), like scan-spike.
// Stops if estimated spend passes the cap. Prints per-case pass/fail, calls, tokens, ₹.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import config from '../server/config.js';
import { createRepositories } from '../server/repositories/index.js';
import { createCatalogService } from '../server/services/catalogService.js';
import { createVoiceService } from '../server/services/voiceService.js';
import { createVoiceInventory } from '../server/services/voice/inventory.js';
import { usageCost, emptyUsageTotals } from '../server/lib/creditEstimate.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
if (!config.sarvamApiKey) { console.error('No SARVAM_API_KEY (check .env.local or env) — live eval not run'); process.exit(2); }
const modelArg = process.argv.includes('--model') ? process.argv[process.argv.indexOf('--model') + 1] : null;
const maxRupees = process.argv.includes('--max-rupees') ? Number(process.argv[process.argv.indexOf('--max-rupees') + 1]) : 5;
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1].split(',').map(Number) : null;

const data = JSON.parse(fs.readFileSync(path.join(root, 'scripts/voice-eval-cases.json'), 'utf8'));
const repos = createRepositories({ ...config, dataSource: 'json' });
const catalog = createCatalogService(repos.products);
const inventory = createVoiceInventory(catalog);
const totals = emptyUsageTotals();
const usageEvents = [];
const voice = createVoiceService({
  apiKey: config.sarvamApiKey,
  chatModel: modelArg || config.sarvamVoiceModel,
  inventory,
  onUsage: (e) => {
    usageEvents.push(e);
    if (e.type === 'chat') { totals.chatInputTokens += e.inputTokens || 0; totals.chatOutputTokens += e.outputTokens || 0; totals.chatCachedTokens += e.cachedTokens || 0; }
    if (e.type === 'stt') totals.sttSeconds += e.seconds || 0;
  },
});

const lineIndexOf = (op) => {
  const i = data.parchi.lines.findIndex((l) => l.id === op.lineId);
  return i < 0 ? null : i + 1;
};
function matchExpected(exp, act) {
  if (exp.op !== act.op) return false;
  if (exp.line != null && lineIndexOf(act) !== exp.line) return false;
  if (exp.qty != null && act.qty !== exp.qty) return false;
  if (exp.stage != null && act.stage !== exp.stage) return false;
  if (exp.tier != null && act.tier !== exp.tier) return false;
  if (exp.rate != null && act.rate !== exp.rate) return false;
  if (exp.textIncludes) {
    const hay = `${act.text || ''} ${act.productId || ''}`.toLowerCase();
    if (!exp.textIncludes.some((t) => hay.includes(String(t).toLowerCase()))) return false;
  }
  return true;
}

let pass = 0, wrongDeletes = 0, wrongQuantities = 0, totalCalls = 0;
const results = [];
for (const c of data.cases) {
  if (only && !only.includes(c.id)) continue;
  const beforeSpend = usageCost(totals).totalRupees;
  if (beforeSpend > maxRupees) { console.log(`STOP: spend ₹${beforeSpend} > cap ₹${maxRupees}`); break; }
  const chatBefore = usageEvents.filter((e) => e.type === 'chat').length;
  let result, error = null;
  try { result = await voice.agentTurn({ transcript: c.transcript, context: data.parchi }); }
  catch (e) { error = e.message; }
  const calls = usageEvents.filter((e) => e.type === 'chat').length - chatBefore;
  totalCalls += calls;
  const ops = result?.ops || [];
  // Ask-status: evaluate the first option's ops
  const evalOps = result?.status === 'ask' ? (result.options?.[0]?.ops || []) : ops;
  const expectedDeletes = new Set(c.expected.filter((e) => e.op === 'removeLine').map((e) => e.line));
  const caseWrongDeletes = evalOps.filter((o) => o.op === 'removeLine' && !expectedDeletes.has(lineIndexOf(o))).length;
  wrongDeletes += caseWrongDeletes;
  const expectedQty = new Map(c.expected.filter((e) => e.op === 'setQty').map((e) => [e.line, e.qty]));
  wrongQuantities += evalOps.filter((o) => o.op === 'setQty' && expectedQty.has(lineIndexOf(o)) && o.qty !== expectedQty.get(lineIndexOf(o))).length;
  const allMatched = c.expected.every((e) => evalOps.some((a) => matchExpected(e, a)));
  const ok = !error && result?.status !== 'none' && allMatched && evalOps.length === c.expected.length && caseWrongDeletes === 0;
  if (ok) pass += 1;
  const spend = usageCost(totals).totalRupees;
  results.push({ id: c.id, lang: c.lang, ok, calls, ops: evalOps, error, reply: result?.reply || '' });
  console.log(`${ok ? 'PASS' : 'FAIL'} #${c.id} [${c.lang}] calls=${calls} ${c.transcript} -> ${JSON.stringify(evalOps)}${error ? ` ERR ${error}` : ''}`);
}
const run = results.length;
const spend = usageCost(totals).totalRupees;
console.log(`\nRESULT: ${pass}/${run} pass (gate: >=47/52, zero wrong deletes), wrongDeletes=${wrongDeletes}, wrongQuantities=${wrongQuantities}, chatCalls=${totalCalls}, tokens in=${totals.chatInputTokens} (cached=${totals.chatCachedTokens}) out=${totals.chatOutputTokens}, spend=₹${spend}`);
console.log(`spend per command: ₹${run ? (spend / run).toFixed(4) : '0'}`);
const out = { at: new Date().toISOString(), model: modelArg || config.sarvamVoiceModel, pass, run, wrongDeletes, wrongQuantities, spendRupees: spend, totals, results };
fs.writeFileSync(path.join(root, 'scripts/voice-eval-results.json'), JSON.stringify(out, null, 2));
console.log('wrote scripts/voice-eval-results.json');
const gate = run === 52 ? 47 : Math.ceil(run*0.9);
process.exit(pass >= gate && wrongDeletes === 0 && wrongQuantities === 0 ? 0 : 1);
