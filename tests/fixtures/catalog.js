// Synthetic mini-catalog for tests. Dates are relative to run date with wide
// margins (-60/-30/+30 days) so "current/previous/upcoming" resolution is
// deterministic without a clock seam and never flakes at midnight/TZ edges.
export const relDate = (days) => {
  const d = new Date(Date.now() + days * 86400000);
  return d.toISOString().slice(0, 10);
};
export const D = { old: relDate(-60), mid: relDate(-30), future: relDate(30) };

const P = (id, sku, subBrandId, name, amount, date, extra = {}) => ({
  id, sku, subBrandId, category: 'Switchgear', name, spec: null, unit: 'Pcs',
  mrp: null, imageUrl: null, note: null, tags: [], attributes: {}, active: true,
  prices: amount == null ? [] : [{ tier: 'customer', amount, effectiveFrom: date, ...(extra.fixedRates ? { fixedRates: extra.fixedRates } : {}) }],
  ...extra.over,
});

export function buildCatalog({ manyBrands = 0, empty = false } = {}) {
  const brands = [
    { id: 'alpha', name: 'Alpha', logoUrl: null, sortOrder: 0, active: true },
    { id: 'beta', name: 'Beta', logoUrl: null, sortOrder: 1, active: true },
    { id: 'gamma', name: 'Gamma', logoUrl: null, sortOrder: 2, active: false },
  ];
  const subBrands = [
    { id: 'alpha--switches', brandId: 'alpha', name: 'Switches', sortOrder: 0, active: true, tierDiscounts: { retailer: 12.5, distributor: null } },
    { id: 'alpha--heat-shield-wire', brandId: 'alpha', name: 'Heat Shield Wire', sortOrder: 1, active: true, tierDiscounts: {} },
    { id: 'alpha--hidden-line', brandId: 'alpha', name: 'Hidden Line', sortOrder: 2, active: false, tierDiscounts: {} },
    { id: 'beta--aluminium-2-core-cable', brandId: 'beta', name: 'Aluminium 2 Core Cable', sortOrder: 0, active: true, tierDiscounts: {} },
    { id: 'beta--cable-nail-clips', brandId: 'beta', name: 'Cable Nail Clips', sortOrder: 1, active: true, tierDiscounts: {} },
    { id: 'beta--modular-plates', brandId: 'beta', name: 'Modular Plates', sortOrder: 2, active: true, tierDiscounts: {} },
    { id: 'gamma--things', brandId: 'gamma', name: 'Things', sortOrder: 0, active: true, tierDiscounts: {} },
  ];
  for (let i = 0; i < manyBrands; i++) {
    brands.push({ id: `brand-${i + 3}`, name: `Brand ${i + 3}`, logoUrl: null, sortOrder: 3 + i, active: true });
    subBrands.push({ id: `brand-${i + 3}--line`, brandId: `brand-${i + 3}`, name: 'Line', sortOrder: 0, active: true, tierDiscounts: {} });
  }

  const fixed = { retailer: 847, distributor: 770, premium: 770 };
  const products = empty ? [] : [
    P('alp-sw-600', 'ALP-SW-600', 'alpha--switches', 'Alpha Basic Switch', 600, D.old, { over: { mrp: 750, attributes: { Code: 'C600' }, tags: ['switch'], dlp: 400 } }),
    P('alp-sw-1000', 'ALP-SW-1000', 'alpha--switches', 'Alpha Premium Switch', 1000, D.old),
    // Latest row carries fixedRates -> fixed rates win.
    P('alp-sw-924', 'ALP-SW-924', 'alpha--switches', 'Alpha Fixed Switch', 924, D.mid, { fixedRates: fixed }),
    // Earlier row had fixedRates, latest row superseded it -> discount math + previousPrice fixed.
    { ...P('alp-sw-1000b', 'ALP-SW-1000B', 'alpha--switches', 'Alpha Superseded Switch', null, null), prices: [
      { tier: 'customer', amount: 924, effectiveFrom: D.old, fixedRates: fixed },
      { tier: 'customer', amount: 1000, effectiveFrom: D.mid },
    ] },
    // Future price: not current, flagged upcoming.
    { ...P('alp-sw-500', 'ALP-SW-500', 'alpha--switches', 'Alpha Future Switch', 500, D.old), prices: [
      { tier: 'customer', amount: 500, effectiveFrom: D.old },
      { tier: 'customer', amount: 550, effectiveFrom: D.future },
    ] },
    // No current price (only future).
    P('alp-sw-none', 'ALP-SW-NONE', 'alpha--switches', 'Alpha Unpriced Switch', 500, D.future),
    P('alp-sw-hidden', 'ALP-SW-HIDDEN', 'alpha--switches', 'Alpha Hidden Switch', 300, D.old, { over: { active: false } }),
    P('alp-hl-1', 'ALP-HL-1', 'alpha--hidden-line', 'Hidden Line Gadget', 300, D.old),
    P('gam-1', 'GAM-1', 'gamma--things', 'Gamma Thing', 300, D.old),
    P('bet-mcb-32', 'BET-MCB-32', 'beta--modular-plates', 'Sûre MCB 32A', 2000, D.mid, { over: { tags: ['UPDATED', 'mcb'], category: 'Switchgear' } }),
    P('bet-led-xss', 'BET-LED-XSS', 'beta--modular-plates', '<script>alert(1)</script> LED Lamp', 150, D.mid, { over: { tags: ['led lamp'] } }),
    P('bet-led-hin', 'BET-LED-HIN', 'beta--modular-plates', 'LED बल्ब', 120, D.mid, { over: { tags: ['led lamp'] } }),
    // >=40% jump for the Updates "check these" card.
    { ...P('bet-panel-1', 'BET-PANEL-1', 'beta--modular-plates', 'Beta Panel Lamp', 100, D.old), prices: [
      { tier: 'customer', amount: 100, effectiveFrom: D.old },
      { tier: 'customer', amount: 150, effectiveFrom: D.mid },
    ] },
    P('alp-sw-6a', 'ALP-SW-6A', 'alpha--switches', 'Nishad 6 amp switch', 180, D.old, { over: { tags: ['switch'] } }),
    P('alp-sw-16a', 'ALP-SW-16A', 'alpha--switches', 'Nishad 16 Amp DP Changeover Switch', 450, D.old, { over: { tags: ['switch'] } }),
    P('bet-sheet-12', 'BET-SHEET-12', 'beta--modular-plates', '12 modular sheet', 250, D.old, { over: { tags: ['sheet'] } }),
    P('bet-sheet-8', 'BET-SHEET-8', 'beta--modular-plates', '8 modular sheet', 200, D.old, { over: { tags: ['sheet'] } }),
    // Wires/cables: size from attribute (overrides name), from name, packs 90m / 100yd / none.
    P('alp-wire-15', 'ALP-WIRE-15', 'alpha--heat-shield-wire', 'Alpha Heat Shield Wire 9.9 mm²', 2700, D.mid, { over: { unit: '90 m coil', attributes: { 'Size (sq mm)': '1.5' } } }),
    P('bet-cab-15', 'BET-CAB-15', 'beta--aluminium-2-core-cable', 'Beta Aluminium 2 Core Cable 1.5 mm²', 2600, D.mid, { over: { unit: '100 yd coil' } }),
    P('alp-wire-25', 'ALP-WIRE-25', 'alpha--heat-shield-wire', 'Alpha Heat Shield Wire 2.5 mm²', 4000, D.mid, { over: { unit: 'Bundle' } }),
    P('bet-clip-40', 'BET-CLIP-40', 'beta--cable-nail-clips', 'Cable Nail Clips 40 mm', 100, D.mid),
  ];
  const subByIdF = new Map(subBrands.map(s => [s.id, s]));
  const brandByIdF = new Map(brands.map(b => [b.id, b]));
  const setHier = (id, l1, l2) => {
    const prod = products.find(x => x.id === id); if (!prod) return;
    const sub = subByIdF.get(prod.subBrandId); const brand = sub && brandByIdF.get(sub.brandId);
    prod.attributes = { ...prod.attributes, brand: brand?.name, l0: sub?.name, l1, l2 };
  };
  setHier('alp-sw-600', 'Rocker Range', 'One Way');
  setHier('alp-sw-1000', 'Rocker Range', 'One Way');
  setHier('alp-sw-924', 'Rocker Range', 'Two Way');
  setHier('alp-sw-6a', 'Isolator Range', 'DP Type');
  setHier('alp-sw-16a', 'Isolator Range', 'DP Type');
  if (manyBrands) for (let i = 0; i < manyBrands; i++) {
    products.push(P(`br-${i + 3}`, `BR-${i + 3}`, `brand-${i + 3}--line`, `Brand ${i + 3} Widget`, 100 + i, D.old));
  }
  return {
    schemaVersion: 3, dataRevision: 1, currency: 'INR', updatedAt: relDate(0),
    tierDiscounts: { retailer: 5, distributor: 10, premium: 12 },
    brands, subBrands, products,
  };
}

export const IDS = {
  def: 'alp-sw-600', override: 'alp-sw-1000', fixed: 'alp-sw-924', superseded: 'alp-sw-1000b',
  future: 'alp-sw-500', noprice: 'alp-sw-none', inactive: 'alp-sw-hidden', hiddenLine: 'alp-hl-1',
  hiddenBrand: 'gam-1', accent: 'bet-mcb-32', xss: 'bet-led-xss', hindi: 'bet-led-hin',
  bigjump: 'bet-panel-1', sw6: 'alp-sw-6a', sw16: 'alp-sw-16a', sheet12: 'bet-sheet-12', sheet8: 'bet-sheet-8',
  wire90: 'alp-wire-15', cable100yd: 'bet-cab-15', wireBundle: 'alp-wire-25', clips: 'bet-clip-40',
};
