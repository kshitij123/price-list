#!/usr/bin/env python3
"""
Rebuild data/catalog.json ENTIRELY from
Inventory_Master_Final_Classified_With_Product_Taxonomy.xlsx.
The sheet is the single source of truth (shopkeeper decision, 2027-01-01):
the previous catalog is replaced, not merged.

Sources: 'Product Taxonomy' (item, category layers, brand, series, variant),
'Recommended Pricing Engine' (tier prices: Normal Customer/Maximum -> customer,
Dealer/P75 -> retailer, Distributor/Median -> distributor, Premium/P25 ->
premium, as fixedRates), 'Sales with Latest Cost' (most-common unit per item).

Format: Brand -> Sub-brand (L1 family) -> Product "Brand Variant";
category = L2 type, spec = series/variant not already in name, tags carry the
original BUSY wording. Items with no selling price cannot be sellable
products, so they go to outputs/unpriced-sheet-items.csv instead.
Invariants (scripts/smoke-test.js): unique ids, existing sub-brands,
customer price > 0, clean CSV export->import round trip (SKUs generated
exactly as sheetService.js derives them).
"""
import csv
import json
import re
import unicodedata
from collections import Counter, defaultdict
from datetime import datetime
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parent.parent
SHEET = ROOT / 'Inventory_Master_Final_Classified_With_Product_Taxonomy.xlsx'
CATALOG = ROOT / 'data' / 'catalog.json'
UNPRICED_OUT = ROOT / 'outputs' / 'unpriced-sheet-items.csv'
TODAY = '2027-01-01'


def slug(s):
    """Mirror sheetService.js slug()."""
    s = str(s or '').lower()
    s = unicodedata.normalize('NFKD', s)
    s = ''.join(c for c in s if not (0x0300 <= ord(c) <= 0x036F))
    s = re.sub(r'[^a-z0-9_]+', '-', s)
    return s.strip('-')


def clean(s):
    return re.sub(r'\s+', ' ', str(s)).strip() if s is not None else ''


def norm(s):
    return re.sub(r'[^a-z0-9]+', ' ', str(s or '').lower()).strip()


def num(v):
    return v if isinstance(v, (int, float)) and v > 0 else None


COLOUR_WORDS = {'RED', 'GREEN', 'BLUE', 'BLACK', 'YELLOW', 'WHITE', 'BROWN', 'ORANGE', 'GREY', 'GRAY'}


def colour_of(name):
    """Colour/finish words literally in the BUSY name (same rule as the
    inventory-with-attributes sheet), '; '-joined, '' when absent."""
    seen, out = [], set()
    for w in re.findall(r'[A-Za-z]+', name or ''):
        u = w.upper()
        if u in COLOUR_WORDS and u not in out:
            out.add(u)
            seen.append('Grey' if u == 'GRAY' else u.title())
    return '; '.join(seen)


def level_label(v, blank='Unbranded'):
    """Cascade label: blank/'Unidentified' hierarchy values get a choosable
    label (Unbranded; No Series for Series) instead of an empty cell."""
    v = clean(v)
    return blank if (not v or v.lower() == 'unidentified') else v


def brand_key(raw):
    raw = raw or 'Unidentified'
    return 'unbranded' if norm(raw) in ('', 'unidentified') else re.sub(r'[^a-z0-9]', '', norm(raw))



def image_for(name, tags, category, sub_name):
    """Representative line photo kept from the pre-rebuild catalog.

    The sheet has no photo column; the old catalog carried 11 generic
    line photos (public/images/nishad-*.jpg etc.). Assign by distinctive
    keywords only — a wrong photo is worse than none.
    """
    raw = f"{name} {' '.join(tags or [])} {category or ''} {sub_name or ''}".lower()
    toks = set(norm(raw).split())
    compact = re.sub(r'[^a-z0-9]', '', raw)
    if 'frlsh' in toks:
        return '/images/indrason-frlsh-pack.jpg'
    if 'fan' in toks and 'box' in toks:
        return '/images/nishad-fan-box.jpg'
    if 'busbar' in compact or 'bushbar' in compact or {'bus', 'bar'} <= toks:
        return '/images/nishad-busbar.jpg'
    if 'reversible' in compact or 'riversiver' in compact:
        return '/images/nishad-reversible-switch.jpg'
    if 'changeover' in compact or {'change', 'over'} <= toks:
        return '/images/nishad-changeover-switch.jpg'
    if 'main' in toks and 'switch' in toks:
        return '/images/nishad-main-switch.jpg'
    if (('distribution' in toks or ('door' in toks and toks & {'double', 'doble'})
         or toks & {'tpn', 'spn'} or ('mcb' in toks and 'box' in toks))
        and toks & {'box', 'board', 'door', 'draw', 'db'}):
        return '/images/nishad-distribution-board.jpg'
    if toks & {'ccrg', 'ccrh', 'concealed'} or {'wall', 'box'} <= toks:
        return '/images/nishad-concealed-box.jpg'
    if '2core' in compact or {'2', 'core'} <= toks:
        return '/images/nishad-2core-cable.jpg'
    if 'zherls' in compact or 'ultraguard' in compact or 'ebeam' in compact:
        return '/images/nishad-ultraguard-wire.jpg'
    if 'heatshield' in compact or 'ebem' in toks or {'heat', 'shield'} <= toks:
        return '/images/nishad-heat-shield-wire.jpg'
    return None

def main():
    wb = openpyxl.load_workbook(SHEET, read_only=True, data_only=True)
    taxonomy = {}
    for r in list(wb['Product Taxonomy'].iter_rows(values_only=True))[1:]:
        if r[0]:
            taxonomy[clean(r[0])] = {
                'item': clean(r[0]), 'l0': clean(r[1]), 'l1': clean(r[2]), 'l2': clean(r[3]),
                'standard': clean(r[4]), 'brand': clean(r[5]), 'series': clean(r[6]),
                'variant': clean(r[7]),
            }
    pricing = {}
    for r in list(wb['Recommended Pricing Engine'].iter_rows(values_only=True))[1:]:
        if r[0]:
            pricing[clean(r[0])] = {
                'customer': num(r[24]), 'retailer': num(r[23]),
                'distributor': num(r[22]), 'premium': num(r[21]),
                'purchase_rate': r[9] if isinstance(r[9], (int, float)) else None,
                'purchase_date': r[7] if isinstance(r[7], datetime) else None,
            }
    unit_votes = defaultdict(Counter)
    for r in wb['Sales with Latest Cost'].iter_rows(values_only=True):
        if r[3] and r[5]:
            unit_votes[clean(r[3])][clean(r[5])] += 1
    units = {k: v.most_common(1)[0][0] for k, v in unit_votes.items() if v}

    old = json.loads(CATALOG.read_text())
    old_logo = {norm(b['name']): b['logoUrl'] for b in old.get('brands', []) if b.get('logoUrl')}

    brand_groups = {}
    for t in taxonomy.values():
        g = brand_groups.setdefault(brand_key(t['brand']), {'votes': Counter()})
        g['votes'][t['brand'] or 'Unidentified'] += 1
    brands = []
    for key, g in brand_groups.items():
        if key == 'unbranded':
            brands.append({'id': 'unbranded', 'name': 'Unbranded', '_count': g['votes'].total()})
        else:
            display = g['votes'].most_common(1)[0][0]
            brands.append({'id': slug(display), 'name': display, '_count': g['votes'].total()})
    brands.sort(key=lambda b: (b['id'] == 'unbranded', -b['_count'], b['name']))
    brand_by_key = {}
    for key in brand_groups:
        brand_by_key[key] = next(b for b in brands
                                 if (b['id'] == 'unbranded') == (key == 'unbranded')
                                 and (key == 'unbranded' or re.sub(r'[^a-z0-9]', '', norm(b['name'])) == key))
    for i, b in enumerate(brands):
        b['logoUrl'] = old_logo.get(norm(b['name']))
        b['sortOrder'] = i
        b['active'] = True
        del b['_count']

    sub_keys = {}
    for t in taxonomy.values():
        b = brand_by_key[brand_key(t['brand'])]
        sub_name = t['l1'] or t['l0'] or 'General'
        sub_keys[(b['id'], sub_name)] = sub_keys.get((b['id'], sub_name), 0) + 1
    subbrands, per_brand_counter = [], Counter()
    for (brand_id, sub_name), _count in sorted(sub_keys.items(), key=lambda kv: (-kv[1], kv[0][1])):
        subbrands.append({
            'id': f"{brand_id}--{slug(sub_name)}", 'brandId': brand_id, 'name': sub_name,
            'sortOrder': per_brand_counter[brand_id], 'active': True, 'tierDiscounts': {},
        })
        per_brand_counter[brand_id] += 1
    sub_by_brand_name = {(s['brandId'], s['name']): s for s in subbrands}
    brand_order = {b['id']: b['sortOrder'] for b in brands}
    sub_order = {s['id']: s['sortOrder'] for s in subbrands}
    subbrands.sort(key=lambda s: (brand_order[s['brandId']], s['sortOrder']))
    sub_brand_of = {s['id']: s['brandId'] for s in subbrands}

    products, unpriced, used_sku = [], [], set()
    for item, t in sorted(taxonomy.items()):
        p = pricing.get(item, {})
        if not p.get('customer'):
            unpriced.append({
                'Item': item, 'Brand (sheet)': t['brand'] or 'Unidentified',
                'Category': t['l0'], 'Latest Purchase Rate': p.get('purchase_rate') or '',
                'Reason': 'No selling price in sheet - price it, then it can be added',
            })
            continue
        b = brand_by_key[brand_key(t['brand'])]
        sub_name = t['l1'] or t['l0'] or 'General'
        sub = sub_by_brand_name[(b['id'], sub_name)]
        if b['id'] == 'unbranded' or norm(item).startswith(norm(b['name'])):
            name = item
        elif t['variant'] and not norm(t['variant']).startswith(norm(b['name'])):
            name = f"{b['name']} {t['variant']}"
        else:
            name = f"{b['name']} {item}"
        name = clean(name).replace(';', ' ')
        spec = ''
        for cand in (t['series'], t['variant']):
            if cand and norm(cand) != norm(item) and norm(cand) not in norm(name):
                spec = clean(cand)
                break
        tags = []
        for cand in (item, t['standard'], t['series']):
            c = clean(cand).replace(';', ' ')[:120]
            if c and c.lower() not in (x.lower() for x in tags) and norm(c) != norm(name):
                tags.append(c)
        sku_base = f"{b['id']}--{slug(sub_name)}-{slug(name) or 'item'}".upper()[:64].rstrip('-')
        sku, n = sku_base, 2
        while sku in used_sku:
            sku = f"{sku_base}-{n}"
            n += 1
        used_sku.add(sku)
        eff = p['purchase_date'].date().isoformat() if p['purchase_date'] else TODAY
        if eff > TODAY:
            eff = TODAY
        fixed = {tier: round(p[tier], 2) for tier in ('retailer', 'distributor', 'premium') if p.get(tier)}
        price_row = {'tier': 'customer', 'amount': round(p['customer'], 2), 'effectiveFrom': eff}
        if fixed:
            price_row['fixedRates'] = fixed
        products.append({
            'id': slug(sku), 'sku': sku, 'subBrandId': sub['id'],
            'category': clean(t['l2'] or t['l0']) or None,
            'name': name, 'spec': spec or None,
            'unit': units.get(item) or None,
            'mrp': None, 'imageUrl': image_for(name, tags, clean(t['l2'] or t['l0']), sub_name), 'note': None,
            'tags': tags,
            # Full cascade hierarchy for the in-memory Brand->L0->L1->L2->
            # Series->Colour dropdowns (public/js/catalogHierarchy.js).
            # Blanks keep a choosable label: Unbranded / No Series / No Colour.
            'attributes': {
                'brand': level_label(t['brand']),
                'l0': level_label(t['l0']),
                'l1': level_label(t['l1'] or sub_name),
                'l2': level_label(t['l2'] or t['l0']),
                'series': level_label(t['series'], 'No Series'),
                'colour': colour_of(item) or 'No Colour',
                'variant': clean(t['variant']),
            },
            'active': True,
            'prices': [price_row],
        })
    products.sort(key=lambda p: (brand_order[sub_brand_of[p['subBrandId']]],
                                 sub_order[p['subBrandId']], p['name'].lower()))
    catalog = {
        'schemaVersion': 3,
        'dataRevision': (old.get('dataRevision') or 0) + 1,
        'currency': 'INR',
        'updatedAt': TODAY,
        'tierDiscounts': {'retailer': 5, 'distributor': 10, 'premium': 12},
        'brands': brands, 'subBrands': subbrands, 'products': products,
    }
    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n')
    UNPRICED_OUT.parent.mkdir(exist_ok=True)
    with UNPRICED_OUT.open('w', newline='', encoding='utf-8') as fh:
        w = csv.DictWriter(fh, fieldnames=list(unpriced[0].keys()) if unpriced else
                           ['Item', 'Brand (sheet)', 'Category', 'Latest Purchase Rate', 'Reason'])
        w.writeheader()
        w.writerows(unpriced)
    print(f"brands={len(brands)} subBrands={len(subbrands)} products={len(products)} unpriced(excluded)={len(unpriced)}")
    print(f"wrote {CATALOG}")
    print(f"wrote {UNPRICED_OUT}")


if __name__ == '__main__':
    main()
