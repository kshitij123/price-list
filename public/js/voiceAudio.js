// Clip clean-up for voice: decode -> 16kHz mono + high-pass -> trim silence
// -> WAV. Pure helpers (trimSilence/isSilent/encodeWav) are unit-testable.

/** Trim quiet ends only (20ms frames), keeping 250ms padding. Returns a copy slice. */
export function trimSilence(samples, rate, { frameMs = 20, threshold = 0.01, paddingMs = 250 } = {}) {
  const frame = Math.max(1, Math.round(rate * frameMs / 1000));
  const isQuiet = (start) => {
    let sum = 0, n = 0;
    for (let i = start; i < Math.min(start + frame, samples.length); i++) { sum += samples[i] * samples[i]; n++; }
    return n === 0 || Math.sqrt(sum / n) < threshold;
  };
  let start = 0;
  while (start + frame <= samples.length && isQuiet(start)) start += frame;
  let end = samples.length;
  while (end - frame >= start && isQuiet(end - frame)) end -= frame;
  const pad = Math.round(rate * paddingMs / 1000);
  start = Math.max(0, start - pad);
  end = Math.min(samples.length, end + pad);
  return samples.slice(start, end);
}

export function isSilent(samples, rate) {
  if (!samples || samples.length < rate * 0.5) return true; // under 500ms
  const frame = Math.max(1, Math.round(rate * 0.02));
  for (let s = 0; s + frame <= samples.length; s += frame) {
    let sum = 0;
    for (let i = s; i < s + frame; i++) sum += samples[i] * samples[i];
    if (Math.sqrt(sum / frame) >= 0.01) return false;
  }
  return true;
}

/** 16-bit PCM WAV encode. */
export function encodeWav(samples, rate) {
  const n = samples.length;
  const buffer = new ArrayBuffer(44 + n * 2);
  const v = new DataView(buffer);
  const writeStr = (off, s) => { for (let i = 0; i < s.length; i++) v.setUint8(off + i, s.charCodeAt(i)); };
  writeStr(0, 'RIFF'); v.setUint32(4, 36 + n * 2, true); writeStr(8, 'WAVE');
  writeStr(12, 'fmt '); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  writeStr(36, 'data'); v.setUint32(40, n * 2, true);
  for (let i = 0; i < n; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    v.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
  }
  return new Blob([buffer], { type: 'audio/wav' });
}

/**
 * prepareClip(blob) -> {blob, durationMs, silent}
 * Decode fails (odd codec / fake blob in tests) -> original recording returned.
 */
export async function prepareClip(blob) {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    const ctx = new AC();
    // Some phones hang decodeAudioData on odd codecs: race a 3s timeout and
    // fall back to the original clip instead of stalling the voice turn.
    const audioBuf = await Promise.race([
      ctx.decodeAudioData(await blob.arrayBuffer()),
      new Promise((_, rej) => setTimeout(() => rej(new Error('decode timeout')), 3000)),
    ]);
    await ctx.close().catch(() => {});
    const rate = 16000;
    const offline = new OfflineAudioContext(1, Math.max(1, Math.ceil(audioBuf.duration * rate)), rate);
    const hp = offline.createBiquadFilter();
    hp.type = 'highpass'; hp.frequency.value = 100;
    const src = offline.createBufferSource();
    src.buffer = audioBuf;
    src.connect(hp); hp.connect(offline.destination);
    src.start();
    const rendered = await offline.startRendering();
    const raw = rendered.getChannelData(0);
    const silent = isSilent(raw, rate);
    const trimmed = trimSilence(raw, rate);
    const wav = encodeWav(trimmed, rate);
    return { blob: wav, durationMs: Math.round(trimmed.length / rate * 1000), silent };
  } catch {
    return { blob, durationMs: 0, silent: false };
  }
}
