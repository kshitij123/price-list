// Shared catalog search index. Browser and voice server both import this so
// "hay" building never diverges.
import { categoryOf } from './categories.js';
import { subgroups } from './catalogGroups.js';
import { norm } from './format.js';

export function buildCatalogIndex(products, subById, brandById) {
  return (products || []).map((p) => {
    const sb = subById.get(p.subBrandId);
    const b = sb && brandById.get(sb.brandId);
    const labels = subgroups(p).map((group) => group?.name || group);
    const hay = norm([...labels, p.name, p.sku, p.category, p.spec, p.unit, ...(p.tags || []), ...Object.values(p.attributes || {}),
      b && b.name, sb && sb.name].filter(Boolean).join(' '));
    return { product: p, category: categoryOf(p, sb), brandId: sb && sb.brandId, hay, compact: hay.replace(/\s+/g, '') };
  });
}
