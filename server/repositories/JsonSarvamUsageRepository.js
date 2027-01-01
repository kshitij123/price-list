import fs from 'node:fs';
import { SarvamUsageRepository } from './SarvamUsageRepository.js';
import { writeAtomic, createQueue } from '../lib/files.js';
import { emptyUsageTotals } from '../lib/creditEstimate.js';

export const emptyUsageState = () => ({ baselineRupees: null, anchorBaselineRupees: null, totals: emptyUsageTotals(), updatedAt: null });

export function normalizeUsageState(raw) {
  if (!raw || typeof raw !== 'object') return emptyUsageState();
  return {
    baselineRupees: raw.baselineRupees > 0 ? Number(raw.baselineRupees) : null,
    // Env value this state was anchored to (see creditsService): same env on
    // every redeploy must NOT re-anchor and resurrect already-spent credits.
    anchorBaselineRupees: raw.anchorBaselineRupees > 0 ? Number(raw.anchorBaselineRupees) : null,
    totals: { ...emptyUsageTotals(), ...(raw.totals || {}) },
    updatedAt: raw.updatedAt || null,
  };
}

/** Stores tracked Sarvam usage in data/sarvam-usage.json (Node server with a disk). */
class JsonSarvamUsageRepository extends SarvamUsageRepository {
  constructor(filePath) {
    super();
    this.filePath = filePath;
    this.queue = createQueue();
  }

  async readState() {
    try {
      return normalizeUsageState(JSON.parse(await fs.promises.readFile(this.filePath, 'utf8')));
    } catch (err) {
      if (err.code === 'ENOENT') return emptyUsageState();
      throw err;
    }
  }

  async writeState(state) {
    await writeAtomic(this.filePath, JSON.stringify(state, null, 2) + '\n');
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

export { JsonSarvamUsageRepository };
