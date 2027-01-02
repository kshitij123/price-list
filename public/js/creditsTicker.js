// Always-visible Slim ticker (top of every page) showing the ESTIMATED Sarvam
// balance. Sarvam has no balance API — the server tracks spend (scan pages,
// STT seconds, chat tokens at public prices) against a baseline the shopkeeper
// copies from the Sarvam dashboard. Labelled ≈ everywhere; the dashboard
// figure is the real one (see server/lib/creditEstimate.js).
import { api } from './api.js';

const fmt = (n) => `₹${Number(n).toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

export function initCreditsTicker() {
  const el = document.getElementById('creditsTicker');
  if (!el) return { refresh: () => {} };
  const text = el.querySelector('[data-credits-text]');
  let inflight = null;

  function hide() {
    el.hidden = true;
    document.documentElement.style.removeProperty('--credits-ticker-h');
  }

  async function refresh() {
    inflight ||= (async () => {
      try {
        const c = await api.credits();
        if (!c || c.enabled === false) { hide(); return; }
        el.hidden = false;
        document.documentElement.style.setProperty('--credits-ticker-h', `${el.offsetHeight}px`);
        el.classList.toggle('is-low', !!c.low && !c.exhausted);
        el.classList.toggle('is-exhausted', !!c.exhausted);
        text.textContent = !c.configured
          ? `Sarvam AI credits used ≈ ${fmt(c.usedRupees)}`
          : c.exhausted
            ? `Sarvam AI credits exhausted (estimate)`
            : c.low
              ? `Sarvam AI credits remaining ≈ ${fmt(c.estimatedRupees)} — kam!`
              : `Sarvam AI credits remaining ≈ ${fmt(c.estimatedRupees)}`;
        el.title = c.configured
          ? `Estimate: baseline ${fmt(c.baselineRupees)} − tracked spend ${fmt(c.usedRupees)} (scan/STT/chat, GST extra). Actual balance is on the Sarvam dashboard.`
          : 'Tracked spend (estimate). Set SARVAM_CREDITS_BASELINE_RUPEES to show the remaining balance.';
      } catch {
        hide();
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  refresh();
  // Near-zero cost: this endpoint never calls Sarvam (₹0 tokens) and the
  // server answers from memory. Poll rarely as a backstop, only while the tab
  // is visible; the balance moves only when THIS app spends, and those paths
  // fire pl:credits-refresh immediately. Page load + focus also refresh.
  setInterval(() => { if (!document.hidden) refresh(); }, 5 * 60 * 1000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  window.addEventListener('pl:credits-refresh', refresh);
  return { refresh };
}
