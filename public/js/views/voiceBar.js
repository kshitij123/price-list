// WhatsApp-style voice bar docked above the bottom nav, mounted on all five
// scan steps. createVoiceBar({context, onApply, enabled}) -> {element, dispose, setEnabled}
// context() reads the CURRENT purchase at send time; onApply(patch) saves+redraws.
import { esc } from '../format.js';
import { startRecording, sendVoice } from '../voiceClient.js';
import { prepareClip } from '../voiceAudio.js';
import { applyVoiceTurn, revertVoiceTurn } from '../voiceOps.js';
import { state } from '../catalogStore.js';

const clone = (o) => JSON.parse(JSON.stringify(o));

function changeText(c) {
  if (c.kind === 'setQty' || c.kind === 'setAvailable') return `${c.label}: ${c.before ?? '?'} → ${c.after}`;
  if (c.kind === 'removeLine') return `${c.label} hata diya`;
  if (c.kind === 'addLine') return `${c.label} × ${c.after ?? 1} add hua`;
  if (c.kind === 'setText') return `${c.before} → ${c.after}`;
  if (c.kind === 'pickProduct') return `${c.label}: model lag gaya`;
  if (c.kind === 'setRate') return `${c.label}: rate ${c.after}`;
  if (c.kind === 'setCustomer') return `Customer: ${c.after}`;
  if (c.kind === 'setTier') return `Rate badal gaya`;
  if (c.kind === 'goTo') return `Step badal gaya`;
  if (c.kind === 'missingProduct') return `${c.label}: model catalog mein nahi mila — chhoda`;
  return c.label || '';
}

export function createVoiceBar({ context, onApply, hasProduct } = {}) {
  const element = document.createElement('section');
  element.className = 'voice-bar';
  element.setAttribute('aria-label', 'Bol kar badlav karo');
  element.dataset.voiceBar = '1';
  let stateName = 'idle'; // idle|recording|sending|thinking|done|ask|failed
  let recorder = null;
  let sending = false;
  let generation = 0;
  let savedClip = null; // {blob, durationMs}
  let lastTranscript = '';
  let lastResultText = '';
  let askData = null;
  let enabled = true;
  const undoStack = [];
  const history = [];
  let timer = null, raf = null;
  const hasProd = hasProduct || ((id) => state.productById?.has(id) ?? true);

  element.innerHTML = `
    <div class="voice-bar-status" role="status" aria-live="polite"></div>
    <div class="voice-bar-row">
      <button type="button" class="voice-fab" data-v-mic aria-label="Bol kar badlo">🎙</button>
      <span class="voice-bar-hint" data-v-hint>Bol kar badlo</span>
      <button type="button" class="voice-del" data-v-delete hidden aria-label="Recording hatao">🗑</button>
      <span class="voice-rec-dot" data-v-dot hidden></span>
      <span class="voice-timer" data-v-timer hidden>0:00</span>
      <canvas class="voice-wave" data-v-wave width="120" height="28" hidden></canvas>
      <button type="button" class="voice-send" data-v-send hidden aria-label="Bhejo">➤ Bhejo</button>
    </div>
    <div class="voice-bubble" data-v-bubble hidden></div>
    <div class="voice-ask" data-v-ask hidden></div>
    <div class="voice-edit-row" data-v-editrow hidden>
      <button type="button" class="link-btn" data-v-fix>Galat suna? Theek karo</button>
    </div>
    <div data-v-editor hidden>
      <label class="field">Suna hua text (theek karke bhejo)
        <textarea data-v-transcript rows="2" maxlength="500"></textarea>
      </label>
      <button type="button" class="btn primary" data-v-resend>Bhejo</button>
    </div>
    <div class="voice-actions-row" data-v-actions hidden>
      <button type="button" class="btn voice-undo-btn" data-v-undo hidden>Wapas lo</button>
      <button type="button" class="btn" data-v-retry hidden>Phir bhejo</button>
      <button type="button" class="btn" data-v-again hidden>Dobara bolo</button>
    </div>`;
  const q = (sel) => element.querySelector(sel);
  const statusEl = q('[data-v-hint]');
  const bubbleEl = q('[data-v-bubble]');
  const askEl = q('[data-v-ask]');

  function setStatus(msg) { statusEl.textContent = msg; }
  function showBubble(html, ticks) {
    bubbleEl.hidden = !html;
    bubbleEl.innerHTML = ticks ? `${esc(html)} <span class="voice-ticks">${ticks}</span>` : esc(html);
  }
  function stopTimers() {
    if (timer) { clearInterval(timer); timer = null; }
    if (raf) { cancelAnimationFrame(raf); raf = null; }
  }
  function setState(next) {
    stateName = next;
    q('[data-v-mic]').hidden = !(next === 'idle');
    q('[data-v-delete]').hidden = next !== 'recording';
    q('[data-v-dot]').hidden = next !== 'recording';
    q('[data-v-timer]').hidden = next !== 'recording';
    q('[data-v-wave]').hidden = next !== 'recording';
    q('[data-v-send]').hidden = next !== 'recording';
    q('[data-v-actions]').hidden = !(next === 'done' || next === 'failed');
    q('[data-v-undo]').hidden = !(next === 'done' && undoStack.length);
    q('[data-v-retry]').hidden = next !== 'failed' || !savedClip;
    q('[data-v-again]').hidden = next !== 'failed';
    q('[data-v-editrow]').hidden = !(next === 'done' || next === 'failed') || !lastTranscript;
    if (next === 'idle') { askEl.hidden = true; bubbleEl.hidden = true; q('[data-v-editor]').hidden = true; }
  }

  // context() contract: () => ({purchase, stage, tier, customer, focusLineId, lines}) [sync]
  function currentPurchase() {
    const c = context();
    return c?.purchase || c;
  }
  function buildContextForSend(purchaseLike) {
    const c = context();
    const p = purchaseLike || c?.purchase || c;
    return {
      stage: p.stage || c.stage, tier: p.tier || c.tier, customer: p.customer || c.customer || '',
      focusLineId: lastFocusId(p) ?? c.focusLineId ?? null,
      lines: p.lines,
      history: history.slice(-3),
    };
  }
  function lastFocusId(p) {
    const last = [...history].reverse().find((h) => h.focusLineId);
    if (last) return last.focusLineId;
    return null;
  }

  function highlight(touchedIds) {
    if (!touchedIds?.length) return;
    touchedIds.forEach((id) => {
      const row = document.querySelector(`[data-line="${CSS.escape(id)}"]`);
      if (row) { row.classList.add('voice-changed'); setTimeout(() => row.classList.remove('voice-changed'), 2500); }
    });
    const first = document.querySelector(`[data-line="${CSS.escape(touchedIds[0])}"]`);
    if (first) first.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function doApply(ops, transcript, reply) {
    const purchase = currentPurchase();
    if (!purchase) return null;
    const turn = applyVoiceTurn(purchase, ops || [], hasProd);
    const { _touchedIds, ...patch } = turn.patch;
    onApply(patch);
    undoStack.push(turn.undo);
    if (undoStack.length > 10) undoStack.shift();
    const focusId = turn.touchedIds[turn.touchedIds.length - 1] || null;
    history.push({ said: String(transcript || '').slice(0, 200), did: String(reply || '').slice(0, 200), focusLineId: focusId });
    highlight(turn.touchedIds);
    return turn;
  }

  async function send(payload, gen) {
    if (sending) return;
    sending = true;
    setState('sending');
    showBubble('Bhej rahe hain…', '🕐');
    setStatus('Bhej rahe hain…');
    try {
      const res = await sendVoice(payload, {
        onUploaded: () => {
          if (gen !== generation) return;
          if (stateName === 'sending') { setState('thinking'); showBubble('Samajh raha hoon…', '✓'); setStatus('Samajh raha hoon…'); }
        },
      });
      if (gen !== generation) return; // navigated away mid-request
      lastTranscript = res.transcript || payload.transcript || '';
      if (res.status === 'ask') {
        askData = res;
        setState('ask');
        bubbleEl.hidden = true;
        askEl.hidden = false;
        askEl.innerHTML = `<p class="voice-q">${esc(res.question || 'Kaunsa wala?')}</p>` +
          (res.options || []).map((o, i) => `<button type="button" class="btn voice-opt" data-v-opt="${i}">${esc(o.label)}</button>`).join('');
        setStatus(res.question || 'Chuno');
        q('[data-v-undo]').hidden = true;
        return;
      }
      if ((res.ops || []).some((o) => o.op === 'undo')) {
        doUndo();
        setState(undoStack.length ? 'done' : 'idle');
        showBubble('Wapas le liya gaya', '✓✓');
        setStatus('Wapas le liya gaya');
        return;
      }
      if (res.status === 'none' || !(res.ops || []).length && (res.unmatched || []).length) {
        if (res.status === 'none') {
          setState('failed');
          showBubble(res.reply || 'Samajh nahi aaya, dobara boliye', '');
          setStatus('Samajh nahi aaya — dobara boliye');
          return;
        }
      }
      const turn = doApply(res.ops || [], lastTranscript, res.reply);
      const texts = turn ? turn.changes.map(changeText).filter(Boolean) : [];
      const unmatched = [...(res.unmatched || []), ...(turn?.skipped || []).map((s) => changeText(s))];
      lastResultText = texts.join(' · ') || res.reply || 'Ho gaya';
      setState('done');
      q('[data-v-undo]').hidden = !undoStack.length;
      showBubble(`${lastTranscript ? `Suna: “${lastTranscript}” — ` : ''}${lastResultText}${unmatched.length ? ` (${unmatched.join('; ')})` : ''}`, '✓✓');
      setStatus(lastResultText);
    } catch (err) {
      if (gen !== generation) return;
      setState('failed');
      showBubble(err.message || 'Bhejna fail ho gaya', '');
      setStatus(err.message || 'Bhejna fail ho gaya');
    } finally {
      if (gen === generation) sending = false;
    }
  }

  async function sendClip(gen) {
    if (!savedClip) return;
    const purchase = currentPurchase();
    await send({ audio: savedClip.blob, durationMs: savedClip.durationMs || undefined, context: buildContextForSend(purchase) }, gen);
  }

  async function startRec() {
    if (!enabled) return;
    if (stateName === 'recording' || sending) return;
    try {
      const gen = generation;
      recorder = await startRecording({
        onMaxReached: () => { if (gen === generation) stopAndSend(); },
      });
      if (gen !== generation) { recorder.cancel(); return; }
      setState('recording');
      setStatus('Boliye…');
      const timerEl = q('[data-v-timer]');
      const wave = q('[data-v-wave]');
      const wctx = wave.getContext?.('2d');
      timer = setInterval(() => {
        const ms = recorder?.elapsedMs() ?? 0;
        timerEl.textContent = `${Math.floor(ms / 60000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`;
      }, 250);
      const drawWave = () => {
        if (stateName !== 'recording') return;
        if (wctx) {
          wctx.clearRect(0, 0, wave.width, wave.height);
          const lvl = recorder?.level() ?? 0;
          const bars = 18;
          for (let i = 0; i < bars; i++) {
            const h = 4 + lvl * 20 * (0.5 + 0.5 * Math.sin(Date.now() / 180 + i));
            wctx.fillStyle = '#c2193c';
            wctx.fillRect(i * 6.5, (28 - h) / 2, 4, h);
          }
        }
        raf = requestAnimationFrame(drawWave);
      };
      drawWave();
    } catch (err) {
      setState('idle');
      setStatus(err.message || 'Mic khul nahi raha');
      showBubble(err.message || 'Mic khul nahi raha', '');
    }
  }

  async function stopAndSend() {
    if (stateName !== 'recording' || !recorder) return;
    const rec = recorder;
    recorder = null;
    stopTimers();
    const gen = generation;
    let blob;
    try { blob = await rec.stop(); }
    catch (err) { setState('idle'); setStatus(err.message); return; }
    if (gen !== generation) return;
    setState('sending');
    showBubble('Taiyaar kar rahe hain…', '🕐');
    const prepared = await prepareClip(blob);
    if (gen !== generation) return;
    savedClip = { blob: prepared.blob, durationMs: prepared.durationMs };
    if (prepared.silent) {
      setState('failed');
      savedClip = null;
      showBubble('Awaaz nahi aayi — dobara boliye', '');
      setStatus('Awaaz nahi aayi — dobara boliye');
      q('[data-v-retry]').hidden = true;
      q('[data-v-again]').hidden = false;
      return;
    }
    await sendClip(gen);
  }

  function cancelRec() {
    recorder?.cancel();
    recorder = null;
    stopTimers();
    generation += 1;
    setState('idle');
    setStatus('Bol kar badlo');
    bubbleEl.hidden = true;
  }

  function applyAskOption(i) {
    const opt = askData?.options?.[i];
    if (!opt) return;
    const ops = opt.ops || [];
    if (ops.length) {
      const turn = doApply(ops, lastTranscript, opt.label);
      lastResultText = turn ? turn.changes.map(changeText).join(' · ') : 'Ho gaya';
    }
    askEl.hidden = true;
    setState('done');
    q('[data-v-undo]').hidden = !undoStack.length;
    showBubble(lastResultText || 'Ho gaya', '✓✓');
    setStatus(lastResultText || 'Ho gaya');
  }

  function doUndo() {
    const purchase = currentPurchase();
    const undo = undoStack.pop();
    if (!purchase || !undo) return;
    const patch = revertVoiceTurn(purchase, undo);
    const { _touchedIds, ...clean } = patch;
    onApply(clean);
    history.push({ said: 'undo', did: 'wapas liya' });
    if (!undoStack.length) { setState('idle'); setStatus('Bol kar badlo'); bubbleEl.hidden = true; }
    else { setState('done'); q('[data-v-undo]').hidden = false; }
  }

  q('[data-v-mic]').addEventListener('click', () => { startRec(); });
  q('[data-v-send]').addEventListener('click', () => { stopAndSend(); });
  q('[data-v-delete]').addEventListener('click', cancelRec);
  q('[data-v-undo]').addEventListener('click', doUndo);
  q('[data-v-retry]').addEventListener('click', () => { const gen = generation; sendClip(gen); });
  q('[data-v-again]').addEventListener('click', () => { bubbleEl.hidden = true; setState('idle'); startRec(); });
  askEl.addEventListener('click', (e) => {
    const btn = e.target.closest('[data-v-opt]');
    if (btn) applyAskOption(Number(btn.dataset.vOpt));
  });
  q('[data-v-fix]').addEventListener('click', () => {
    q('[data-v-editor]').hidden = false;
    q('[data-v-transcript]').value = lastTranscript;
    q('[data-v-transcript]').focus();
  });
  q('[data-v-resend]').addEventListener('click', async () => {
    const text = q('[data-v-transcript]').value.trim();
    if (!text) return;
    q('[data-v-editor]').hidden = true;
    const purchase = currentPurchase();
    await send({ transcript: text, context: buildContextForSend(purchase) }, generation);
  });

  function onHashChange() {
    generation += 1;
    sending = false;
    if (recorder) { recorder.cancel(); recorder = null; }
    stopTimers();
    setState('idle');
    setStatus('Bol kar badlo');
  }
  window.addEventListener('hashchange', onHashChange);

  function setEnabled(v) {
    enabled = !!v;
    const mic = q('[data-v-mic]');
    mic.disabled = !enabled;
    mic.title = enabled ? '' : 'Voice server par set nahi hai';
    if (!enabled) setStatus('Voice band hai (server par set nahi)');
  }
  if (!enabled) setEnabled(false);

  setState('idle');
  return {
    element,
    setEnabled,
    dispose() {
      window.removeEventListener('hashchange', onHashChange);
      recorder?.cancel();
      stopTimers();
      generation += 1;
    },
  };
}
