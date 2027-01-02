// In-memory cascade hierarchy for model picking: Brand -> L0 -> L1 -> L2.
// Single builder: delegates to catalogTree (brand pages) and converts its
// nodes to the scan shape. A level named like its parent is skipped by
// catalogTree, and missing levels use the brand-page fallback rules.
import { catalogTree } from './catalogGroups.js';

export const HIERARCHY_LEVELS = [
  { key: 'brand', label: 'Brand', blank: 'Unbranded' },
  { key: 'l0', label: 'Category', blank: 'Other' },
  { key: 'l1', label: 'Family', blank: 'Other' },
  { key: 'l2', label: 'Type', blank: 'Other' },
];

const LEVEL_KEYS = HIERARCHY_LEVELS.map((l) => l.key);

function convertNode(node, depth) {
  const levelDef = HIERARCHY_LEVELS[Math.min(depth, HIERARCHY_LEVELS.length - 1)];
  const out = {
    key: levelDef.key,
    value: node.name ?? null,
    label: node.name ?? null,
    level: depth,
    count: node.items ? node.items.length : 0,
    products: node.items ? [...node.items] : [],
    children: new Map(),
  };
  for (const child of node.children || []) {
    const converted = convertNode(child, depth + 1);
    mergeInto(out, converted);
  }
  return out;
}

function mergeInto(parent, node) {
  const existing = parent.children.get(node.value);
  if (!existing) { parent.children.set(node.value, node); return; }
  // Duplicate sibling name: merge products (deduped by id) and children.
  const seen = new Set(existing.products.map((p) => p.id));
  for (const p of node.products) if (!seen.has(p.id)) { existing.products.push(p); seen.add(p.id); }
  existing.count = existing.products.length;
  for (const child of node.children.values()) mergeInto(existing, child);
}

/**
 * Build scan hierarchy from catalogTree.
 * Signature: buildHierarchy(products, subById, brandById)
 */
export function buildHierarchy(products, subById, brandById) {
  const tree = catalogTree(products || [], subById || new Map(), brandById || new Map(), true, false);
  const root = { key: null, value: null, label: null, level: -1, count: 0, products: [], children: new Map() };
  for (const child of tree.children || []) {
    mergeInto(root, convertNode(child, 0));
  }
  root.count = (products || []).length;
  root.products = [...(products || [])];
  // Recompute counts from products (already items.length, but after merges fix parents)
  const fix = (node) => {
    for (const c of node.children.values()) fix(c);
    if (node.level >= 0) node.count = node.products.length;
  };
  fix(root);
  root.count = root.products.length;
  return root;
}

export function normalizeSelection(selection = {}) {
  const out = {};
  for (const key of LEVEL_KEYS) {
    const v = String(selection[key] ?? '').trim();
    if (!v) break;
    out[key] = v;
  }
  return out;
}

export function pruneSelection(root, selection = {}) {
  const sel = normalizeSelection(selection);
  const out = {};
  let node = root;
  for (const key of LEVEL_KEYS) {
    if (!sel[key] || !node?.children?.has(sel[key])) break;
    out[key] = sel[key];
    node = node.children.get(sel[key]);
  }
  return out;
}

const selectionDepth = (selection = {}) => Object.keys(normalizeSelection(selection)).length;

export function hierarchyChildren(root, selection = {}) {
  const sel = normalizeSelection(selection);
  let node = root;
  for (const key of LEVEL_KEYS.slice(0, selectionDepth(sel))) {
    node = node?.children.get(sel[key]);
    if (!node) return [];
  }
  return [...node.children.values()];
}

/** Products at the node for a (pruned) selection; [] if path missing; all if empty sel. */
export function productsFor(root, sel = {}) {
  const normSel = normalizeSelection(sel);
  const keys = Object.keys(normSel);
  if (!keys.length) return [...(root?.products || [])];
  let node = root;
  for (const key of keys) {
    node = node?.children?.get(normSel[key]);
    if (!node) return [];
  }
  return [...node.products];
}
