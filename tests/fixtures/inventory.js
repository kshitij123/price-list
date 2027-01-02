// Builds inventory-sheet CSVs (exact 22-column header of final-inventory-with-categories.csv)
// for build-catalog CLI tests. Rows are objects keyed by header name.
export const INVENTORY_HEADER = [
  'Item Name', 'SKU', 'Brand', 'Sub-brand / Product line', 'Level 3', 'Level 4', 'Full UI Path',
  'Data: category field', 'Spec', 'Unit', 'MRP', 'Customer price', 'Active', 'Note', 'Tags',
  'Attr: Code', 'Attr: Rate (GST paid, ₹)', 'Attr: Item', 'Attr: Basic Price (ex-GST)',
  'Attr: Pkt per Master Bag', 'Attr: Coupon points', 'Attr: Pack Qty',
];

const esc = v => {
  const s = v == null ? '' : String(v);
  return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
};

export function inventoryCsv(rows, { header = INVENTORY_HEADER } = {}) {
  const lines = [header.map(esc).join(',')];
  for (const row of rows) {
    lines.push(header.map(h => esc(row[h] ?? row[h.replace('Sub-brand / Product line', 'Sub-brand / Product line')] ?? '')).join(','));
  }
  return lines.join('\n') + '\n';
}

export const inventoryRow = (over = {}) => ({
  'Item Name': 'Widget',
  'SKU': 'W-1',
  'Brand': 'Nishad',
  'Sub-brand / Product line': 'Wire & Cable',
  'Level 3': 'Building Wire',
  'Level 4': 'House Wire',
  'Full UI Path': 'Nishad > Wire & Cable > Building Wire > House Wire',
  'Data: category field': 'Wire & Cable',
  'Spec': '',
  'Unit': 'Pcs',
  'MRP': '',
  'Customer price': '100',
  'Active': 'true',
  'Note': '',
  'Tags': 'House Wire',
  ...over,
});
