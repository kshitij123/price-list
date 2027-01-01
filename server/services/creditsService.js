/**
 * Estimated Sarvam credits for the always-visible ticker.
 * Sarvam has no balance API, so: baseline (env SARVAM_CREDITS_BASELINE_RUPEES,
 * read off the Sarvam dashboard by the shopkeeper) minus tracked spend on THIS
 * server. Changing the env baseline (top-up / recalibration) resets the tracked
 * totals on next use. Recording never throws into scan/voice paths.
 *
 * Cost discipline: snapshot() is served from an in-memory cache after the
 * first load — ticker polls cost no disk/Blob reads and never call Sarvam
 * (₹0 tokens). Records still persist through the repo and refresh the cache.
 * `enabled` = Sarvam key present on this server; the ticker shows whenever it
 * is true (even at ₹0 tracked) and hides only when Sarvam is not set up.
 * (On multi-instance hosts another instance's spend appears here on this
 * instance's next record/restart — it is an estimate by design.)
 */
import { estimateCredits, emptyUsageTotals } from '../lib/creditEstimate.js';

const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

function applyEvent(totals, event) {
  const t = { ...emptyUsageTotals(), ...totals };
  switch (event?.type) {
    case 'scanParse': t.scanParsePages += num(event.pages); break;
    case 'scanExtract': t.scanExtractPages += num(event.pages); break;
    case 'stt': t.sttSeconds += num(event.seconds); break;
    case 'chat':
      t.chatInputTokens += num(event.inputTokens);
      t.chatOutputTokens += num(event.outputTokens);
      break;
    default: break;
  }
  return t;
}

function createCreditsService({ repo, baselineRupees = null, enabled = true } = {}) {
  const baseline = baselineRupees > 0 ? Number(baselineRupees) : null;
  let cached = null;
  let loading = null;

  // Load + reconcile once: if the env baseline changed vs the stored snapshot,
  // the tracked totals belong to the old baseline — reset them.
  const load = () => {
    if (cached) return Promise.resolve(cached);
    loading ||= (async () => {
      let state = await repo.getState();
      if (baseline && state.baselineRupees !== baseline) {
        state = await repo.update(async () => ({
          baselineRupees: baseline, totals: emptyUsageTotals(), updatedAt: new Date().toISOString(),
        }));
      }
      cached = state;
      return cached;
    })();
    return loading;
  };

  async function record(event) {
    try {
      await load();
      cached = await repo.update(async (state) => ({
        baselineRupees: baseline ?? state.baselineRupees,
        totals: applyEvent(state.totals, event),
        updatedAt: new Date().toISOString(),
      }));
    } catch (err) {
      console.error('credits tracking failed:', err.message);
    }
  }

  async function snapshot() {
    const state = await load();
    const effective = { ...state, baselineRupees: baseline ?? state.baselineRupees };
    return {
      enabled,
      ...estimateCredits(effective),
      totals: effective.totals,
      updatedAt: state.updatedAt,
      note: 'andaaza — dashboard balance hi asal hai',
    };
  }

  return { record, snapshot };
}

export { createCreditsService };
