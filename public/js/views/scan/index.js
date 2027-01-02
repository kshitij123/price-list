// Scan-to-Parchi wizard (#/scan): photograph a handwritten customer list,
// check the read-out, pick a model per line, print a godown slip (no prices),
// record available quantities, then print the final parchi.
// Drafts live on this device via purchases.js; reading happens server-side (Sarvam).

import { state } from '../../catalogStore.js';
import { settingsButton, toast } from '../../uiKit.js';
import { purchases, effectiveQty, stageLabel } from '../../purchases.js';
import { localQuotes } from '../../localQuotes.js';
import { scanResultDone } from '../../scanParse.js';
import { api } from '../../api.js';
import { createVoiceBar } from '../voiceBar.js';
import { esc, shortDate } from '../../format.js';
import { reviewLabel } from './review.js';
import { renderCaptureStep } from './capture.js';
import { renderReviewStep } from './review.js';
import { renderModelsStep } from './models.js';
import { renderGodownStep } from './godown.js';
import { renderFinalStep } from './final.js';

const STEPS = [['capture', 'Photo', '📷'], ['review', 'Check', '✓'], ['map', 'Item', '🔎'], ['godown', 'Godown', '📦'], ['final', 'Bill', '🧾']];

export function render(el, params) {
  if (!params.id) return renderList(el);
  let purchase = purchases.get(params.id);
  if (!purchase) {
    el.innerHTML = `<div class="page"><div class="card empty"><p class="muted">This parchi is not on this device any more.</p><p><a class="btn" href="#/scan">All parchis</a></p></div></div>`;
    return;
  }
  const save = (patch = {}) => { purchase = purchases.update(purchase.id, { ...purchase, ...patch }) || purchase; return purchase; };
  // A parchi reaching Final becomes a saved quote (Quotes → Saved) automatically,
  // once per parchi: re-entering Final / editing the customer updates that same
  // quote instead of piling up duplicates. Free-text-only lines can't be a quote
  // (quotes need catalog models), so they simply don't create one.
  function ensureFinalQuote() {
    const items = purchase.lines.filter(l => l.productId && effectiveQty(l) > 0)
      .map(l => ({ productId: l.productId, qty: effectiveQty(l) }));
    if (!items.length) return null;
    const payload = { name: purchase.customer, tier: purchase.tier, items };
    const existing = purchase.quoteId ? localQuotes.list().find(q => q.id === purchase.quoteId) : null;
    const saved = existing ? localQuotes.update(existing.id, payload) : localQuotes.create(payload);
    if (saved && saved.id !== purchase.quoteId) save({ quoteId: saved.id });
    return saved;
  }
  const setStage = (stage) => {
    save({ stage });
    if (stage === 'final' && ensureFinalQuote()) toast('Final parchi saved in Quotes');
    draw(); window.scrollTo(0, 0);
  };
  if (purchase.stage === 'final') ensureFinalQuote(); // parchis finalized before this existed

  // Voice bar: mounted on every step in draw() below (same element re-attached,
  // so a recording survives a redraw). Enabled until /api/voice/config says otherwise.
  let voiceEnabled = true;
  const mapExpanded = new Set();
  // expanded model cards (per parchi session)
  const voiceBar = createVoiceBar({
    context: () => {
      const openId = purchase.stage === 'map'
        ? (purchase.lines.find((l) => mapExpanded.has(l.id))?.id || purchase.lines.find((l) => !l.productId && !l.freeText)?.id || null)
        : null;
      return { purchase, stage: purchase.stage, tier: purchase.tier, customer: purchase.customer, focusLineId: openId, lines: purchase.lines };
    },
    onApply: (patch) => {
      save(patch);
      if (patch.stage === 'final' || purchase.stage === 'final') ensureFinalQuote();
      draw();
    },
    hasProduct: (id) => state.productById.has(id),
  });
  api.voiceConfig().then((c) => { voiceEnabled = !!c.enabled; voiceBar.setEnabled(voiceEnabled); })
    .catch(() => { voiceEnabled = false; voiceBar.setEnabled(false); });

  // Step tabs: every tab is always tappable — jump straight to any step,
  // no prerequisites. The check mark only reflects what's recorded so far.
  function stepDone(s) {
    const lines = purchase.lines;
    switch (s) {
      case 'capture': return purchase.pages.length > 0;
      case 'review': return lines.length > 0;
      case 'map': return lines.length > 0 && lines.every(l => l.productId || l.freeText);
      case 'godown': return lines.some(l => l.qtyAvailable != null);
      case 'final': return purchase.stage === 'final';
      default: return false;
    }
  }

  function header() {
    return `<header class="hdr"><div class="hdr-row">${settingsButton}<h1>Scan parchi</h1></div>
      <nav class="tabs scan-steps" aria-label="Scan steps">${STEPS.map(([s, label, icon], i) =>
        `<button type="button" class="step-tab" data-step="${s}"
          ${s === purchase.stage ? 'aria-current="page"' : ''}><span class="step-num">${i + 1}</span> ${icon} ${esc(label)}${stepDone(s) && s !== purchase.stage ? ' ✓' : ''}</button>`).join('')}</nav></header>`;
  }

  function bindStepTabs() {
    el.querySelectorAll('[data-step]').forEach(tab => {
      tab.onclick = () => {
        if (tab.dataset.step !== purchase.stage) setStage(tab.dataset.step);
      };
    });
  }

  function draw() {
    const stage = purchase.stage;
    el.innerHTML = `${header()}<div class="page" id="body"></div>`;
    bindStepTabs();
    const body = el.querySelector('#body');
    const ctx = {
      el, body, purchase, save, setStage, draw,
      linePrice, lineName, receiptLines, total,
      readPhotos, fetchCustomerFromPhoto, bindFetchName, fileToDataUrl,
      reviewLabel, mapExpanded, ensureFinalQuote, voiceBar,
    };
    if (stage === 'capture') renderCaptureStep(ctx);
    else if (stage === 'review') renderReviewStep(ctx);
    else if (stage === 'map') renderModelsStep(ctx);
    else if (stage === 'godown') renderGodownStep(ctx);
    else renderFinalStep(ctx);
    el.append(voiceBar.element);
  }

  // ---------- helpers ----------

  function linePrice(l) {
    if (l.productId) { const p = state.productById.get(l.productId); return p ? p.price[purchase.tier] : null; }
    return l.freePrice ?? null;
  }
  function lineName(l) {
    if (l.productId) { const p = state.productById.get(l.productId); if (p) return p.name; }
    return l.freeText || reviewLabel(l); // deduped: no "12 Module Light 12 Module"
  }
  function receiptLines(actual) {
    return purchase.lines.filter(l => (actual ? effectiveQty(l) : l.qty) > 0).map(l => ({
      p: { name: lineName(l), mrp: l.productId ? (state.productById.get(l.productId)?.mrp ?? null) : null },
      qty: actual ? effectiveQty(l) : l.qty,
      unit: l.productId ? linePrice(l) : l.freePrice,
    }));
  }
  function total() {
    return purchase.lines.reduce((s, l) => s + ((linePrice(l) ?? 0) * (effectiveQty(l) || 0)), 0);
  }

  const friendlyScanError = (err) => (err?.status === 404
    ? new Error('Scan server is an old version running — restart it (stop the server, run `npm run dev`, then refresh this page) and try again.')
    : err);

  async function readPhotos(pages, kind, force = false) {
    // kind: 'parse' | 'extract' | 'godown' (extract with the availability schema); null = server default
    const unique = [...new Set(pages)];
    const payload = { pages: unique.map(dataUrl => ({ dataUrl })), ...(force ? { force: true } : {}) };
    let res;
    try {
      const mode = kind || (await api.scanConfig().catch(e => { throw friendlyScanError(e); })).mode || 'extract';
      res = mode === 'parse' ? await api.scanParse(payload)
        : mode === 'godown' ? await api.scanGodown(payload) : await api.scanExtract(payload);
      kind = mode;
    } catch (e) { throw friendlyScanError(e); }
    const jobKind = kind === 'parse' ? 'parse' : 'extract';
    const deadline = Date.now() + 4 * 60000;
    while (!scanResultDone(res) && res.jobId && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 4000));
      res = await api.scanJob(res.jobId, jobKind);
    }
    if (!scanResultDone(res)) throw new Error('Still reading at Sarvam — try again in a minute.');
    window.dispatchEvent(new Event('pl:credits-refresh'));
    return { lines: res.lines || [], customer: res.customer || '' };
  }

  // Fill a blank customer name from the already-saved photos (drafts scanned
  // before name extraction existed keep their picks/quantities — only the
  // name is fetched). Returns true when the name was filled.
  async function fetchCustomerFromPhoto(btn) {
    if (!purchase.pages.length || purchase.customer.trim()) return false;
    if (btn) { btn.disabled = true; btn.textContent = 'Reading name…'; }
    try {
      const read = await readPhotos(purchase.pages, null);
      if (!read.customer) { save({ nameChecked: true }); draw(); toast('Name not readable on the photo — type it manually'); return false; }
      save({ customer: read.customer, nameChecked: true });
      toast(`Customer name filled: ${read.customer}`);
      draw();
      return true;
    } catch (err) {
      toast(err.message || 'Could not read the photo');
      return false;
    } finally {
      if (btn?.isConnected) { btn.disabled = false; btn.textContent = 'Get customer name from photo'; }
    }
  }
  const bindFetchName = (body) => body.querySelectorAll('[data-fetch-name]').forEach(b =>
    b.addEventListener('click', () => fetchCustomerFromPhoto(b)));

  async function fileToDataUrl(file) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) { // fallback: read raw (HEIC etc. may fail downstream, message will say so)
      return new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
    }
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.85);
  }

  draw();
}

// ---------- purchases list ----------

function renderList(el) {
  const items = purchases.list();
  el.innerHTML = `<header class="hdr"><div class="hdr-row">${settingsButton}<h1>Scan parchi</h1></div></header>
    <div class="page" id="body">
    ${items.length ? `<ul class="list">${items.map(p => `
      <li class="card saved-row" data-id="${esc(p.id)}" style="display:flex;gap:8px;align-items:center">
        <div style="flex:1;min-width:0">
          <div style="font-weight:600;font-size:14px">${esc(p.customer || 'Untitled parchi')}</div>
          <div class="muted" style="font-size:12px">${esc(shortDate(p.updatedAt.slice(0, 10)))} · ${p.lines.length} item${p.lines.length === 1 ? '' : 's'} · ${esc(stageLabel[p.stage] || p.stage)}</div>
        </div>
        <button type="button" class="btn row-menu-btn" data-menu aria-label="Aur options" aria-haspopup="menu">⋯</button>
        <span class="row-menu" data-row-menu hidden>
          <button type="button" class="btn" data-copy style="min-height:40px">Copy</button>
          <button type="button" class="btn danger" data-del style="min-height:40px;padding:0 12px" aria-label="Delete parchi">Delete</button>
        </span>
      </li>`).join('')}</ul>` : `
      <div class="card empty">
        <div class="empty-icon"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></div>
        <h2 class="h2">Scan a customer’s parchi</h2>
        <p class="muted">Photograph the handwritten list once. The app reads it, you check it, pick the model for each line, print a slip for the godown, and print the final bill — no re-scanning.</p>
      </div>`}
    <p style="margin:14px 0"><button type="button" class="btn primary" id="newScan" style="width:100%">📷 Naya parchi scan karo</button></p>
    <p class="muted" style="font-size:12px">Parchis stay on this device only. Photo-reading sends photos to Sarvam only for reading.</p>
    </div>`;
  const body = el.querySelector('#body');
  body.querySelector('#newScan').onclick = () => {
    const p = purchases.create({ tier: state.prefs.tier });
    location.hash = `#/scan/${p.id}`;
  };
  body.addEventListener('click', e => {
    const row = e.target.closest('[data-id]');
    if (!row) return;
    if (e.target.closest('[data-menu]')) {
      const menu = row.querySelector('[data-row-menu]');
      if (menu) menu.hidden = !menu.hidden;
      return;
    }
    if (e.target.closest('[data-copy]')) {
      const copy = purchases.clone(row.dataset.id);
      if (copy) { toast('Copied — original untouched'); location.hash = `#/scan/${copy.id}`; }
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Sure?'; return; }
      purchases.delete(row.dataset.id); row.remove(); toast('Deleted'); return;
    }
    if (!e.target.closest('a,button')) location.hash = `#/scan/${row.dataset.id}`;
  });
}
