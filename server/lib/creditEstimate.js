/**
 * Estimated Sarvam credit spend (₹, excl. GST). Sarvam exposes NO balance API
 * for the core platform — balance lives only on the dashboard — so the ticker
 * is an estimate: a baseline balance (set by the shopkeeper from the dashboard,
 * env SARVAM_CREDITS_BASELINE_RUPEES) minus what THIS server tracked spending
 * since that baseline. Usage from other apps/workspaces on the same Sarvam
 * organisation is not counted. Prices: Sarvam public pay-as-you-go rates
 * (docs.sarvam.ai/api/getting-started/pricing; Document AI per-page from the
 * scan spike), all overridable here in one place when Sarvam revises them.
 */
export const SARVAM_PRICES_INR = {
  scanParsePerPage: 0.5,
  scanExtractPerPage: 1,
  sttPerMinute: 0.49,
  chatInputPerMillionTokens: 10,
  chatCachedPerMillionTokens: 0.25, // sarvam-105b-conversations cached input, docs.sarvam.ai pricing page (checked Phase 7)
  chatOutputPerMillionTokens: 25,
};

export const emptyUsageTotals = () => ({
  scanParsePages: 0,
  scanExtractPages: 0,
  sttSeconds: 0,
  chatInputTokens: 0,
  chatCachedTokens: 0,
  chatOutputTokens: 0,
});

const round2 = (n) => Math.round(n * 100) / 100;

/** Rupee cost breakdown for a totals object. */
export function usageCost(totals, prices = SARVAM_PRICES_INR) {
  const t = { ...emptyUsageTotals(), ...(totals || {}) };
  const scan = t.scanParsePages * prices.scanParsePerPage + t.scanExtractPages * prices.scanExtractPerPage;
  const stt = (t.sttSeconds / 60) * prices.sttPerMinute;
  const cached = Math.min(t.chatCachedTokens || 0, t.chatInputTokens || 0);
  const chat = ((t.chatInputTokens - cached) / 1e6) * prices.chatInputPerMillionTokens
    + (cached / 1e6) * (prices.chatCachedPerMillionTokens ?? prices.chatInputPerMillionTokens)
    + (t.chatOutputTokens / 1e6) * prices.chatOutputPerMillionTokens;
  return {
    scanRupees: round2(scan),
    sttRupees: round2(stt),
    chatRupees: round2(chat),
    totalRupees: round2(scan + stt + chat),
  };
}

/**
 * @param {{baselineRupees: number|null, totals: object}} state
 * low = remaining <= max(₹50, 10% of baseline); exhausted = remaining <= 0.
 */
export function estimateCredits(state, prices = SARVAM_PRICES_INR) {
  const baselineRupees = state?.baselineRupees > 0 ? Number(state.baselineRupees) : null;
  const usedRupees = usageCost(state?.totals, prices).totalRupees;
  const estimatedRupees = baselineRupees == null ? null : round2(baselineRupees - usedRupees);
  return {
    configured: baselineRupees != null,
    baselineRupees,
    usedRupees,
    estimatedRupees,
    exhausted: estimatedRupees != null && estimatedRupees <= 0,
    low: estimatedRupees != null && estimatedRupees <= Math.max(50, baselineRupees * 0.1),
    prices,
  };
}
