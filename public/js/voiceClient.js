// Recording (noise-aware) + transport for the voice agent.
// Sarvam validates uploaded MIME against an exact allowlist — strip codecs.
import { token } from './api.js';

function normalizeAudioMimeType(type) {
  const base = (type || '').split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp4' || base === 'audio/x-m4a') return 'audio/mp4';
  if (base === 'audio/ogg') return 'audio/ogg';
  if (base === 'audio/wav' || base === 'audio/x-wav') return 'audio/wav';
  if (base === 'audio/mpeg') return 'audio/mpeg';
  if (base === 'audio/webm' || base === 'video/webm') return 'audio/webm';
  return 'audio/webm';
}

const PREFERRED_MIMES = ['audio/webm', 'audio/ogg', 'audio/mp4', 'audio/wav'];

/**
 * Start a recording with explicit noise settings. Returns
 * {stop(): Promise<Blob>, cancel(), elapsedMs(), level(): 0-1}.
 * onMaxReached fires at maxMs (30s) — the caller auto-sends. level() is 0
 * when no analyser is available (older browsers / tests).
 */
export async function startRecording({ maxMs = 30000, onMaxReached } = {}) {
  // iPhone: create + resume the level-meter AudioContext synchronously in
  // the mic tap (before the getUserMedia await), so the gesture unlocks it.
  let audioCtx = null;
  try {
    const AC0 = window.AudioContext || window.webkitAudioContext;
    if (AC0) { audioCtx = new AC0(); audioCtx.resume?.().catch(() => {}); }
  } catch { audioCtx = null; }
  let stream;
  const constraints = { audio: { noiseSuppression: true, echoCancellation: true, autoGainControl: true, channelCount: 1 } };
  try {
    stream = await navigator.mediaDevices.getUserMedia(constraints);
  } catch (e) {
    if (e?.name === 'OverconstrainedError') {
      try { stream = await navigator.mediaDevices.getUserMedia({ audio: true }); }
      catch { throw new Error('Mic khul nahi raha — browser ki permission check kijiye'); }
    } else {
      throw new Error('Mic khul nahi raha — browser ki permission check kijiye');
    }
  }
  const mimeType = PREFERRED_MIMES.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  let recorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Is browser mein recording supported nahi hai');
  }
  // Level meter for the waveform (best-effort), reusing the tap-time context.
  let analyser = null, levelData = null;
  try {
    if (audioCtx) {
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      audioCtx.createMediaStreamSource(stream).connect(analyser);
      levelData = new Uint8Array(analyser.frequencyBinCount);
    }
  } catch { analyser = null; }

  const chunks = [];
  const startedAt = Date.now();
  let stopped = false;
  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    recorder.onerror = () => reject(new Error('Recording fail ho gayi — dobara try kijiye'));
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (audioCtx) audioCtx.close().catch(() => {});
      if (stopped === 'cancel') return resolve(null);
      const type = normalizeAudioMimeType(recorder.mimeType || mimeType);
      resolve(new Blob(chunks, { type }));
    };
  });
  recorder.start();
  const timer = setTimeout(() => {
    if (recorder.state !== 'inactive') recorder.stop();
    try { onMaxReached?.(); } catch { /* UI callback */ }
  }, maxMs);
  done.finally(() => clearTimeout(timer)).catch(() => {});
  return {
    elapsedMs: () => Date.now() - startedAt,
    level() {
      if (!analyser || !levelData) return 0;
      analyser.getByteTimeDomainData(levelData);
      let sum = 0;
      for (let i = 0; i < levelData.length; i++) { const v = (levelData[i] - 128) / 128; sum += v * v; }
      return Math.min(1, Math.sqrt(sum / levelData.length) * 4);
    },
    cancel() { stopped = 'cancel'; if (recorder.state !== 'inactive') recorder.stop(); },
    async stop() {
      if (recorder.state !== 'inactive') recorder.stop();
      const blob = await done;
      if (!blob?.size) throw new Error('Kuchh record nahi hua — dobara boliye');
      return blob;
    },
  };
}

function blobToDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(new Error('Recording padh nahi paaye — dobara try kijiye'));
    r.readAsDataURL(blob);
  });
}

/**
 * sendVoice(body, {onUploaded}) — XHR so the single tick fires when the
 * upload really finishes. body: {audio?, transcript?, durationMs?, context}
 * (audio may be a Blob — converted to dataUrl here).
 */
export async function sendVoice(body, { onUploaded } = {}) {
  const payload = { ...body };
  if (payload.audio && typeof payload.audio === 'object' && payload.audio.dataUrl === undefined && payload.audio instanceof Blob) {
    const blob = new Blob([payload.audio], { type: normalizeAudioMimeType(payload.audio.type) });
    payload.audio = { dataUrl: await blobToDataUrl(blob) };
  }
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/voice/agent');
    xhr.setRequestHeader('Content-Type', 'application/json');
    const t = token.get();
    if (t) xhr.setRequestHeader('Authorization', `Bearer ${t}`);
    let uploaded = false;
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.loaded >= e.total && !uploaded) { uploaded = true; onUploaded?.(); }
    };
    xhr.onload = () => {
      if (!uploaded) { uploaded = true; try { onUploaded?.(); } catch { /* tick UI */ } }
      let data = null;
      try { data = JSON.parse(xhr.responseText); } catch { /* see below */ }
      if (xhr.status >= 200 && xhr.status < 300) resolve(data);
      else {
        const err = new Error((data && data.error) || `Request failed (${xhr.status})`);
        err.status = xhr.status;
        reject(err);
      }
    };
    xhr.onerror = () => {
      const err = new Error('Network gadbad — internet check karke Phir bhejo dabaiye');
      err.status = 0;
      reject(err);
    };
    xhr.send(JSON.stringify(payload));
  });
}
