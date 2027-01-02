/**
 * Sarvam credits estimate for the ticker (no balance API exists; tracked
 * spend). No PIN needed — it only ever shows our own estimate.
 */

function createCreditsRoutes(ctx) {
  const { credits, json } = ctx;
  return async (req) => {
    if (req.url.pathname === '/api/credits' && req.method === 'GET') {
      const snap = credits ? await credits.snapshot() : { enabled: false, configured: false, baselineRupees: null, usedRupees: 0, estimatedRupees: null, exhausted: false, low: false, totals: null, updatedAt: null };
      return json(200, snap, { 'Cache-Control': 'no-store' });
    }
    return undefined;
  };
}

export { createCreditsRoutes };
