/**
 * Estimated Sarvam credits for the always-visible ticker.
 * Sarvam has no balance API, so: baseline (env SARVAM_CREDITS_BASELINE_RUPEES,
 * read off the Sarvam dashboard by the shopkeeper) minus tracked spend on THIS
 * server. The env value is an ANCHOR ("remaining was ₹X when I set this"), not
 * a starting balance to restore: it is applied once (stored as
 * anchorBaselineRupees) and the same env value on later redeploys is ignored,
 * so tracked spend is never resurrected. Changing the env to a NEW dashboard
 * reading re-anchors by lifting the stored baseline by the spend tracked so
 * far — totals are preserved, estimated = new reading − spend since. NOTE the
 * state file must survive redeploys (persistent disk / Netlify Blobs); on an
 * ephemeral disk it is wiped and spend since the anchor is lost regardless.
 * Recording never throws into scan/voice paths.
 *
 * Cost discipline: snapshot() is served from an in-memory cache after the
 * first load — ticker polls cost no disk/Blob reads and never call Sarvam
 * (₹0 tokens). Records still persist through the repo and refresh the cache.
 * `enabled` = Sarvam key present on this server; the ticker shows whenever it
 * is true (even at ₹0 tracked) and hides only when Sarvam is not set up.
 * (On multi-instance hosts another instance's spend appears here on this
 * instance's next record/restart — it is an estimate by design.)
 */
import { estimateCredits, emptyUsageTotals, usageCost } from '../lib/creditEstimate.js';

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

  // Load + reconcile once against the env anchor:
  // - no anchor stored yet -> seed: stored baseline = env (+ spend already
  //   tracked in spend-only mode, so estimated starts at the env reading).
  // - env == stored anchor -> do nothing. This is the redeploy case: the same
  //   env value must never re-apply and undo spend tracked since.
  // - env != stored anchor -> shopkeeper set a NEW dashboard reading: lift the
  //   stored baseline by spend-so-far so estimated = env reading now, totals kept.
  // Legacy state (pre-anchor) is treated as already anchored at its baseline.
  const load = () => {
    if (cached) return Promise.resolve(cached);
    loading ||= (async () => {
      let state = await repo.getState();
      const anchor = state.anchorBaselineRupees ?? state.baselineRupees;
      if (baseline && anchor !== baseline) {
        const spent = usageCost(state.totals).totalRupees;
        state = await repo.update(async (s) => ({
          ...s,
          baselineRupees: baseline + spent,
          anchorBaselineRupees: baseline,
          updatedAt: new Date().toISOString(),
        }));
      } else if (baseline && state.anchorBaselineRupees == null) {
        state = await repo.update(async (s) => ({
          ...s, anchorBaselineRupees: baseline, updatedAt: new Date().toISOString(),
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
        ...state,
        baselineRupees: state.baselineRupees ?? baseline,
        anchorBaselineRupees: state.anchorBaselineRupees ?? baseline,
        totals: applyEvent(state.totals, event),
        updatedAt: new Date().toISOString(),
      }));
    } catch (err) {
      console.error('credits tracking failed:', err.message);
    }
  }

  async function snapshot() {
    const state = await load();
    const effective = { ...state, baselineRupees: state.baselineRupees ?? baseline };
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
