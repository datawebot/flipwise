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

All product data comes from [datawebot](https://datawebot.com). Flipwise runs on your own computer; your API key never leaves the local server.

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

No key yet? The app still starts. Press **Try the demo** on the landing page (or **Example results (free)** under the search box) to explore the screens with made-up data; it costs nothing.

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
| **Watch price** | Saved locally in `data/flipwise.db`, with "pay at most" as the target (you can edit it) | free |
| **Re-check** a watched product | Reads the store and Amazon pages again | 2 credits |
| **Recent scans** | Reopen one of the last 20 finished scans; prices are from the time shown | free |

**How we calculate** (footer link, or `/app#how`) shows the formulas, what each label means and the full fee table.

### What a scan costs

datawebot charges in credits. Flipwise caps every request, so a scan can never cost more than its estimate.

| Request | Credits |
|---|---|
| Store search (one keyword on one store) | 5 |
| One product page | 1 |
| Amazon search (by barcode or title) | 5 |
| One product, worst case (store page + barcode search + title search + 2 Amazon pages) | up to 13 |
| Watchlist re-check | 2 |

Failed requests are free, and so is a search datawebot answers with `no_results`. A page that loads but has nothing useful on it is still charged.

With `DATAWEBOT_USE_CACHE=1` (the default in `.env.example`) an identical request made again within 60 minutes is answered from `cache/` for 0 credits. Turn it off for live prices on every request.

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
| `DATAWEBOT_API_KEY` | (empty) | Your datawebot key. Required for live scans |
| `DATAWEBOT_USE_CACHE` | `1` | `1` = answer repeated identical requests from `cache/` |
| `DATAWEBOT_CACHE_TTL_MINUTES` | `60` | How long a cached answer is used |
| `PORT` | `3000` | Port of the local server |
| `HOST` | `127.0.0.1` | Interface to listen on. Keep it local: the server holds your key |

## Project layout

```
src/
  server.ts       start the server (Bun.serve)
  app.ts          Hono routes: /api/* and the static UI
  datawebot.ts    datawebot REST client: key, cache, errors, Retry-After
  store.ts        SQLite watchlist, preferences and recent scans (bun:sqlite)
  config.ts       settings from .env
public/
  index.html      landing page (/)
  app.html        the app (/app): find deals, watchlist, how we calculate
  app.js          scan pipeline, matching, profit math, statuses, results, watchlist UI
  styles.css      Flipwise styles
  brand/          logo, icon, favicons (from flipwise/)
config/fees.json  Amazon fee table and cost defaults: the only source of fee numbers
tests/            bun test: profit math, link parsing, server and proxy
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
