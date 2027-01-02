/**
 * Voice-edit-a-scanned-parchi agent (V1, Sarvam-only). The key never leaves the server.
 *   STT   POST https://api.sarvam.ai/speech-to-text         (model saaras:v4, codemix)
 *   Chat  POST https://api.sarvam.ai/v2/chat/completions    (utterance -> JSON edit ops)
 * The server never mutates a purchase (parchis live on the device): it returns the
 * transcript plus validated ops; the client previews a diff and applies on confirmation.
 * Auth header is `api-subscription-key` (402 = out of credits, 401 = bad key).
 */
import { throwIfSarvamError, sarvamHeaders } from '../lib/sarvamHttp.js';
import { ServiceError } from '../lib/errors.js';
import { parseLocal } from './voice/localParser.js';
import { runVoiceAgent } from './voice/agent.js';
import { finalizeChanges } from './voice/validate.js';

const STT_URL = 'https://api.sarvam.ai/speech-to-text';
const CHAT_URL = 'https://api.sarvam.ai/v2/chat/completions';

const VOICE_LIMITS = {
  maxAudioBytes: 6 * 1024 * 1024,
  maxContextLines: 100,
  maxOps: 20,
  maxQty: 999,
};

const AUDIO_TYPES = {
  webm: 'audio/webm', ogg: 'audio/ogg', mp4: 'audio/mp4', 'x-m4a': 'audio/mp4',
  wav: 'audio/wav', mpeg: 'audio/mpeg', mp3: 'audio/mpeg',
};
const AUDIO_EXT = { 'audio/webm': 'webm', 'audio/ogg': 'ogg', 'audio/mp4': 'm4a', 'audio/wav': 'wav', 'audio/mpeg': 'mp3' };

class VoiceError extends ServiceError {
  constructor(status, message, code) { super(status, code, message); }
}

const clampQty = (qty, fallback = null) => {
  const n = Number(qty);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(VOICE_LIMITS.maxQty, Math.max(0, Math.round(n)));
};

/** Validate the client-supplied parchi snapshot. Throws 400 on shape violations. */
function normalizeVoiceContext(context) {
  const lines = context?.lines;
  if (!Array.isArray(lines) || !lines.length) throw new VoiceError(400, 'Send the current parchi lines to edit', 'bad_context');
  if (lines.length > VOICE_LIMITS.maxContextLines) throw new VoiceError(400, `Too many lines (max ${VOICE_LIMITS.maxContextLines})`, 'bad_context');
  const seen = new Set();
  return lines.map((l, i) => {
    const id = String(l?.id || '');
    if (!id || seen.has(id)) throw new VoiceError(400, `Line ${i + 1} has a missing/duplicate id`, 'bad_context');
    seen.add(id);
    return {
      id,
      text: String(l.text || '').slice(0, 120),
      size: l.size == null ? null : String(l.size).slice(0, 40),
      qty: clampQty(l.qty),
      productId: l.productId ? String(l.productId).slice(0, 80) : null,
      freeText: l.freeText ? String(l.freeText).slice(0, 120) : null,
    };
  });
}

/** Decode a base64 audio dataUrl ({dataUrl} or {data}). Throws 400/413. */
function decodeVoiceAudio(audio) {
  const m = /^data:(?:audio|video)\/([\w.+-]+);base64,(.+)$/s.exec(String(audio?.dataUrl || audio?.data || ''));
  const type = m && AUDIO_TYPES[m[1].toLowerCase()];
  if (!m || !type) throw new VoiceError(400, 'Send audio as a base64 data URL (webm/ogg/mp4/wav/mp3)', 'bad_audio');
  const buffer = Buffer.from(m[2], 'base64');
  if (!buffer.length) throw new VoiceError(400, 'Audio clip is empty', 'bad_audio');
  if (buffer.length > VOICE_LIMITS.maxAudioBytes) throw new VoiceError(413, 'Audio clip is too large (max 6 MB)', 'audio_too_large');
  return { buffer, type, name: `utterance.${AUDIO_EXT[type]}` };
}

/**
 * Validate raw model ops against the known line ids. Unknown ids/ops are dropped
 * into `unmatched` (human-readable reasons) — never passed through to the client.
 */
function validateVoiceOps(raw, lines, modelUnmatched = []) {
  const known = new Set(lines.map((l) => l.id));
  const labelOf = (id) => {
    const l = lines.find((x) => x.id === id);
    return l ? (l.freeText || l.text || id) : id;
  };
  const ops = [];
  const unmatched = (Array.isArray(modelUnmatched) ? modelUnmatched : []).map(String).slice(0, 20);
  for (const rawOp of Array.isArray(raw) ? raw : []) {
    if (ops.length >= VOICE_LIMITS.maxOps) { unmatched.push('Too many changes at once — some were left out'); break; }
    const op = String(rawOp?.op || '');
    if (op === 'addLine') {
      const text = String(rawOp.text || '').trim().slice(0, 120);
      if (!text) { unmatched.push('Could not understand the new line name'); continue; }
      ops.push({ op, text, size: rawOp.size == null ? null : String(rawOp.size).slice(0, 40), qty: clampQty(rawOp.quantity ?? rawOp.qty, 1) });
      continue;
    }
    const lineId = String(rawOp?.lineId || '');
    if (!['setQty', 'removeLine', 'setText'].includes(op)) { unmatched.push(`Didn't understand: ${op || 'change'}`); continue; }
    if (!known.has(lineId)) { unmatched.push(`Line nahi mili: ${labelOf(lineId)}`); continue; }
    if (op === 'setQty') {
      const qty = clampQty(rawOp.qty ?? rawOp.quantity);
      if (qty == null) { unmatched.push(`Could not understand the quantity: ${labelOf(lineId)}`); continue; }
      ops.push({ op, lineId, qty });
    } else if (op === 'removeLine') {
      ops.push({ op, lineId });
    } else {
      const text = String(rawOp.text || '').trim().slice(0, 120);
      if (!text) { unmatched.push(`Naya naam khaali hai: ${labelOf(lineId)}`); continue; }
      ops.push({ op, lineId, text, size: rawOp.size == null ? null : String(rawOp.size).slice(0, 40) });
    }
  }
  return { ops, unmatched };
}

const SYSTEM = [
  'You edit a scanned electrical-shop parchi (customer item list) from one spoken Hinglish utterance.',
  'You are given the CURRENT lines with stable ids. Resolve references against those lines: "pehli line", "plate wali line", "wire wali", the item name, its size, or phonetic misspellings (STT may mishear, e.g. "baton" for "batten").',
  'Reply with ONLY a JSON object: {"ops":[...],"unmatched":[...]}.',
  'Allowed ops:',
  '- {"op":"setQty","lineId":"<id>","qty":<number>} — "wire 6 se 4 kar do", "2 aur badhao" (compute the new total from the current qty), "aadha kar do". Hindi/Hinglish number words: ek=1 do=2 teen=3 chaar=4 paanch=5 chhah=6 saat=7 aath=8 nau=9 dus=10.',
  '- {"op":"removeLine","lineId":"<id>"} — "plate wali line hata do", "woh mat chahiye".',
  '- {"op":"addLine","text":"<item spoken>","size":"<size or null>","qty":<number, default 1>} — "16A switch aur add karo". Never invent a product/model id.',
  '- {"op":"setText","lineId":"<id>","text":"<new item text>","size":"<size or null>"} — "ye 6A nahi 16A hai", "plate ki jagah holder likh do".',
  'For any spoken change you cannot map to a line above, add a short Hinglish reason string to "unmatched" instead of guessing. Never invent line ids. Never output prices.',
].join('\n');

function createVoiceService({ apiKey, fetchImpl = fetch, sttModel = 'saaras:v4', chatModel = 'sarvam-105b-conversations', onUsage, inventory = null } = {}) {
  const track = (e) => { try { onUsage?.(e); } catch { /* tracking never breaks voice */ } };
  const enabled = () => !!apiKey;
  const fail = (res, what) => throwIfSarvamError(res, what, VoiceError, 'Voice');

  async function sarvamFetch(url, init, what) {
    let res;
    try {
      res = await fetchImpl(url, { ...init, headers: { ...sarvamHeaders(apiKey), ...(init.headers || {}) }, signal: AbortSignal.timeout(60000) });
    } catch (e) {
      throw new VoiceError(502, `${what} request failed: ${e.message}`, 'network');
    }
    await fail(res, what);
    return res;
  }

  async function transcribe(file, keys) {
    const form = new FormData();
    form.append('file', new Blob([file.buffer], { type: file.type }), file.name);
    form.append('model', sttModel);
    form.append('mode', 'codemix');
    form.append('language_code', 'unknown');
    const keyterms = [...new Set(keys.flatMap((t) => String(t).toLowerCase().split(/[^a-z0-9]+/)).filter((w) => w.length > 2))].slice(0, 50);
    if (keyterms.length) form.append('keyterms', JSON.stringify(keyterms));
    const res = await sarvamFetch(STT_URL, { method: 'POST', body: form }, 'Speech-to-text');
    const data = await res.json().catch(() => ({}));
    const transcript = String(data.transcript || data.text || '').trim();
    if (!transcript) throw new VoiceError(502, 'Awaaz samajh nahi aayi — dobara boliye', 'empty_transcript');
    return transcript;
  }

  async function parseEdit(transcript, lines) {
    const listing = lines.map((l, i) => `${i + 1}. [${l.id}] ${l.freeText || l.text}${l.size ? ` · ${l.size}` : ''} · qty ${l.qty ?? '?'}`).join('\n');
    const res = await sarvamFetch(CHAT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model: chatModel, temperature: 0, max_tokens: 600,
        messages: [
          { role: 'system', content: SYSTEM },
          { role: 'user', content: `Shopkeeper said: ${transcript}\n\nCurrent parchi lines:\n${listing}` },
        ],
      }),
    }, 'Voice command reading');
    const data = await res.json().catch(() => ({}));
    track({ type: 'chat', inputTokens: data.usage?.prompt_tokens, cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens, outputTokens: data.usage?.completion_tokens });
    const text = String(data.choices?.[0]?.message?.content || '').replace(/^```(?:json)?|```$/gm, '').trim();
    const start = text.indexOf('{'); const end = text.lastIndexOf('}');
    if (start < 0 || end < 0) throw new VoiceError(502, 'Bola gaya badlav samajh nahi aaya — dobara boliye', 'bad_response');
    let parsed;
    try { parsed = JSON.parse(text.slice(start, end + 1)); } catch { throw new VoiceError(502, 'Bola gaya badlav samajh nahi aaya — dobara boliye', 'bad_response'); }
    return validateVoiceOps(parsed.ops, lines, parsed.unmatched);
  }

  /**
   * audio {dataUrl} + context {lines} -> {transcript, ops, unmatched}.
   * A corrected `transcript` may be sent instead of audio (sheet lets the
   * shopkeeper fix a misheard word/number and re-parse without re-recording).
   */
  async function editByVoice({ audio, transcript: givenTranscript, durationMs, context } = {}) {
    if (!enabled()) throw new VoiceError(503, 'Voice not set up on the server (SARVAM_API_KEY missing).', 'not_configured');
    const lines = normalizeVoiceContext(context);
    const transcript = String(givenTranscript || '').trim().slice(0, 500)
      || await transcribe(decodeVoiceAudio(audio), lines.map((l) => l.freeText || l.text));
    if (!givenTranscript && Number(durationMs) > 0) track({ type: 'stt', seconds: Math.ceil(Number(durationMs) / 1000) });
    if (!transcript) throw new VoiceError(502, 'Awaaz samajh nahi aayi — dobara boliye', 'empty_transcript');
    const { ops, unmatched } = await parseEdit(transcript, lines);
    return { transcript, ops, unmatched };
  }

  async function chatCompletion(messages, tools) {
    const res = await sarvamFetch(CHAT_URL, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: chatModel, temperature: 0, max_tokens: 500, tool_choice: 'required', messages, tools }),
    }, 'Voice agent');
    const data = await res.json().catch(() => ({}));
    track({ type: 'chat', inputTokens: data.usage?.prompt_tokens, cachedTokens: data.usage?.prompt_tokens_details?.cached_tokens, outputTokens: data.usage?.completion_tokens });
    return { message: data.choices?.[0]?.message || {} };
  }

  function normalizeAgentContext(context) {
    const lines = Array.isArray(context?.lines) ? context.lines : [];
    if (lines.length > 100) throw new VoiceError(400, 'Too many lines (max 100)', 'bad_context');
    const seen = new Set();
    return {
      stage: String(context?.stage || 'review'),
      tier: String(context?.tier || 'customer'),
      customer: String(context?.customer || '').slice(0, 160),
      focusLineId: context?.focusLineId ? String(context.focusLineId) : null,
      history: (Array.isArray(context?.history) ? context.history : []).slice(-3).map((h) => ({ said: String(h?.said || '').slice(0, 200), did: String(h?.did || '').slice(0, 200) })),
      lines: lines.map((l, i) => {
        const id = String(l?.id || '');
        if (!id || seen.has(id)) throw new VoiceError(400, `Line ${i + 1} has a missing/duplicate id`, 'bad_context');
        seen.add(id);
        return {
          id, text: String(l.text || '').slice(0, 120),
          size: l.size == null ? null : String(l.size).slice(0, 40),
          qty: clampQty(l.qty),
          productId: l.productId ? String(l.productId).slice(0, 80) : null,
          freeText: l.freeText ? String(l.freeText).slice(0, 120) : null,
          freePrice: l.freePrice == null ? null : Number(l.freePrice),
          qtyAvailable: l.qtyAvailable == null ? null : clampQty(l.qtyAvailable),
        };
      }),
    };
  }

  async function agentTurn({ audio, transcript: givenTranscript, durationMs, context } = {}) {
    if (!enabled()) throw new VoiceError(503, 'Voice not set up on the server (SARVAM_API_KEY missing).', 'not_configured');
    const ctx = normalizeAgentContext(context || {});
    let transcript = String(givenTranscript || '').trim().slice(0, 500);
    if (!transcript) {
      let keys = [];
      try { if (inventory) { await inventory.load(); keys = inventory.keyterms(ctx.lines); } } catch { keys = []; }
      const file = decodeVoiceAudio(audio);
      transcript = await transcribe(file, keys.length ? keys : ctx.lines.map((l) => l.freeText || l.text));
    }
    if (!givenTranscript && Number(durationMs) > 0) track({ type: 'stt', seconds: Math.ceil(Number(durationMs) / 1000) });
    if (!transcript) throw new VoiceError(502, 'Awaaz samajh nahi aayi — dobara boliye', 'empty_transcript');
    const local = parseLocal({ transcript, lines: ctx.lines, focusLineId: ctx.focusLineId, stage: ctx.stage });
    if (local) {
      try { if (inventory) await inventory.load(); } catch { /* validation still works without inventory */ }
      const fin = finalizeChanges({ ops: local.ops, lines: ctx.lines, stage: ctx.stage, inventory, maps: { lineMap: new Map(), productMap: new Map() } });
      if (fin.status === 'ask') return { transcript, status: 'ask', ops: [], reply: local.reply || fin.question || '', question: fin.question, options: fin.options, unmatched: fin.unmatched, source: 'local' };
      return { transcript, status: 'done', ops: fin.ops, reply: local.reply || 'Ho gaya', unmatched: fin.unmatched, source: 'local' };
    }
    const result = await runVoiceAgent({ transcript, context: ctx, inventory, chat: chatCompletion });
    return { transcript, ...result, source: 'agent' };
  }

  return { enabled, editByVoice, transcribe, parseEdit, chatCompletion, agentTurn, inventory };
}

export { createVoiceService, VoiceError, decodeVoiceAudio, clampQty };
