import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

test('voice-eval cases: 52 cases (40 original + 12 numbered-name) against a 10-line parchi', () => {
  const p = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..', 'scripts/voice-eval-cases.json');
  const data = JSON.parse(fs.readFileSync(p, 'utf8'));
  assert.equal(data.parchi.lines.length, 10);
  assert.equal(data.cases.length, 52);
  const byLang = {};
  for (const c of data.cases) byLang[c.lang] = (byLang[c.lang] || 0) + 1;
  assert.deepEqual(byLang, { hindi: 18, hinglish: 20, english: 14 });
  for (const c of data.cases) {
    assert.ok(c.transcript && c.expected?.length >= 1, `case ${c.id}`);
  }
  const script = fs.readFileSync(path.resolve(path.dirname(p), 'voice-eval.mjs'), 'utf8');
  assert.ok(script.includes('maxRupees') && script.includes('wrongDeletes'), 'script enforces spend cap + wrong-delete gate');
});
