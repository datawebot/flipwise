# Contributing to Flipwise

Thanks for helping. Flipwise is small on purpose: a Bun + Hono server, one HTML page and no build step. Please keep it that way.

## Setup

```powershell
bun install
copy .env.example .env   # add your DATAWEBOT_API_KEY
bun run dev              # http://localhost:3000, reloads on change
bun test
```

## Rules

1. **Never commit an API key.** The key lives only in `.env` (`DATAWEBOT_API_KEY`). Keep it out of code, tests, docs, logs, screenshots and commit messages. `.env`, `cache/`, `data/` and `*.db` stay in `.gitignore`.
2. **Credits are real money.** Build and test with `docs/samples/` and the saved demo scan (**Saved real scan (free)**). Keep live test scans to 3–5 products. Tests must never call the live API (`tests/server.test.ts` stubs `fetch`).
3. **Don't guess the datawebot API.** Endpoints, parameters and fields come from `docs/openapi.json`, `docs/discover.json` and `docs/samples/`. If something isn't there, ask.
4. **Fees come only from `config/fees.json`.** No fee number in code.
5. **Be honest in the UI.** Show when data was read, label fees as estimates, label sponsored results, and never present an uncertain match as certain.
6. Write "datawebot" in lowercase. UI text is in US English.
7. Follow the brand in [docs/BRAND.md](docs/BRAND.md).

## Where things go

| Change | File |
|---|---|
| A new datawebot call | `src/datawebot.ts` (whitelist its fields), then `public/app.js` |
| A new local endpoint | `src/app.ts`, plus a test in `tests/server.test.ts` |
| Matching, profit, statuses | `public/app.js`, plus a test in `tests/profit.test.ts`, and update `docs/STATUS-RULES.md` |
| Fee numbers | `config/fees.json` and `docs/FEES.md` |
| Look and feel | `public/styles.css` (brand tokens in `:root`) |

## Before you open a pull request

- [ ] `bun test` passes.
- [ ] The app starts with `bun run dev`, and **Saved real scan (free)** works without a key.
- [ ] If you touched the server or the key handling: `HOSTED=1 bun run start` still refuses live calls without a visitor key, and `tests/hosted.test.ts` passes.
- [ ] No key, `.env`, `cache/` or `data/` in the diff (`git diff --cached`).
- [ ] Docs updated if behavior changed.
