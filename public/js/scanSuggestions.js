// Gated suggestions for the Models step (Phase 2).
// Suggestions appear only after a brand pick or a typed search query.
import { rankMatches } from './scanParse.js';
import { pruneSelection, productsFor } from './catalogHierarchy.js';

export function suggestionsFor({ line, root, entries, productById, aliasId }) {
  const sel = pruneSelection(root, line.hierarchy || {});
  const query = (line.searchText || '').trim();
  if (!sel.brand && !query) return { open: false, products: [] };
  const pool = productsFor(root, sel);
  const poolIds = new Set(pool.map((p) => p.id));
  const byId = productById || new Map(pool.map((p) => [p.id, p]));
  const poolEntries = (entries || []).filter((e) => poolIds.has(e.id ?? e.product?.id))
    .map((e) => ({ id: e.id ?? e.product.id, name: e.name ?? e.product?.name, hay: e.hay ?? e.product?.name }));
  const rankLine = query ? { ...line, text: query, size: '' } : line;
  const ranked = rankMatches(rankLine, poolEntries, Math.max(poolEntries.length, 1))
    .map((e) => byId.get(e.id) || pool.find((p) => p.id === e.id)).filter(Boolean);
  let products;
  if (query) products = ranked;
  else products = ranked.length ? ranked : pool;
  if (!query && aliasId && poolIds.has(aliasId)) {
    const alias = byId.get(aliasId) || pool.find((p) => p.id === aliasId);
    if (alias) products = [alias, ...products.filter((p) => p.id !== aliasId)];
  }
  return { open: true, products };
}

export function likelyBrands({ line, entries, root, limit = 6 }) {
  const top = rankMatches(line, entries || [], 30);
  const valid = root ? new Set([...root.children.keys()]) : null;
  const out = [];
  for (const e of top) {
    const brand = e.brandName || e.product?.attributes?.brand || null;
    if (!brand || out.includes(brand)) continue;
    if (valid && !valid.has(brand)) continue;
    out.push(brand);
    if (out.length >= limit) break;
  }
  return out;
}
