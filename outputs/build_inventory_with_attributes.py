"""Build complete inventory with attributes from the two Excel tabs.

Source of truth: Inventory_Master_Final_Classified_With_Product_Taxonomy.xlsx
  - Product Taxonomy            -> L0, L1, L2, Brand, Series, Variant/Spec, confidence
  - Recommended Pricing Engine  -> latest purchase + recommended price bands

Rules (user-confirmed):
  - Excel everywhere; handwritten notes / price-list photos are illustration only.
  - Hierarchy attribute not found -> dropdown label instead of blank, so every
    item stays reachable in the cascade: Brand/L0/L1/L2 blank -> "Unbranded",
    Series blank -> "No Series". Other parsed attributes (colour/size/…)
    stay blank when absent from the name.
  - Colour (Red/Black/Green/Blue/Yellow/White/Brown/Orange/Grey), size, amp,
    watt, core/pole/way, length/pack, material are parsed from the BUSY
    item name only, when the token is literally present.
"""
import re
import openpyxl
from openpyxl.styles import Font, PatternFill, Alignment
from openpyxl.utils import get_column_letter
from collections import Counter

SRC = "Inventory_Master_Final_Classified_With_Product_Taxonomy.xlsx"
OUT = "outputs/Inventory_With_Attributes.xlsx"

COLOUR_WORDS = ["RED", "GREEN", "BLUE", "BLACK", "YELLOW", "WHITE",
                "BROWN", "ORANGE", "GREY", "GRAY"]


def up(s):
    return re.sub(r"\s+", " ", str(s or "")).strip()


def level_label(v, blank_label="Unbranded"):
    """Cascade label for a hierarchy level: blank/Unidentified -> blank_label."""
    v = up(v)
    return blank_label if (not v or v.lower() == "unidentified") else v


def find_colours(name):
    """Colour/finish words literally present in the name, in name order, de-duped."""
    seen, out = set(), []
    for m in re.finditer(r"[A-Za-z]+", name):
        w = m.group(0).upper()
        if w in COLOUR_WORDS and w not in seen:
            seen.add(w)
            out.append("Grey" if w == "GRAY" else w.title())
    return "; ".join(out)


def find_first(name, pattern):
    m = re.search(pattern, name, flags=re.I)
    if not m:
        return ""
    parts = [g.strip() for g in m.groups() if g]
    return re.sub(r"\s+", " ", " ".join(parts)).strip()


def extract_attributes(name):
    u = name.upper()
    size = find_first(u, r"(\d+(?:\.\d+)?)\s*(SQ\.?\s*MM|SQMM|MM\b)")
    amp = find_first(u, r"(\d+)\s*(AMPS?|AM\b|AMPERE)")
    if not amp:  # bare-amp form, e.g. "63a Tp", "16A Switch"
        amp = find_first(u, r"(\d+)\s*(A\b)")
    watt = find_first(u, r"(\d+(?:\.\d+)?)\s*(WATTS?|W\b)(?![A-Z])")
    core = find_first(u, r"(\d+\s*(?:CORE|POLE|WAY))")
    if not core:
        m = re.search(r"\b(ONE|TWO|THREE|FOUR)[-\s]?(WAY|POLE)\b", u)
        core = m.group(0).title() if m else ""
    length = find_first(u, r"(\d+(?:\.\d+)?)\s*(MTR|MTRS|METERS?|METRES?|YARDS?|YDS?)\b")
    pack = find_first(u, r"(\d+)\s*(PCS|PEC|PIECES?|PACK|PKT)\b")
    material = ""
    for word, label in [("COOPER", "Copper"), ("COPPER", "Copper"),
                        ("ALLUMINUM", "Aluminium"), ("ALUMINUM", "Aluminium"),
                        ("ALUMINIUM", "Aluminium")]:
        if word in u:
            material = label
            break
    return {
        "Colour/Finish": find_colours(name),
        "Size (mm/sqmm)": size,
        "Rating (Amp)": amp,
        "Power (Watt)": watt,
        "Core/Pole/Way": core,
        "Length": length,
        "Pack Qty": pack,
        "Material": material,
    }


def main():
    wb = openpyxl.load_workbook(SRC, read_only=True, data_only=True)

    tax = {}
    rows = list(wb["Product Taxonomy"].iter_rows(values_only=True))
    hdr = [str(h) for h in rows[0]]
    idx = {h: i for i, h in enumerate(hdr)}
    for r in rows[1:]:
        item = up(r[idx["Item (BUSY Description)"]])
        if item:
            tax[item] = r

    pricing = {}
    rows = list(wb["Recommended Pricing Engine"].iter_rows(values_only=True))
    hdr = [str(h) for h in rows[0]]
    pidx = {h: i for i, h in enumerate(hdr)}
    for r in rows[1:]:
        item = up(r[pidx["Item"]])
        if item:
            pricing[item] = r

    items = sorted(set(tax) | set(pricing))
    assert len(items) == 1424, len(items)

    headers = ["Item (BUSY Description)", "Brand", "L0 – Existing Category",
               "L1 – Product Family", "L2 – Product Type", "Series",
               "Colour/Finish", "Size (mm/sqmm)", "Rating (Amp)", "Power (Watt)",
               "Core/Pole/Way", "Length", "Pack Qty", "Material",
               "Variant / Specification (Excel)", "Recommended Standard Product Name",
               "Taxonomy Confidence", "Pricing Confidence", "Customer Count",
               "Latest Purchase Date", "Latest Purchase Supplier", "Latest Purchase Rate (₹)",
               "Lowest Selling Price (₹)", "Median Selling Price (₹)", "Maximum Selling Price (₹)",
               "Recommended Premium Price (₹)", "Recommended Distributor Price (₹)",
               "Recommended Dealer Price (₹)", "Recommended Normal Customer Price (₹)",
               "Pricing Review", "Review Note"]

    out_rows = []
    for item in items:
        t = tax.get(item)
        p = pricing.get(item)
        def tv(col):
            return up(t[idx[col]]) if t else ""
        def pv(col):
            v = p[pidx[col]] if p else ""
            return v if v is not None else ""
        attrs = extract_attributes(item)
        brand = level_label(tv("Brand") or pv("Brand"))
        row = [item, brand, level_label(tv("L0 – Existing Category")),
               level_label(tv("L1 – Product Family")), level_label(tv("L2 – Product Type")),
               level_label(tv("Series") or pv("Series"), "No Series")]
        row += [attrs["Colour/Finish"], attrs["Size (mm/sqmm)"], attrs["Rating (Amp)"],
                attrs["Power (Watt)"], attrs["Core/Pole/Way"], attrs["Length"],
                attrs["Pack Qty"], attrs["Material"]]
        row += [tv("Variant / Specification") or up(pv("Variant")),
                tv("Recommended Standard Product Name"), tv("Taxonomy Confidence"),
                up(pv("Classification Confidence")), pv("Customer_Count"),
                pv("Latest Purchase Date"), up(pv("Latest Purchase Supplier")),
                pv("Latest Purchase Rate"), pv("Lowest_Selling_Price"),
                pv("Median_Selling_Price"), pv("Maximum_Selling_Price"),
                pv("Recommended Premium Price (P25)"), pv("Recommended Distributor Price (Median)"),
                pv("Recommended Dealer Price (P75)"), pv("Recommended Normal Customer Price (Maximum)"),
                up(pv("Pricing Review")), tv("Review Note")]
        assert len(row) == len(headers), (len(row), len(headers))
        out_rows.append(row)

    # Sort for price-list use: taxonomy first, then brand/series/item.
    out_rows.sort(key=lambda r: (r[2], r[3], r[4], r[1], r[5], r[0].lower()))

    wb2 = openpyxl.Workbook()
    ws = wb2.active
    ws.title = "Inventory"
    ws.append(headers)
    for r in out_rows:
        ws.append(r)
    hdr_fill = PatternFill("solid", fgColor="C00000")
    for c in ws[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr_fill
        c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
    ws.freeze_panes = "A2"
    ws.auto_filter.ref = ws.dimensions
    widths = [42, 14, 24, 26, 30, 14, 15, 14, 12, 12, 14, 11, 10, 12,
              38, 44, 13, 14, 11, 16, 26, 15, 15, 15, 15, 16, 17, 15, 18, 30, 40]
    for i, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(i)].width = w
    ws.row_dimensions[1].height = 42

    # README sheet: source + blank rule + extraction rules + counts.
    rd = wb2.create_sheet("ReadMe")
    rd.sheet_properties.pageSetUpPr.fitToPage = True
    rd.column_dimensions["A"].width = 28
    rd.column_dimensions["B"].width = 110
    colour_counts = Counter(r[6] for r in out_rows if r[6])
    readme = [
        ("Source", "Inventory_Master_Final_Classified_With_Product_Taxonomy.xlsx — tabs: Product Taxonomy + Recommended Pricing Engine (joined on Item)."),
        ("Completeness", f"{len(out_rows)} items — every item from Excel, nothing added, nothing dropped."),
        ("Blank rule", "Hierarchy levels (Brand/L0/L1/L2) blank or 'Unidentified' become 'Unbranded'; Series blank becomes 'No Series' — so the cascade dropdowns can always reach every item. Parsed attributes (colour/size/amp/…) stay BLANK when absent from the name. Nothing is invented from photos/price lists."),
        ("Colour/Finish", "Red/Black/Green/Blue/Yellow/White/Brown/Orange/Grey parsed from the BUSY item name only (rough-paper 'Red/Black/Yellow = Variant' illustration). Multiple colours joined with '; '."),
        ("Size / Amp / Watt / Core-Pole-Way / Length / Pack / Material", "Parsed from the item name only, e.g. '1.0MM' -> Size, '16am' -> Rating, '2CORE' -> Core/Pole/Way, '90MTR' -> Length, '30 Pec' -> Pack Qty, 'COOPER' -> Copper."),
        ("Variant / Specification", "Excel's Variant column kept verbatim (Taxonomy sheet preferred, Pricing Engine fallback)."),
        ("Reuse in price-list", "Filter/group by Brand, L0, L1, L2, Series, Colour/Finish, Size or Rating; price columns are the Recommended bands from the Pricing Engine."),
        ("Colour counts", "; ".join(f"{k}: {v}" for k, v in colour_counts.most_common()) or "none found in names"),
        ("Known caveat", "Excel taxonomy is inferred from names (see Formula Guide in source). Low-confidence / 'Manual Review' rows are kept as-is and flagged via Taxonomy Confidence + Review Note."),
    ]
    rd.append(["Inventory with Attributes — ReadMe", ""])
    for k, v in readme:
        rd.append([k, v])
    for row in rd.iter_rows(min_row=1, max_row=1):
        for c in row:
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = hdr_fill
    for row in rd.iter_rows(min_row=2):
        row[0].font = Font(bold=True)
        row[1].alignment = Alignment(wrap_text=True, vertical="top")
        rd.row_dimensions[row[0].row].height = 45

    # Summary sheet
    sm = wb2.create_sheet("Summary")
    sm.column_dimensions["A"].width = 34
    sm.column_dimensions["B"].width = 14
    sm.append(["Attribute", "Items with value"])
    for name, col in [("Brand", 1), ("L0", 2), ("L1", 3), ("L2", 4), ("Series", 5),
                      ("Colour/Finish", 6), ("Size", 7), ("Rating (Amp)", 8),
                      ("Power (Watt)", 9), ("Core/Pole/Way", 10), ("Length", 11),
                      ("Pack Qty", 12), ("Material", 13)]:
        sm.append([name, sum(1 for r in out_rows if str(r[col]).strip())])
    sm.append(["TOTAL items", len(out_rows)])
    for c in sm[1]:
        c.font = Font(bold=True, color="FFFFFF")
        c.fill = hdr_fill

    wb2.save(OUT)
    print(f"Wrote {OUT}: {len(out_rows)} rows x {len(headers)} cols")
    for name, col in [("Brand",1),("Series",5),("Colour",6),("Size",7),("Amp",8),("Watt",9),("Core/Pole/Way",10),("Length",11),("Pack",12),("Material",13)]:
        print(f"  {name}: {sum(1 for r in out_rows if str(r[col]).strip())} filled, {sum(1 for r in out_rows if not str(r[col]).strip())} blank")
    print("Colour distribution:", dict(colour_counts.most_common(12)))


if __name__ == "__main__":
    main()
