import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { makeApp } from '../helpers/fakes.js';
import { updateSheet } from '../fixtures/sheets.js';
import { IDS } from '../fixtures/catalog.js';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', '..');
function runCli(script, args, env) {
  return spawnSync(process.execPath, [script, ...args], {
    cwd: root, encoding: 'utf8',
    env: { ...process.env, ...env },
  });
}

test('CLI import --dry-run reports and saves nothing; apply saves (exit codes + summary)', () => {
  const a = makeApp({ writeCatalog: true });
  const env = { CATALOG_PATH: a.catalogPath, QUOTES_PATH: a.quotesPath, SARVAM_API_KEY: 'test-key' };
  const sheetPath = path.join(a.tmpDir, 'sheet.csv');
  fs.writeFileSync(sheetPath, updateSheet());

  const dry = runCli('scripts/import-csv.js', [sheetPath, '--dry-run'], env);
  assert.equal(dry.status, 0, dry.stderr);
  assert.match(dry.stdout, /1 updated \(1 price changes\)/);
  assert.match(dry.stdout, /Dry run: nothing saved/);
  let doc = JSON.parse(fs.readFileSync(a.catalogPath, 'utf8'));
  assert.equal(doc.products.find(p => p.id === IDS.def).prices.at(-1).amount, 600);

  const applied = runCli('scripts/import-csv.js', [sheetPath], env);
  assert.equal(applied.status, 0, applied.stderr);
  assert.match(applied.stdout, /Saved to/);
  doc = JSON.parse(fs.readFileSync(a.catalogPath, 'utf8'));
  assert.equal(doc.products.find(p => p.id === IDS.def).prices.at(-1).amount, 650);
});

test('CLI import with bad sheet exits 1 and saves nothing', () => {
  const a = makeApp();
  const env = { CATALOG_PATH: a.catalogPath, SARVAM_API_KEY: 'test-key' };
  const sheetPath = path.join(a.tmpDir, 'bad.csv');
  fs.writeFileSync(sheetPath, 'brand,name,customer_price\nAlpha,Thing,100\n');
  const r = runCli('scripts/import-csv.js', [sheetPath], env);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Nothing was saved/);
});

test('CLI export writes expected CSV with BOM', () => {
  const a = makeApp();
  const env = { CATALOG_PATH: a.catalogPath, SARVAM_API_KEY: 'test-key' };
  const out = path.join(a.tmpDir, 'export.csv');
  const r = runCli('scripts/export-csv.js', [out], env);
  assert.equal(r.status, 0, r.stderr);
  const text = fs.readFileSync(out, 'utf8');
  assert.ok(text.startsWith('﻿'));
  assert.ok(text.includes('ALP-SW-600'));
  assert.match(r.stdout, /Wrote/);
});

test('CLI import without file exits 1 with usage', () => {
  const r = runCli('scripts/import-csv.js', [], { SARVAM_API_KEY: 'test-key' });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage/);
});
