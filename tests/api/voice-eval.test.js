import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('voice-eval cases: 40 cases, 15 hindi / 15 hinglish / 10 english against an 8-line parchi', () => {
  const p = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'scripts/voice-eval-cases.json');
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(data.parchi.lines.length, 8);
  assert.equal(data.cases.length, 40);
  const byLang = {};
  for (const c of data.cases) byLang[c.lang] = (byLang[c.lang] || 0) + 1;
  assert.deepEqual(byLang, { hindi: 15, hinglish: 15, english: 10 });
  for (const c of data.cases) {
    assert.ok(c.transcript && c.expected?.length >= 1, `case ${c.id}`);
  }
  const script = fs.readFileSync(path.resolve(path.dirname(p), 'voice-eval.mjs'), 'utf8');
  assert.ok(script.includes('maxRupees') && script.includes('wrongDeletes'), 'script enforces spend cap + wrong-delete gate');
});
