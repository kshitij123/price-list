# Legacy script parity checklist

Every assertion in the retired `scripts/*-test.js` files maps to a scenario in
the new suites (black-box surfaces only). Exclusions are explicit.

| Legacy script | Folded into | Notes |
|---|---|---|
| `smoke-test.js` (catalog loads, price maths, defaults, line discounts, fixedRates dated/superseded, SKU search, brand filter, export→import round trip) | `tests/api/catalog.test.js`, `tests/api/real-catalog.test.js` | Same maths recomputed from fixture numbers; real-catalog invariants run over a temp copy. |
| `dlp-test.js` (no-cost leak in catalog, wrong-PIN lockout 5→429, malformed PIN counts, correct PIN costs/no-store, DLP≠login) | `tests/api/dlp.test.js`, leak checks in `catalog.test.js` | Verifier generated for a known test PIN (`dlpVerifierFor`). |
| `scan-test.js` (scanParse ditto/size/qty/markdown/customer, purchases CRUD+clone+alias, scanService fake-Sarvam submit→poll→results, 402 mapping) | `tests/api/scan.test.js` (server normalization, error mapping, pending poll), `tests/browser/scan.spec.js` (check/map/alias/clone journeys) | Ground-truth scoring helper (`scoreLines`) was spike tooling, not a user surface — excluded. |
| `wire-test.js` (specific real product ids: 90 m, 100 yd≈91.44 m, bundle, clips excluded, attribute size precedence, 9-brand) | `tests/browser/journeys.spec.js` wire/cable compare (fixture equivalents: 90 m, 100 yd per-metre, bundle caution, clips excluded, `Size (sq mm)` attribute overrides name, brand picker) + `tests/hosts`-style many-brand variant in `variants.spec.js` | Classification rules covered on fixtures; specific real-catalog ids are data, not behaviour. |
| `catalog-groups-test.js` (tree grouping over real catalog) | `tests/browser/journeys.spec.js` brand page (line chips, in-brand search, category deep link) + home category tiles | Grouping exercised through rendered brand/category pages. |
| `thermal-test.js` (raster GS v 0 bytes/stride/length, picker timeout/late-connect, receiptText wrapping/emphasis/non-ASCII bail) | `tests/browser/print.spec.js` (GS v 0 header bytes for 384, ESC/POS init, text lines, Devanagari raster fallback, manual-picker connect flow, NotFound/mid-print failures) | The 30 s picker timeout itself is not waited out (per plan §H); wrapping is asserted via printed text lines. |

Retired: `smoke-test.js`, `scan-test.js`, `dlp-test.js`, `wire-test.js`,
`catalog-groups-test.js`, `thermal-test.js`. Kept (not tests):
`scripts/import-csv.js`, `scripts/export-csv.js`, `scripts/set-dlp-pin.js`,
`scripts/scan-spike.mjs`, data tooling.
