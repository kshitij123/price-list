// In-memory cascade hierarchy for model picking:
//   Brand -> L0 -> L1 -> L2 -> Series -> Colour/Finish -> products
//
// No database and no external tree library: the catalog is already loaded
// in memory by the app, so the tree is built once from the products'
// hierarchy attributes (set by scripts/rebuild-catalog-from-sheet.py from
// the Excel taxonomy). Older/minimal catalogs without those attributes fall
// back to brand/sub-brand/category fields, so fixture catalogs keep working.
//
// Blank levels never disappear: a missing brand/L0/L1/L2 reads "Unbranded",
// a missing series reads "No Series", a missing colour reads "No Colour" —
// every product stays reachable through the dropdowns.

export const HIERARCHY_LEVELS = [
  { key: 'brand', label: 'Brand', blank: 'Unbranded' },
  { key: 'l0', label: 'Category (L0)', blank: 'Unbranded' },
  { key: 'l1', label: 'Family (L1)', blank: 'Unbranded' },
  { key: 'l2', label: 'Type (L2)', blank: 'Unbranded' },
  { key: 'series', label: 'Series', blank: 'No Series' },
  { key: 'colour', label: 'Colour/Finish', blank: 'No Colour' },
];

const LEVEL_KEYS = HIERARCHY_LEVELS.map(l => l.key);

function labelled(value, blank) {
  const v = String(value ?? '').trim();
  return v && v.toLowerCase() !== 'unidentified' ? v : blank;
}

/** The 6 hierarchy values of one product. `ctx` = { brand, sub } display records. */
export function hierarchyPath(product, ctx = {}) {
  const a = product.attributes || {};
  const byKey = {
    brand: a.brand || ctx.brand?.name,
    l0: a.l0,
    l1: a.l1 || ctx.sub?.name,
    l2: a.l2 || product.category,
    series: a.series,
    colour: a.colour || a['Colour/Finish'],
  };
  const path = {};
  for (const { key, blank } of HIERARCHY_LEVELS) path[key] = labelled(byKey[key], blank);
  return path;
}

/**
 * Build the tree once: root -> Brand -> L0 -> L1 -> L2 -> Series -> Colour,
 * each node carrying `count` (products below it) and the leaf `products`.
 * `contextOf(product)` supplies { brand, sub } for fallback derivation.
 */
export function buildHierarchy(products, contextOf = () => ({})) {
  const root = { key: null, value: null, label: null, level: -1, count: 0, products: [], children: new Map() };
  for (const product of products) {
    const path = hierarchyPath(product, contextOf(product));
    let node = root;
    node.count += 1;
    for (let level = 0; level < LEVEL_KEYS.length; level++) {
      const key = LEVEL_KEYS[level];
      const value = path[key];
      if (!node.children.has(value)) {
        node.children.set(value, {
          key, value, label: value, level,
          count: 0, products: [], children: new Map(),
        });
      }
      node = node.children.get(value);
      node.count += 1;
      node.products.push(product);
    }
  }
  return root;
}

/**
 * A selection only counts up to the first unset level: picking Brand resets
 * everything below it, and a stray deeper value can never survive its parent
 * being cleared. Returns a fresh object with just the contiguous prefix set.
 */
export function normalizeSelection(selection = {}) {
  const out = {};
  for (const key of LEVEL_KEYS) {
    const v = String(selection[key] ?? '').trim();
    if (!v) break;
    out[key] = v;
  }
  return out;
}

export const selectionDepth = (selection = {}) => Object.keys(normalizeSelection(selection)).length;

/** Options for the dropdown at the current depth, given the picks so far. */
export function hierarchyChildren(root, selection = {}) {
  const sel = normalizeSelection(selection);
  let node = root;
  for (const key of LEVEL_KEYS.slice(0, selectionDepth(sel))) {
    node = node?.children.get(sel[key]);
    if (!node) return [];
  }
  return [...node.children.values()].sort((a, b) => b.count - a.count || a.label.localeCompare(b.label));
}

/** All products matching every set level of the selection (prefix logic). */
export function filterByHierarchy(products, selection = {}, contextOf = () => ({})) {
  const sel = normalizeSelection(selection);
  const keys = Object.keys(sel);
  if (!keys.length) return [...products];
  return products.filter(p => {
    const path = hierarchyPath(p, contextOf(p));
    return keys.every(k => path[k] === sel[k]);
  });
}
