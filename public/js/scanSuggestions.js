// Gated suggestions for the Models step (Phase 2).
// Suggestions appear only after a brand pick or a typed search query.
import { rankMatches } from './scanParse.js';
import { pruneSelection, productsFor } from './catalogHierarchy.js';
import { scoreForLine } from './scanParse/match.js';
import { hindiToLatin } from './scanParse/hindi.js';
import { cleanText } from './scanParse/normalize.js';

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

const tokens = (s) => cleanText(hindiToLatin(String(s || ''))).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
export const MIN_SCORE = 8;
export const MIN_MARGIN = 3;
export function detectBrand(text, brandNames) {
  const textToks = tokens(text);
  let best = null;
  for (const name of brandNames || []) {
    if (!name || name === 'Unbranded') continue;
    const bt = tokens(name);
    if (bt.length === 0 || bt.join('').length < 3) continue;
    let found = false;
    for (let i = 0; i + bt.length <= textToks.length && !found; i++) {
      found = bt.every((tok, j) => textToks[i + j] === tok);
    }
    if (!found) continue;
    if (!best || bt.length > tokens(best).length || (bt.length === tokens(best).length && String(name).length > String(best).length)) best = name;
  }
  return best;
}
export function topSuggestion({ line, root, entries, productById, aliasId, rejectedIds = [] }) {
  const rejected = new Set(rejectedIds || []);
  if (aliasId) {
    const ap = (productById && productById.get(aliasId));
    if (ap && !rejected.has(aliasId)) return { product: ap, reason: 'alias' };
  }
  if (!root) return null;
  const brand = detectBrand(line.text, [...root.children.keys()]);
  if (!brand) return null;
  const brandToks = new Set(tokens(brand));
  const restToks = tokens(line.text).filter((t) => !brandToks.has(t));
  const restText = restToks.join(' ');
  if (!restText) return null;
  const pool = productsFor(root, { brand });
  const poolIds = new Set(pool.map((p) => p.id));
  const poolEntries = (entries || []).filter((e) => poolIds.has(e.id ?? e.product?.id))
    .map((e) => ({ id: e.id ?? e.product.id, name: e.name ?? e.product?.name, hay: e.hay ?? e.product?.name }));
  const restLine = { text: restText, size: line.size || '' };
  const scored = poolEntries.map((entry) => ({ entry, id: entry.id, score: scoreForLine(restLine, entry) }))
    .filter((x) => !rejected.has(x.id)).sort((a, b) => b.score - a.score);
  const top = scored[0];
  if (!top || top.score < MIN_SCORE) return null;
  if (scored[1] && top.score - scored[1].score < MIN_MARGIN) return null;
  const hayToks = new Set(tokens(top.entry.hay || top.entry.name));
  for (const tok of restToks) {
    if (/^\d+$/.test(tok) && !hayToks.has(tok)) return null;
  }
  const product = (productById && productById.get(top.id)) || pool.find((p) => p.id === top.id);
  return product ? { product, reason: 'match' } : null;
}
