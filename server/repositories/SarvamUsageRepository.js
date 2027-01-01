/**
 * Contract for tracked Sarvam usage (the credits-ticker estimate).
 * State: { baselineRupees: number|null, totals: {scanParsePages, scanExtractPages,
 *           sttSeconds, chatInputTokens, chatOutputTokens}, updatedAt: string|null }
 * `update(fn)` is a serialized read-modify-write: fn(state) returns the next state.
 */
class SarvamUsageRepository {
  async getState() { throw new Error('not implemented'); }
  async update(fn) { throw new Error('not implemented'); }
}

export { SarvamUsageRepository };
