// Exports every product with the exact navigation path the UI builds (catalogTree).
import { readFileSync, writeFileSync } from 'node:fs';
import { catalogTree } from '../public/js/catalogGroups.js';

const catalog = JSON.parse(readFileSync(new URL('../data/catalog.json', import.meta.url)));
const byId = rows => new Map(rows.map(row => [row.id, row]));
const lines = byId(catalog.subBrands);
const brands = byId(catalog.brands);
const root = catalogTree(catalog.products, lines, brands, true, false);
const paths = new Map();
(function walk(node, path) {
  if (!node.children.length) { for (const p of node.items) paths.set(p.id, path); return; }
  for (const c of node.children) walk(c, [...path, c.name]);
})(root, []);
const depth = Math.max(...[...paths.values()].map(p => p.length));
const attrKeys = [...new Set(catalog.products.flatMap(p => Object.keys(p.attributes || {})))];
const cols = ['Brand', 'Sub-brand / Product line', ...Array.from({ length: depth - 2 }, (_, i) => `Level ${i + 3}`)];
const head = ['Item Name', 'SKU', ...cols, 'Full UI Path', 'Data: category field', 'Spec', 'Unit', 'MRP', 'Customer price', 'Active', 'Note', 'Tags', ...attrKeys.map(k => 'Attr: ' + k)];
const esc = v => { v = v == null ? '' : String(v); return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
const rows = catalog.products.map(p => {
  const path = paths.get(p.id) || [];
  const price = [...(p.prices || [])].sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom)).pop()?.amount;
  return [p.name, p.sku, ...cols.map((_, i) => path[i] ?? ''), path.join(' > '), p.category, p.spec, p.unit, p.mrp, price, p.active, p.note, (p.tags || []).join('; '), ...attrKeys.map(k => p.attributes?.[k])];
});
writeFileSync('outputs/catalog-export/catalog-items-with-categories.csv', '\ufeff' + [head, ...rows].map(r => r.map(esc).join(',')).join('\n'));
console.log(rows.length, 'rows, depth', depth);
