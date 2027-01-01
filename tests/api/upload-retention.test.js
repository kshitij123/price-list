import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { sweepStaleUploads, startUploadRetention, UPLOAD_RETENTION_MS } from '../../server/lib/uploadRetention.js';

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'pl-retention-'));
const ageFile = (dir, name, ageMs) => {
  const f = path.join(dir, name);
  fs.writeFileSync(f, 'x');
  const t = new Date(Date.now() - ageMs);
  fs.utimesSync(f, t, t);
  return f;
};

test('retention is exactly 1 hour', () => {
  assert.equal(UPLOAD_RETENTION_MS, 60 * 60 * 1000);
});

test('sweep deletes files older than retention, keeps fresh files and subdirs; missing dir is a no-op', async () => {
  const dir = tmpDir();
  const oldFile = ageFile(dir, 'old-parchi.jpg', 2 * 60 * 60 * 1000);
  const freshFile = ageFile(dir, 'fresh-parchi.jpg', 5 * 60 * 1000);
  const sub = path.join(dir, 'subdir');
  fs.mkdirSync(sub);
  const oldInSub = ageFile(sub, 'old.jpg', 2 * 60 * 60 * 1000);

  const r = await sweepStaleUploads(dir);
  assert.deepEqual(r, { scanned: 2, deleted: 1 });
  assert.equal(fs.existsSync(oldFile), false);
  assert.equal(fs.existsSync(freshFile), true);
  assert.equal(fs.existsSync(oldInSub), true, 'subdirectory contents are never swept');

  const missing = await sweepStaleUploads(path.join(dir, 'does-not-exist'));
  assert.deepEqual(missing, { scanned: 0, deleted: 0 });
});

test('custom maxAgeMs is honored exactly (boundary)', async () => {
  const dir = tmpDir();
  const f = ageFile(dir, 'a.bin', 30 * 60 * 1000); // 30 min old
  assert.deepEqual(await sweepStaleUploads(dir, { maxAgeMs: 60 * 60 * 1000 }), { scanned: 1, deleted: 0 });
  assert.equal(fs.existsSync(f), true);
  assert.deepEqual(await sweepStaleUploads(dir, { maxAgeMs: 10 * 60 * 1000 }), { scanned: 1, deleted: 1 });
  assert.equal(fs.existsSync(f), false);
});

test('startUploadRetention sweeps immediately and on interval until stopped', async () => {
  const dir = tmpDir();
  ageFile(dir, 'stale.jpg', 2 * 60 * 60 * 1000);
  const sweeps = [];
  const retention = startUploadRetention({
    dir, intervalMs: 25,
    onSweep: (err, r) => { assert.equal(err, null); sweeps.push(r); },
  });
  await new Promise((r) => setTimeout(r, 120));
  retention.stop();
  assert.ok(sweeps.length >= 2, `immediate + interval sweeps ran (${sweeps.length})`);
  assert.equal(sweeps[0].deleted, 1, 'startup sweep deleted the stale file');
  assert.equal(fs.existsSync(path.join(dir, 'stale.jpg')), false);
  const count = sweeps.length;
  await new Promise((r) => setTimeout(r, 80));
  assert.equal(sweeps.length, count, 'no sweeps after stop()');
});
