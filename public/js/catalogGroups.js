// Catalog grouping: builds the brand -> line -> category tree behind the home/brand screens.
// Level 3 and Level 4 of the sheet (attributes.l1 / attributes.l2). Rows without them
// (older sheets, hand-added products) fall back to their category.
export function subgroups(p) {
  const a = p.attributes || {};
  const levels = [a.l1, a.l2].map(v => String(v ?? '').trim()).filter(Boolean);
  if (levels.length) return levels;
  const category = p.category?.trim();
  return category ? [category] : [];
}

export function catalogTree(products, lines, brands, includeBrand, ranked) {
  const root = { children: new Map(), items: products };
  const order = new Map([...brands.keys(), ...lines.keys()].map((key, i) => [key, i]));
  for (const product of products) {
    const line = lines.get(product.subBrandId);
    const path = includeBrand ? [brands.get(line.brandId), line] : [line];
    path.push(...subgroups(product, line));
    let parent = root;
    for (const part of path) {
      if (!part) continue;
      const entry = typeof part === 'string' ? { id: part, name: part } : part;
      if (entry.name === parent.name) continue;
      if (!parent.children.has(entry.id)) {
        parent.children.set(entry.id, { ...entry, items: [], children: new Map() });
      }
      parent = parent.children.get(entry.id);
      parent.items.push(product);
    }
  }
  function finish(node) {
    const children = [...node.children.values()];
    const direct = node.items.length - children.reduce((n, child) => n + child.items.length, 0);
    if (direct > 0 && children.length) {
      const grouped = new Set(children.flatMap(child => child.items));
      children.push({ id: '_other', name: 'Other', items: node.items.filter(p => !grouped.has(p)), children: new Map() });
    }
    const rank = child => child.order ?? order.get(child.id) ?? Infinity;
    if (!ranked) children.sort((a, b) => rank(a) - rank(b));
    node.children = children.map(finish);
    return node;
  }
  return finish(root);
}
