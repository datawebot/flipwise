# Architecture

Flipwise is one small Bun process. It serves the web UI and a JSON API on `localhost`, and it is the only part that talks to datawebot.

```
 Browser (public/)                         Local server (src/, Bun + Hono)              datawebot
 ┌──────────────────────────┐   fetch    ┌──────────────────────────────┐   HTTPS    ┌──────────────────┐
 │ index.html  app.html     │ ─────────► │ app.ts      /api/* routes     │ ─────────► │ POST /v1/requests│
 │ app.js      styles.css   │            │ datawebot.ts key, cache, 429  │            │ GET  /v1/requests│
 │  scan pipeline           │ ◄───────── │ store.ts    SQLite storage    │ ◄───────── │ GET  /v1/account │
 │  matching, profit math   │    JSON    │ config.ts   .env settings     │    JSON    └──────────────────┘
 │  statuses, watchlist UI  │            └──────────────┬───────────────┘
 └──────────────────────────┘                           │
                                          cache/*.json  │  data/flipwise.db  config/fees.json
```

## Why it is split this way

- **Hosted mode (`HOSTED=1`).** The server has no key. The browser sends the visitor's own key in `X-Datawebot-Key`; the server uses it for that request only. The watchlist, preferences and recent scans routes are switched off (`404 browser_storage`) and the browser keeps them in `localStorage`. Live routes are rate limited per IP.
- **The API key stays on the server** (local mode). The browser calls `/api/dw/<tool>`; `src/datawebot.ts` adds `Authorization: Bearer <key>` and forwards the request. The key is never sent to the browser, logged or written to the cache.
- **Business rules run in the browser.** Matching, profit math and statuses live in `public/app.js`, so changing Min ROI or Min profit updates every result instantly with no request. The server has no scan logic.
- **Fees have one source.** `config/fees.json` is served as-is from `/api/fees`. No fee number is hard-coded anywhere else.
- **No build step.** The UI is plain HTML, CSS and JavaScript. Bun runs the TypeScript server directly.

## Files

| File | Responsibility |
|---|---|
| `src/server.ts` | Opens the database, creates the Hono app, starts `Bun.serve` on `HOST:PORT` |
| `src/app.ts` | Routes (below), JSON errors, the landing page at `/`, the app at `/app`, static files from `public/` |
| `src/datawebot.ts` | Maps the three tools to the REST API, whitelists input fields, caches finished answers, passes datawebot errors through (adds `retry_after` from the `Retry-After` header on 429) |
| `src/store.ts` | `bun:sqlite` tables `watch` (one JSON document per product, at most 200), `prefs`, and `scans` (the last 20 finished scans: a summary plus the results) |
| `src/config.ts` | Reads `.env` values (Bun loads `.env` automatically) |
| `public/index.html` | Landing page: what Flipwise does, the math, what a scan costs, FAQ |
| `public/app.html` | The app shell: search box, filters, results with a side panel, watchlist, "How we calculate" |
| `public/app.js` | Everything the user sees and every rule: scan plan and cost estimate, rate limit, polling, store search, Amazon match, evidence check, profit math, statuses, detail view, watchlist and re-check |
| `public/styles.css` | Brand tokens and layout; see [BRAND.md](BRAND.md) |
| `config/fees.json` | Referral rates, FBA size tiers, cost defaults, status thresholds; see [FEES.md](FEES.md) |

## Local API

All responses are JSON. Errors use datawebot's shape: `{"error": {"code", "message", "retryable", ...}}`.

| Method and path | What it does |
|---|---|
| `GET /api/health` | `{ok, hosted, has_key, use_cache, cache_ttl_minutes}`. Never contains the key |
| `GET /api/account` | datawebot wallet balance (`GET /v1/account`, free, never cached) |
| `POST /api/dw/search_products` | Store or Amazon search. Body: `query`, `site`, `country`, `limit`, `max_credits` |
| `POST /api/dw/get_product` | One product page. Body: `url` or `product_id`, `max_credits` |
| `POST /api/dw/get_results` | Finish a request that answered `working`. Body: `request_id` (UUID) |
| `GET /api/fees` | `config/fees.json` |
| `GET /api/watch` | `{items: [...]}`, each with its `_id` |
| `PUT /api/watch/:id` | Add or replace a watched product (409 `quota_exceeded` past 200) |
| `PATCH /api/watch/:id` | Merge fields into a watched product (a re-check) |
| `DELETE /api/watch/:id` | Remove a watched product |
| `GET /api/prefs`, `PUT /api/prefs` | Preferences, e.g. `{autoRecheck, lastAuto}` |
| `GET /api/scans` | Recent scans, newest first: `{items: [{id, at, label, stores, n, good, best, credits, ...}]}` |
| `GET /api/scans/:id` | One saved scan with its `results` |
| `POST /api/scans` | Save a finished scan: `{summary, results}` (keeps the newest 20) |
| `DELETE /api/scans/:id` | Forget a saved scan |

The tool names match the datawebot MCP tools on purpose: `POST /v1/requests` is the router those tools use, so the answers have the same shape. See [DATAWEBOT.md](DATAWEBOT.md).

## The scan pipeline (`public/app.js`)

1. **Plan and estimate.** `scanPlan()` reads the search box (store product links switch it to links mode, anything else is a keyword), counts searches and products and shows the worst-case credits on the button. The scan's credit cap is that estimate.
2. **Find store products.**
   - *Keyword*: one search per store (5 credits each, up to 20 results). Free filters drop items above Max buy, marketplace sellers named in the search, and (optionally) items not on sale. The closest titles are checked first.
   - *Paste links*: no search; each link is read as a product page.
3. **Check each product**, 5 at a time, under a client-side limit of 25 requests a minute (datawebot allows 30). A product only starts when its worst case (14 credits) still fits in the cap, so none stops halfway.
   1. Read the store product page (2 credits at Walmart, 1 at Target) for barcode, model number, seller, stock and details. A page read only partly is read once more.
   2. Search Amazon by barcode (5 credits).
   3. If there is no usable barcode or it found nothing, search Amazon by title (5 credits).
   4. Open the closest 2 Amazon listings (1 credit each) and compare: same barcode, same model number, or an evidence match (brand, description, feature list, size, weight, pack size, price range).
   5. Work out the profit with the Amazon page's size and weight when given, and set the status ([STATUS-RULES.md](STATUS-RULES.md)).
4. **Results.** Sorted by status, then profit. Products the budget did not reach are listed as "not checked", with a button to check them one at a time.

Requests that answer `working` are polled through `get_results`, waiting `check_after_seconds` each time (up to 24 polls). A failure datawebot marks `retryable` is retried once (it was not charged). A 429 waits for `Retry-After` and tries again, at most twice.

## Watchlist

A watched product stores its ids, the match type, the targets in force when it was added (Min ROI, Min profit), the last prices, notes and up to 60 price points. **Re-check** reads both product pages again (2 credits), applies the same rules and updates the document. With "Re-check when the app opens" on, all products are re-checked at most once every 20 hours while the page is open. Browser notifications are used for price alerts if you allow them.

## Storage

| Path | Contents | In git? |
|---|---|---|
| `.env` | API key and settings | no |
| `cache/` | Finished datawebot answers, one JSON file per request (SHA-256 of method, path and body; never the key) | no |
| `data/flipwise.db` | Watchlist and preferences (SQLite, WAL mode). Not used in hosted mode: there it is the browser's `localStorage` | no |
