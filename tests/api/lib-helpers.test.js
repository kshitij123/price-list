import { test } from 'node:test';
import assert from 'node:assert/strict';
import { envNumber, positiveNumberOrNull } from '../../server/lib/env.js';
import { HttpError, ServiceError, ValidationError } from '../../server/lib/errors.js';
import { ScanError } from '../../server/services/scanService.js';
import { VoiceError } from '../../server/services/voiceService.js';
import { ValidationError as AdminValidationError } from '../../server/services/adminService.js';
import { clampInt, today, decodePages } from '../../server/lib/http.js';
import { createUsageRepo } from '../../server/repositories/index.js';
import { JsonSarvamUsageRepository } from '../../server/repositories/JsonSarvamUsageRepository.js';
import { GistSarvamUsageRepository } from '../../server/repositories/GistSarvamUsageRepository.js';

test('envNumber: parses, falls back on unset/garbage/zero', () => {
  const prev = process.env.TEST_NUM_X;
  try {
    delete process.env.TEST_NUM_X;
    assert.equal(envNumber('TEST_NUM_X', 30), 30);
    process.env.TEST_NUM_X = '45';
    assert.equal(envNumber('TEST_NUM_X', 30), 45);
    process.env.TEST_NUM_X = 'abc';
    assert.equal(envNumber('TEST_NUM_X', 30), 30);
    process.env.TEST_NUM_X = '0';
    assert.equal(envNumber('TEST_NUM_X', 30), 30);
  } finally {
    if (prev === undefined) delete process.env.TEST_NUM_X; else process.env.TEST_NUM_X = prev;
  }
});

test('positiveNumberOrNull: positive value or null', () => {
  const prev = process.env.TEST_POS_X;
  try {
    process.env.TEST_POS_X = '500';
    assert.equal(positiveNumberOrNull('TEST_POS_X'), 500);
    process.env.TEST_POS_X = '0';
    assert.equal(positiveNumberOrNull('TEST_POS_X'), null);
    process.env.TEST_POS_X = '-5';
    assert.equal(positiveNumberOrNull('TEST_POS_X'), null);
    delete process.env.TEST_POS_X;
    assert.equal(positiveNumberOrNull('TEST_POS_X'), null);
  } finally {
    if (prev === undefined) delete process.env.TEST_POS_X; else process.env.TEST_POS_X = prev;
  }
});

test('errors: ScanError/VoiceError keep status/code/message via ServiceError; ValidationError re-exported from adminService', () => {
  const s = new ScanError(402, 'no credits', 'credits');
  assert.ok(s instanceof ServiceError);
  assert.equal(s.status, 402);
  assert.equal(s.code, 'credits');
  assert.equal(s.message, 'no credits');
  const v = new VoiceError(413, 'too large', 'audio_too_large');
  assert.ok(v instanceof ServiceError);
  assert.equal(v.status, 413);
  assert.equal(v.code, 'audio_too_large');
  assert.equal(new HttpError(415, 'Send JSON').status, 415);
  assert.equal(AdminValidationError, ValidationError);
});

test('http helpers: clampInt bounds/default, today shape, decodePages rejects bad input', () => {
  assert.equal(clampInt('5', 1, 500, 100), 5);
  assert.equal(clampInt('9999', 1, 500, 100), 500);
  assert.equal(clampInt('-3', 0, 10, 7), 0);
  assert.equal(clampInt('x', 1, 500, 100), 100);
  assert.match(today(), /^\d{4}-\d{2}-\d{2}$/);
  assert.throws(() => decodePages([]), (e) => e instanceof HttpError && e.status === 400);
  assert.throws(() => decodePages([{ dataUrl: 'data:image/gif;base64,AAAA' }]), /not a JPEG\/PNG photo/);
});

test('createUsageRepo: gist when id+token set, JSON file otherwise', () => {
  const gist = createUsageRepo({ usageGistId: 'g1', githubToken: 'tok', quotesPath: '/tmp/q/quotes.json' });
  assert.ok(gist instanceof GistSarvamUsageRepository);
  const json = createUsageRepo({ quotesPath: '/tmp/q/quotes.json' });
  assert.ok(json instanceof JsonSarvamUsageRepository);
});
