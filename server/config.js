import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DATA = path.join(__dirname, '..', 'data');

// Local dev: pick up .env.local (gitignored) if the key isn't in the real env.
// On Netlify the file doesn't exist; SARVAM_API_KEY is set in the dashboard.
try {
  const envLocal = path.join(__dirname, '..', '.env.local');
  if (!process.env.SARVAM_API_KEY && fs.existsSync(envLocal)) {
    for (const line of fs.readFileSync(envLocal, 'utf8').split(/\r?\n/)) {
      const m = line.match(/^([A-Z_]+)=(.*)$/);
      if (m && !process.env[m[1]]) process.env[m[1]] = m[2].trim();
    }
  }
} catch { /* env vars still win */ }

// All settings come from environment variables, with safe defaults.
export default {
  port: Number(process.env.PORT) || 3000,
  // Localhost by default. If you deploy behind a reverse proxy / platform,
  // set HOST to whatever that platform documents.
  host: process.env.HOST || '127.0.0.1',
  dataSource: process.env.DATA_SOURCE || 'json',
  // The single source of truth for products and prices (until you move to a database).
  catalogPath: process.env.CATALOG_PATH || path.join(DATA, 'catalog.json'),
  quotesPath: process.env.QUOTES_PATH || path.join(DATA, 'quotes.json'),
  usagePath: process.env.USAGE_PATH || path.join(DATA, 'sarvam-usage.json'),
  // Known Sarvam balance (₹) copied from the dashboard; the ticker estimates
  // remaining = baseline − tracked spend. Unset = ticker shows spend only.
  creditsBaselineRupees: Number(process.env.SARVAM_CREDITS_BASELINE_RUPEES) > 0
    ? Number(process.env.SARVAM_CREDITS_BASELINE_RUPEES) : null,
  // Optional free persistence for tracked spend on ephemeral-disk hosts
  // (Render free): keep sarvam-usage.json in a GitHub Gist instead of a local
  // file. Set both to use it (see GistSarvamUsageRepository); unset = local file.
  usageGistId: process.env.USAGE_GIST_ID || '',
  githubToken: process.env.GITHUB_TOKEN || '',
  publicDir: path.join(__dirname, '..', 'public'),
  // Stale-uploads dir swept hourly (files older than 1h deleted); see lib/uploadRetention.js.
  uploadDir: process.env.UPLOAD_DIR || path.join(DATA, 'uploads'),
  // Editing and saved quotes need a PIN (4+ characters). Not set = read-only site.
  adminPin: process.env.ADMIN_PIN || '',
  // Keeps logins valid across restarts. If unset, a random one is used (log in again after a restart).
  sessionSecret: process.env.SESSION_SECRET || '',
  sessionDays: Number(process.env.SESSION_DAYS) || 30,
  // Sarvam Document AI (Scan-to-Parchi). Server-only; never sent to the browser.
  // SCAN_MODE: 'extract' (structured, ₹1/page) or 'parse' (markdown, ₹0.50/page) — see spike notes.
  sarvamApiKey: process.env.SARVAM_API_KEY || '',
  scanMode: process.env.SCAN_MODE === 'parse' ? 'parse' : 'extract',
  scanPollMs: Number(process.env.SCAN_POLL_MS) || 4000,
  scanTimeoutMs: Number(process.env.SCAN_TIMEOUT_MS) || 240000,
  // Voice-edit agent (same Sarvam key). Server-only; never sent to the browser.
  sarvamSttModel: process.env.SARVAM_STT_MODEL || 'saaras:v4',
  sarvamVoiceModel: process.env.SARVAM_VOICE_MODEL || 'sarvam-105b-conversations',
  voiceFetchImpl: undefined, // test seam, set by tests/helpers/fakes.js
};
