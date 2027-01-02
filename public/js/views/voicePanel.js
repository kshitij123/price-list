// Inline voice-edit panel for the Scan wizard (no dialog/page — the parchi
// stays visible above while you record, read the transcript, and preview the
// proposed changes; Apply edits the lines in place above the panel).
// The server transcribes + parses into ops; we preview the exact diff and
// apply only on tap. Undo restores the lines snapshot taken at send time.
import { esc } from '../format.js';
import { toast } from '../uiKit.js';
import { startRecording, editByVoice } from '../voiceClient.js';
import { api } from '../api.js';
import { applyVoiceOps } from '../voiceOps.js';

const EXAMPLES = ['Wire 6 se 4 kar do', 'Plate wali line hata do', '16A switch aur 2 add karo'];
const MAX_RECORD_MS = 30000;
const clone = (v) => JSON.parse(JSON.stringify(v));

function changeText(c) {
  if (c.kind === 'setQty') return `${c.label}: ${c.before ?? '?'} → ${c.after}`;
  if (c.kind === 'removeLine') return `${c.label} hata jayegi`;
  if (c.kind === 'addLine') return `${c.label} × ${c.after ?? 1} — nayi line`;
  if (c.kind === 'setText') return `${c.before} → ${c.after}`;
  return c.label;
}

/**
 * @param {{context: () => {purchaseId:string, stage:string, lines:Array},
 *          onApply: (lines:Array) => void}} opts
 *   context() is called at send time so ops resolve against the current lines;
 *   onApply(lines) persists + redraws (the wizard's existing save+draw).
 */
export function createVoicePanel({ context, onApply }) {
  let recorder = null;
  let tick = null;
  let sending = false;
  let snapshot = null; // full lines at send time (for preview + undo)
  let result = null; // {transcript, ops, unmatched}
  let preview = null; // {lines, changes}
  let applied = false;

  const element = document.createElement('section');
  element.className = 'voice-inline';
  element.setAttribute('aria-label', 'Bol kar badlav karo');
  element.hidden = true;
  element.innerHTML = `
    <div class="voice-head">
      <strong>🎙 Bol kar badlav karo</strong>
      <button type="button" class="voice-close" data-voice-close aria-label="Band karo">×</button>
    </div>
    <div class="voice-chips" role="group" aria-label="Bolne ke example">
      ${EXAMPLES.map((e) => `<button type="button" class="pill" data-example="${esc(e)}">${esc(e)}</button>`).join('')}
    </div>
    <div class="voice-progress" role="progressbar" aria-label="Recording progress" aria-valuemin="0" aria-valuemax="100" hidden>
      <div class="voice-progress-fill"></div>
    </div>
    <p class="voice-status muted" role="status" hidden></p>
    <button type="button" class="btn primary voice-record" data-record aria-pressed="false">🎙 Bolna shuru karo</button>
    <div class="voice-result" hidden>
      <label class="field">Server ne suna (galat ho to theek kar do)
        <textarea data-transcript rows="2" maxlength="500"></textarea>
      </label>
      <div class="btn-row"><button type="button" class="btn" data-reparse>Iss text se badlav banao</button></div>
      <ul class="voice-diff"></ul>
      <div data-unmatched></div>
      <div class="btn-row voice-actions">
        <button type="button" class="btn primary" data-apply hidden>Badlav lagao</button>
        <button type="button" class="btn" data-undo hidden>Undo — purana wapas</button>
      </div>
    </div>`;

  const q = (sel) => element.querySelector(sel);
  const recordBtn = q('[data-record]');
  const progress = q('.voice-progress');
  const progressFill = q('.voice-progress-fill');
  const statusEl = q('.voice-status');
  const resultEl = q('.voice-result');

  function setStatus(msg, isError = false) {
    statusEl.textContent = msg || '';
    statusEl.hidden = !msg;
    statusEl.className = `voice-status ${isError ? 'warn-chip' : 'muted'}`;
  }

  function stopTick() { clearInterval(tick); tick = null; }

  function showProgress(mode) {
    progress.hidden = mode === 'off';
    progress.classList.toggle('is-sending', mode === 'sending');
    progress.setAttribute('aria-valuenow', mode === 'recording' ? String(Math.round(parseFloat(progressFill.style.width) || 0)) : '100');
    if (mode === 'off') progressFill.style.width = '0%';
  }

  function renderResult() {
    const changes = preview?.changes || [];
    resultEl.hidden = !result;
    if (result) {
      const ta = q('[data-transcript]');
      if (ta.value !== result.transcript) ta.value = result.transcript;
      q('.voice-diff').innerHTML = changes.map((c) =>
        `<li data-kind="${esc(c.kind)}" class="voice-diff-row kind-${esc(c.kind)}">${esc(changeText(c))}</li>`).join('');
      q('[data-unmatched]').innerHTML = (result.unmatched || [])
        .map((u) => `<p class="warn-chip" data-voice-unmatched>⚠ ${esc(u)}</p>`).join('');
      q('[data-apply]').hidden = applied || !changes.length;
      q('[data-undo]').hidden = !applied;
      if (result && !changes.length && !applied) setStatus('Badlav samajh nahi aaya — dobara boliye.');
    }
  }

  function setResult(res) {
    result = res;
    preview = applyVoiceOps(snapshot, res.ops || []);
    applied = false;
    sending = false;
    showProgress('off');
    recordBtn.disabled = false;
    recordBtn.textContent = '🎙 Bolna shuru karo';
    recordBtn.setAttribute('aria-pressed', 'false');
    renderResult();
    window.dispatchEvent(new Event('pl:credits-refresh'));
    if ((res.ops || []).length) setStatus('Badlav neeche dikh raha hai — sahi ho to “Badlav lagao”.');
  }

  function sendFailure(err) {
    sending = false;
    recorder = null;
    showProgress('off');
    recordBtn.disabled = false;
    recordBtn.textContent = '🎙 Bolna shuru karo';
    recordBtn.setAttribute('aria-pressed', 'false');
    setStatus(err instanceof TypeError
      ? 'Network nahi hai — connection check karke dobara bhejo'
      : (err.message || 'Kuchh gadbad ho gayi — dobara try karo'), true);
  }

  async function sendAudio(rec) {
    stopTick();
    sending = true;
    snapshot = clone(context().lines);
    showProgress('sending');
    recordBtn.disabled = true;
    recordBtn.textContent = 'Bhej rahe hain…';
    setStatus('Sun rahe hain… server par kaam chal raha hai');
    try {
      const durationMs = rec.elapsedMs();
      const blob = await rec.stop();
      const slim = snapshot.map((l) => ({ id: l.id, text: l.text, size: l.size, qty: l.qty, productId: l.productId, freeText: l.freeText }));
      setResult(await editByVoice(blob, { purchaseId: context().purchaseId, stage: context().stage, lines: slim }, durationMs));
    } catch (err) {
      sendFailure(err);
    }
  }

  async function reparse() {
    const transcript = q('[data-transcript]').value.trim();
    if (!transcript) { setStatus('Pehle text theek karo, phir bhejo', true); return; }
    if (!snapshot) snapshot = clone(context().lines);
    sending = true;
    showProgress('sending');
    setStatus('Badlav bana rahe hain…');
    try {
      const slim = snapshot.map((l) => ({ id: l.id, text: l.text, size: l.size, qty: l.qty, productId: l.productId, freeText: l.freeText }));
      setResult(await api.voiceEdit({ transcript, context: { purchaseId: context().purchaseId, stage: context().stage, lines: slim } }));
    } catch (err) {
      sending = false;
      showProgress('off');
      setStatus(err instanceof TypeError
        ? 'Network nahi hai — connection check karke dobara bhejo'
        : (err.message || 'Kuchh gadbad ho gayi — dobara try karo'), true);
    }
  }

  async function beginRecording() {
    if (sending || recorder) return;
    try {
      recorder = await startRecording({ maxMs: MAX_RECORD_MS });
      result = null; preview = null; applied = false;
      renderResult();
      showProgress('recording');
      recordBtn.textContent = '⏹ Ruko — ho gaya';
      recordBtn.setAttribute('aria-pressed', 'true');
      setStatus('Boliye…');
      stopTick();
      tick = setInterval(() => {
        if (!recorder) return;
        const pct = Math.min(100, (recorder.elapsedMs() / MAX_RECORD_MS) * 100);
        progressFill.style.width = `${pct}%`;
        progress.setAttribute('aria-valuenow', String(Math.round(pct)));
        setStatus(`Boliye… ${Math.round(recorder.elapsedMs() / 1000)}s`);
      }, 250);
    } catch (err) {
      recorder = null;
      setStatus(err.message || 'Mic khul nahi raha', true);
    }
  }

  recordBtn.addEventListener('click', () => {
    if (recorder) { const rec = recorder; recorder = null; sendAudio(rec); return; }
    beginRecording();
  });

  q('[data-reparse]').addEventListener('click', reparse);
  q('[data-apply]').addEventListener('click', () => {
    if (!preview) return;
    applied = true;
    renderResult();
    setStatus('Badlav lag gaya — galat ho to Undo dabao.');
    onApply(clone(preview.lines));
    toast('Badlav lag gaya');
  });
  q('[data-undo]').addEventListener('click', () => {
    if (!snapshot) return;
    applied = false;
    renderResult();
    setStatus('Purana wapas lag gaya. Badlav phir dekh sakte ho.');
    onApply(clone(snapshot));
    toast('Purana wapas lag gaya');
  });
  q('[data-voice-close]').addEventListener('click', hide);
  element.querySelectorAll('[data-example]').forEach((b) => {
    b.addEventListener('click', () => setStatus(`Bolo: “${b.dataset.example}”`));
  });

  function show() {
    element.hidden = false;
    renderResult();
    element.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    recordBtn.focus({ preventScroll: true });
    // One tap from the wizard button: open the panel AND start listening
    // immediately (progress bar running). The record button then acts as
    // stop/retry. If the mic is denied, the error shows inline in the panel.
    beginRecording();
  }

  function hide() {
    stopTick();
    recorder?.cancel();
    recorder = null;
    sending = false;
    result = null; preview = null; applied = false; snapshot = null;
    showProgress('off');
    recordBtn.disabled = false;
    recordBtn.textContent = '🎙 Bolna shuru karo';
    recordBtn.setAttribute('aria-pressed', 'false');
    setStatus('');
    renderResult();
    element.hidden = true;
  }

  return { element, show, hide };
}
