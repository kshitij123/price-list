// Scan wizard — Item step (models): one open line at a time, brand-first
// gating, picker-sheet cascade, gated suggestions, pick-and-advance with a
// dock undo strip. Redraws keep/reveal rows (never a timer redraw); search
// updates only its suggestions slot so the input element keeps focus.
import { state, brandOf, catalogRoot } from '../../catalogStore.js';
import { tierSelect } from '../common.js';
import { esc, money } from '../../format.js';
import { aliases } from '../../purchases.js';
import { topSuggestion } from '../../scanSuggestions.js';
import { openCascadeSheet } from '../cascadeSheet.js';

// Undo-toast state must survive the full redraw that follows a pick.
const undoByPurchase = new Map();
const rejectedByLine = new Map();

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

  function commitPick(line, productId) {
    const prev = { productId: line.productId, freeText: line.freeText, freePrice: line.freePrice };
    line.productId = productId; line.freeText = null; line.freePrice = null;
    aliases.learn(line.text, line.size, line.productId);
    setUndo({ lineId: line.id, prev });
    save({ lines: purchase.lines });
    const next = purchase.lines.find((x) => !x.productId && !x.freeText);
    setOpen(next?.id || null);
    draw({ reveal: next?.id || line.id });
    showPickUndo();
  }
  function openLineSheet(line, opener) {
    openCascadeSheet({ parchiText: reviewLabel(line), qty: line.qty, tier: purchase.tier, root, line, entries: matchEntries(), productById: state.productById, aliasId: aliases.get(line.text, line.size), productSub, priceFor: (pp) => pp.price[purchase.tier], onPick: (id) => commitPick(line, id), opener });
  }
  function suggOneHtml(line) {
    const sg = topSuggestion({ line, root, entries: matchEntries(), productById: state.productById, aliasId: aliases.get(line.text, line.size), rejectedIds: rejectedByLine.get(line.id) || [] });
    if (!sg) return '<button type="button" class="btn hier-pick-btn" data-choose-item>Choose item</button>';
    const pp = sg.product; const sub = productSub(pp); const price = pp.price[purchase.tier];
    return `<div class="sugg-one" data-sugg-one><div class="sugg-main"><span class="sugg-tag">Suggested</span><span class="map-option-name">${esc(pp.name)}</span>${sub?`<span class="map-option-sub">${esc(sub)}</span>`:''}</div><span class="map-option-price">${price==null?'<span class="no-price">no price</span>':`${money(price)}${line.qty?`<small class="map-option-total"> = ${money(price*line.qty)} for ${line.qty}</small>`:''}`}</span><div class="sugg-actions"><button type="button" class="btn sugg-accept" data-accept="${esc(pp.id)}">Accept</button><button type="button" class="btn sugg-reject" data-reject="${esc(pp.id)}">Reject</button></div></div>`;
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
          ${suggOneHtml(l)}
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
      body.addEventListener('input', (e) => {
        const card = e.target.closest('[data-line]'); const f = e.target.dataset.f;
        if (!card || !f) return;
        const line = purchase.lines.find((l) => l.id === card.dataset.line);
        if (!line) return;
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
        const accept = e.target.closest('[data-accept]');
        if (accept && line) { commitPick(line, accept.dataset.accept); return; }
        const reject = e.target.closest('[data-reject]');
        if (reject && line) { const arr = rejectedByLine.get(line.id) || []; arr.push(reject.dataset.reject); rejectedByLine.set(line.id, arr); draw({ keep: line.id }); openLineSheet(line, null); return; }
        const choose = e.target.closest('[data-choose-item]');
        if (choose && line) { openLineSheet(line, choose); return; }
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
        if (openBtn) { setOpen(openBtn.dataset.openLine); draw({ reveal: openBtn.dataset.openLine }); return; }
        if (e.target.closest('[data-change]') && line) {
          line.productId = null; line.freeText = null; line.freePrice = null; line.hierarchy = {};
          setOpen(line.id);
          save({ lines: purchase.lines }); draw({ reveal: line.id }); openLineSheet(line, null); return;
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
          setOpen(line.id); draw({ reveal: line.id });
        }
      });
    }
    const nextPending = body.querySelector('[data-next-pending]');
    if (nextPending) {
      nextPending.onclick = () => {
        const next = nextPendingLine();
        if (!next) return;
        setOpen(next.id);
        draw({ reveal: next.id });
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
