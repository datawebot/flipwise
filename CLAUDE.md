# Flipwise: project rules

Local web app that finds products to buy on Walmart/Target and resell on Amazon US, ranked by net profit after Amazon fees. Brand: **Flipwise** ("Buy low. Sell smart."). Built for the datawebot Hackathon. Repository: https://github.com/datawebot/flipwise.

Start with `README.md`. How it works: `docs/ARCHITECTURE.md`. datawebot usage: `docs/DATAWEBOT.md`. Status rules: `docs/STATUS-RULES.md`. Fees: `docs/FEES.md`. Brand: `docs/BRAND.md`. The original hackathon PRD and planning notes (Indonesian, Streamlit era) are in `docs/archive/` (local only, not in git).

## Stack

- Bun (runtime, `bun:sqlite`, `bun test`) + Hono (routes, static files)
- Plain HTML/CSS/JS in `public/`, no build step, no framework
- SQLite file `data/flipwise.db` for the watchlist and preferences; no ORM
- Runs on `localhost` by default. A hosted build (`Dockerfile`, `HOSTED=1`, Google Cloud Run at https://flipwise.datawebot.dev) holds **no** key: visitors bring their own, and per-user data stays in their browser

## Folder layout

```
src/server.ts      start Bun.serve
src/app.ts         Hono routes (/api/*) + static UI
src/datawebot.ts   all datawebot REST calls: auth, field whitelist, cache, error pass-through
src/store.ts       SQLite watchlist + prefs + recent scans
src/config.ts      .env settings
public/index.html  landing page (/)
public/app.html    the app (/app)
public/app.js      scan pipeline, matching, profit math, statuses, results, watchlist UI
public/styles.css  Flipwise brand tokens + layout
public/brand/      logo/icon copies from flipwise/
config/fees.json   Amazon fee table and cost defaults
tests/             bun test (never hits the live API)
docs/              English docs, openapi.json, discover.json, samples/
flipwise/          brand kit (source)
```

## Hard rules

1. **Never put the API key in code, tests, docs, logs, screenshots or commits.** Read it from `.env` (`DATAWEBOT_API_KEY`), and never when `HOSTED=1`. A visitor's key (`X-Datawebot-Key` header) is used for that request only: never log, store, cache or return it. `.env`, `cache/`, `data/` and `*.db` must stay in `.gitignore`.
2. **Credits are limited. Don't call the live API casually.**
   - Build and test against `docs/samples/` and the example results first.
   - `src/datawebot.ts` caches finished responses in `cache/` when `DATAWEBOT_USE_CACHE=1`.
   - Live calls during development: at most 3–5 products per run, and always ask the user before running a live scan.
   - Tests must never hit the live API (stub `fetch`).
3. **Don't guess the datawebot API.** Parameter names and fields come from `docs/openapi.json`, `docs/discover.json` and `docs/samples/`. If something is missing, stop and ask.
4. **Fees come from `config/fees.json`.** Never hardcode fee numbers.
5. **Be honest in the UI.** Always show when data was read, label fees as estimates, label sponsored results, and never present an uncertain match as certain.
6. Write "datawebot" in lowercase everywhere.
7. UI text is in US English. Follow `docs/BRAND.md` (Indigo #4F46E5, Amber #F59E0B, Mist #EEF0FF, Ink #18181B; Space Grotesk + Inter; logo files only, never retyped).
8. **Do not push to GitHub unless the user explicitly says so.**

## datawebot API notes

- REST base URL: `https://api.datawebot.com`, Bearer auth.
- `POST /v1/requests` with `capability` `search` | `product`; `GET /v1/requests/{id}` finishes a `working` request (free); `GET /v1/account` balance (free).
- Costs: search 5 credits on one site (never use `site: "any"`, 25); product page 2 credits on Walmart, 1 on Target and Amazon (`GET /v1/sites`; a read with a lower `max_credits` is refused with `price_exceeds_max`, free). Failed requests are free.
- The demo replays a recorded real scan (`public/demo/scan-*.json`) through `runScan`: no live calls. Record a new one only with the user's OK, and strip `credits_left` and request ids.
- `402` = out of credits (show `buy_url`); `429` = wait for `Retry-After`; `working` = poll after `check_after_seconds`; timeout/blocked = mark that product Error and continue.
- Prices are snapshots; datawebot keeps no price history. The watchlist builds its own.

## How to work

- Keep the app runnable after every change; keep business logic out of the server and the fee numbers out of the code.
- Small, readable code beats clever code; a new user must get it running in under 10 minutes.
- After each change, tell the user how to see it working (command + what to look for).

## Commands

```
bun install
bun run dev      # http://localhost:3000
bun test
```
