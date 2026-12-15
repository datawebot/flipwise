// The Hono app: the JSON API under /api and the web UI from public/.
// Business rules (matching, fees, statuses) run in the browser (public/app.js); this server only
// adds the API key, talks to datawebot, serves the fee table and (local mode) stores the watchlist.
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { serveStatic } from "hono/bun";
import { config, hasKey } from "./config";
import { callTool, DwInputError, getAccount, isTool } from "./datawebot";
import * as store from "./store";

const err = (code: string, message: string, extra: Record<string, unknown> = {}) => ({ error: { code, message, retryable: false, ...extra } });

// hosted mode: the visitor's own datawebot key, sent with each request over HTTPS
export const KEY_HEADER = "X-Datawebot-Key";
const KEY_RE = /^[\x21-\x7e]{8,256}$/; // printable ASCII, no spaces: a key, not a header injection

// The key for this request: the .env key locally, the visitor's header in hosted mode (never the .env key).
// Returns null when a hosted visitor sent something that can't be a key.
function requestKey(c: Context): string | null {
  if (!config.hosted) return config.apiKey;
  const k = (c.req.header(KEY_HEADER) ?? "").trim();
  if (!k) return "";
  return KEY_RE.test(k) ? k : null;
}
const badKey = (c: Context) => c.json(err("bad_api_key", "That doesn't look like a datawebot API key. Copy it again from your datawebot account."), 400);

// The client IP for the rate limit. Behind Cloud Run the last X-Forwarded-For entry is the one Google's
// front end added (earlier entries can be typed by anyone); CLIENT_IP_HEADER names a header from a proxy you trust.
function clientIp(c: Context): string {
  if (config.clientIpHeader) { const v = c.req.header(config.clientIpHeader); if (v) return v.trim(); }
  const xff = c.req.header("x-forwarded-for");
  if (xff) { const parts = xff.split(",").map((s) => s.trim()).filter(Boolean); if (parts.length) return parts[parts.length - 1]; }
  const env = c.env as any;
  try { return env?.requestIP?.(c.req.raw)?.address ?? "unknown"; } catch { return "unknown"; }
}

// Fixed one-minute window per IP, in memory (each Cloud Run instance counts on its own; good enough to stop a loop).
function rateLimiter() {
  const hits = new Map<string, { start: number; n: number }>();
  return async (c: Context, next: () => Promise<void>) => {
    const limit = config.rateLimitPerMinute;
    if (!limit) return next();
    const now = Date.now(), ip = clientIp(c);
    if (hits.size > 10_000) for (const [k, v] of hits) if (now - v.start >= 60_000) hits.delete(k);
    let h = hits.get(ip);
    if (!h || now - h.start >= 60_000) { h = { start: now, n: 0 }; hits.set(ip, h); }
    if (++h.n > limit) {
      const wait = Math.max(1, Math.ceil((h.start + 60_000 - now) / 1000));
      c.header("Retry-After", String(wait));
      return c.json({ error: { code: "rate_limited", message: `Too many requests. Wait ${wait} seconds and try again.`, retryable: true, retry_after: wait } }, 429);
    }
    return next();
  };
}

export function createApp() {
  const app = new Hono();

  // ---------- limits and headers for the API ----------
  const tooLarge = (c: Context) => c.json(err("too_large", "The request is too large."), 413);
  app.use("/api/dw/*", bodyLimit({ maxSize: 32 * 1024, onError: tooLarge }));
  app.use("/api/*", async (c, next) => bodyLimit({ maxSize: config.maxBodyBytes, onError: tooLarge })(c, next));
  app.use("/api/*", async (c, next) => { await next(); c.header("Cache-Control", "no-store"); });
  const limit = rateLimiter();
  app.use("/api/dw/*", limit);
  app.use("/api/account", limit);

  // ---------- status ----------
  // hosted: tells the browser to ask the visitor for their own key and keep its data in the browser
  app.get("/api/health", (c) => c.json({ ok: true, hosted: config.hosted, has_key: hasKey(), use_cache: config.useCache, cache_ttl_minutes: config.cacheTtlMinutes }));

  // ---------- fees: always the file on disk, never a copy ----------
  app.get("/api/fees", async (c) => {
    const f = Bun.file(config.feesPath);
    if (!(await f.exists())) return c.json(err("fees_missing", `${config.feesPath} not found`), 500);
    return c.json(await f.json());
  });

  // ---------- datawebot ----------
  app.get("/api/account", async (c) => {
    const key = requestKey(c);
    if (key === null) return badKey(c);
    const a = await getAccount(key);
    return c.json(a.body, a.status as any);
  });

  app.post("/api/dw/:tool", async (c) => {
    const tool = c.req.param("tool");
    if (!isTool(tool)) return c.json(err("unknown_tool", `Unknown tool ${tool}`), 404);
    const key = requestKey(c);
    if (key === null) return badKey(c);
    let input: Record<string, unknown> = {};
    try { input = await c.req.json(); } catch { return c.json(err("bad_json", "Send a JSON body"), 400); }
    try {
      const a = await callTool(tool, input, key);
      const meta = a.body && a.body.meta;
      console.log(`[datawebot] ${tool} -> ${a.status}${a.cached ? " (cache)" : ""}${meta && meta.credits_used != null ? ` · ${meta.credits_used} cr` : ""}${a.body && a.body.status ? ` · ${a.body.status}` : ""}`);
      if (a.cached) c.header("X-Flipwise-Cache", "hit");
      return c.json(a.body, a.status as any);
    } catch (e) {
      if (e instanceof DwInputError) return c.json(err("bad_input", e.message), 400);
      throw e;
    }
  });

  // ---------- hosted: no shared server-side data ----------
  // Every visitor would share one SQLite file, so in hosted mode the watchlist, preferences and recent
  // scans live in the visitor's own browser (localStorage) and these routes are switched off.
  const browserOnly = async (c: Context, next: () => Promise<void>) =>
    config.hosted ? c.json(err("browser_storage", "In the hosted version your watchlist, preferences and recent scans are kept in your browser, not on the server."), 404) : next();
  for (const p of ["/api/watch", "/api/watch/*", "/api/prefs", "/api/scans", "/api/scans/*"]) app.use(p, browserOnly);

  // ---------- watchlist ----------
  const validId = (id: string) => store.ID_RE.test(id);
  app.get("/api/watch", (c) => c.json({ items: store.listWatch() }));
  app.put("/api/watch/:id", async (c) => {
    const id = c.req.param("id");
    if (!validId(id)) return c.json(err("bad_id", "Invalid id"), 400);
    const r = store.setWatch(id, await c.req.json());
    return r.ok ? c.json({ ok: true }) : c.json(err(r.code, "The watchlist is full. Remove some products first."), 409);
  });
  app.patch("/api/watch/:id", async (c) => {
    const id = c.req.param("id");
    if (!validId(id)) return c.json(err("bad_id", "Invalid id"), 400);
    const r = store.patchWatch(id, await c.req.json());
    return r.ok ? c.json({ ok: true }) : c.json(err(r.code, "That product is not on the watchlist."), 404);
  });
  app.delete("/api/watch/:id", (c) => {
    const id = c.req.param("id");
    if (!validId(id)) return c.json(err("bad_id", "Invalid id"), 400);
    store.deleteWatch(id);
    return c.json({ ok: true });
  });

  // ---------- preferences ----------
  app.get("/api/prefs", (c) => c.json(store.getPrefs()));
  app.put("/api/prefs", async (c) => {
    store.setPrefs(await c.req.json());
    return c.json({ ok: true });
  });

  // ---------- recent scans ----------
  app.get("/api/scans", (c) => c.json({ items: store.listScans() }));
  app.get("/api/scans/:id", (c) => {
    const s = store.getScan(c.req.param("id"));
    return s ? c.json(s) : c.json(err("not_found", "That scan is no longer saved."), 404);
  });
  app.post("/api/scans", async (c) => {
    const text = await c.req.text();
    if (text.length > 5_000_000) return c.json(err("too_large", "This scan is too large to save."), 413);
    let body: any;
    try { body = JSON.parse(text); } catch { return c.json(err("bad_json", "Send a JSON body"), 400); }
    if (!body || typeof body.summary !== "object" || !Array.isArray(body.results)) return c.json(err("bad_input", "Send {summary, results}"), 400);
    return c.json(store.addScan(body.summary, body.results));
  });
  app.delete("/api/scans/:id", (c) => {
    store.deleteScan(c.req.param("id"));
    return c.json({ ok: true });
  });

  app.notFound((c) => (c.req.path.startsWith("/api/") ? c.json(err("not_found", "No such endpoint"), 404) : c.text("Not found", 404)));
  app.onError((e, c) => {
    console.error("[server]", e && (e as Error).message);
    return c.json(err("server_error", "Something went wrong on the Flipwise server."), 500);
  });

  // ---------- web UI: landing page at /, the app at /app ----------
  app.get("/app", serveStatic({ path: "./public/app.html" }));
  app.use("/*", serveStatic({ root: "./public" }));
  return app;
}
