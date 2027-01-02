// Single bottom dock for an open parchi: notice strip (voice result /
// model-pick undo) above one row of mic (left) + the step's primary
// button (right). createScanDock() -> {element, setVoice, setPrimary,
// setBusy, showNotice, hideNotice, dispose}
import { esc } from '../format.js';

export function createScanDock() {
  const element = document.createElement('section');
  element.className = 'scan-dock';
  element.dataset.scanDock = '1';
  // NB: data-voice-bar stays on the voice bar element itself (single hook).
  element.innerHTML = `
    <div class="dock-notice" role="status" aria-live="polite" hidden>
      <button type="button" class="dock-notice-text" data-dock-notice-text></button>
      <span class="dock-notice-actions"></span>
      <button type="button" class="dock-notice-close" data-dock-notice-close aria-label="Band karo">×</button>
    </div>
    <div class="dock-row">
      <div class="dock-voice" data-dock-voice></div>
      <div class="dock-primary" data-dock-primary></div>
    </div>`;
  const noticeEl = element.querySelector('.dock-notice');
  const noticeText = element.querySelector('[data-dock-notice-text]');
  const noticeActions = element.querySelector('.dock-notice-actions');
  const voiceSlot = element.querySelector('[data-dock-voice]');
  const primarySlot = element.querySelector('[data-dock-primary]');
  let noticeTimer = null;
  let noticePaused = false;
  let currentOnClose = null;
  let ro = null;

  const pause = () => { noticePaused = true; if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; } };
  const resume = (ms) => { if (!noticePaused && ms) arm(ms); };
  function arm(ms) {
    if (noticeTimer) clearTimeout(noticeTimer);
    noticeTimer = setTimeout(() => hideNotice(), ms);
  }
  noticeEl.addEventListener('pointerdown', pause);
  noticeEl.addEventListener('focusin', pause);
  noticeEl.addEventListener('pointerup', () => { noticePaused = false; });
  noticeEl.addEventListener('focusout', () => { noticePaused = false; });

  function setVoice(el) {
    if (el && el.parentElement !== voiceSlot) voiceSlot.append(el);
  }

  function setPrimary(spec) {
    primarySlot.innerHTML = '';
    if (!spec) return null;
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn primary dock-primary-btn';
    if (spec.id) btn.id = spec.id;
    btn.textContent = spec.label || '';
    if (spec.disabled) btn.disabled = true;
    btn.addEventListener('click', () => { if (!btn.disabled) spec.onTap?.(); });
    primarySlot.append(btn);
    return btn;
  }

  function setBusy(busy) {
    primarySlot.hidden = !!busy;
  }

  function showNotice({ text = '', detail = '', actions = [], timeoutMs = 0, onClose = null, onTap = null } = {}) {
    currentOnClose = onClose;
    noticeText.innerHTML = `<span class="dock-notice-main">${esc(text)}</span>${detail ? `<span class="dock-notice-detail">${esc(detail)}</span>` : ''}`;
    noticeText.onclick = onTap ? () => onTap() : null;
    noticeActions.innerHTML = '';
    for (const a of actions) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn dock-notice-btn';
      if (a.id) b.id = a.id;
      if (a.hook) b.dataset[a.hook] = '1';
      b.textContent = a.label;
      b.addEventListener('click', () => a.onTap?.());
      noticeActions.append(b);
    }
    noticeEl.hidden = false;
    if (timeoutMs) arm(timeoutMs);
    else if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
  }

  function hideNotice() {
    noticeEl.hidden = true;
    if (noticeTimer) { clearTimeout(noticeTimer); noticeTimer = null; }
    const cb = currentOnClose;
    currentOnClose = null;
    try { cb?.(); } catch { /* notice close callback */ }
  }

  element.querySelector('[data-dock-notice-close]').addEventListener('click', hideNotice);

  function updateHeight() {
    document.documentElement.style.setProperty('--dock-h', `${Math.round(element.getBoundingClientRect().height)}px`);
  }
  if (typeof ResizeObserver !== 'undefined') {
    ro = new ResizeObserver(updateHeight);
    ro.observe(element);
  }
  updateHeight();

  return {
    element,
    setVoice,
    setPrimary,
    setBusy,
    showNotice,
    hideNotice,
    resume,
    dispose() {
      if (noticeTimer) clearTimeout(noticeTimer);
      ro?.disconnect();
      document.documentElement.style.removeProperty('--dock-h');
    },
  };
}
