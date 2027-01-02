# price-list — agent guide

Fast mobile price list: brands, partner prices, quotes, WhatsApp sharing.
Plain Node + browser ES modules, **no build step**. Hosts: Node server
(`server/index.js`) and a Netlify Function (`netlify/functions/api.mjs`)
share the same API (`server/app.js`).

## Repo map

- `data/catalog.json` — single source of truth (1424 products, 1263 active, built from the inventory sheet; prices + history)
- `server/app.js` — `createApp` wiring + PIN gate + error mapping; routes in `server/routes/{public,admin,quotes,scan,voice,credits}.js`
- `server/services/*.js` — business logic (catalog pricing, admin edits, sheets, quotes, scan, voice, credits)
- `server/repositories/` — `Json*` (Node) and `Blob*` (Netlify) behind `ProductRepository`/`QuoteRepository` contracts; `createUsageRepo` picks Gist vs JSON usage store
- `server/lib/{errors,env,http,csv,files,sarvamHttp,uploadRetention,creditEstimate}.js` — shared helpers
- `server/{auth,dlp,dlp-verifier,config,index}.js` — PIN sessions, DLP check, env config, static server
- `public/js/` — frontend: `main.js` router, `catalogStore.js` state, `uiKit.js` shared UI, `api.js`
- `public/js/views/` — one file per screen; Scan wizard split in `views/scan/{index,capture,review,models,godown,final}.js`
- `public/js/scanParse.js` — barrel over `scanParse/{normalize,qty,match}.js` (Sarvam read-out → lines)
- `public/js/receipt.js` + `receiptText.js` (canvas layout) + `thermal.js`/`receiptPdf.js` (print transports)
- `scripts/` — `import-csv.js`, `export-csv.js`, `build-catalog-from-inventory.js`, `set-dlp-pin.js`, `scan-spike.mjs`, `setup-dual-push.sh`
- `outputs/catalog-export/` — kept catalog export (CSV); regenerate via `scripts/export-catalog-tree.js`

## Frozen contracts (do not rename/alter)

- Every `/api/*` URL, status code and JSON shape (listed in `server/app.js` header)
- `data/catalog.json` schema; Netlify Blobs keys `catalog`, `quotes`, `sarvam-usage`, `session-secret`; env var names
- Browser `localStorage` keys, hash routes (`#/scan`, …), DOM ids, `data-*` attributes, CSS classes (Playwright selects on these)
- Exports: `createApp`, `SECURITY_HEADERS`, `createRepositories`, `makeHandler`, `JsonProductRepository`, `GistSarvamUsageRepository`

## Commands

```bash
npm run dev          # ADMIN_PIN=1234 on 127.0.0.1:3000
npm test             # node --test: tests/api, tests/cli, tests/hosts
npm run test:e2e     # Playwright: tests/browser
npm run test:all     # both (CI runs this)
```

## Tests mirror the source tree

| Code | Tests |
|---|---|
| `server/app.js`, `server/services/*`, `server/lib/*` | `tests/api/*.test.js` |
| `server/auth.js`, `dlp*.js`, `config.js` | `tests/api/dlp.test.js`, `admin.test.js`, `errors.test.js`, `lib-helpers.test.js` |
| `server/index.js`, `netlify/` | `tests/hosts/*.test.js` |
| `scripts/import-csv.js`, `export-csv.js` | `tests/cli/import-export.test.js` |
| `public/js/*`, `public/js/views/*` | `tests/browser/*.spec.js` (fixtures in `tests/browser/fixtures.js`) |

Suite moves are recorded in `tests/PARITY.md`. Rules: imports at top of file;
exhaustive switches keep the `never` default. Testing discipline lives in
`.cursor/rules/testing-discipline.mdc` — read it before changing behaviour.
