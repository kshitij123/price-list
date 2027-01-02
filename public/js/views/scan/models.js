// Scan wizard — Item step (models): one open line at a time, brand-first
// gating, picker-sheet cascade, gated suggestions, pick-and-advance with a
// dock undo strip. Redraws keep/reveal rows (never a timer redraw); search
// updates only its suggestions slot so the input element keeps focus.
import { state, brandOf, catalogRoot } from '../../catalogStore.js';
import { tierSelect } from '../common.js';
import { esc, money } from '../../format.js';
import { aliases } from '../../purchases.js';
import {
  HIERARCHY_LEVELS, hierarchyChildren, normalizeSelection, pruneSelection,
} from '../../catalogHierarchy.js';
import { suggestionsFor, likelyBrands } from '../../scanSuggestions.js';
import { openPicker } from '../pickerSheet.js';

// Undo-toast state must survive the full redraw that follows a pick.
const undoByPurchase = new Map();

export function renderModelsStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, linePrice, reviewLabel, mapExpanded, dock } = ctx;
  const root = catalogRoot();

  ctx.setPrimary({ id: 'toGodown', label: 'Godown', onTap: () => setStage('godown') });

  function productSub(p) {
    const { brand } = brandOf(p);
    const parts = [];
    const hasL = p.attributes?.l1 || p.attributes?.l2;
    for (const x of [brand?.name, p.attributes?.l1, p.attributes?.l2, ...(hasL ? [] : [p.category]), p.spec]) {
      if (!x) continue;
      const v = String(x).trim();
      if (v && !parts.some((y) => y.toLowerCase() === v.toLowerCase())
        && !p.name.toLowerCase().includes(v.toLowerCase())) parts.push(v);
    }
    return parts.join(' · ');
  }

  let matchCache = null;
  function matchEntries() {
    if (matchCache && matchCache.cat === state.catalog) return matchCache.entries;
    const entries = state.index.map((r) => ({
      id: r.product.id, name: r.product.name, hay: r.hay, product: r.product,
      brandName: r.product.attributes?.brand || brandOf(r.product).brand?.name,
    }));
    matchCache = { cat: state.catalog, entries };
    return entries;
  }

  function applyHierarchyPick(line, key, value) {
    const sel = pruneSelection(root, line.hierarchy || {});
    const idx = HIERARCHY_LEVELS.findIndex((l) => l.key === key);
    const next = {};
    for (let i = 0; i < idx; i++) if (sel[HIERARCHY_LEVELS[i].key]) next[HIERARCHY_LEVELS[i].key] = sel[HIERARCHY_LEVELS[i].key];
    if (value) next[key] = value;
    for (;;) {
      const depth = Object.keys(normalizeSelection(next)).length;
      if (depth >= HIERARCHY_LEVELS.length) break;
      const opts = hierarchyChildren(root, next);
      if (opts.length !== 1) break;
      next[HIERARCHY_LEVELS[depth].key] = opts[0].value;
    }
    line.hierarchy = next;
    line.productId = null;
    save({ lines: purchase.lines });
    draw({ keep: line.id });
  }

  function openLevelPicker(line, key, opener) {
    const sel = pruneSelection(root, line.hierarchy || {});
    const idx = HIERARCHY_LEVELS.findIndex((l) => l.key === key);
    const prefix = {};
    for (let i = 0; i < idx; i++) if (sel[HIERARCHY_LEVELS[i].key]) prefix[HIERARCHY_LEVELS[i].key] = sel[HIERARCHY_LEVELS[i].key];
    const options = hierarchyChildren(root, prefix).map((o) => ({ value: o.value, label: o.label, count: o.count }));
    const featured = key === 'brand' ? likelyBrands({ line, entries: matchEntries(), root, limit: 6 }) : [];
    openPicker({
      title: `${HIERARCHY_LEVELS[idx].label} chuno`,
      options, featured, opener,
      onPick: (value) => applyHierarchyPick(line, key, value),
    });
  }

  function chipsHtml(line) {
    const sel = pruneSelection(root, line.hierarchy || {});
    return HIERARCHY_LEVELS.filter((l) => sel[l.key])
      .map((l) => `<button type="button" class="hier-chip" data-clear-level="${esc(l.key)}" aria-label="Hatao ${esc(sel[l.key])}">${esc(sel[l.key])} ×</button>`).join('');
  }

  function nextLevelButton(line) {
    const sel = pruneSelection(root, line.hierarchy || {});
    const depth = Object.keys(sel).length;
    if (depth >= HIERARCHY_LEVELS.length) return '';
    const level = HIERARCHY_LEVELS[depth];
    const label = depth === 0 ? 'Brand chuno' : `${level.label} chuno`;
    return `<button type="button" class="btn hier-pick-btn" data-hier="${esc(level.key)}">🔎 ${esc(label)}</button>`;
  }

  function openLineId() {
    const unpicked = purchase.lines.find((l) => !l.productId && !l.freeText);
    if (!mapExpanded.size && unpicked) mapExpanded.add(unpicked.id);
    const cur = [...mapExpanded].find((id) => purchase.lines.some((l) => l.id === id && !l.productId && !l.freeText));
    return cur || unpicked?.id || null;
  }
  function setOpen(id) {
    mapExpanded.clear();
    if (id) mapExpanded.add(id);
  }

  // "Agla item" targets the first unpicked row that is not already open.
  const nextPendingLine = () => {
    const open = openLineId();
    return purchase.lines.find((x) => !x.productId && !x.freeText && x.id !== open) || null;
  };
  const getUndo = () => undoByPurchase.get(purchase.id) || null;
  const setUndo = (v) => { if (v) undoByPurchase.set(purchase.id, v); else undoByPurchase.delete(purchase.id); };
  let suggShown = 5;

  function suggHtml(line) {
    const aliasId = aliases.get(line.text, line.size);
    const sugg = suggestionsFor({ line, root, entries: matchEntries(), productById: state.productById, aliasId });
    if (!sugg.open) return '<p class="muted map-gate-hint">Pehle brand chuno, phir item dikhenge</p>';
    const shown = sugg.products.slice(0, suggShown);
    const more = sugg.products.length > suggShown;
    return sugg.open ? `<div class="map-sugg" data-sugg>
      ${shown.length ? '<p class="map-sugg-title">✨ Suggested for you — tap one to pick it</p>' : ''}
      ${shown.map((p, j) => { const sub = productSub(p); const price = p.price[purchase.tier]; return `
        <button type="button" class="map-option${j === 0 ? ' is-best' : ''}" data-pick="${esc(p.id)}">
          <span class="map-option-main">
            <span class="map-option-name">${esc(p.name)}${j === 0 ? ' <span class="best-chip">Best match</span>' : ''}</span>
            ${sub ? `<span class="map-option-sub">${esc(sub)}</span>` : ''}
          </span>
          <span class="map-option-price">${price == null ? '<span class="no-price">no price</span>' : `${money(price)}${j === 0 && line.qty ? `<small class="map-option-total">${money(price * line.qty)} for ${line.qty}</small>` : ''}`}</span>
        </button>`; }).join('') || '<p class="muted map-empty">No matches — try different words, or “List mein nahi hai” below.</p>'}
      ${more ? '<button type="button" class="map-more" data-more-sugg>Aur dikhao</button>' : ''}
    </div>` : '';
  }

  function showPickUndo() {
    dock?.showNotice({
      text: 'Model lag gaya',
      actions: [{
        label: 'Wapas lo', hook: 'undoPick',
        onTap: () => {
          const pending = getUndo();
          const target = purchase.lines.find((x) => x.id === pending?.lineId);
          if (target && pending) {
            target.productId = pending.prev.productId; target.freeText = pending.prev.freeText; target.freePrice = pending.prev.freePrice;
            setOpen(target.id);
          }
          setUndo(null);
          dock.hideNotice();
          save({ lines: purchase.lines });
          if (target) draw({ reveal: target.id });
        },
      }],
      timeoutMs: 6000,
      onClose: () => setUndo(null),
    });
  }

  function drawMap(body) {
    const pickedCount = purchase.lines.filter((l) => l.productId || l.freeText).length;
    const totalLines = purchase.lines.length;
    const pct = totalLines ? Math.round(pickedCount / totalLines * 100) : 0;
    const openId = openLineId();
    body.innerHTML = `
      <div class="map-summary-line">
        <span class="map-progress-count"><b>${pickedCount}</b> / ${totalLines} chune</span>
        <div class="map-progress" role="progressbar" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${pickedCount} of ${totalLines} picked"><span style="width:${pct}%"></span></div>
        ${tierSelect({ id: 'purTier', value: purchase.tier, label: 'Rates', attr: 'data-pur-tier' })}
        <button type="button" class="link-btn map-next-btn" data-next-pending hidden>Agla item ↓</button>
      </div>
      <div class="map-list">${purchase.lines.map((l, i) => {
        const pickedProd = l.productId ? state.productById.get(l.productId) : null;
        const picked = Boolean(pickedProd || l.freeText);
        const head = `<div class="map-head">
          <span class="review-num${picked ? ' done' : ''}">${picked ? '✓' : i + 1}</span>
          <span class="map-title">${esc(reviewLabel(l))}</span>
          <span class="qty-badge">× ${l.qty ?? '?'}</span></div>`;
        if (picked && l.id !== openId) {
          const name = pickedProd ? pickedProd.name : l.freeText;
          const price = pickedProd ? linePrice(l) : l.freePrice;
          return `<div class="card map-card is-picked" data-line="${l.id}">${head}
            <div class="map-picked">
              <div class="map-pick-main"><div class="map-pick-name">${esc(name)}</div>
              <div class="map-pick-meta">${price == null ? 'Is rate par daam nahi' : `${money(price)} each${l.qty ? ` · ${money(price * l.qty)} for ${l.qty}` : ''}`}</div></div>
              <button type="button" class="link-btn" data-change>Change</button>
            </div></div>`;
        }
        if (l.id !== openId) {
          return `<div class="card map-card" data-line="${l.id}">${head}
            <button type="button" class="btn map-open-btn" data-open-line="${esc(l.id)}">Chuno</button></div>`;
        }
        return `<div class="card map-card is-next" data-line="${l.id}">${head}
          ${chipsHtml(l)}
          ${nextLevelButton(l)}
          <label class="map-search-wrap"><span aria-hidden="true">🔍</span><input class="map-search" data-f="q" value="${esc(l.searchText || '')}" maxlength="80"
            placeholder="Search brand ya model…" autocomplete="off" aria-label="Search models for ${esc(reviewLabel(l))}"></label>
          <div data-sugg-slot>${suggHtml(l)}</div>
          <details class="map-free"><summary>List mein nahi hai</summary>
            <label class="field">Free text<input data-f="freeText" value="${esc(l.freeText || '')}" maxlength="120" placeholder="What the customer asked for"></label>
            <label class="field">Your rate (₹, optional)<input data-f="freePrice" type="number" inputmode="decimal" min="0" value="${l.freePrice ?? ''}"></label>
            <button type="button" class="btn" data-free-done style="margin-top:8px">Ho gaya</button>
          </details></div>`;
      }).join('')}</div>
      <div class="btn-row review-actions">
        <button type="button" class="btn" id="backReview">← Check again</button>
      </div>`;
    if (!body._mapBound) {
      body._mapBound = true;
      window.addEventListener('scroll', () => {
        if (!body.isConnected) return;
        const btn = body.querySelector('[data-next-pending]');
        const nx = nextPendingLine();
        if (!btn || !nx) return;
        const row = body.querySelector(`[data-line="${nx.id}"]`);
        const r = row?.getBoundingClientRect();
        if (r) btn.hidden = !(r.bottom > window.innerHeight || r.top < 0);
      }, { passive: true });
      let composing = false;
      body.addEventListener('compositionstart', () => { composing = true; });
      body.addEventListener('compositionend', (e) => {
        composing = false;
        const card = e.target.closest('[data-line]');
        if (card && e.target.dataset.f === 'q') updateSugg(card);
      });
      const updateSugg = (card) => {
        const line = purchase.lines.find((l) => l.id === card.dataset.line);
        const slot = card.querySelector('[data-sugg-slot]');
        if (line && slot) slot.innerHTML = suggHtml(line);
      };
      body.addEventListener('input', (e) => {
        const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
        if (!card || !f) return;
        const line = purchase.lines.find((l) => l.id === card.dataset.line);
        if (!line) return;
        if (f === 'q') {
          line.searchText = e.target.value; save({ lines: purchase.lines });
          if (!composing) updateSugg(card); // slot only: input element keeps focus
          return;
        }
        if (f === 'freePrice') line.freePrice = e.target.value === '' ? null : Math.max(0, Number(e.target.value) || 0);
        else line[f] = e.target.value;
        line.productId = null;
        save({ lines: purchase.lines });
      });
      body.addEventListener('change', (e) => {
        if (!e.target.matches('[data-pur-tier]')) return;
        save({ tier: e.target.value }); draw({ keep: openLineId() || undefined });
      });
      body.addEventListener('click', (e) => {
        const card = e.target.closest('[data-line]');
        const line = card ? purchase.lines.find((l) => l.id === card.dataset.line) : null;
        const pick = e.target.closest('[data-pick]');
        if (pick && line) {
          const prev = { productId: line.productId, freeText: line.freeText, freePrice: line.freePrice };
          line.productId = pick.dataset.pick; line.freeText = null; line.freePrice = null;
          aliases.learn(line.text, line.size, line.productId);
          setUndo({ lineId: line.id, prev });
          save({ lines: purchase.lines });
          const next = purchase.lines.find((x) => !x.productId && !x.freeText);
          setOpen(next?.id || null);
          draw({ reveal: next?.id || line.id });
          showPickUndo(); // timer only hides the strip — never redraws
          return;
        }
        const moreBtn = e.target.closest('[data-more-sugg]');
        if (moreBtn && line) { suggShown += 5; updateSugg(card); return; }
        const freeDone = e.target.closest('[data-free-done]');
        if (freeDone && line) {
          const ft = card.querySelector('[data-f="freeText"]')?.value.trim();
          if (!ft) return;
          line.freeText = ft; line.productId = null;
          save({ lines: purchase.lines });
          const next = purchase.lines.find((x) => !x.productId && !x.freeText);
          setOpen(next?.id || null);
          draw({ reveal: next?.id || line.id });
          return;
        }
        const openBtn = e.target.closest('[data-open-line]');
        if (openBtn) { setOpen(openBtn.dataset.openLine); suggShown = 5; draw({ reveal: openBtn.dataset.openLine }); return; }
        const hierBtn = e.target.closest('[data-hier]');
        if (hierBtn && line) { openLevelPicker(line, hierBtn.dataset.hier, hierBtn); return; }
        const clearChip = e.target.closest('[data-clear-level]');
        if (clearChip && line) { applyHierarchyPick(line, clearChip.dataset.clearLevel, ''); return; }
        if (e.target.closest('[data-change]') && line) {
          line.productId = null; line.freeText = null; line.freePrice = null; line.hierarchy = {};
          setOpen(line.id);
          save({ lines: purchase.lines }); draw({ reveal: line.id }); return;
        }
        if (e.target.closest('[data-undo-pick]')) {
          const pending = getUndo();
          const target = purchase.lines.find((x) => x.id === pending?.lineId);
          if (target && pending) {
            target.productId = pending.prev.productId; target.freeText = pending.prev.freeText; target.freePrice = pending.prev.freePrice;
            setOpen(target.id);
          }
          setUndo(null);
          dock?.hideNotice();
          save({ lines: purchase.lines });
          if (target) draw({ reveal: target.id });
          return;
        }
        // Whole closed row is tappable (the visible Chuno button is its label).
        if (card && line && line.id !== openLineId() && !e.target.closest('button, input, textarea, select, a, details')) {
          setOpen(line.id); suggShown = 5; draw({ reveal: line.id });
        }
      });
    }
    const nextPending = body.querySelector('[data-next-pending]');
    if (nextPending) {
      nextPending.onclick = () => {
        const next = nextPendingLine();
        if (!next) return;
        setOpen(next.id);
        suggShown = 5;
        draw({ reveal: next.id });
        document.querySelector(`[data-line="${next.id}"] [data-f=q]`)?.focus({ preventScroll: true });
      };
      // "Agla item" only when the next unpicked row is off-screen.
      requestAnimationFrame(() => {
        const next = nextPendingLine();
        if (!next) { nextPending.hidden = true; return; }
        const row = body.querySelector(`[data-line="${next.id}"]`);
        const r = row?.getBoundingClientRect();
        nextPending.hidden = !r || (r.top < window.innerHeight && r.bottom > 0);
      });
    }
    body.querySelector('#backReview').onclick = () => setStage('review');
  }
  drawMap(body);
}
