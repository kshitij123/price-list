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
        if (!c || (!c.configured && !(c.usedRupees > 0))) { hide(); return; }
        el.hidden = false;
        document.documentElement.style.setProperty('--credits-ticker-h', '26px');
        el.classList.toggle('is-low', !!c.low && !c.exhausted);
        el.classList.toggle('is-exhausted', !!c.exhausted);
        text.textContent = !c.configured
          ? `Sarvam kharch (andaaza): ${fmt(c.usedRupees)}`
          : c.exhausted
            ? `Sarvam credits khatam lagte hain (andaaza) — dashboard check karo`
            : c.low
              ? `Sarvam balance ≈ ${fmt(c.estimatedRupees)} — kam ho raha hai`
              : `Sarvam balance ≈ ${fmt(c.estimatedRupees)}`;
        el.title = c.configured
          ? `Andaaza: baseline ${fmt(c.baselineRupees)} − tracked kharch ${fmt(c.usedRupees)} (scan/STT/chat, GST extra). Asal balance Sarvam dashboard par.`
          : 'Andaaza kharch is server ka tracked usage hai. SARVAM_CREDITS_BASELINE_RUPEES set karne se remaining dikhega.';
      } catch {
        hide();
      } finally {
        inflight = null;
      }
    })();
    return inflight;
  }

  refresh();
  setInterval(refresh, 60000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) refresh(); });
  window.addEventListener('focus', refresh);
  window.addEventListener('pl:credits-refresh', refresh);
  return { refresh };
}
