/**
 * Small HTTP helpers shared by the route modules: scan-page decoding,
 * query-int clamping, and the ISO "today" used in download filenames.
 */
import { HttpError } from './errors.js';

function decodePages(pages) {
  if (!Array.isArray(pages) || !pages.length || pages.length > 10) throw new HttpError(400, 'Send 1–10 page photos');
  return pages.map((p, i) => {
    const m = /^data:image\/(jpeg|png|webp);base64,(.+)$/s.exec(String(p.dataUrl || p.data || ''));
    if (!m) throw new HttpError(400, `Page ${i + 1} is not a JPEG/PNG photo`);
    const buffer = Buffer.from(m[2], 'base64');
    if (!buffer.length || buffer.length > 5 * 1024 * 1024) throw new HttpError(413, `Page ${i + 1} photo is too large`);
    return { name: p.name || `page${i + 1}.jpg`, buffer, type: `image/${m[1]}` };
  });
}

function clampInt(v, min, max, dflt) {
  const n = parseInt(v, 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : dflt;
}

const today = () => new Date().toISOString().slice(0, 10);

export { decodePages, clampInt, today };
