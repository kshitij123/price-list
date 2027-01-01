/**
 * Estimated Sarvam credits for the always-visible ticker.
 * Sarvam has no balance API, so: baseline (env SARVAM_CREDITS_BASELINE_RUPEES,
 * read off the Sarvam dashboard by the shopkeeper) minus tracked spend on THIS
 * server. Changing the env baseline (top-up / recalibration) resets the tracked
 * totals on next use. Recording never throws into scan/voice paths.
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

function createCreditsService({ repo, baselineRupees = null } = {}) {
  const baseline = baselineRupees > 0 ? Number(baselineRupees) : null;
  let ready = null;

  // One-time reconcile: if the env baseline changed vs the stored snapshot,
  // the tracked totals belong to the old baseline — reset them.
  const ensureReady = () => {
    ready ||= (async () => {
      if (!baseline) return;
      await repo.update(async (state) => (state.baselineRupees === baseline
        ? state
        : { baselineRupees: baseline, totals: emptyUsageTotals(), updatedAt: new Date().toISOString() }));
    })();
    return ready;
  };

  async function record(event) {
    try {
      await ensureReady();
      await repo.update(async (state) => ({
        baselineRupees: baseline ?? state.baselineRupees,
        totals: applyEvent(state.totals, event),
        updatedAt: new Date().toISOString(),
      }));
    } catch (err) {
      console.error('credits tracking failed:', err.message);
    }
  }

  async function snapshot() {
    await ensureReady();
    const state = await repo.getState();
    const effective = { ...state, baselineRupees: baseline ?? state.baselineRupees };
    return {
      ...estimateCredits(effective),
      totals: effective.totals,
      updatedAt: state.updatedAt,
      note: 'andaaza — dashboard balance hi asal hai',
    };
  }

  return { record, snapshot };
}

export { createCreditsService };
