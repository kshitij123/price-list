// Bottom-sheet picker replacing native <select> dropdowns in the Models step.
// openPicker({title, options:[{value,label,count}], featured:[values], onPick, opener})
import { esc } from '../format.js';

const BADGE_COLORS = ['#b31031', '#1d4ed8', '#0f766e', '#b45309', '#6d28d9', '#be185d', '#0369a1', '#15803d'];

export function openPicker({ title, options = [], featured = [], onPick, opener } = {}) {
  const dialog = document.createElement('dialog');
  dialog.className = 'picker-sheet brand-sheet';
  dialog.setAttribute('aria-label', title || 'Chuno');
  const byValue = new Map(options.map((o) => [o.value, o]));
  const featuredOpts = featured.map((v) => byValue.get(v)).filter(Boolean);
  const rest = options.filter((o) => !featured.includes(o.value));

  const tile = (o) => `
    <button type="button" class="picker-tile" data-hier-option="${esc(o.value)}">
      <span class="picker-badge" style="--badge:${BADGE_COLORS[Math.abs([...o.label].reduce((a, c) => a + c.charCodeAt(0), 0)) % BADGE_COLORS.length]}">${esc((o.label || '?').trim().charAt(0) || '?')}</span>
      <span class="picker-tile-text"><span class="picker-tile-label">${esc(o.label)}</span>
      ${o.count != null ? `<span class="picker-tile-count">${o.count} items</span>` : ''}</span>
    </button>`;
  const needsSearch = options.length > 8;

  dialog.innerHTML = `
    <div class="sheet-top"><h2>${esc(title || 'Chuno')}</h2>
      <button type="button" data-picker-close aria-label="Band karo">×</button></div>
    ${needsSearch ? `<label class="picker-search"><input type="search" data-picker-q placeholder="Search…" aria-label="Search options"></label>` : ''}
    <div class="picker-body">
      ${featuredOpts.length ? `<p class="picker-group-title">Is item ke liye</p><div class="picker-grid" data-picker-featured>${featuredOpts.map(tile).join('')}</div>` : ''}
      ${featuredOpts.length ? `<p class="picker-group-title">Saare</p>` : ''}
      <div class="picker-grid" data-picker-all>${rest.map(tile).join('')}</div>
      ${!options.length ? '<p class="muted">Kuchh nahi mila</p>' : ''}
    </div>`;

  document.body.appendChild(dialog);
  // Lock page scroll while open; restore scroll + focus on close.
  const prevOverflow = document.body.style.overflow;
  const prevScrollY = window.scrollY;
  document.body.style.overflow = 'hidden';
  const fitHeight = () => {
    const vvH = window.visualViewport?.height || window.innerHeight;
    dialog.style.maxHeight = `${Math.min(Math.round(vvH * 0.85), vvH - 16)}px`;
  };
  fitHeight();
  window.visualViewport?.addEventListener('resize', fitHeight);
  dialog.querySelector('[data-picker-close]').onclick = () => dialog.close();
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
    const btn = e.target.closest('[data-hier-option]');
    if (btn) {
      const value = btn.dataset.hierOption;
      dialog.close();
      onPick?.(value);
    }
  });
  const searchInput = dialog.querySelector('[data-picker-q]');
  if (searchInput) {
    searchInput.addEventListener('input', () => {
      const q = searchInput.value.trim().toLowerCase();
      dialog.querySelectorAll('[data-hier-option]').forEach((b) => {
        b.hidden = q && !b.dataset.hierOption.toLowerCase().includes(q);
      });
    });
  }
  dialog.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') dialog.close();
  });
  dialog.addEventListener('close', () => {
    window.visualViewport?.removeEventListener('resize', fitHeight);
    document.body.style.overflow = prevOverflow;
    dialog.remove();
    window.scrollTo(0, prevScrollY);
    if (opener && typeof opener.focus === 'function') opener.focus({ preventScroll: true });
  });
  dialog.showModal();
  return dialog;
}
