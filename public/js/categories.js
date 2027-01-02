// Map supplier-specific lines and the newer cross-brand categories to the same shelves.
export const categories = new Map([
  ['lighting', 'LED lighting'],
  ['decorative', 'Decorative & festive lights'],
  ['switches', 'Switches, sockets & plates'],
  ['switchgear', 'Switchgear & DBs'],
  ['wires', 'Wires & cables'],
  ['fixings', 'Pipes, boxes & fixings'],
  ['appliances', 'Fans & appliances'],
  ['tape', 'Tape'],
  ['other', 'Other items'],
]);

export function categoryOf(product, line) {
  const a = product.attributes || {};
  const l0 = a.l0 || line?.name || '';
  const l1 = a.l1 || '';
  const l2 = a.l2 || '';
  if (/tape/i.test(l2)) return 'tape';
  if (/decorative/i.test(l1) || /decorative/i.test(l0)) return 'decorative';
  if (/lighting/i.test(l0)) return 'lighting';
  if (/clips/i.test(l0)) return 'fixings';
  if (/wire|cable/i.test(l0)) return 'wires';
  if (/switches|sockets|modular/i.test(l0)) return 'switches';
  if (/distribution|protection|boards|panels|switchgear|mcb|busbar|changeover|main & reversible/i.test(l0)) return 'switchgear';
  if (/fan|ventilation|heating|appliances|iron|rod/i.test(l0)) return 'appliances';
  if (/pipe|conduit|accessor|hardware|boxes|clips|fixings/i.test(l0)) return 'fixings';
  return 'other';
}
