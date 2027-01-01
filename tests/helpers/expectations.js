// Black-box assertion helpers shared by API suites.
import assert from 'node:assert/strict';

export const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Expected tier prices from fixture numbers (never copied from impl output). */
export function expectedPrices(customer, discounts, fixedRates = {}) {
  const out = { customer: customer ?? null };
  for (const t of ['retailer', 'distributor', 'premium']) {
    out[t] = fixedRates[t] ?? (customer == null ? null : round2(customer * (1 - discounts[t] / 100)));
  }
  return out;
}

/** Deep-scan parsed JSON for forbidden keys (dlp/cost/margin/landing). */
export function findForbiddenKeys(value, path = '$', hits = []) {
  if (Array.isArray(value)) { value.forEach((v, i) => findForbiddenKeys(v, `${path}[${i}]`, hits)); return hits; }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (/dlp|landing|margin|cost/i.test(k)) hits.push(`${path}.${k}`);
      findForbiddenKeys(v, `${path}.${k}`, hits);
    }
  }
  return hits;
}

export function assertNoLeak(json, label = 'response') {
  const hits = findForbiddenKeys(json);
  assert.deepEqual(hits, [], `${label} leaks sensitive keys: ${hits.join(', ')}`);
}

export function assertSecretAbsent(text, secret) {
  assert.ok(!String(text).includes(secret), 'response must not contain the Sarvam API key');
}
