// Voice inventory: searchable catalog view for the agent. Cached 60s over
// catalog.getCatalog(). Never includes DLP/cost/price in search results.
import { buildCatalogIndex } from '../../../public/js/catalogIndex.js';
import { rankMatches } from '../../../public/js/scanParse/match.js';

const COMMON_WORDS = ['switch', 'socket', 'wire', 'cable', 'plate', 'holder', 'bulb', 'light', 'fan', 'box', 'pipe', 'tape', 'mcb', 'module', 'button', 'bell', 'plug', 'regulator', 'sheet', 'db'];

export function createVoiceInventory(catalog, { ttlMs = 60000, now = () => Date.now() } = {}) {
  let cache = null;
  async function load() {
    if (cache && now() - cache.at < ttlMs) return cache;
    const data = await catalog.getCatalog();
    const subById = new Map((data.subBrands || []).map((s) => [s.id, s]));
    const brandById = new Map((data.brands || []).map((b) => [b.id, b]));
    const products = (data.products || []).filter((p) => p.active !== false);
    const index = buildCatalogIndex(products, subById, brandById);
    const entries = index.map((r) => ({ id: r.product.id, name: r.product.name, hay: r.hay, product: r.product, brandId: r.brandId }));
    const byId = new Map(products.map((p) => [p.id, p]));
    const brandNameById = new Map([...brandById].map(([id, b]) => [id, b.name]));
    const pathOf = (p) => {
      const sb = subById.get(p.subBrandId);
      const brand = sb && brandById.get(sb.brandId);
      const parts = [brand?.name, sb?.name, p.attributes?.l1, p.attributes?.l2].filter(Boolean);
      const dedup = parts.filter((x, i) => parts.indexOf(x) === i);
      return dedup.join(' > ');
    };
    cache = { at: now(), byId, entries, brandNameById, pathOf, products, brandById, subById };
    return cache;
  }
  const ensure = () => load();

  async function search(query, { brand, limit = 8 } = {}) {
    const c = await load();
    let entries = c.entries;
    if (brand) {
      const bn = String(brand).toLowerCase();
      entries = entries.filter((e) => (c.brandNameById.get(e.brandId) || '').toLowerCase() === bn);
    }
    const ranked = rankMatches({ text: String(query || '') }, entries, limit);
    return ranked.map((e) => {
      const p = c.byId.get(e.id);
      return { id: p.id, name: p.name, path: c.pathOf(p), unit: p.unit || null };
    });
  }

  function has(id) { return !!cache?.byId?.has(id); }
  function get(id) { return cache?.byId?.get(id) || null; }

  function keyterms(lines = []) {
    const out = [];
    const push = (w) => {
      const t = String(w || '').trim().slice(0, 64);
      if (t && !out.includes(t) && out.length < 50) out.push(t);
    };
    for (const l of lines) {
      const prod = l.productId ? get(l.productId) : null;
      if (prod) push(prod.name);
      for (const src of [l.freeText, l.text, l.size]) {
        if (!src) continue;
        push(String(src).slice(0, 64));
        for (const w of String(src).split(/[^a-zA-Z0-9]+/).filter(Boolean)) push(w);
        if (out.length >= 25) break;
      }
      if (out.length >= 25) break;
    }
    if (cache) {
      const counts = new Map();
      for (const e of cache.entries) { const n = cache.brandNameById.get(e.brandId); if (n) counts.set(n, (counts.get(n) || 0) + 1); }
      for (const [name] of [...counts.entries()].sort((a, b) => b[1] - a[1])) { push(name); if (out.length >= 40) break; }
    }
    for (const w of COMMON_WORDS) { push(w); if (out.length >= 50) break; }
    return out.slice(0, 50);
  }

  return { search, has, get, keyterms, load, ensure };
}
