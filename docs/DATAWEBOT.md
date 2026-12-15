# How Flipwise uses datawebot

Every product fact in Flipwise (titles, prices, barcodes, sellers, sizes, sales rank) comes from the datawebot REST API. The reference is `docs/openapi.json`; real responses are in `docs/samples/`.

## Authentication

- Base URL: `https://api.datawebot.com`
- Header: `Authorization: Bearer <key>`. Locally the key is `DATAWEBOT_API_KEY`, read from `.env` by the local server only. It is never put in a URL, sent to the browser, logged, cached or committed.
- Hosted version (`HOSTED=1`): the server ignores `DATAWEBOT_API_KEY`. The browser keeps the visitor's own key in `sessionStorage` and sends it in the `X-Datawebot-Key` header; the server uses it for that request's datawebot call only and never logs, stores, caches or returns it. Without it, live calls answer `401 no_api_key`.

## Endpoints used

| Flipwise tool | REST call | Used for | Credits |
|---|---|---|---|
| `search_products` | `POST /v1/requests` `{"capability": "search", "query", "site", "country": "US", "limit", "max_credits"}` | Store keyword search; Amazon search by barcode or title | 5 per search on one site |
| `get_product` | `POST /v1/requests` `{"capability": "product", "url" or "product_id", "max_credits": <the shop's price>}` | Store and Amazon product pages: price, identifiers, seller, details | Walmart 2, Target 1, Amazon 1 |
| `get_results` | `GET /v1/requests/{request_id}` | Finish a request that answered `status: "working"` | free |
| account | `GET /v1/account` | Credit balance in the top bar | free |

`site` is always one store (`walmart.com`, `target.com`, `amazon.com`). Flipwise never uses `site: "any"` (25 credits).

Only the fields listed above are forwarded; anything else the browser sends is dropped by `src/datawebot.ts`.

### Response shape

```json
{
  "request_id": "…",
  "status": "done",
  "check_after_seconds": null,
  "products": [ … ],
  "product": { … },
  "meta": { "as_of": "…", "country": "US", "credits_used": 5, "credits_left": 9995 },
  "error": null
}
```

`meta.as_of` is shown in the app as the time the data was read. `meta.credits_used` is added up per scan; `meta.credits_left` updates the balance.

## Keeping credit use low

- **Caps.** Every request carries `max_credits`, and each scan has a credit cap equal to its estimate. Parallel products reserve their worst case before they start.
- **Cache.** With `DATAWEBOT_USE_CACHE=1`, a finished answer is saved in `cache/` and an identical request within `DATAWEBOT_CACHE_TTL_MINUTES` (default 60) is answered from it for 0 credits. The response then has `meta.from_cache: true` and the header `X-Flipwise-Cache: hit`. `working` and failed answers are never cached. The account balance is never cached. The cache key never includes an API key, cache files never contain one, and `credits_left` is removed before saving. In hosted mode a cached search or product answer may serve another visitor (public store data); `get_results` is not cached there.
- **Order of checks.** Barcode search first; a title search only when the barcode is missing or found nothing. Only the 2 closest Amazon listings are opened.
- **Tests never call the API.** `tests/server.test.ts` replaces `fetch` with a stub.

## Errors

The local server passes datawebot's status code and error body through unchanged. The UI reacts like this:

| datawebot answer | What Flipwise does |
|---|---|
| `402 insufficient_credits` | Stops the scan, keeps results on screen, shows the `buy_url` from the response |
| `429` with `Retry-After` | Waits that many seconds (at most 60) and tries again, up to twice |
| `status: "working"` | Polls `GET /v1/requests/{id}` after `check_after_seconds` (at least 2 s), up to 24 times |
| `status: "failed"` with `retryable: true` | Tries once more after 3–5 s (a failed request is not charged) |
| `no_results` | Treated as an empty search |
| Timeout (60 s), network error | Marks that product "Couldn't read" and continues the scan; the product can be retried from its detail view |
| No key in `.env` (hosted: no key added) | Live scans are disabled; the saved demo scan still works |

## Rate limit

datawebot allows 30 requests a minute per account. Flipwise checks 5 products at a time and keeps itself under 25 requests in any 60 seconds.

## What datawebot does not give

- **No price history.** Prices are snapshots. The watchlist keeps its own history (up to 60 points per product).
- **No guarantee of live prices.** Treat every price as "as of" the time shown.
