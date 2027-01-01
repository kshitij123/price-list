// Scan-to-Parchi wizard (#/scan): photograph a handwritten customer list,
// check the read-out, pick a model per line, print a godown slip (no prices),
// record available quantities, then print the final parchi.
// Drafts live on this device via purchases.js; reading happens server-side (Sarvam).

import { state, search, loadQuote, brandOf } from '../store.js';
import { tierSelect } from './common.js';
import { esc, money, shortDate } from '../format.js';
import { settingsButton, toast, copyText } from '../ui.js';
import { purchases, aliases, blankLine, effectiveQty, stageLabel } from '../purchases.js';
import { localQuotes } from '../localQuotes.js';
import { normalizeLines, scanResultDone, extractSize, rankMatches } from '../scanParse.js';
import { api } from '../api.js';
import { showPickingSlip, showFinalParchi } from '../receipt.js';
import { createVoicePanel } from './voicePanel.js';
import {
  HIERARCHY_LEVELS, buildHierarchy, hierarchyChildren, filterByHierarchy, normalizeSelection,
} from '../catalogHierarchy.js';

const STEPS = [['capture', 'Photo'], ['review', 'Check'], ['map', 'Models'], ['godown', 'Godown'], ['final', 'Final']];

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

  // Voice-edit: button stays enabled until /api/voice/config says otherwise.
  let voiceEnabled = true;
  const applyVoiceButtons = () => el.querySelectorAll('[data-voice]').forEach((b) => {
    b.disabled = !voiceEnabled;
    if (!voiceEnabled) b.title = 'Voice server par set nahi hai';
  });
  api.voiceConfig().then((c) => { voiceEnabled = !!c.enabled; applyVoiceButtons(); })
    .catch(() => { voiceEnabled = false; applyVoiceButtons(); });
  // Inline panel docked at the bottom of Review/Models (never a popup — the
  // parchi above stays visible; Apply edits the lines right in the wizard).
  const voicePanel = createVoicePanel({
    context: () => ({ purchaseId: purchase.id, stage: purchase.stage, lines: purchase.lines }),
    onApply: (lines) => { save({ lines }); draw(); },
  });
  const openVoice = () => voicePanel.show();
  const voiceButton = `<button type="button" class="btn" data-voice ${voiceEnabled ? '' : 'disabled'}>🎙 Bol kar badlav karo</button>`;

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
      <nav class="tabs scan-steps" aria-label="Scan steps">${STEPS.map(([s, label]) =>
        `<button type="button" class="step-tab" data-step="${s}"
          ${s === purchase.stage ? 'aria-current="page"' : ''}>${esc(label)}${stepDone(s) && s !== purchase.stage ? ' ✓' : ''}</button>`).join('')}</nav></header>`;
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
    if (stage === 'capture') drawCapture(body);
    else if (stage === 'review') drawReview(body);
    else if (stage === 'map') drawMap(body);
    else if (stage === 'godown') drawGodown(body);
    else drawFinal(body);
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

  async function readPhotos(pages, kind) {
    // kind: 'parse' | 'extract' | 'godown' (extract with the availability schema); null = server default
    const payload = { pages: pages.map(dataUrl => ({ dataUrl })) };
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
      if (!read.customer) { toast('Name not readable on the photo — type it manually'); return false; }
      save({ customer: read.customer });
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

  // ---------- capture ----------

  function drawCapture(body) {
    body.innerHTML = `<div class="card" style="display:flex;flex-direction:column;gap:12px">
      <label class="field">Customer (optional — auto-filled from photo)<input id="cust" maxlength="160" placeholder="Name on the parchi" value="${esc(purchase.customer)}"></label>
      <p class="muted" style="margin:0">Take photos with your camera, or upload photos already on this device — 1 to 3 pages, in order.</p>
      <input type="file" id="photos" accept="image/*" multiple hidden>
      <input type="file" id="photosCamera" accept="image/*" capture="environment" hidden>
      <div class="btn-row">
        <button type="button" class="btn primary" id="snap">📷 Take photo</button>
        <button type="button" class="btn" id="uploadPhotos">📁 Upload from device</button>
      </div>
      <div id="thumbs" style="display:flex;gap:8px;flex-wrap:wrap">${purchase.pages.map((p, i) =>
        `<span style="position:relative"><img src="${p}" alt="Page ${i + 1}" style="width:84px;height:110px;object-fit:cover;border-radius:8px">
         <button type="button" class="btn danger" data-delpage="${i}" style="min-height:28px;padding:0 8px;position:absolute;top:2px;right:2px" aria-label="Remove page ${i + 1}">×</button></span>`).join('')}</div>
      <p class="muted" role="status" id="readStatus">${purchase.pages.length ? purchase.pages.length + ' page(s) ready.' : ''}</p>
      <button type="button" class="btn primary" id="read" ${purchase.pages.length ? '' : 'disabled'}>Read parchi</button>
      ${purchase.pages.length && !purchase.customer.trim() ? '<button type="button" class="btn" data-fetch-name>Get customer name from photo</button>' : ''}
      <div class="btn-row"><button type="button" class="btn" id="manual">Type it myself instead</button>
      <a class="btn" href="#/scan">All parchis</a></div></div>`;
    const status = body.querySelector('#readStatus');
    bindFetchName(body);
    body.querySelector('#cust').addEventListener('input', e => save({ customer: e.target.value }));
    // Two inputs, same on mobile and desktop: #photosCamera has capture=
    // (opens the camera app directly; on a desktop without a camera the
    // browser falls back to its file picker), #photos has no capture
    // (opens the device file picker / photo gallery, 1–3 at a time).
    body.querySelector('#snap').onclick = () => body.querySelector('#photosCamera').click();
    body.querySelector('#uploadPhotos').onclick = () => body.querySelector('#photos').click();
    const onPhotosPicked = async e => {
      const files = [...e.target.files].slice(0, 3 - purchase.pages.length);
      e.target.value = ''; // allow picking the same file again later
      if (!files.length) return;
      status.textContent = 'Preparing photos…';
      const urls = [];
      for (const f of files) urls.push(await fileToDataUrl(f));
      save({ pages: [...purchase.pages, ...urls].slice(0, 3) });
      draw();
    };
    body.querySelector('#photos').addEventListener('change', onPhotosPicked);
    body.querySelector('#photosCamera').addEventListener('change', onPhotosPicked);
    body.addEventListener('click', e => {
      const del = e.target.closest('[data-delpage]');
      if (!del) return;
      save({ pages: purchase.pages.filter((_, i) => i !== Number(del.dataset.delpage)) });
      draw();
    });
    body.querySelector('#manual').onclick = () => { save({ lines: purchase.lines.length ? purchase.lines : [blankLine()], stage: 'review' }); draw(); };
    body.querySelector('#read').onclick = async () => {
      const btn = body.querySelector('#read');
      btn.disabled = true; status.textContent = 'Reading handwriting… this can take up to a minute.';
      try {
        const read = await readPhotos(purchase.pages, null);
        const lines = normalizeLines(read.lines);
        if (!lines.length) throw new Error('Nothing readable on those photos. Try clearer, closer photos.');
        // Name from the parchi fills the customer automatically — unless
        // the shopkeeper already typed one themselves.
        const customer = purchase.customer.trim() ? purchase.customer : read.customer;
        save({ customer, lines: lines.map(l => ({ ...blankLine(), ...l })), stage: 'review' });
        draw();
      } catch (err) {
        status.textContent = '';
        toast(err.message || 'Could not read the photos');
        btn.disabled = false;
      }
    };
  }

  // ---------- review (mandatory check) ----------

  // One visible field per line: the item text, with the size appended only
  // when it isn't already part of the text (no duplicated "12 Module · 12 Module").
  function reviewLabel(l) {
    const text = l.text || '';
    if (l.size && !text.toLowerCase().includes(String(l.size).toLowerCase())) return `${text} · ${l.size}`.trim();
    return text;
  }

  function drawReview(body) {
    const checked = purchase.lines.filter(l => l.reviewed).length;
    const warned = purchase.lines.filter(l => l.warnings?.length || l.qty == null).length;
    body.innerHTML = `
      <div class="review-summary">
        <input class="review-customer" id="revCustomer" maxlength="160" value="${esc(purchase.customer)}" placeholder="Customer name" aria-label="Customer name">
        ${!purchase.customer.trim() && purchase.pages.length ? '<button type="button" class="link-btn" data-fetch-name>Get name from photo</button>' : ''}
        <span><b>${purchase.lines.length}</b> lines</span>
        <span id="revChecked">✓ ${checked} checked</span>
        ${warned ? `<span class="warn-chip">⚠ ${warned} to verify</span>` : ''}
        ${purchase.pages.length ? `<button type="button" class="link-btn" data-view-photo>View photo</button>` : ''}
      </div>
      <p class="muted" style="margin:0">One row per item: photo · item (with size) · qty. Tap the photo to see it big.</p>
      <div class="review-list">${purchase.lines.map((l, i) => `
      <div class="card review-line${l.reviewed ? ' is-checked' : ''}" data-line="${l.id}">
        <span class="review-num${l.reviewed ? ' done' : ''}" data-num>${l.reviewed ? '✓' : i + 1}</span>
        ${purchase.pages[l.pageIndex] ? `<button type="button" class="review-thumb" data-view-photo aria-label="View photo page ${l.pageIndex + 1}"><img src="${purchase.pages[l.pageIndex]}" alt=""></button>` : '<span class="review-thumb review-thumb-empty"></span>'}
        <input class="review-input review-item" data-f="text" value="${esc(reviewLabel(l))}" maxlength="120" placeholder="Item — e.g. 6 Amp Switch" aria-label="Item ${i + 1}">
        <div class="stepper sm review-qty"><button type="button" data-d="-1" aria-label="Decrease quantity">−</button>
          <input type="number" inputmode="numeric" min="0" data-f="qty" value="${l.qty ?? ''}" aria-label="Quantity for item ${i + 1}" placeholder="Qty">
          <button type="button" data-d="1" aria-label="Increase quantity">+</button></div>
        <button type="button" class="review-remove" data-remove aria-label="Remove line ${i + 1}">×</button>
        ${l.warnings?.length ? `<p class="warn-chip review-warn">⚠ ${esc(l.warnings.join('; '))}</p>` : ''}
        ${l.qty == null ? `<p class="warn-chip review-warn">⚠ quantity unclear — type it</p>` : ''}
      </div>`).join('')}</div>
      <div class="btn-row review-actions">
        <button type="button" class="btn" id="addLine">+ Add line</button>
        ${voiceButton}
        <button type="button" class="btn primary" id="toMap">Looks right — choose models</button>
      </div>
      <dialog class="photo-viewer" aria-label="Customer parchi photo">
        <div class="sheet-top"><h2>Customer's parchi</h2><button type="button" data-close-photo aria-label="Close">×</button></div>
        <div class="photo-pages">${purchase.pages.map((src, i) => `<figure><figcaption>Page ${i + 1}</figcaption><img src="${src}" alt="Parchi page ${i + 1}"></figure>`).join('')}</div>
      </dialog>`;
    const viewer = body.querySelector('.photo-viewer');
    body.addEventListener('input', e => {
      const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
      if (!card || !f) return;
      const line = purchase.lines.find(l => l.id === card.dataset.line);
      if (!line) return;
      if (f === 'qty') line.qty = e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0);
      else line[f] = e.target.value || null;
      if (f === 'text') line.size = extractSize(line.text || '').size; // keep size in sync for model matching
      if (f === 'qty') line.qtyRaw = e.target.value;
      if (!line.reviewed) {
        line.reviewed = true;
        card.classList.add('is-checked');
        const num = card.querySelector('[data-num]');
        if (num) { num.classList.add('done'); num.textContent = '✓'; }
        const span = body.querySelector('#revChecked');
        if (span) span.textContent = `✓ ${purchase.lines.filter(x => x.reviewed).length} checked`;
      }
      save({ lines: purchase.lines });
    });
    body.addEventListener('click', e => {
      if (e.target.closest('[data-voice]')) { openVoice(); return; }
      if (e.target.closest('[data-view-photo]')) { viewer.showModal(); return; }
      const card = e.target.closest('[data-line]');
      if (card && e.target.closest('[data-remove]')) {
        save({ lines: purchase.lines.filter(l => l.id !== card.dataset.line) }); draw(); return;
      }
      const step = e.target.closest('[data-d]');
      if (card && step) {
        const input = card.querySelector('[data-f=qty]');
        input.value = Math.max(0, (parseInt(input.value, 10) || 0) + Number(step.dataset.d));
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    });
    body.querySelector('#revCustomer').addEventListener('input', e => save({ customer: e.target.value }));
    bindFetchName(body);
    viewer.querySelector('[data-close-photo]').onclick = () => viewer.close();
    body.querySelector('#addLine').onclick = () => { save({ lines: [...purchase.lines, blankLine()] }); draw(); };
    body.querySelector('#toMap').onclick = () => setStage('map');
    body.append(voicePanel.element);
  }

  // ---------- map models ----------

  // Scored fuzzy matching over the whole catalog (incl. sheet-fed aliases in
  // tags): "12 Module Light" finds "12 modular sheet", and a conflicting
  // size (16A for a 6A line) is buried instead of ranked first.
  // Several models share one name ("12 modular sheet" in Black Line, Flat
  // Silver, Cromo…) — the series/category line is what tells them apart.
  function productSub(p) {
    const { brand } = brandOf(p);
    const parts = [];
    for (const x of [brand?.name, p.category, p.spec]) {
      if (!x) continue;
      const v = String(x).trim();
      if (v && !parts.some(y => y.toLowerCase() === v.toLowerCase())
        && !p.name.toLowerCase().includes(v.toLowerCase())) parts.push(v);
    }
    return parts.join(' · ');
  }

  let matchCache = null;
  function matchEntries() {
    if (matchCache && matchCache.cat === state.catalog) return matchCache.entries;
    const entries = state.index.map(r => ({ id: r.product.id, name: r.product.name, hay: r.hay }));
    matchCache = { cat: state.catalog, entries };
    return entries;
  }

  function suggestions(l) {
    const out = [];
    const aliasId = aliases.get(l.text, l.size);
    if (aliasId && state.productById.has(aliasId)) out.push(state.productById.get(aliasId));
    for (const e of rankMatches(l, matchEntries(), 7)) {
      const p = state.productById.get(e.id);
      if (p && !out.some(x => x.id === p.id)) out.push(p);
      if (out.length >= 7) break;
    }
    if (!out.length) { // last resort: the old all-words search
      for (const p of search(`${l.text} ${l.size || ''}`.trim())) {
        if (!out.some(x => x.id === p.id)) out.push(p);
        if (out.length >= 7) break;
      }
    }
    return out;
  }

  // ---- cascade dropdowns: Brand -> L0 -> L1 -> L2 -> Series -> Colour ----
  // Each level only appears once the level above is picked, and narrows both
  // the next dropdown and the model suggestions below. Built once per catalog
  // from the in-memory hierarchy tree (catalogHierarchy.js).
  let hierCache = null;
  function hierarchyRoot() {
    if (hierCache && hierCache.cat === state.catalog) return hierCache.root;
    const root = buildHierarchy(state.catalog.products, p => brandOf(p));
    hierCache = { cat: state.catalog, root };
    return root;
  }

  const FRIENDLY_LEVELS = { brand: 'Brand', l0: 'Category', l1: 'Family', l2: 'Type', series: 'Series', colour: 'Colour / Finish' };
  function hierarchySelects(l) {
    const sel = normalizeSelection(l.hierarchy || {});
    const depth = Object.keys(sel).length;
    const root = hierarchyRoot();
    let fields = '';
    let prefix = {};
    let step = 0;
    for (const level of HIERARCHY_LEVELS) {
      const options = hierarchyChildren(root, prefix);
      if (!options.length) break;
      step += 1;
      const current = sel[level.key] || '';
      const friendly = FRIENDLY_LEVELS[level.key] || level.label;
      const state = current ? 'is-done' : step === depth + 1 ? 'is-next' : '';
      fields += `<label class="field map-hier-field ${state}"><span class="map-hier-label"><span class="map-hier-step">${current ? '✓' : step}</span>${esc(friendly)}${current ? '' : step === depth + 1 ? ' <em class="map-hier-now">— pick this next</em>' : ''}</span>
        <select data-hier="${esc(level.key)}" aria-label="${esc(level.label)}">
          <option value="">${current ? 'Change…' : `Choose ${esc(friendly.toLowerCase())}…`}</option>
          ${options.map(o => `<option value="${esc(o.value)}"${o.value === current ? ' selected' : ''}>${esc(o.label)} (${o.count})</option>`).join('')}
        </select></label>`;
      if (!current) break; // deeper dropdowns appear only after this pick
      prefix = { ...prefix, [level.key]: current };
    }
    const hint = depth ? `${depth} filter${depth === 1 ? '' : 's'} on — models below are narrowed.` : 'Optional. Pick brand first, then one step at a time — or just tap a suggested model above.';
    return `<section class="map-hier-box" aria-label="Narrow models by brand and category">
      <div class="map-hier-head"><span class="map-hier-title">🔎 Narrow it down</span>
      ${depth ? '<button type="button" class="link-btn map-hier-clear" data-clear-hier>Clear filters</button>' : ''}</div>
      <p class="map-hier-hint">${esc(hint)}</p><div class="map-hier">${fields}</div></section>`;
  }

  // Suggestions for a line: with a hierarchy pick, the pool is narrowed to
  // that branch first (then ranked by the handwriting when text is present);
  // without one, the scored fuzzy matching above runs unchanged.
  function lineSuggestions(l) {
    const sel = normalizeSelection(l.hierarchy || {});
    if (!Object.keys(sel).length) return suggestions({ ...l, text: l.searchText || l.text });
    const pool = filterByHierarchy(state.catalog.products, sel, p => brandOf(p));
    const text = (l.searchText || l.text || '').trim();
    if (!text) return pool;
    const byId = new Map(pool.map(p => [p.id, p]));
    const entries = matchEntries().filter(e => byId.has(e.id));
    const ranked = rankMatches({ ...l, text }, entries, pool.length)
      .map(e => byId.get(e.id)).filter(Boolean);
    return ranked.length ? ranked : pool;
  }

  const mapExpanded = new Set();

  function drawMap(body) {
    const pickedCount = purchase.lines.filter(l => l.productId || l.freeText).length;
    const totalLines = purchase.lines.length;
    const left = totalLines - pickedCount;
    const pct = totalLines ? Math.round(pickedCount / totalLines * 100) : 0;
    body.innerHTML = `
      <div class="review-summary map-summary map-progress-card">
        <div class="map-progress-top">
          <span class="map-progress-title">${left ? `🎯 ${left} to pick` : '✅ All models picked!'}</span>
          <span><b>${pickedCount}</b> of ${totalLines} picked</span>
          ${tierSelect({ id: 'purTier', value: purchase.tier, label: 'Rates', attr: 'data-pur-tier' })}
        </div>
        <div class="map-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${pickedCount} of ${totalLines} picked"><span style="width:${pct}%"></span></div>
        <div class="map-progress-sub"><span class="muted">${left ? 'Tap a model — your pick is remembered for next time.' : 'Nothing left here — continue to godown below.'}</span>
        ${left ? '<button type="button" class="link-btn map-next-btn" data-next-pending>Next unpicked ↓</button>' : ''}</div>
      </div>
      <div class="map-list">${purchase.lines.map((l, i) => {
        const sel = l.productId ? state.productById.get(l.productId) : null;
        const picked = Boolean(sel || l.freeText);
        const head = `<div class="map-head">
          <span class="review-num${picked ? ' done' : ''}">${picked ? '✓' : i + 1}</span>
          <span class="map-title">${esc(reviewLabel(l))}</span>
          <span class="qty-badge">× ${l.qty ?? '?'}</span></div>`;
        if (sel) {
          const sub = productSub(sel); const price = linePrice(l);
          return `<div class="card map-card is-picked" data-line="${l.id}">${head}
            <div class="map-picked">
              <div class="map-pick-main">
                <div class="map-pick-name">${esc(sel.name)}</div>
                ${sub ? `<div class="map-pick-sub">${esc(sub)}</div>` : ''}
                <div class="map-pick-meta">${price == null ? 'No price at this rate'
                  : `${money(price)} each${l.qty ? ` · ${money(price * l.qty)} for ${l.qty}` : ''}`}</div>
              </div>
              <button type="button" class="link-btn" data-change>Change</button>
            </div></div>`;
        }
        if (l.freeText) {
          return `<div class="card map-card is-picked" data-line="${l.id}">${head}
            <div class="map-picked">
              <div class="map-pick-main">
                <div class="map-pick-name">${esc(l.freeText)}</div>
                <div class="map-pick-meta">Not in catalog${l.freePrice != null ? ` · ${money(l.freePrice)}${l.qty ? ` · ${money(l.freePrice * l.qty)} for ${l.qty}` : ''}` : ''}</div>
              </div>
              <button type="button" class="link-btn" data-change>Change</button>
            </div></div>`;
        }
        const all = lineSuggestions(l);
        const isNext = !purchase.lines.slice(0, i).some(x => !(x.productId || x.freeText));
        const expanded = mapExpanded.has(l.id);
        const shown = expanded ? all.slice(0, 50) : all.slice(0, 5);
        return `<div class="card map-card${isNext ? ' is-next' : ''}" data-line="${l.id}">${head}
          ${isNext ? '<p class="map-next-hint">👇 Start here — pick a model for this line</p>' : ''}
          <label class="map-search-wrap"><span aria-hidden="true">🔍</span><input class="map-search" data-f="q" value="${esc(l.searchText || '')}" maxlength="80"
            placeholder="Search brand or model… e.g. Nishad switch" autocomplete="off" aria-label="Search models for ${esc(reviewLabel(l))}"></label>
          ${hierarchySelects(l)}
          <div class="map-sugg" data-sugg>
            ${shown.length ? '<p class="map-sugg-title">✨ Suggested for you — tap one to pick it</p>' : ''}
            ${shown.map((p, j) => { const sub = productSub(p); const price = p.price[purchase.tier]; return `
              <button type="button" class="map-option${j === 0 ? ' is-best' : ''}" data-pick="${esc(p.id)}">
                <span class="map-option-main">
                  <span class="map-option-name">${esc(p.name)}${j === 0 ? ' <span class="best-chip">Best match</span>' : ''}</span>
                  ${sub ? `<span class="map-option-sub">${esc(sub)}</span>` : ''}
                </span>
                <span class="map-option-price">${price == null ? '<span class="no-price">no price</span>' : `${money(price)}${j === 0 && l.qty ? `<small class="map-option-total">${money(price * l.qty)} for ${l.qty}</small>` : ''}`}</span>
              </button>`; }).join('') || '<p class="muted map-empty">No matches — try different words, or “Not in catalog” below.</p>'}
            ${!expanded && all.length > shown.length ? `<button type="button" class="map-more" data-more>+ ${all.length - shown.length} more match${all.length - shown.length === 1 ? '' : 'es'}</button>` : ''}
            ${expanded && all.length > 5 ? `<button type="button" class="map-more" data-less>Show less</button>` : ''}
          </div>
          <details class="map-free"><summary>Not in catalog</summary>
            <label class="field">Free text<input data-f="freeText" value="${esc(l.freeText || '')}" maxlength="120" placeholder="What the customer asked for"></label>
            <label class="field">Your rate (₹, optional)<input data-f="freePrice" type="number" inputmode="decimal" min="0" value="${l.freePrice ?? ''}"></label>
          </details></div>`;
      }).join('')}</div>
      <div class="btn-row review-actions">
        <button type="button" class="btn" id="backReview">← Check again</button>
        ${voiceButton}
        <button type="button" class="btn primary" id="toGodown">Continue to godown</button>
      </div>`;
    // drawMapKeepFocus re-renders into this same body per keystroke — bind once.
    if (!body._mapBound) {
    body._mapBound = true;
    body.addEventListener('input', e => {
      const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
      if (!card || !f) return;
      const line = purchase.lines.find(l => l.id === card.dataset.line);
      if (!line) return;
      if (f === 'q') { line.searchText = e.target.value; save({ lines: purchase.lines }); drawMapKeepFocus(body, line.id); return; }
      if (f === 'freePrice') line.freePrice = e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0);
      else line[f] = e.target.value;
      line.productId = null;
      save({ lines: purchase.lines });
    });
    body.addEventListener('change', e => {
      const card = e.target.closest('[data-line]');
      if (card && e.target.matches('[data-hier]')) {
        const line = purchase.lines.find(l => l.id === card.dataset.line);
        if (!line) return;
        // Picking a level resets every level below it (prefix rule).
        const prev = normalizeSelection(line.hierarchy || {});
        let next = {};
        for (const level of HIERARCHY_LEVELS) {
          if (level.key === e.target.dataset.hier) {
            if (e.target.value) next[level.key] = e.target.value;
            break;
          }
          if (prev[level.key]) next[level.key] = prev[level.key];
          else break;
        }
        line.hierarchy = next;
        line.productId = null;
        save({ lines: purchase.lines }); draw(); return;
      }
      if (!e.target.matches('[data-pur-tier]')) return;
      save({ tier: e.target.value }); draw();
    });
    body.addEventListener('click', e => {
      const card = e.target.closest('[data-line]');
      if (!card) return;
      const line = purchase.lines.find(l => l.id === card.dataset.line);
      const pick = e.target.closest('[data-pick]');
      if (pick && line) {
        line.productId = pick.dataset.pick; line.freeText = null; line.freePrice = null;
        aliases.learn(line.text, line.size, line.productId);
        save({ lines: purchase.lines }); draw(); return;
      }
      if (e.target.closest('[data-change]') && line) {
        line.productId = null; line.freeText = null; line.freePrice = null; line.hierarchy = {};
        save({ lines: purchase.lines }); draw(); return;
      }
      if (e.target.closest('[data-clear-hier]') && line) {
        line.hierarchy = {}; save({ lines: purchase.lines }); draw(); return;
      }
      if (e.target.closest('[data-more]') && line) { mapExpanded.add(line.id); draw(); return; }
      if (e.target.closest('[data-less]') && line) { mapExpanded.delete(line.id); draw(); }
    });
    }
    const nextPending = body.querySelector('[data-next-pending]');
    if (nextPending) nextPending.onclick = () => {
      const card = body.querySelector('.map-card.is-next');
      if (!card) return;
      card.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card.querySelector('[data-f=q]')?.focus({ preventScroll: true });
    };
    body.querySelector('#backReview').onclick = () => setStage('review');
    body.querySelector('#toGodown').onclick = () => setStage('godown');
    const voiceBtn = body.querySelector('[data-voice]');
    if (voiceBtn) voiceBtn.onclick = openVoice;
    body.append(voicePanel.element);
  }

  // Re-render suggestions while typing without losing input focus/caret.
  function drawMapKeepFocus(body, lineId) {
    const card = body.querySelector(`[data-line="${lineId}"]`);
    const input = card?.querySelector('[data-f=q]');
    if (!input) return drawMap(body);
    const pos = input.selectionStart;
    drawMap(body);
    const fresh = body.querySelector(`[data-line="${lineId}"] [data-f=q]`);
    if (fresh) { fresh.focus(); fresh.setSelectionRange(pos, pos); }
  }

  // ---------- godown ----------

  function drawGodown(body) {
    const filledOf = () => purchase.lines.filter(l => l.qtyAvailable != null).length;
    const shortOf = () => purchase.lines.filter(l => l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty).length;
    const refreshSummary = () => {
      const f = body.querySelector('#godFilled'); if (f) f.textContent = filledOf();
      const s = body.querySelector('#godShort');
      if (s) { const n = shortOf(); s.hidden = !n; s.textContent = `⚠ ${n} short`; }
      const mf = body.querySelector('#markFull');
      if (mf && !purchase.lines.some(l => l.qtyAvailable == null && l.qty != null)) mf.remove();
    };
    body.innerHTML = `
      <div class="review-summary map-summary">
        <span><b id="godFilled">${filledOf()}</b> of ${purchase.lines.length} entered</span>
        <span class="warn-chip" id="godShort" ${shortOf() ? '' : 'hidden'}>⚠ ${shortOf()} short</span>
        ${purchase.lines.some(l => l.qtyAvailable == null && l.qty != null) ? '<button type="button" class="link-btn" id="markFull">Mark all full</button>' : ''}
      </div>
      <p class="muted" style="margin:0">Print the slip (no prices) for Rinku, then type what he wrote — or photograph his slip. Blank means “not checked yet”.</p>
      <div class="godown-list">${purchase.lines.map((l, i) => {
        const short = l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty;
        const filled = l.qtyAvailable != null;
        const asked = reviewLabel(l);
        const sub = l.productId && lineName(l) !== asked ? asked
          : !l.productId && !l.freeText ? 'Model not picked yet' : '';
        return `<div class="card godown-line${short ? ' is-short' : filled ? ' is-filled' : ''}" data-line="${l.id}">
          <span class="review-num${filled ? ' done' : ''}${short ? ' short' : ''}" data-num>${filled ? '✓' : i + 1}</span>
          <span class="godown-main">
            <span class="godown-name">${esc(lineName(l))}</span>
            ${sub ? `<span class="godown-sub">${esc(sub)}</span>` : ''}
          </span>
          <span class="qty-badge" title="Requested quantity">req ${l.qty ?? '?'}</span>
          <div class="stepper sm"><button type="button" data-d="-1" aria-label="Decrease available">−</button>
            <input type="number" inputmode="numeric" min="0" data-f="avail" value="${l.qtyAvailable ?? ''}" placeholder="Avl" aria-label="Available quantity for ${esc(lineName(l))}">
            <button type="button" data-d="1" aria-label="Increase available">+</button></div>
          ${!filled && l.qty != null ? '<button type="button" class="link-btn godown-full" data-full>Full</button>' : ''}
        </div>`; }).join('')}</div>
      <input type="file" id="godownPhoto" accept="image/*" hidden>
      <input type="file" id="godownCamera" accept="image/*" capture="environment" hidden>
      <p class="muted" role="status" id="godownStatus"></p>
      <div class="godown-actions">
        <div class="btn-row">
          <button type="button" class="btn" id="slip">🖨 Print godown slip</button>
          <button type="button" class="btn" id="photoSlip">📷 Take photo of slip</button>
          <button type="button" class="btn" id="uploadSlip">📁 Upload slip photo</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="backMap">← Models</button>
          <button type="button" class="btn primary" id="toFinal">Final parchi</button>
        </div>
      </div>`;
    // Bind delegated listeners ONCE per #body element. Never redraw on
    // blur/stepper: replacing the row between mousedown (blur) and click
    // swallows the tap — the next row's first tap would do nothing.
    // Rows update in place instead, and typing keeps focus.
    if (!body._godownBound) {
      body._godownBound = true;
      const updateRow = (card, line) => {
        const filled = line.qtyAvailable != null;
        const short = filled && line.qty != null && line.qtyAvailable < line.qty;
        card.classList.toggle('is-filled', filled && !short);
        card.classList.toggle('is-short', short);
        const num = card.querySelector('[data-num]');
        if (num) {
          num.classList.toggle('done', filled); num.classList.toggle('short', short);
          num.textContent = filled ? '✓' : purchase.lines.findIndex(l => l.id === line.id) + 1;
        }
        const fullBtn = card.querySelector('[data-full]');
        if (!filled && line.qty != null && !fullBtn) {
          const b = document.createElement('button');
          b.type = 'button'; b.className = 'link-btn godown-full'; b.dataset.full = ''; b.textContent = 'Full';
          card.querySelector('.stepper').after(b);
        } else if (filled && fullBtn) fullBtn.remove();
      };
      body.addEventListener('input', e => {
        const card = e.target.closest('[data-line]');
        if (!card || e.target.dataset.f !== 'avail') return;
        const line = purchase.lines.find(l => l.id === card.dataset.line);
        if (!line) return;
        line.qtyAvailable = e.target.value === '' ? null : Math.max(0, parseInt(e.target.value, 10) || 0);
        save({ lines: purchase.lines });
        updateRow(card, line);
        refreshSummary();
      });
      body.addEventListener('click', e => {
        if (e.target.closest('#markFull')) {
          purchase.lines.forEach(l => { if (l.qtyAvailable == null && l.qty != null) l.qtyAvailable = l.qty; });
          save({ lines: purchase.lines }); draw(); return;
        }
        const card = e.target.closest('[data-line]');
        if (!card) return;
        const line = purchase.lines.find(l => l.id === card.dataset.line);
        const input = card.querySelector('[data-f=avail]');
        if (e.target.closest('[data-full]') && line && line.qty != null && input) {
          input.value = line.qty;
          input.dispatchEvent(new Event('input', { bubbles: true }));
          return;
        }
        const step = e.target.closest('[data-d]');
        if (step && input) {
          input.value = Math.max(0, (parseInt(input.value, 10) || 0) + Number(step.dataset.d));
          input.dispatchEvent(new Event('input', { bubbles: true }));
        }
      });
    }
    const markFullBtn = body.querySelector('#markFull');
    if (markFullBtn && !purchase.lines.some(l => l.qtyAvailable == null && l.qty != null)) markFullBtn.remove();
    body.querySelector('#slip').onclick = () => showPickingSlip(body, receiptLines(false), purchase.customer);
    body.querySelector('#photoSlip').onclick = () => body.querySelector('#godownCamera').click();
    body.querySelector('#uploadSlip').onclick = () => body.querySelector('#godownPhoto').click();
    const onSlipPicked = async e => {
      const file = e.target.files[0]; if (!file) return;
      e.target.value = '';
      const status = body.querySelector('#godownStatus');
      status.textContent = 'Reading Rinku’s slip…';
      try {
        const lines = (await readPhotos([await fileToDataUrl(file)], 'godown')).lines;
        if (!lines.length) throw new Error('Could not read that slip.');
        // Match by order first, then by item text similarity.
        purchase.lines.forEach((l, i) => {
          const hit = lines[i] && Math.abs(lines.length - purchase.lines.length) <= 1 ? lines[i]
            : lines.find(x => x.text.toLowerCase().includes(l.text.toLowerCase().split(' ')[0]));
          if (hit && hit.qty != null) l.qtyAvailable = hit.qty;
        });
        save({ lines: purchase.lines }); draw();
        toast('Available quantities filled — please check them');
      } catch (err) { status.textContent = ''; toast(err.message || 'Could not read the slip'); }
    };
    body.querySelector('#godownPhoto').addEventListener('change', onSlipPicked);
    body.querySelector('#godownCamera').addEventListener('change', onSlipPicked);
    body.querySelector('#backMap').onclick = () => setStage('map');
    body.querySelector('#toFinal').onclick = () => setStage('final');
  }

  // ---------- final ----------

  function drawFinal(body) {
    const lines = receiptLines(true);
    // The preview mirrors the printed parchi: only lines with a quantity
    // to bill are listed; the rest collapse into one quiet details line.
    const billable = purchase.lines.filter(l => (effectiveQty(l) || 0) > 0);
    const skipped = purchase.lines.filter(l => !billable.includes(l));
    const skipReason = l => `${l.qtyAvailable === 0 ? '0 available' : 'no quantity yet'}${!l.productId && !l.freeText ? ' · model not picked' : ''}`;
    body.innerHTML = `
      <div class="review-summary map-summary final-summary">
        <span><b>${billable.length}</b> of ${purchase.lines.length} items billed</span>
        <span class="final-total">${money(total())}</span>
      </div>
      <div class="card final-card">
        <label class="field">Customer<input id="cust" maxlength="160" value="${esc(purchase.customer)}" placeholder="Customer name"></label>
        ${!purchase.customer.trim() && purchase.pages.length ? '<p style="margin:6px 0 0"><button type="button" class="link-btn" data-fetch-name>Get customer name from photo</button></p>' : ''}
        ${billable.length ? `<div class="final-list">${billable.map((l, j) => {
          const price = linePrice(l); const qty = effectiveQty(l);
          const shortAsked = l.qtyAvailable != null && l.qty != null && l.qtyAvailable < l.qty;
          return `<div class="q-line">
            <span class="final-num">${j + 1}</span>
            <div style="flex:1;min-width:0"><div class="nm">${esc(lineName(l))}</div>
              <div class="sb">${qty} × ${price == null ? 'on request' : money(price)}${shortAsked ? ` <span class="muted">(asked ${l.qty})</span>` : ''}</div></div>
            <div class="amt">${price == null ? '—' : money(price * qty)}</div></div>`;
        }).join('')}</div>
        <div class="q-total"><span style="font-weight:600">Total</span><b>${money(total())}</b></div>`
        : `<p class="muted final-empty">Nothing to bill yet — quantities are 0 or not entered. Set available quantities in Godown (and pick models in Models).</p>`}
        ${skipped.length ? `<details class="final-skipped"><summary>${skipped.length} item${skipped.length === 1 ? '' : 's'} not included</summary>
          <ul>${skipped.map(l => `<li><span>${esc(lineName(l))}</span><span class="muted">${esc(skipReason(l))}</span></li>`).join('')}</ul></details>` : ''}
      </div>
      <div class="godown-actions">
        <div class="btn-row">
          <button type="button" class="btn primary" id="printFinal" ${billable.length ? '' : 'disabled'}>🖨 Print / WhatsApp final parchi</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="openQuotes">Open in Quotes</button>
          <button type="button" class="btn" id="copyText">Copy text</button>
        </div>
        <div class="btn-row">
          <button type="button" class="btn" id="backGodown">← Godown quantities</button>
          <a class="btn" href="#/scan">All parchis</a>
        </div>
      </div>
      <p class="muted" style="margin-top:8px">${purchase.quoteId ? 'This final parchi is in <a href="#/quotes/saved">Quotes → Saved</a>. ' : ''}Saved on this device. “Copy” a parchi from the list to reuse the same scan with different models.</p>`;
    body.querySelector('#cust').addEventListener('input', e => save({ customer: e.target.value }));
    body.querySelector('#cust').addEventListener('change', () => { try { ensureFinalQuote(); } catch { /* name sync is best-effort */ } });
    bindFetchName(body);
    body.querySelector('#printFinal').onclick = () => showFinalParchi(body, lines, purchase.customer);
    body.querySelector('#openQuotes').onclick = () => {
      try {
        const saved = ensureFinalQuote();
        if (!saved) return toast('No catalog models picked yet');
        loadQuote(saved);
        location.hash = '#/quotes';
      } catch (err) { toast(err.message); }
    };
    body.querySelector('#copyText').onclick = () => {
      if (!lines.length) return toast('Nothing to copy yet — no quantities to bill');
      copyText([
        `*Final parchi*${purchase.customer ? ` for ${purchase.customer}` : ''}`, '',
        ...lines.map((x, i) => `${i + 1}. ${x.p.name} — ${x.qty} × ${x.unit == null ? 'on request' : money(x.unit)}`),
        '', `*Total: ${money(total())}*`,
      ].join('\n'));
    };
    body.querySelector('#backGodown').onclick = () => setStage('godown');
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
        <a class="btn" data-open href="#/scan/${esc(p.id)}" style="min-height:40px">Open</a>
        <button type="button" class="btn" data-copy style="min-height:40px">Copy</button>
        <button type="button" class="btn danger" data-del style="min-height:40px;padding:0 12px" aria-label="Delete parchi">Delete</button>
      </li>`).join('')}</ul>` : `
      <div class="card empty">
        <div class="empty-icon"><svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg></div>
        <h2 class="h2">Scan a customer’s parchi</h2>
        <p class="muted">Photograph the handwritten list once. The app reads it, you check it, pick the model for each line, print a slip for the godown, and print the final bill — no re-scanning.</p>
      </div>`}
    <p style="margin:14px 0"><button type="button" class="btn primary" id="newScan" style="width:100%">📷 Scan parchi</button></p>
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
    if (e.target.closest('[data-copy]')) {
      const copy = purchases.clone(row.dataset.id);
      if (copy) { toast('Copied — original untouched'); location.hash = `#/scan/${copy.id}`; }
      return;
    }
    const del = e.target.closest('[data-del]');
    if (del) {
      if (!del.dataset.armed) { del.dataset.armed = '1'; del.textContent = 'Sure?'; return; }
      purchases.delete(row.dataset.id); row.remove(); toast('Deleted');
    }
  });
}
