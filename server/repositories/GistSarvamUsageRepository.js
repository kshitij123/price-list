import { SarvamUsageRepository } from './SarvamUsageRepository.js';
import { emptyUsageState, normalizeUsageState } from './JsonSarvamUsageRepository.js';
import { createQueue } from '../lib/files.js';

/**
 * Sarvam usage state kept in ONE GitHub Gist file (sarvam-usage.json).
 * The free-tier escape hatch: hosts like Render free wipe their local disk on
 * redeploy/restart, losing tracked spend — a Gist persists for free on GitHub
 * and is read/Written over the REST API from any server. Writes happen only
 * when spend is recorded (a scan/voice event), never on ticker polls (the
 * credits service caches after first load). Needs a token with `gist` scope
 * in env (GITHUB_TOKEN) and the gist id (USAGE_GIST_ID); create the gist once
 * with an empty sarvam-usage.json (`{}`) — a "secret" gist is unlisted, treat
 * the id as a soft secret, not real security (state is only ₹ estimates).
 * On any network/API failure getState() degrades to empty state (ticker falls
 * back to the env anchor) rather than breaking scan/voice paths.
 */
const FILE = 'sarvam-usage.json';
const API = 'https://api.github.com';

class GistSarvamUsageRepository extends SarvamUsageRepository {
  constructor({ gistId, token, fetchImpl = (...a) => fetch(...a) } = {}) {
    super();
    this.gistId = gistId;
    this.token = token;
    this.fetchImpl = fetchImpl;
    this.queue = createQueue();
  }

  headers() {
    return {
      Authorization: `Bearer ${this.token}`,
      Accept: 'application/vnd.github+json',
      'User-Agent': 'price-list-credits-ticker',
    };
  }

  async readState() {
    try {
      const res = await this.fetchImpl(`${API}/gists/${this.gistId}`, { headers: this.headers() });
      if (!res.ok) throw new Error(`gist read ${res.status}`);
      const body = await res.json();
      const content = body?.files?.[FILE]?.content;
      return content ? normalizeUsageState(JSON.parse(content)) : emptyUsageState();
    } catch (err) {
      console.error('gist usage read failed:', err.message);
      return emptyUsageState();
    }
  }

  async writeState(state) {
    const res = await this.fetchImpl(`${API}/gists/${this.gistId}`, {
      method: 'PATCH',
      headers: { ...this.headers(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ files: { [FILE]: { content: `${JSON.stringify(state, null, 2)}\n` } } }),
    });
    if (!res.ok) throw new Error(`gist write ${res.status}`);
  }

  async getState() { return this.readState(); }

  update(fn) {
    return this.queue(async () => {
      const next = normalizeUsageState(await fn(await this.readState()));
      await this.writeState(next);
      return next;
    });
  }
}

export { GistSarvamUsageRepository };
