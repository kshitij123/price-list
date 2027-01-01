#!/usr/bin/env python3
"""Union-feed sheet item vocabulary into the catalog (nothing replaced).

- price-list-review-2026-12-17.csv: workbook names joined by Catalog SKU
  (exact) are added to that product's tags when they differ from its name.
- Inventory_Master...xlsx 'Distinct Item List': names confidently matching a
  catalog product (token overlap + brand) become tags on it. Names with no
  confident match are NOT added as products (the catalog is sellable-only:
  every product must carry a price, incl. CSV round-trip) — they are listed
  in outputs/sheet-items-not-in-app.csv with brand/category/latest purchase
  rate so they can be priced and added deliberately via Manage.

Idempotent: rerunning skips names/ids already present.
Run from repo root: python3 scripts/feed-sheet-items.py
"""
import csv, hashlib, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / 'data' / 'catalog.json'
REVIEW_CSV = ROOT / 'price-list-review-2026-12-17.csv'
XLSX = ROOT / 'Inventory_Master_Final_Classified_With_Series.xlsx'

def norm(s):
    return re.sub(r'\s+', ' ', re.sub(r'[^a-z0-9]+', ' ', (s or '').lower())).strip()

def toks(s):
    return set(norm(s).split())

def main():
    cat = json.loads(CATALOG.read_text(encoding='utf-8'))
    products = cat['products']
    brands = {b['id']: b for b in cat['brands']}
    brand_by_norm = {norm(b['name']): b for b in cat['brands']}
    subs = {s['id']: s for s in cat['subBrands']}
    subs_by_brand = {}
    for s in cat['subBrands']:
        subs_by_brand.setdefault(s['brandId'], []).append(s)

    def brand_of(p):
        sb = subs.get(p.get('subBrandId'))
        return brands.get(sb['brandId']) if sb else None

    def hay_of(p):
        b = brand_of(p)
        parts = [p.get('name', ''), p.get('sku', ''), p.get('category', ''),
                 p.get('spec') or '', ' '.join(p.get('tags') or []),
                 b['name'] if b else '']
        return norm(' '.join(parts))

    def add_tag(p, tag):
        tags = p.setdefault('tags', [])
        if norm(tag) not in {norm(t) for t in tags} and norm(tag) != norm(p['name']):
            tags.append(tag)
            return 1
        return 0

    aliases = 0
    report_rows = []  # sheet items with no confident catalog match
    # --- CSV workbook names by SKU ---
    by_sku = {p['sku']: p for p in products}
    if REVIEW_CSV.exists():
        for r in csv.DictReader(REVIEW_CSV.open(encoding='utf-8-sig')):
            p = by_sku.get((r.get('Catalog SKU') or '').strip())
            wb = (r.get('Workbook item') or '').strip()
            if p and wb:
                aliases += add_tag(p, wb)
    print(f'CSV aliases added: {aliases}')

    # --- XLSX distinct items ---
    added_products, skipped_unidentified = 0, []
    report = []
    try:
        import openpyxl
    except ImportError:
        print('openpyxl unavailable, skipping XLSX feed', file=sys.stderr)
        openpyxl = None
    if openpyxl and XLSX.exists():
        wb = openpyxl.load_workbook(XLSX, read_only=True, data_only=True)
        ws = wb['Distinct Item List']
        rows = list(ws.iter_rows(min_row=2, values_only=True))
        # index products once (tags change as we feed, rebuild per row is wasteful
        # but 1186x1424 token ops is fine in a one-off script)
        for r in rows:
            name = str(r[1] or '').strip()
            category = str(r[7] or '').strip()
            brand_name = str(r[8] or '').strip()
            if not name:
                continue
            name_norm = norm(name)
            if any(norm(p['name']) == name_norm for p in products):
                continue  # already an app item: keep as-is
            # confident catalog match?
            nt = toks(name)
            best, best_score = None, 0.0
            for p in products:
                pt = toks(hay_of(p))
                if not pt or not nt:
                    continue
                f1 = 2 * len(nt & pt) / (len(nt) + len(pt))
                b = brand_of(p)
                if brand_name != 'Unidentified' and b and norm(b['name']) == norm(brand_name):
                    f1 += 0.15
                if f1 > best_score:
                    best, best_score = p, f1
            if best is not None and best_score >= 0.62:
                aliases += add_tag(best, name)
                continue
            # No confident match: report with brand/category/purchase rate so
            # it can be priced and added deliberately (catalog stays priced-only).
            report_rows.append({
                'Item name': name, 'Brand (per sheet)': brand_name,
                'Category (per sheet)': category,
                'Latest purchase rate (per sheet)': r[5] if len(r) > 5 else '',
                'Best catalog guess': best['name'] if best else '',
                'Match score': round(best_score, 2),
            })
    print(f'XLSX aliases added (incl above): total aliases={aliases}')
    print(f'Sheet items with no confident catalog match: {len(report_rows)} (reported, not added)')
    out = ROOT / 'outputs' / 'sheet-items-not-in-app.csv'
    if report_rows:
        out.parent.mkdir(exist_ok=True)
        with out.open('w', newline='', encoding='utf-8') as f:
            w = csv.DictWriter(f, fieldnames=list(report_rows[0].keys()))
            w.writeheader(); w.writerows(report_rows)
        print(f'report -> {out.relative_to(ROOT)}')
    CATALOG.write_text(json.dumps(cat, ensure_ascii=False, indent=2) + '\n', encoding='utf-8')
    print(f'catalog products now: {len(products)} (was in file before write)')

if __name__ == '__main__':
    main()
