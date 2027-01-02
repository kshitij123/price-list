// Scan wizard — Models step: fuzzy suggestions + Brand→Type cascade per line, alias learning.
import { state, search, brandOf } from '../../catalogStore.js';
import { tierSelect } from '../common.js';
import { esc, money } from '../../format.js';
import { aliases } from '../../purchases.js';
import { rankMatches } from '../../scanParse.js';
import {
  HIERARCHY_LEVELS, buildHierarchy, hierarchyChildren, filterByHierarchy, normalizeSelection, pruneSelection,
} from '../../catalogHierarchy.js';

export function renderModelsStep(ctx) {
  let purchase = ctx.purchase;
  const save = (patch) => { purchase = ctx.save(patch); return purchase; };
  const { body, draw, setStage, linePrice, total, reviewLabel, voiceButton, openVoice, voicePanel, mapExpanded } = ctx;
  // ---------- map models ----------

  // Scored fuzzy matching over the whole catalog (incl. sheet-fed aliases in
  // tags): "12 Module Light" finds "12 modular sheet", and a conflicting
  // size (16A for a 6A line) is buried instead of ranked first.
  // Several models share one name ("12 modular sheet" in Black Line, Flat
  // Silver, Cromo…) — the family/category line is what tells them apart.
  function productSub(p) {
    const { brand } = brandOf(p);
    const parts = [];
    const hasL = p.attributes?.l1 || p.attributes?.l2;
    for (const x of [brand?.name, p.attributes?.l1, p.attributes?.l2, ...(hasL ? [] : [p.category]), p.spec]) {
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

  // ---- cascade dropdowns: Brand -> Category -> Family -> Type ----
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

  const FRIENDLY_LEVELS = { brand: 'Brand', l0: 'Category', l1: 'Family', l2: 'Type' };
  function hierarchySelects(l) {
    const root = hierarchyRoot();
    const sel = pruneSelection(root, l.hierarchy || {});
    const depth = Object.keys(sel).length;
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
    const sel = pruneSelection(hierarchyRoot(), l.hierarchy || {});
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
  drawMap(body);
}
