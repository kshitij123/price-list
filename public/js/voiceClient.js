// Recording + transport for the voice-edit agent. Audio is sent to the server
// as a base64 dataUrl (same shape as scan photos); the Sarvam key never leaves
// the server (see server/services/voiceService.js).
import { api } from './api.js';

/**
 * Sarvam validates the uploaded file's MIME type against an exact allowlist:
 * `audio/webm` passes, `audio/webm;codecs=opus` (Chrome's MediaRecorder default
 * when a codecs param is requested) is rejected. Strip parameters. (Ported from
 * electrical-bill-app, validated live there.)
 */
export function normalizeAudioMimeType(type) {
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
 * Start a recording. Returns { stop(): Promise<Blob>, cancel(), elapsedMs() }.
 * Tap-to-stop (not hold) — shop counters are noisy and hands are busy.
 * Auto-stops at maxMs (30s). Throws a Hinglish-friendly Error if the mic is denied.
 */
export async function startRecording({ maxMs = 30000 } = {}) {
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    throw new Error('Mic khul nahi raha — browser ki permission check kijiye');
  }
  const mimeType = PREFERRED_MIMES.find((t) => window.MediaRecorder?.isTypeSupported?.(t)) || '';
  let recorder;
  try {
    recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
  } catch {
    stream.getTracks().forEach((t) => t.stop());
    throw new Error('Is browser mein recording supported nahi hai');
  }
  const chunks = [];
  const startedAt = Date.now();
  let stopped = false;
  const done = new Promise((resolve, reject) => {
    recorder.ondataavailable = (e) => { if (e.data?.size) chunks.push(e.data); };
    recorder.onerror = () => reject(new Error('Recording fail ho gayi — dobara try kijiye'));
    recorder.onstop = () => {
      stream.getTracks().forEach((t) => t.stop());
      if (stopped === 'cancel') return resolve(null);
      const type = normalizeAudioMimeType(recorder.mimeType || mimeType);
      resolve(new Blob(chunks, { type }));
    };
  });
  recorder.start();
  const timer = setTimeout(() => { if (recorder.state !== 'inactive') recorder.stop(); }, maxMs);
  done.finally(() => clearTimeout(timer)).catch(() => {});
  return {
    elapsedMs: () => Date.now() - startedAt,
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

/** Send audio + current parchi context to the server; returns {transcript, ops, unmatched}. */
export async function editByVoice(audioBlob, context, durationMs = 0) {
  const dataUrl = await blobToDataUrl(new Blob([audioBlob], { type: normalizeAudioMimeType(audioBlob.type) }));
  return api.voiceEdit({ audio: { dataUrl }, durationMs: Math.round(durationMs) || undefined, context });
}
