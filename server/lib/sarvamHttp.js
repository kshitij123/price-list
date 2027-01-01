// Shared Sarvam HTTP error mapping for scan + voice services.
// Throws the caller's error class (ScanError/VoiceError: {status, message, code})
// so each service keeps its own error identity at the app boundary.
export async function throwIfSarvamError(res, what, ErrorClass, label = 'Sarvam') {
  if (res.ok) return;
  let body = '';
  try { body = await res.text(); } catch { /* ignore */ }
  let detail = body;
  try { const j = JSON.parse(body); detail = j.message || j.detail || j.code || j.error?.message || detail; } catch { /* keep raw */ }
  if (res.status === 402) throw new ErrorClass(402, `${label} credits finished. ${label} is paused — everything else still works.`, 'insufficient_quota');
  if (res.status === 401 || res.status === 403) throw new ErrorClass(503, 'Sarvam key is missing or invalid on the server.', 'bad_key');
  if (res.status === 429) throw new ErrorClass(429, 'Sarvam is busy (rate limit). Try again in a few seconds.', 'rate_limited');
  throw new ErrorClass(502, `${what} failed (${res.status}): ${String(detail).slice(0, 200)}`, 'sarvam_error');
}

export const sarvamHeaders = (apiKey) => ({ 'api-subscription-key': apiKey || '' });
