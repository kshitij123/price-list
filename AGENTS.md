# price-list — agent guide

Fast mobile price list: brands, partner prices, quotes, WhatsApp sharing.
Plain Node + browser ES modules, **no build step**. Hosts: Node server
(`server/index.js`) and a Netlify Function (`netlify/functions/api.mjs`)
share the same API (`server/app.js`).

## Repo map

- `data/catalog.json` — single source of truth (1424 products, 1263 active, built from the inventory sheet; prices + history)
- `server/app.js` — `createApp` wiring + PIN gate + error mapping; routes in `server/routes/{public,admin,quotes,scan,voice,credits}.js`
- `server/services/*.js` — business logic (catalog pricing, admin edits, sheets, quotes, scan, voice, credits); voice agent in `server/services/voice/{inventory,localParser,agent,validate,quantityGuard}.js` (quantityGuard rejects agent quantities that were never spoken), rate limiter in `server/lib/rateLimit.js`
- `server/repositories/` — `Json*` (Node) and `Blob*` (Netlify) behind `ProductRepository`/`QuoteRepository` contracts; `createUsageRepo` picks Gist vs JSON usage store
- `server/lib/{errors,env,http,csv,files,sarvamHttp,uploadRetention,creditEstimate}.js` — shared helpers
- `server/{auth,dlp,dlp-verifier,config,index}.js` — PIN sessions, DLP check, env config, static server
- `public/js/` — frontend: `main.js` router, `catalogStore.js` state (`catalogRoot()` = the one hierarchy tree, `catalogIndex.js` = shared search index), `scanSuggestions.js` (gated suggestions), `voiceClient.js`/`voiceAudio.js`/`voiceOps.js` (voice transport, clip clean-up, ops + undo), `uiKit.js`, `api.js`
- `public/js/views/` — one file per screen; Scan wizard split in `views/scan/{index,capture,review,models,godown,final}.js`; single bottom dock in `views/scanDock.js` (mic + the step's one primary button; nav/qbar hidden inside an open parchi) with the WhatsApp-style voice bar in `views/voiceBar.js` inside it (compact closable result strip, 8s auto-close), cascade picker sheet in `views/cascadeSheet.js` (one dialog: chips, level tiles, search, product rows; `topSuggestion`/`detectBrand` in `scanSuggestions.js`)
- `public/js/scanParse.js` — barrel over `scanParse/{normalize,qty,match,hindi}.js` (Sarvam read-out → lines; `hindi.js` = Devanagari→Latin words + number words)
- Voice: `POST /api/voice/agent` (local parser → bounded tool-calling agent over the server inventory; voice applies at once with Undo, big deletes ask first). Live eval: `scripts/voice-eval.mjs` + `scripts/voice-eval-cases.json` (52 cases incl. 12 numbered-name cases, gate ≥47/52 + zero wrong deletes/quantities)
- Deliberate contract changes (Voice Parchi Redesign): `data-hier` moved `<select>`→`<button>`; `.voice-inline`/voicePanel removed (replaced by the voice bar); scan step tabs read Photo/Check/Item/Godown/Bill. Phone UI redo: Check item text is a `<textarea data-f="text">`; each step's main button (`#read/#toMap/#toGodown/#toFinal/#printFinal`) lives in the bottom dock; bottom nav hidden inside an open parchi (`body.scan-open`); Scan exports `keepOnData`+`onCatalog()` so catalog refreshes never redraw over typing Scan compact redesign: inline `[data-hier]` buttons, `.hier-chip` inline, inline `.map-search`/suggestion list and gate hint removed from Item card; replaced by `[data-accept]`/`[data-reject]`/`[data-choose-item]` and `dialog.cascade-sheet`. `pickerSheet.js` deleted.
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
| `public/js/*`, `public/js/views/*` | `tests/browser/*.spec.js` (fixtures in `tests/browser/fixtures.js`; phone projects + tap helpers in `mobileHelpers.js`/`mobile.spec.js`) |

Suite moves are recorded in `tests/PARITY.md`. Rules: imports at top of file;
exhaustive switches keep the `never` default. Testing discipline lives in
`.cursor/rules/testing-discipline.mdc` — read it before changing behaviour.
