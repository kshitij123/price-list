import { JsonSarvamUsageRepository, normalizeUsageState } from './JsonSarvamUsageRepository.js';

/** Tracked Sarvam usage kept in Netlify Blobs (one JSON document under the key "sarvam-usage"). */
class BlobSarvamUsageRepository extends JsonSarvamUsageRepository {
  constructor(store, { key = 'sarvam-usage' } = {}) {
    super(null);
    this.store = store;
    this.key = key;
  }

  async readState() {
    const raw = await this.store.get(this.key, { type: 'json', consistency: 'strong' });
    return normalizeUsageState(raw);
  }

  async writeState(state) {
    await this.store.setJSON(this.key, state);
  }
}

export { BlobSarvamUsageRepository };
