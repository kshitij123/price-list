// In-memory per-IP sliding-window rate limiter for the no-PIN Sarvam proxies.
export function createRateLimiter({ limit = 60, windowMs = 10 * 60 * 1000, message = 'Bahut zyada try ho gaya — thodi der baad phir karein' } = {}) {
  const hits = new Map();
  return function check(ip) {
    const key = String(ip || 'unknown');
    const now = Date.now();
    const arr = (hits.get(key) || []).filter((t) => now - t < windowMs);
    if (arr.length >= limit) { hits.set(key, arr); return { limited: true, status: 429, message }; }
    arr.push(now);
    hits.set(key, arr);
    return { limited: false };
  };
}
