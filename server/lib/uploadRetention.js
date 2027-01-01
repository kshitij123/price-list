/**
 * Upload retention sweep: anything the server ever places in the uploads dir
 * is deleted after 1 hour. Runs once at startup, then hourly.
 *
 * Today parchi photos and voice clips are held in memory only and never
 * written to disk (see server/app.js scan/voice routes) — so this normally
 * deletes nothing. It is the standing guarantee that no future temp-file
 * path can quietly accumulate uploads on the server.
 */
import fs from 'node:fs';
import path from 'node:path';

export const UPLOAD_RETENTION_MS = 60 * 60 * 1000;
export const UPLOAD_SWEEP_INTERVAL_MS = 60 * 60 * 1000;

/** Delete regular files in `dir` older than maxAgeMs. Missing dir is a no-op. */
export async function sweepStaleUploads(dir, { maxAgeMs = UPLOAD_RETENTION_MS, now = Date.now() } = {}) {
  let entries;
  try {
    entries = await fs.promises.readdir(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code === 'ENOENT') return { scanned: 0, deleted: 0 };
    throw err;
  }
  let scanned = 0;
  let deleted = 0;
  for (const entry of entries) {
    if (!entry.isFile()) continue; // subdirs/symlinks are never ours to delete
    scanned++;
    const file = path.join(dir, entry.name);
    try {
      const stat = await fs.promises.stat(file);
      if (stat.mtimeMs < now - maxAgeMs) {
        await fs.promises.unlink(file);
        deleted++;
      }
    } catch { /* raced with another process — next sweep reconciles */ }
  }
  return { scanned, deleted };
}

/**
 * Sweep immediately, then every `intervalMs`. Returns a stop() handle.
 * The timer is unref'd so it never keeps a shutting-down process alive.
 */
export function startUploadRetention({ dir, maxAgeMs = UPLOAD_RETENTION_MS, intervalMs = UPLOAD_SWEEP_INTERVAL_MS, onSweep } = {}) {
  const sweep = () => sweepStaleUploads(dir, { maxAgeMs })
    .then((r) => onSweep?.(null, r))
    .catch((err) => onSweep?.(err));
  sweep();
  const timer = setInterval(sweep, intervalMs);
  timer.unref?.();
  return { stop: () => clearInterval(timer), sweep };
}
