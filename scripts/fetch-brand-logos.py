#!/usr/bin/env python3
"""
Fetch a logo for each catalog brand that has none, from the brand's
official website (falling back to a web search to find that site).
Logos are stored permanently in public/images/brands/ and referenced
from catalog.json brands[].logoUrl. The catalog rebuild
(scripts/rebuild-catalog-from-sheet.py) carries brand logos over by
brand name, so fetched logos survive future rebuilds.

Usage: python3 scripts/fetch-brand-logos.py
"""
import json
import re
import time
import urllib.parse
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CATALOG = ROOT / 'data' / 'catalog.json'
LOGO_DIR = ROOT / 'public' / 'images' / 'brands'
MISSING_OUT = ROOT / 'outputs' / 'brands-without-logo.csv'
UA = {'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36'}

# Known official domains for the larger brands.
DOMAINS = {
    'legrand': ['https://www.legrand.in', 'https://www.legrand.com'],
    'anchor': ['https://www.anchor.in', 'https://anchorbyme.com'],
    'bajaj': ['https://www.bajajelectricals.com'],
    'crompton': ['https://www.crompton.co.in'],
    'kei': ['https://www.kei-ind.com'],
    'gm': ['https://www.gmmodular.com'],
    'v-guard': ['https://www.vguard.in'],
    'l-t': ['https://www.larsentoubro.com'],
    'havells': ['https://www.havells.com'],
    'orient': ['https://www.orientelectric.com'],
    'usha': ['https://www.usha.com'],
    'nishad': [],
    'glow-right': [],
    'suzon': ['https://www.suzonswitchgear.com'],
    'hi-class': ['https://www.hiclasselectricals.com'],
    'modi': ['https://www.modiswitchgear.in'],
}
DIRECT = {
    'bajaj': ['https://www.bajajelectricals.com/cdn/shop/files/BAJAJ_Gif.gif'],
    'gm': ['https://www.gmmodular.com/public/images/gm-logo.svg'],
    'l-t': ['https://2025prodstorageaccount-eqdyc8g8hpccdfez.a02.azurefd.net/ltprod/media/d44ph50r/lt.svg'],
    'kei': ['https://www.kei-ind.com/wp-content/uploads/2024/08/logo.png'],
}
SOCIAL = ('facebook', 'twitter', 'instagram', 'linkedin', 'youtube', 'whatsapp', 'x.com', 'pinterest')


def fetch(url, timeout=30, size=400000):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=timeout) as r:
        return r.read(size), r.geturl()


def logo_candidates(html, base):
    """Image URLs that look like a site logo, best first."""
    urls = []
    og = re.search(r'property=["\']og:image["\']\s+content=["\']([^"\']+)', html, re.I)
    if og and 'logo' in og.group(1).lower():
        urls.append(og.group(1))
    for m in re.finditer(r'(?:src|data-src|content)=(?:["\']([^"\']+)["\']|([^\s>]+))', html, re.I):
        u = m.group(1) or m.group(2) or ''
        if not re.search(r'\.(?:svg|png|jpe?g|webp|gif)(?:\?|$)', u, re.I):
            continue
        if 'logo' in u.lower() and not any(s in u.lower() for s in SOCIAL):
            urls.append(u)
    # de-dup, prefer svg/png, absolute-ize
    seen, out = set(), []
    for u in urls:
        u = urllib.parse.urljoin(base, u)
        if u not in seen:
            seen.add(u)
            out.append(u)
    out.sort(key=lambda u: (0 if u.lower().split('?')[0].endswith('.svg') else 1 if u.lower().split('?')[0].endswith('.png') else 2, len(u)))
    return out


def valid_image(data, url):
    if data[:3] == b'\xff\xd8\xff':
        return '.jpg'
    if data[:8] == b'\x89PNG\r\n\x1a\n':
        return '.png'
    if data[:4] == b'RIFF':
        return '.webp'
    if data[:6] in (b'GIF87a', b'GIF89a'):
        return '.gif'
    if data[:1] == b'<' and (b'<svg' in data[:2000] or b'<?xml' in data[:200]):
        return '.svg'
    return None


def scrape_logo(site_url):
    """Return (bytes, ext, final_url) for the first downloadable logo, else None."""
    html_b, final = fetch(site_url)
    html = html_b.decode('utf-8', 'ignore')
    for cand in logo_candidates(html, final)[:4]:
        try:
            data, _ = fetch(cand, timeout=30, size=1200000)
        except Exception:  # noqa: BLE001
            continue
        ext = valid_image(data, cand)
        if ext:
            return data, ext, cand
        time.sleep(0.5)
    return None


def search_official_site(brand_name):
    """DuckDuckGo HTML search -> first plausible official-site URL."""
    q = urllib.parse.quote(f'{brand_name} electrical official website')
    try:
        html_b, _ = fetch(f'https://html.duckduckgo.com/html/?q={q}', timeout=30, size=400000)
    except Exception:  # noqa: BLE001
        return None
    html = html_b.decode('utf-8', 'ignore')
    links = re.findall(r'uddg=([^&"\']+)', html)
    token = re.sub(r'[^a-z0-9]', '', brand_name.lower())
    for link in links:
        url = urllib.parse.unquote(link)
        host = urllib.parse.urlparse(url).netloc.lower()
        if any(s in host for s in SOCIAL) or 'duckduckgo' in host:
            continue
        if token and token.split()[0] in host.replace('-', '').replace('.', ''):
            return url
    return None


def main():
    catalog = json.loads(CATALOG.read_text())
    LOGO_DIR.mkdir(parents=True, exist_ok=True)
    done, missing = [], []
    for brand in catalog['brands']:
        if brand.get('logoUrl') or brand['id'] == 'unbranded':
            continue
        print(f"{brand['name']}: searching…")
        got = None
        for direct in DIRECT.get(brand['id'], []):
            try:
                data, _ = fetch(direct, timeout=30, size=1200000)
                ext = valid_image(data, direct)
                if ext:
                    got = (data, ext, direct)
                    print(f"   direct logo {direct[:70]}")
                    break
            except Exception as e:  # noqa: BLE001
                print(f"   direct {direct[:60]} failed: {str(e)[:70]}")
            time.sleep(1)
        for site in DOMAINS.get(brand['id'], []) if not got else []:
            try:
                got = scrape_logo(site)
            except Exception as e:  # noqa: BLE001
                print(f"   {site} failed: {str(e)[:80]}")
            if got:
                print(f"   logo from {site}")
                break
            time.sleep(1)
        if not got:
            site = search_official_site(brand['name'])
            time.sleep(1)
            if site:
                print(f"   found site {site}")
                try:
                    got = scrape_logo(site)
                except Exception as e:  # noqa: BLE001
                    print(f"   scrape failed: {str(e)[:80]}")
        if got:
            data, ext, src = got
            dest = LOGO_DIR / f"{brand['id']}{ext}"
            dest.write_bytes(data)
            brand['logoUrl'] = f"/images/brands/{dest.name}"
            done.append((brand['name'], brand['logoUrl'], src))
            print(f"   saved {dest.name} ({len(data) / 1024:.0f} KB) from {src[:80]}")
        else:
            missing.append(brand['name'])
            print("   NO LOGO FOUND")
        time.sleep(1)

    CATALOG.write_text(json.dumps(catalog, ensure_ascii=False, indent=2) + '\n')
    MISSING_OUT.parent.mkdir(exist_ok=True)
    MISSING_OUT.write_text('brand\n' + ''.join(f'{m}\n' for m in missing))
    print(f"\nlogos fetched: {len(done)}; still missing: {len(missing)} {missing}")
    print(f"catalog updated: {CATALOG}")


if __name__ == '__main__':
    main()
