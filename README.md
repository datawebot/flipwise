<p align="center">
  <img src="public/brand/flipwise-logo-horizontal.svg" alt="Flipwise" height="56">
</p>

<p align="center"><b>Buy low. Sell smart.</b><br>
Flipwise scans Walmart and Target deals and matches them to Amazon US, so you see the profit before you buy.</p>

<p align="center">
  <img src="docs/screenshots/flipwise-home.png" alt="Flipwise landing page" width="820">
</p>

---

## What it does

Flipwise is a local web app for retail arbitrage: buying a product in a store and reselling it on Amazon.

1. **Find products.** Type a keyword in one search box (Walmart and/or Target), or paste up to 10 product links from a deals page; the box notices links by itself.
2. **Match them to Amazon.** Each product is matched to the *identical* Amazon listing: same barcode (UPC/GTIN), same model number, or the same product details. An uncertain match is never shown as certain.
3. **Work out the profit.** Amazon referral fee, FBA fee, sales tax, shipping to Amazon and prep are taken off. You get net profit, ROI, a break-even price and the highest store price worth paying ("pay at most").
4. **Rank and explain.** Every product gets a label (Good deal, Check, Not worth it, or Couldn't read) with the reason, the full math and the evidence for the match.
5. **Watch prices.** Save products to a watchlist. A re-check reads both prices again and tells you when the store price drops to your target.
6. **Reopen past scans.** Finished scans are kept under "Recent scans" (the last 20), so you can look at them again for free.

All product data comes from [datawebot](https://datawebot.com). Flipwise runs on your own computer, where your API key never leaves the local server, or as the [hosted version](#hosted-version) at https://flipwise.datawebot.dev with your own key.

<p align="center">
  <img src="docs/screenshots/flipwise-results.png" alt="Scan results with example data" width="820">
</p>

## Quick start (about 5 minutes)

You need [Bun](https://bun.sh) 1.1 or newer and a datawebot API key.

**1. Install Bun** (skip if `bun --version` already works)

```powershell
winget install Oven-sh.Bun
```

On macOS or Linux: `curl -fsSL https://bun.sh/install | bash`. Open a new terminal afterwards.

**2. Get the code and install dependencies**

```powershell
git clone https://github.com/datawebot/flipwise.git
cd flipwise
bun install
```

**3. Add your datawebot API key**

```powershell
copy .env.example .env
```

Open `.env` and paste your key after `DATAWEBOT_API_KEY=`. Never commit `.env` (it is already in `.gitignore`).

**4. Start the app**

```powershell
bun run dev
```

Open http://localhost:3000 for the landing page, or go straight to the app at http://localhost:3000/app. The top bar of the app shows your datawebot credit balance when the key works.

No key yet? The app still starts. Press **Try the demo** on the landing page (or **Saved real scan (free)** under the search box) to explore the screens with a real scan saved on 15 Dec 2026; it costs nothing. See [Demo: a saved real scan](#demo-a-saved-real-scan).

## Hosted version

Flipwise is also hosted at **https://flipwise.datawebot.dev** (Google Cloud Run). The hosted server holds **no** datawebot key, so nobody spends anyone else's credits:

| | What you get | Key needed |
|---|---|---|
| **Demo** | **Try the demo** on the landing page, or **Saved real scan (free)** under the search box: a real Walmart scan from 15 Dec 2026, replayed for free | none |
| **Your own key** | Live scans, re-checks and your credit balance in the top bar, paid from your own datawebot credits | yours: press **Add your key** (top right) and paste your `dwb_…` key. Get one at [datawebot.com](https://www.datawebot.com) |

How your key is handled in the hosted version:

- It is kept in your browser tab only (`sessionStorage`), so it is gone when you close the tab. **Forget key** in the key dialog removes it right away.
- It is sent over HTTPS in the `X-Datawebot-Key` header with each datawebot request, used only for that request's calls to datawebot, and never logged, stored, cached or sent back in a response.

What is different from running it yourself:

- **Your watchlist, preferences and recent scans live in your browser** (`localStorage`), not on the server, so visitors never see each other's data. They are **not durable**: clearing site data, a private window or another browser or device starts empty. The server keeps no per-user data at all (Cloud Run's disk is wiped whenever the service scales to zero).
- **Response cache (when `DATAWEBOT_USE_CACHE=1`).** A finished search or product answer is public store data, so it may answer another visitor's identical request within the TTL for 0 credits. The cache key is only the datawebot request (method, path, whitelisted fields), never your key; cache files hold the request and answer, never a key, and your `credits_left` is removed before saving. Answers about one account are never cached: the balance, and `get_results` (a request id belongs to the visitor who made it). The cache lives in `/tmp` on each instance and is lost on restart.
- **Abuse limits.** Live endpoints (`/api/dw/*`, `/api/account`) are limited to `RATE_LIMIT_PER_MINUTE` requests per IP (default 120 in hosted mode, in memory per instance; answered with `429` and `Retry-After`), datawebot request bodies to 32 KB and all request bodies to `MAX_BODY_BYTES`.

### Run the hosted build yourself

`HOSTED=1` switches any Flipwise server to this mode: it never reads `DATAWEBOT_API_KEY` (even if `.env` has one), asks each visitor for their key and keeps no shared data. The `Dockerfile` sets `HOSTED=1 HOST=0.0.0.0 PORT=8080`.

```bash
docker build -t flipwise .
docker run --rm -p 8080:8080 flipwise
# open http://localhost:8080 (landing page) or http://localhost:8080/app
```

Without Docker: `HOSTED=1 bun run start`. On Cloud Run the container listens on port 8080; no secrets are needed. Optional: `DATAWEBOT_USE_CACHE=1`, `RATE_LIMIT_PER_MINUTE`, and `CLIENT_IP_HEADER` if a proxy you trust (such as Cloudflare's `cf-connecting-ip`) sits in front.

## Using it

| Step | What to do | Cost |
|---|---|---|
| Search | Type a keyword (e.g. `lego classic`) or paste Walmart `/ip/…` / Target `/p/…/A-…` links. The badge in the box shows **Keyword** or **Links** | free |
| Set filters | **Filters** chip: fee category, max store price, products to check, Min ROI %, Min profit $, only on sale | free |
| Check the cost | The button shows the worst case ("up to 44 credits"); the line below explains it | free |
| Press **Find deals** | Products are checked 5 at a time; a progress bar and a placeholder row per product show where it is. The full step-by-step log is under **Scan log** | credits (see below) |
| Filter and sort | Tabs All / Good / Check / Not worth it / Couldn't read; sort by best, profit, ROI or store price | free |
| Open a deal | The side panel shows profit, "pay at most", the full receipt, break-even, match evidence, warnings and links to both stores | free |
| Change Min ROI / Min profit | Labels update instantly, no new requests | free |
| **Watch price** | Saved locally in `data/flipwise.db` (hosted version: in your browser), with "pay at most" as the target (you can edit it) | free |
| **Re-check** a watched product | Reads the store and Amazon pages again | 2 credits |
| **Recent scans** | Reopen one of the last 20 finished scans; prices are from the time shown | free |

**How we calculate** (footer link, or `/app#how`) shows the formulas, what each label means and the full fee table.

### What a scan costs

datawebot charges in credits. Flipwise caps every request, so a scan can never cost more than its estimate.

| Request | Credits |
|---|---|
| Store search (one keyword on one store) | 5 |
| One product page (Walmart 2, Target 1, Amazon 1) | 1–2 |
| Amazon search (by barcode or title) | 5 |
| One product, worst case (store page + barcode search + title search + 2 Amazon pages) | up to 14 |
| Watchlist re-check | 2–3 |

Failed requests are free, and so is a search datawebot answers with `no_results`. A page that loads but has nothing useful on it is still charged.

With `DATAWEBOT_USE_CACHE=1` (the default in `.env.example`) an identical request made again within 60 minutes is answered from `cache/` for 0 credits. Turn it off for live prices on every request.

## Demo: a saved real scan

The demo is not made up. `public/demo/scan-2026-12-15.json` holds datawebot's answers to every request of one real scan (Walmart, keyword "nerf", the 14 closest products, Toys & Games fees), recorded on 15 Dec 2026. **Try the demo** feeds those answers through the same scan code (`runScan`), so the matching, fees and labels you see are the app's own; nothing is sent to datawebot and no credits are used. The results say "Saved scan from 15 Dec 2026 · real Walmart and Amazon listings · no credits used", and their prices are from that day.

That day's answer was honest and a little dull: 13 products checked, no good deal. Five had the identical Amazon listing (same barcode) but lose money after fees, often because Walmart and Amazon charged the same price; the other eight had no identical Amazon listing. The 14th product was not checked because the recording's credit cap was reached, so the demo replays the 13 that were. The account's credit balance and request ids were removed from the file; the key was never in it. `tests/demo.test.ts` replays it with `fetch` switched off.

## Commands

| Command | What it does |
|---|---|
| `bun install` | Install dependencies (Hono and types) |
| `bun run dev` | Start on http://localhost:3000 and reload on file changes |
| `bun run start` | Start without reloading |
| `bun test` | Run the tests. They never call the live datawebot API |

## Configuration (`.env`)

| Variable | Default | Meaning |
|---|---|---|
| `DATAWEBOT_API_KEY` | (empty) | Your datawebot key. Required for live scans when running locally. **Ignored when `HOSTED=1`** |
| `HOSTED` | (off) | `1` = hosted version: no server key, each visitor brings their own; watchlist, preferences and recent scans stay in each browser. See [Hosted version](#hosted-version). The Docker image sets it |
| `DATAWEBOT_USE_CACHE` | `1` in `.env.example`, off if unset | `1` = answer repeated identical requests from `cache/` |
| `DATAWEBOT_CACHE_TTL_MINUTES` | `60` | How long a cached answer is used |
| `PORT` | `3000` (Docker: `8080`) | Port the server listens on |
| `HOST` | `127.0.0.1` (Docker: `0.0.0.0`) | Interface to listen on. Locally keep it `127.0.0.1`: the server holds your key. Use `0.0.0.0` only with `HOSTED=1` |
| `RATE_LIMIT_PER_MINUTE` | `0` (off); `120` when `HOSTED=1` | Live datawebot requests per client IP per minute |
| `MAX_BODY_BYTES` | `6000000` | Largest request body the server accepts (datawebot calls are capped at 32 KB) |
| `CLIENT_IP_HEADER` | (empty) | Header with the real client IP from a proxy you trust, e.g. `cf-connecting-ip`. Otherwise the last `X-Forwarded-For` entry is used |
| `FLIPWISE_CACHE_DIR` | `cache` (Docker: `/tmp/flipwise-cache`) | Where cached answers are written |
| `FLIPWISE_DB` | `data/flipwise.db` | SQLite file for the local watchlist (not used when `HOSTED=1`) |

## Project layout

```
src/
  server.ts       start the server (Bun.serve)
  app.ts          Hono routes: /api/* and the static UI
  datawebot.ts    datawebot REST client: key, cache, errors, Retry-After
  store.ts        SQLite watchlist, preferences and recent scans (bun:sqlite)
  config.ts       settings from .env (local or HOSTED=1)
public/
  index.html      landing page (/)
  app.html        the app (/app): find deals, watchlist, how we calculate
  app.js          scan pipeline, matching, profit math, statuses, results, watchlist UI
  styles.css      Flipwise styles
  brand/          logo, icon, favicons (from flipwise/)
config/fees.json  Amazon fee table and cost defaults: the only source of fee numbers
tests/            bun test: profit math, link parsing, server and proxy, hosted mode
Dockerfile        hosted build (HOSTED=1, port 8080, non-root)
docs/             architecture, datawebot usage, status rules, fees, brand
flipwise/         brand kit: logos, key visuals, brand sheet
```

## Documentation

| Document | Read it for |
|---|---|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the pieces fit, the scan pipeline, the local API |
| [docs/DATAWEBOT.md](docs/DATAWEBOT.md) | Which datawebot endpoints are used, credits, caching, errors |
| [docs/STATUS-RULES.md](docs/STATUS-RULES.md) | Exactly when a product is Good deal, Check, Not worth it or Couldn't read |
| [docs/FEES.md](docs/FEES.md) | The profit formula and where every fee number comes from |
| [docs/BRAND.md](docs/BRAND.md) | Flipwise colors, type and logo rules |
| [CONTRIBUTING.md](CONTRIBUTING.md) | Working on the code: rules, tests, checklist |

## Honest limits

- **Prices are snapshots**, read at the time shown in the app, not guaranteed live prices. datawebot keeps no price history; the watchlist builds its own.
- **Fees are estimates.** Referral rates are copied from Amazon's public pricing page. FBA fees come from third-party summaries of Amazon's 2026 rate card and exclude holiday peak fees. Check real items in Amazon's FBA Revenue Calculator.
- **Matches can be wrong.** A barcode match is strong; a model-number, evidence or title match is labeled as such. Check the box before buying in bulk.
- **Not financial advice.** Amazon may restrict brands or categories (ungating), and the Buy Box can be hard to win. Verify before buying.
- Flipwise is built for Amazon US and US stores only.

## Credits

Built for the datawebot Hackathon (December 2026). Product data by datawebot.
