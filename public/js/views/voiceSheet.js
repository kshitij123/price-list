// Voice sheet for the Scan wizard: record a Hinglish edit command, the server
// transcribes + parses it into ops, we preview the exact diff, and apply only
// on tap (Undo restores the pre-apply lines). Nothing is mutated server-side;
// onApply(lines) is the wizard's existing save+redraw.
import { esc } from '../format.js';
import { toast } from '../ui.js';
import { startRecording, editByVoice } from '../voiceClient.js';
import { api } from '../api.js';
import { applyVoiceOps } from '../voiceOps.js';

const EXAMPLES = ['Wire 6 se 4 kar do', 'Plate wali line hata do', '16A switch aur 2 add karo'];
const clone = (v) => JSON.parse(JSON.stringify(v));
const labelOf = (l) => l?.freeText || l?.text || '(khaali line)';

function changeText(c) {
  if (c.kind === 'setQty') return `${c.label}: ${c.before ?? '?'} → ${c.after}`;
  if (c.kind === 'removeLine') return `${c.label} hata jayegi`;
  if (c.kind === 'addLine') return `${c.label} × ${c.after ?? 1} — nayi line`;
  if (c.kind === 'setText') return `${c.before} → ${c.after}`;
  return c.label;
}

/**
 * @param {{purchase:{id:string}, stage:string, lines:Array, onApply:(lines:Array)=>void}} opts
 */
export function openVoiceSheet({ purchase, stage, lines, onApply }) {
  const snapshot = clone(lines);
  const context = () => ({
    purchaseId: purchase.id,
    stage,
    lines: snapshot.map((l) => ({ id: l.id, text: l.text, size: l.size, qty: l.qty, productId: l.productId, freeText: l.freeText })),
  });

  let recorder = null;
  let result = null; // {transcript, ops, unmatched}
  let preview = null; // {lines, changes} from applyVoiceOps(snapshot, ops)
  let applied = false;

  const dlg = document.createElement('dialog');
  dlg.className = 'voice-sheet';
  dlg.setAttribute('aria-label', 'Bol kar sudharo');
  document.body.append(dlg);

  function draw(status = '', isError = false) {
    const recording = !!recorder;
    const changes = preview?.changes || [];
    dlg.innerHTML = `
      <div class="sheet-top"><h2>🎙 Bol kar sudharo</h2><button type="button" data-close aria-label="Band karo">×</button></div>
      <p class="muted">Bolo, server sunega aur badlav dikhayega — bina Apply dabaye kuchh nahi badlega.</p>
      <div class="voice-chips" role="group" aria-label="Bolne ke example">
        ${EXAMPLES.map((e) => `<button type="button" class="pill" data-example="${esc(e)}">${esc(e)}</button>`).join('')}
      </div>
      <button type="button" class="btn primary voice-record${recording ? ' is-recording' : ''}" id="voiceRecord" aria-pressed="${recording}">
        ${recording ? '⏹ Ruko — ho gaya' : '🎙 Bolna shuru karo'}
      </button>
      ${status ? `<p class="${isError ? 'warn-chip' : 'muted'}" role="status" data-voice-status>${esc(status)}</p>` : ''}
      ${result ? `
        <label class="field">Server ne suna (galat ho to theek kar do)
          <textarea id="voiceTranscript" rows="2" maxlength="500">${esc(result.transcript)}</textarea>
        </label>
        <div class="btn-row"><button type="button" class="btn" id="voiceReparse">Iss text se badlav banao</button></div>` : ''}
      ${changes.length ? `<ul class="voice-diff">${changes.map((c) => `
        <li data-kind="${esc(c.kind)}" class="voice-diff-row kind-${esc(c.kind)}">${esc(changeText(c))}</li>`).join('')}</ul>` : ''}
      ${(result?.unmatched || []).map((u) => `<p class="warn-chip" data-voice-unmatched>⚠ ${esc(u)}</p>`).join('')}
      ${result && !changes.length && !applied ? '<p class="muted" data-voice-empty>Badlav samajh nahi aaya — dobara boliye.</p>' : ''}
      <div class="btn-row voice-actions">
        ${preview && !applied && changes.length ? '<button type="button" class="btn primary" id="voiceApply">Badlav lagao</button>' : ''}
        ${applied ? '<button type="button" class="btn" id="voiceUndo">Undo — purana wapas</button>' : ''}
        <button type="button" class="btn" data-close>Band karo</button>
      </div>`;
    bind();
  }

  function setResult(res) {
    result = res;
    preview = applyVoiceOps(snapshot, res.ops || []);
    applied = false;
    draw(res.ops?.length ? 'Badlav neeche dikh raha hai — sahi ho to “Badlav lagao”.' : '');
  }

  async function sendAudio() {
    const rec = recorder;
    recorder = null;
    draw('Sun rahe hain… server par kaam chal raha hai');
    try {
      const blob = await rec.stop();
      setResult(await editByVoice(blob, context()));
    } catch (err) {
      recorder = null;
      draw(err?.status === 404 || err instanceof TypeError ? 'Network nahi hai — connection check karke dobara bhejo' : (err.message || 'Kuchh gadbad ho gayi — dobara try karo'), true);
    }
  }

  async function reparse() {
    const transcript = dlg.querySelector('#voiceTranscript')?.value.trim();
    if (!transcript) { draw('Pehle text theek karo, phir bhejo', true); return; }
    draw('Badlav bana rahe hain…');
    try {
      setResult(await api.voiceEdit({ transcript, context: context() }));
    } catch (err) {
      draw(err instanceof TypeError ? 'Network nahi hai — connection check karke dobara bhejo' : (err.message || 'Kuchh gadbad ho gayi — dobara try karo'), true);
    }
  }

  function bind() {
    dlg.querySelectorAll('[data-close]').forEach((b) => { b.onclick = close; });
    dlg.querySelectorAll('[data-example]').forEach((b) => {
      b.onclick = () => draw(`Bolo: “${b.dataset.example}”`);
    });
    const recBtn = dlg.querySelector('#voiceRecord');
    if (recBtn) recBtn.onclick = async () => {
      if (recorder) { sendAudio(); return; }
      try {
        recorder = await startRecording();
        draw('Boliye… (30 second tak)');
      } catch (err) {
        recorder = null;
        draw(err.message || 'Mic khul nahi raha', true);
      }
    };
    const applyBtn = dlg.querySelector('#voiceApply');
    if (applyBtn) applyBtn.onclick = () => {
      applied = true;
      onApply(clone(preview.lines));
      toast('Badlav lag gaya');
      draw('Badlav lag gaya — galat ho to Undo dabao.');
    };
    const undoBtn = dlg.querySelector('#voiceUndo');
    if (undoBtn) undoBtn.onclick = () => {
      applied = false;
      onApply(clone(snapshot));
      toast('Purana wapas lag gaya');
      draw('Purana wapaas lag gaya. Badlav phir dekh sakte ho.');
    };
    dlg.querySelector('#voiceReparse')?.addEventListener('click', reparse);
  }

  function close() {
    recorder?.cancel();
    recorder = null;
    dlg.close();
    dlg.remove();
  }

  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); });
  draw();
  dlg.showModal();
}
