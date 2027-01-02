// Cascade bottom sheet for Item step: chips + level tiles + search + products in one dialog.
import { esc, money } from '../format.js';
import { HIERARCHY_LEVELS, hierarchyChildren, normalizeSelection, pruneSelection } from '../catalogHierarchy.js';
import { suggestionsFor, likelyBrands } from '../scanSuggestions.js';

const BADGE_COLORS = ['#b31031', '#1d4ed8', '#0f766e', '#b45309', '#6d28d9', '#be185d', '#0369a1', '#15803d'];
const badge = (label) => `<span class="picker-badge" style="--badge:${BADGE_COLORS[Math.abs([...String(label||'?')].reduce((a,c)=>a+c.charCodeAt(0),0))%BADGE_COLORS.length]}">${esc((String(label||'?').trim().charAt(0)||'?'))}</span>`;

export function openCascadeSheet({ parchiText, qty, tier, root, line, entries, productById, aliasId, productSub, priceFor, onPick, opener }) {
  const dialog = document.createElement('dialog');
  dialog.className = 'picker-sheet brand-sheet cascade-sheet';
  dialog.setAttribute('aria-label', 'Item chuno');
  let sel = pruneSelection(root, line.hierarchy || {});
  let q = line.searchText || '';
  let shown = 20;
  dialog.innerHTML = `
    <div class="sheet-top"><h2>${esc(parchiText||'')}${qty ? ` <small>× ${esc(qty)}</small>` : ''}</h2>
      <button type="button" data-picker-close aria-label="Band karo">×</button></div>
    <label class="picker-search"><input type="search" data-sheet-q value="${esc(q)}" placeholder="Search brand ya model…" aria-label="Search items"></label>
    <div class="picker-body"><div data-sheet-chips></div><div data-sheet-levels></div><div data-sheet-products></div></div>`;
  document.body.appendChild(dialog);
  const prevOverflow = document.body.style.overflow;
  const prevScrollY = window.scrollY;
  document.body.style.overflow = 'hidden';
  const fitHeight = () => { const vvH = window.visualViewport?.height || window.innerHeight; dialog.style.maxHeight = `${Math.min(Math.round(vvH*0.85), vvH-16)}px`; };
  fitHeight(); window.visualViewport?.addEventListener('resize', fitHeight);

  function renderSlots() {
    sel = pruneSelection(root, sel);
    // auto-select single-option levels
    for (;;) {
      const depth = Object.keys(normalizeSelection(sel)).length;
      if (depth >= HIERARCHY_LEVELS.length) break;
      const opts = hierarchyChildren(root, sel);
      if (opts.length !== 1) break;
      sel[HIERARCHY_LEVELS[depth].key] = opts[0].value;
    }
    const chipsEl = dialog.querySelector('[data-sheet-chips]');
    const levelsEl = dialog.querySelector('[data-sheet-levels]');
    const prodsEl = dialog.querySelector('[data-sheet-products]');
    chipsEl.innerHTML = HIERARCHY_LEVELS.filter((l)=>sel[l.key]).map((l)=>`<button type="button" class="hier-chip" data-clear-level="${esc(l.key)}" aria-label="Hatao ${esc(sel[l.key])}">${esc(sel[l.key])} ×</button>`).join('');
    const depth = Object.keys(normalizeSelection(sel)).length;
    let levelsHtml = '';
    if (depth < HIERARCHY_LEVELS.length) {
      const level = HIERARCHY_LEVELS[depth];
      const opts = hierarchyChildren(root, sel);
      const tile = (o) => `<button type="button" class="picker-tile" data-hier-option="${esc(o.value)}">${badge(o.label)}<span class="picker-tile-text"><span class="picker-tile-label">${esc(o.label)}</span>${o.count!=null?`<span class="picker-tile-count">${o.count} items</span>`:''}</span></button>`;
      if (depth === 0) {
        const featured = likelyBrands({ line, entries, root });
        const featOpts = opts.filter((o)=>featured.includes(o.value));
        const rest = opts.filter((o)=>!featured.includes(o.value));
        levelsHtml = `<p class="picker-group-title">Is item ke liye</p><div class="picker-grid">${featOpts.map(tile).join('')}</div>${featOpts.length?'<p class="picker-group-title">Saare</p>':''}<div class="picker-grid">${rest.map(tile).join('')}</div>`;
      } else {
        levelsHtml = `<p class="picker-group-title">${esc(level.label)} chuno</p><div class="picker-grid">${opts.map(tile).join('')}</div>`;
      }
      if (!opts.length) levelsHtml = '<p class="muted">Kuchh nahi mila</p>';
    }
    levelsEl.innerHTML = levelsHtml;
    if (q.trim()) { const qq=q.trim().toLowerCase(); levelsEl.querySelectorAll('[data-hier-option]').forEach((b)=>{ b.hidden = !b.dataset.hierOption.toLowerCase().includes(qq); }); }
    const sugg = suggestionsFor({ line: { ...line, hierarchy: sel, searchText: q }, root, entries, productById, aliasId });
    if (!sugg.open) { prodsEl.innerHTML = ''; return; }
    const rows = sugg.products.slice(0, shown);
    prodsEl.innerHTML = rows.length ? rows.map((p)=>{
      const price = priceFor ? priceFor(p) : p.price?.[tier];
      const sub = productSub ? productSub(p) : '';
      return `<button type="button" class="sheet-prod" data-pick="${esc(p.id)}"><span class="sheet-prod-main"><span class="sheet-prod-name">${esc(p.name)}</span>${sub?`<span class="sheet-prod-sub">${esc(sub)}</span>`:''}</span><span class="sheet-prod-price">${price==null?'<span class="no-price">no price</span>':money(price)}</span></button>`;
    }).join('') + (sugg.products.length>shown?'<button type="button" class="map-more" data-sheet-more>Aur dikhao</button>':'')
      : '<p class="muted">No matches - try different words</p>';
  }

  dialog.querySelector('[data-picker-close]').onclick = () => dialog.close();
  let composing = false;
  const input = dialog.querySelector('[data-sheet-q]');
  input.addEventListener('compositionstart', ()=>{ composing=true; });
  input.addEventListener('compositionend', ()=>{ composing=false; q=input.value; shown=20; renderSlots(); });
  input.addEventListener('input', ()=>{ if(composing) return; q=input.value; shown=20; renderSlots(); });
  dialog.addEventListener('click', (e)=>{
    if (e.target === dialog) dialog.close();
    const pick = e.target.closest('[data-pick]');
    if (pick) { const id=pick.dataset.pick; const s={...sel}; const qq=q; dialog.close(); onPick?.(id, s, qq); return; }
    if (e.target.closest('[data-sheet-more]')) { shown+=20; renderSlots(); return; }
    const chip = e.target.closest('[data-clear-level]');
    if (chip) {
      const idx = HIERARCHY_LEVELS.findIndex((l)=>l.key===chip.dataset.clearLevel);
      const next={}; for(let i=0;i<idx;i++) if(sel[HIERARCHY_LEVELS[i].key]) next[HIERARCHY_LEVELS[i].key]=sel[HIERARCHY_LEVELS[i].key];
      sel = normalizeSelection(next); renderSlots(); return;
    }
    const tileBtn = e.target.closest('[data-hier-option]');
    if (tileBtn) {
      const depth = Object.keys(normalizeSelection(sel)).length;
      if (depth < HIERARCHY_LEVELS.length) sel[HIERARCHY_LEVELS[depth].key]=tileBtn.dataset.hierOption;
      renderSlots();
    }
  });
  dialog.addEventListener('keydown', (e)=>{ if(e.key==='Escape') dialog.close(); });
  dialog.addEventListener('close', ()=>{
    window.visualViewport?.removeEventListener('resize', fitHeight);
    document.body.style.overflow = prevOverflow;
    dialog.remove(); window.scrollTo(0, prevScrollY);
    if (opener && typeof opener.focus==='function' && opener.isConnected) opener.focus({preventScroll:true});
  });
  renderSlots();
  dialog.showModal();
  return dialog;
}
