// Scan-to-Parchi wizard (#/scan): photograph a handwritten customer list,
// check the read-out, pick a model per line, print a godown slip (no prices),
// record available quantities, then print the final parchi.
// Drafts live on this device via purchases.js; reading happens server-side (Sarvam).
// render(el, params, signal): aborts dispose the voice bar + dock (no leaked
// listeners, no timer redraws a page the user has left). draw({keep, reveal})
// keeps a row's screen position or scrolls it under the sticky step bar.

import { state } from '../../catalogStore.js';
import { settingsButton, toast } from '../../uiKit.js';
import { purchases, effectiveQty, stageLabel } from '../../purchases.js';
import { localQuotes } from '../../localQuotes.js';
import { scanResultDone } from '../../scanParse.js';
import { api } from '../../api.js';
import { createVoiceBar } from '../voiceBar.js';
import { createScanDock } from '../scanDock.js';
import { esc, shortDate } from '../../format.js';
import { reviewLabel } from './review.js';
import { renderCaptureStep } from './capture.js';
import { renderReviewStep } from './review.js';
import { renderModelsStep } from './models.js';
import { renderGodownStep } from './godown.js';
import { renderFinalStep } from './final.js';

const STEPS = [['capture', 'Photo', '📷'], ['review', 'Check', '✓'], ['map', 'Item', '🔎'], ['godown', 'Warehouse', '📦'], ['final', 'Bill', '🧾']];

// Catalog refreshes must not blow away typing/recording/pickers on Scan.
export const keepOnData = true;
let activeOnCatalog = null;
export function onCatalog() { activeOnCatalog?.(); }

export function render(el, params, signal) {
  if (!params.id) { document.body.classList.remove('scan-open'); return renderList(el); }
  let purchase = purchases.get(params.id);
  if (!purchase) {
    el.innerHTML = `<div class="page"><div class="card empty"><p class="muted">This customer list is not on this device any more.</p><p><a class="btn" href="#/scan">All customer lists</a></p></div></div>`;
    return;
  }
  const save = (patch = {}) => { purchase = purchases.update(purchase.id, { ...purchase, ...patch }) || purchase; return purchase; };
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
    if (stage === 'final' && ensureFinalQuote()) toast('Final customer list saved in Quotes');
    draw(); window.scrollTo(0, 0);
  };
  if (purchase.stage === 'final') ensureFinalQuote();

  const dock = createScanDock();
  let voiceEnabled = true;
  const mapExpanded = new Set();
  const voiceBar = createVoiceBar({
    context: () => {
      const openId = purchase.stage === 'map'
        ? (purchase.lines.find((l) => mapExpanded.has(l.id))?.id || null)
        : null;
      return { purchase, stage: purchase.stage, tier: purchase.tier, customer: purchase.customer, focusLineId: openId, lines: purchase.lines };
    },
    onApply: (patch) => {
      save(patch);
      if (patch.stage === 'final' || purchase.stage === 'final') ensureFinalQuote();
      draw();
    },
    onReveal: (id) => draw({ reveal: id }),
    hasProduct: (id) => state.productById.has(id),
  });
  api.voiceConfig().then((c) => { voiceEnabled = !!c.enabled; voiceBar.setEnabled(voiceEnabled); })
    .catch(() => { voiceEnabled = false; voiceBar.setEnabled(false); });

  document.body.classList.add('scan-open');

  // Keyboard-open detection: hide the dock while typing on phones.
  let textFocus = false;
  const onFocusIn = (e) => {
    textFocus = !!e.target.closest?.('input, textarea, select');
    updateKb();
  };
  const onFocusOut = () => { textFocus = false; setTimeout(updateKb, 0); };
  function updateKb() {
    const vv = window.visualViewport;
    const shrunk = vv ? (window.innerHeight - vv.height > 120) : false;
    document.body.classList.toggle('kb-open', textFocus && shrunk);
  }
  const onResize = () => updateKb();
  el.addEventListener('focusin', onFocusIn);
  el.addEventListener('focusout', onFocusOut);
  window.addEventListener('resize', onResize);
  window.visualViewport?.addEventListener('resize', onResize);

  function cleanup() {
    voiceBar.dispose();
    dock.dispose();
    document.body.classList.remove('scan-open', 'kb-open');
    el.removeEventListener('focusin', onFocusIn);
    el.removeEventListener('focusout', onFocusOut);
    window.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('resize', onResize);
    if (activeOnCatalog === onCatalogNow) activeOnCatalog = null;
  }
  const onCatalogNow = () => {
    if (signal?.aborted) return;
    const ae = document.activeElement;
    const typing = ae && el.contains(ae) && (ae.tagName === 'INPUT' || ae.tagName === 'TEXTAREA' || ae.tagName === 'SELECT');
    const picking = !!document.querySelector('dialog[open]');
    if (typing || picking || voiceBar.busy()) return; // redraw at the next natural draw
    const openId = [...mapExpanded][0] || null;
    draw(openId ? { keep: openId } : {});
  };
  activeOnCatalog = onCatalogNow;
  signal?.addEventListener('abort', cleanup, { once: true });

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
    return `<header class="hdr hdr-scan"><div class="hdr-row scan-title-row">
      <a class="icon-btn scan-back" href="#/scan" aria-label="All customer lists"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg></a>
      <h1 class="scan-customer">${esc(purchase.customer || 'New customer list')}</h1>${settingsButton}</div></header>
      <nav class="tabs scan-steps" aria-label="Scan steps">${STEPS.map(([s, label, icon]) =>
        `<button type="button" class="step-tab" data-step="${s}" ${s === purchase.stage ? 'aria-current="page"' : ''}><span class="step-ico" aria-hidden="true">${icon}</span><span class="step-label">${esc(label)}</span>${stepDone(s) && s !== purchase.stage ? '<span class="step-dot" aria-hidden="true"></span>' : ''}</button>`).join('')}</nav>`;
  }

  function bindStepTabs() {
    el.querySelectorAll('[data-step]').forEach(tab => {
      tab.onclick = () => {
        if (tab.dataset.step !== purchase.stage) setStage(tab.dataset.step);
      };
    });
  }

  function draw({ keep, reveal } = {}) {
    if (signal?.aborted) return;
    const prevScrollY = window.scrollY;
    let keepTop = null;
    if (keep) {
      const row = el.querySelector(`[data-line="${CSS.escape(keep)}"]`);
      if (row) keepTop = row.getBoundingClientRect().top;
    }
    const stage = purchase.stage;
    el.innerHTML = `${header()}<div class="page" id="body"></div>`;
    bindStepTabs();
    const body = el.querySelector('#body');
    const ctx = {
      el, body, purchase, save, setStage, draw, signal, dock, voiceBar,
      setPrimary: (spec) => dock.setPrimary(spec),
      linePrice, lineName, receiptLines, total,
      readPhotos, fetchCustomerFromPhoto, bindFetchName, fileToDataUrl,
      reviewLabel, mapExpanded, ensureFinalQuote,
    };
    if (stage === 'capture') renderCaptureStep(ctx);
    else if (stage === 'review') renderReviewStep(ctx);
    else if (stage === 'map') renderModelsStep(ctx);
    else if (stage === 'godown') renderGodownStep(ctx);
    else renderFinalStep(ctx);
    dock.setVoice(voiceBar.element);
    el.append(dock.element);
    voiceBar.onStageChange?.(stage);
    // Scroll correction: never leave the tapped/opened row off-screen.
    if (reveal) {
      const row = el.querySelector(`[data-line="${CSS.escape(reveal)}"]`);
      const stepsEl = el.querySelector('.scan-steps');
      if (row) {
        const stickyH = stepsEl ? stepsEl.getBoundingClientRect().height : 0;
        const y = row.getBoundingClientRect().top + window.scrollY - stickyH - 12;
        window.scrollTo({ top: Math.max(0, y), behavior: 'auto' });
      }
    } else if (keep && keepTop != null) {
      const row = el.querySelector(`[data-line="${CSS.escape(keep)}"]`);
      if (row) window.scrollBy(0, row.getBoundingClientRect().top - keepTop);
    } else {
      window.scrollTo(0, prevScrollY);
    }
  }

  function linePrice(l) {
    if (l.productId) { const p = state.productById.get(l.productId); return p ? p.price[purchase.tier] : null; }
    return l.freePrice ?? null;
  }
  function lineName(l) {
    if (l.productId) { const p = state.productById.get(l.productId); if (p) return p.name; }
    return l.freeText || reviewLabel(l);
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
      if (signal?.aborted) throw new Error('Reading stopped — the page changed');
      res = await api.scanJob(res.jobId, jobKind);
    }
    if (!scanResultDone(res)) throw new Error('Still reading at Sarvam — try again in a minute.');
    window.dispatchEvent(new Event('pl:credits-refresh'));
    return { lines: res.lines || [], customer: res.customer || '' };
  }

  async function fetchCustomerFromPhoto(btn) {
    if (!purchase.pages.length || purchase.customer.trim()) return false;
    if (btn) { btn.disabled = true; btn.textContent = 'Reading name…'; }
    try {
      const read = await readPhotos(purchase.pages, null);
      if (signal?.aborted) return false;
      if (!read.customer) { save({ nameChecked: true }); draw(); toast('Name not readable on the photo — type it manually'); return false; }
      save({ customer: read.customer, nameChecked: true });
      toast(`Customer name filled: ${read.customer}`);
      draw();
      return true;
    } catch (err) {
      if (!signal?.aborted) toast(err.message || 'Could not read the photo');
      return false;
    } finally {
      if (btn?.isConnected) { btn.disabled = false; btn.textContent = 'Get customer name from photo'; }
    }
  }
  const bindFetchName = (body) => body.querySelectorAll('[data-fetch-name]').forEach(b =>
    b.addEventListener('click', () => fetchCustomerFromPhoto(b)));

  async function fileToDataUrl(file) {
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) {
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
  el.innerHTML = `<header class="hdr"><div class="hdr-row">${settingsButton}<h1>Scan customer list</h1></div></header>
    <div class="page" id="body">
    ${items.length ? `<ul class="list">${items.map(p => `
      <li class="card saved-row" data-id="${esc(p.id)}">
        <div class="saved-row-main">
          <div class="saved-row-name">${esc(p.customer || 'Untitled customer list')}</div>
          <div class="muted saved-row-meta">${esc(shortDate(p.updatedAt.slice(0, 10)))} · ${p.lines.length} item${p.lines.length === 1 ? '' : 's'} · ${esc(stageLabel[p.stage] || p.stage)}</div>
        </div>
        <button type="button" class="btn row-menu-btn" data-menu aria-label="Aur options" aria-haspopup="menu">⋯</button>
        <span class="row-menu" data-row-menu hidden>
          <button type="button" class="btn" data-copy style="min-height:44px">Copy</button>
          <button type="button" class="btn danger" data-del style="min-height:44px;padding:0 12px" aria-label="Delete customer list">Delete</button>
        </span>
      </li>`).join('')}</ul>` : `
      <div class="card empty">
        <div class="empty-icon"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></div>
        <h2 class="h2">Scan a customer’s list</h2>
        <p class="muted">Photograph the handwritten list once. The app reads it, you check it, pick the model for each line, print a slip for the warehouse, and print the final bill — no re-scanning.</p>
      </div>`}
    <p style="margin:14px 0"><button type="button" class="btn primary" id="newScan" style="width:100%">📷 New customer list scan karo</button></p>
    <p class="muted" style="font-size:12px">Customer lists stay on this device only. Photo-reading sends photos to Sarvam only for reading.</p>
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
