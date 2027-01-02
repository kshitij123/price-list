// WhatsApp-style voice controls, mounted inside the scan dock on all five
// steps. createVoiceBar({context, onApply, onReveal, hasProduct})
//   -> {element, dispose, setEnabled, onStageChange}
// context() reads the CURRENT purchase at send time; onApply(patch) saves+redraws.
// Result is a compact strip (<=2 lines): text, Wapas lo (data-v-undo, also a
// small button by the mic while undo is available) and X (data-v-close).
// X only hides the message — the change and the undo stay. Done auto-closes
// after 8s; failed stays until closed. Tapping the text opens a detail
// sheet with the full sentence, all changes and the correction editor.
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

export function createVoiceBar({ context, onApply, onReveal, hasProduct } = {}) {
  const element = document.createElement('section');
  element.className = 'voice-bar';
  element.setAttribute('aria-label', 'Bol kar badlav karo');
  element.dataset.voiceBar = '1';
  let stateName = 'idle'; // idle|recording|sending|thinking|done|ask|failed
  let recorder = null;
  let sending = false;
  let starting = false;
  let generation = 0;
  let savedClip = null;
  let lastTranscript = '';
  let lastResultText = '';
  let lastChanges = [];
  let askData = null;
  let enabled = true;
  let lastStage = null;
  const undoStack = [];
  const history = [];
  let timer = null, raf = null, bubbleTimer = null;
  const hasProd = hasProduct || ((id) => state.productById?.has(id) ?? true);

  element.innerHTML = `
    <div class="voice-bar-row">
      <button type="button" class="voice-fab" data-v-mic aria-label="Bol kar badlo">🎙</button>
      <button type="button" class="voice-undo-mini" data-v-undo hidden aria-label="Wapas lo">↩</button>
      <span class="voice-bar-hint" data-v-hint>Bol kar badlo</span>
      <button type="button" class="voice-del" data-v-delete hidden aria-label="Recording hatao">🗑</button>
      <span class="voice-rec-dot" data-v-dot hidden></span>
      <span class="voice-timer" data-v-timer hidden>0:00</span>
      <canvas class="voice-wave" data-v-wave width="120" height="28" hidden></canvas>
      <button type="button" class="voice-send" data-v-send hidden aria-label="Bhejo">➤ Bhejo</button>
    </div>
    <div class="voice-bubble" data-v-bubble hidden>
      <button type="button" class="voice-bubble-text" data-v-bubble-text></button>
      <button type="button" class="voice-bubble-close" data-v-close aria-label="Band karo">×</button>
    </div>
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
      <button type="button" class="btn" data-v-retry hidden>Phir bhejo</button>
      <button type="button" class="btn" data-v-again hidden>Dobara bolo</button>
    </div>
    <dialog class="voice-sheet" data-v-sheet aria-label="Voice ka result">
      <div class="sheet-top"><h2>Voice result</h2><button type="button" data-v-sheet-close aria-label="Band karo">×</button></div>
      <div class="voice-sheet-body"></div>
    </dialog>`;
  const q = (sel) => element.querySelector(sel);
  const statusEl = q('[data-v-hint]');
  const bubbleEl = q('[data-v-bubble]');
  const bubbleTextEl = q('[data-v-bubble-text]');
  const askEl = q('[data-v-ask]');
  const sheetEl = q('[data-v-sheet]');

  function setStatus(msg) { statusEl.textContent = msg; }
  function refreshUndo() {
    q('[data-v-undo]').hidden = !undoStack.length || stateName === 'recording' || stateName === 'sending' || stateName === 'thinking';
    q('[data-v-undo]').textContent = bubbleEl.hidden ? '↩ Wapas lo' : '↩';
    q('[data-v-undo]').title = 'Wapas lo';
  }
  function clearBubbleTimer() { if (bubbleTimer) { clearTimeout(bubbleTimer); bubbleTimer = null; } }
  function scheduleBubbleClose() {
    clearBubbleTimer();
    bubbleTimer = setTimeout(() => hideBubble(), 8000);
  }
  bubbleEl.addEventListener('pointerdown', clearBubbleTimer);
  bubbleEl.addEventListener('focusin', clearBubbleTimer);
  function showBubble(html, ticks) {
    bubbleTextEl.innerHTML = ticks ? `${esc(html)} <span class="voice-ticks">${ticks}</span>` : esc(html);
    bubbleEl.hidden = !html;
    refreshUndo();
  }
  function hideBubble() {
    bubbleEl.hidden = true;
    clearBubbleTimer();
    if (stateName === 'done') setState('idle');
    refreshUndo();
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
    q('[data-v-actions]').hidden = !(next === 'failed');
    q('[data-v-retry]').hidden = next !== 'failed' || !savedClip;
    q('[data-v-again]').hidden = next !== 'failed';
    q('[data-v-editrow]').hidden = !(next === 'done' || next === 'failed') || !lastTranscript;
    if (next === 'idle') { askEl.hidden = true; bubbleEl.hidden = true; q('[data-v-editor]').hidden = true; clearBubbleTimer(); }
    refreshUndo();
  }

  function currentPurchase() {
    const c = context();
    return c?.purchase || c;
  }
  function buildContextForSend(purchaseLike) {
    const c = context();
    const p = purchaseLike || c?.purchase || c;
    return {
      stage: p.stage || c.stage, tier: p.tier || c.tier, customer: p.customer || c.customer || '',
      // "That item": the open item (from context) wins; otherwise the last
      // voice-changed line.
      focusLineId: c.focusLineId ?? lastFocusId(p) ?? null,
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
    if (onReveal) {
      try { onReveal(touchedIds[0]); } catch { /* reveal is best-effort */ }
    }
    requestAnimationFrame(() => {
      touchedIds.forEach((id) => {
        const row = document.querySelector(`[data-line="${CSS.escape(id)}"]`);
        if (row) { row.classList.add('voice-changed'); setTimeout(() => row.classList.remove('voice-changed'), 2500); }
      });
    });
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
    lastChanges = turn.changes || [];
    highlight(turn.touchedIds);
    return turn;
  }

  function resultSummary(turn, res) {
    const texts = turn ? turn.changes.map(changeText).filter(Boolean) : [];
    const unmatched = [...(res.unmatched || []), ...(turn?.skipped || []).map((s) => changeText(s))];
    lastChanges = turn?.changes || lastChanges;
    if (texts.length > 1) return `${texts[0]} +${texts.length - 1} aur`;
    return texts[0] || res.reply || 'Ho gaya';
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
      if (gen !== generation) return;
      lastTranscript = res.transcript || payload.transcript || '';
      if (res.status === 'ask') {
        askData = res;
        setState('ask');
        bubbleEl.hidden = true;
        askEl.hidden = false;
        askEl.innerHTML = `<div class="voice-ask-head"><p class="voice-q">${esc(res.question || 'Kaunsa wala?')}</p><button type="button" class="voice-bubble-close" data-v-ask-close aria-label="Band karo">×</button></div>` +
          (res.options || []).map((o, i) => `<button type="button" class="btn voice-opt" data-v-opt="${i}">${esc(o.label)}</button>`).join('');
        setStatus(res.question || 'Chuno');
        bubbleTimer = null;
        return;
      }
      if ((res.ops || []).some((o) => o.op === 'undo')) {
        doUndo();
        setState(undoStack.length ? 'done' : 'idle');
        showBubble('Wapas le liya gaya', '✓✓');
        setStatus('Wapas le liya gaya');
        if (stateName === 'done') scheduleBubbleClose();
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
      lastResultText = resultSummary(turn, res);
      setState('done');
      showBubble(lastResultText, '✓✓');
      setStatus(lastResultText);
      scheduleBubbleClose();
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
    if (!enabled || starting) return; // ignore extra taps while permission pends
    if (stateName === 'recording' || sending) return;
    starting = true;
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
    } finally {
      starting = false;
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
      lastResultText = turn ? resultSummary(turn, {}) : 'Ho gaya';
    }
    askEl.hidden = true;
    setState('done');
    showBubble(lastResultText || 'Ho gaya', '✓✓');
    setStatus(lastResultText || 'Ho gaya');
    scheduleBubbleClose();
  }

  function doUndo() {
    const purchase = currentPurchase();
    const undo = undoStack.pop();
    if (!purchase || !undo) return;
    const patch = revertVoiceTurn(purchase, undo);
    const { _touchedIds, ...clean } = patch;
    onApply(clean);
    history.push({ said: 'undo', did: 'wapas liya' });
    refreshUndo();
    if (!undoStack.length) { setState('idle'); setStatus('Bol kar badlo'); bubbleEl.hidden = true; }
    else if (stateName === 'done') { showBubble(lastResultText || 'Wapas le liya gaya', '✓✓'); scheduleBubbleClose(); }
  }

  function openSheet() {
    const body = element.querySelector('.voice-sheet-body');
    const lines = lastChanges.map((c) => `<li>${esc(changeText(c))}</li>`).join('');
    body.innerHTML = `
      <p class="muted">Suna: “${esc(lastTranscript)}”</p>
      ${lines ? `<ul class="voice-sheet-list">${lines}</ul>` : `<p>${esc(lastResultText)}</p>`}
      <button type="button" class="link-btn" data-v-fix-sheet>Galat suna? Theek karo</button>`;
    const fixBtn = body.querySelector('[data-v-fix-sheet]');
    if (fixBtn) fixBtn.onclick = () => { sheetEl.close(); q('[data-v-editor]').hidden = false; q('[data-v-transcript]').value = lastTranscript; };
    if (!sheetEl.open) sheetEl.showModal();
  }

  q('[data-v-mic]').addEventListener('click', () => { startRec(); });
  q('[data-v-send]').addEventListener('click', () => { stopAndSend(); });
  q('[data-v-delete]').addEventListener('click', cancelRec);
  q('[data-v-undo]').addEventListener('click', doUndo);
  q('[data-v-close]').addEventListener('click', hideBubble);
  bubbleTextEl.addEventListener('click', openSheet);
  q('[data-v-sheet-close]').addEventListener('click', () => sheetEl.close());
  q('[data-v-retry]').addEventListener('click', () => { const gen = generation; sendClip(gen); });
  q('[data-v-again]').addEventListener('click', () => { bubbleEl.hidden = true; setState('idle'); startRec(); });
  askEl.addEventListener('click', (e) => {
    if (e.target.closest('[data-v-ask-close]')) { askEl.hidden = true; setState('idle'); setStatus('Bol kar badlo'); return; }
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
    starting = false;
    if (recorder) { recorder.cancel(); recorder = null; }
    stopTimers();
    clearBubbleTimer();
    if (sheetEl.open) sheetEl.close();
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
    busy() { return starting || sending || stateName === 'recording' || stateName === 'sending' || stateName === 'thinking'; },
    onStageChange(stage) {
      if (lastStage == null) { lastStage = stage; return; }
      if (stage !== lastStage) {
        lastStage = stage;
        if (stateName === 'done') hideBubble(); // finished message belongs to the old step
      }
    },
    dispose() {
      window.removeEventListener('hashchange', onHashChange);
      recorder?.cancel();
      stopTimers();
      clearBubbleTimer();
      generation += 1;
    },
  };
}
