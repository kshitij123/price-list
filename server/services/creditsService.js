/**
 * Estimated Sarvam credits for the always-visible ticker.
 * Sarvam has no balance API, so: baseline (env SARVAM_CREDITS_BASELINE_RUPEES,
 * read off the Sarvam dashboard by the shopkeeper) minus tracked spend on THIS
 * server. The STORED state (file / Blobs / Gist) is the source of truth once it
 * has a baseline: the env value SARVAM_CREDITS_BASELINE_RUPEES is then ignored
 * completely — redeploys and env edits can never resurrect spent credits or
 * override the stored starting point. Env is used ONLY to seed a brand-new
 * store with no baseline yet ("remaining was ₹X when I set this up"); after a
 * top-up, recalibrate by editing the stored baselineRupees/anchor directly
 * (e.g. in the Gist), not via env. NOTE the store must survive redeploys
 * (persistent disk / Netlify Blobs / Gist); on an ephemeral disk it is wiped
 * and spend since the seed is lost regardless.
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
      t.chatCachedTokens += num(event.cachedTokens);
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

  // Load + reconcile once. Stored state wins; env is seed-only:
  // - stored baseline exists -> env is IGNORED entirely (values, edits and
  //   redeploys can never change the starting point or resurrect spend).
  //   Legacy state without an anchor just gets anchor := stored baseline.
  // - no stored baseline yet (brand-new store, or spend-only mode so far) ->
  //   seed once from env: baseline = env + spend already tracked, so the
  //   estimated balance starts exactly at the env (dashboard) reading.
  const load = () => {
    if (cached) return Promise.resolve(cached);
    loading ||= (async () => {
      let state = await repo.getState();
      if (baseline && !state.baselineRupees) {
        const spent = usageCost(state.totals).totalRupees;
        state = await repo.update(async (s) => ({
          ...s,
          baselineRupees: baseline + spent,
          anchorBaselineRupees: baseline,
          updatedAt: new Date().toISOString(),
        }));
      } else if (state.baselineRupees && state.anchorBaselineRupees == null) {
        state = await repo.update(async (s) => ({
          ...s, anchorBaselineRupees: s.baselineRupees, updatedAt: new Date().toISOString(),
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
    const effective = state; // stored baseline only — env never overrides it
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
