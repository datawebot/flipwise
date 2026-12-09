// The Hono app: the JSON API under /api and the web UI from public/.
// Business rules (matching, fees, statuses) run in the browser (public/app.js); this server only
// holds the API key, talks to datawebot, serves the fee table and stores the watchlist.
import { Hono } from "hono";
import { serveStatic } from "hono/bun";
import { config, hasKey } from "./config";
import { callTool, DwInputError, getAccount, isTool } from "./datawebot";
import * as store from "./store";

const err = (code: string, message: string) => ({ error: { code, message, retryable: false } });

export function createApp() {
  const app = new Hono();

  // ---------- status ----------
  app.get("/api/health", (c) => c.json({ ok: true, has_key: hasKey(), use_cache: config.useCache, cache_ttl_minutes: config.cacheTtlMinutes }));

  // ---------- fees: always the file on disk, never a copy ----------
  app.get("/api/fees", async (c) => {
    const f = Bun.file(config.feesPath);
    if (!(await f.exists())) return c.json(err("fees_missing", `${config.feesPath} not found`), 500);
    return c.json(await f.json());
  });

  // ---------- datawebot ----------
  app.get("/api/account", async (c) => {
    const a = await getAccount();
    return c.json(a.body, a.status as any);
  });

  app.post("/api/dw/:tool", async (c) => {
    const tool = c.req.param("tool");
    if (!isTool(tool)) return c.json(err("unknown_tool", `Unknown tool ${tool}`), 404);
    let input: Record<string, unknown> = {};
    try { input = await c.req.json(); } catch { return c.json(err("bad_json", "Send a JSON body"), 400); }
    try {
      const a = await callTool(tool, input);
      const meta = a.body && a.body.meta;
      console.log(`[datawebot] ${tool} -> ${a.status}${a.cached ? " (cache)" : ""}${meta && meta.credits_used != null ? ` · ${meta.credits_used} cr` : ""}${a.body && a.body.status ? ` · ${a.body.status}` : ""}`);
      if (a.cached) c.header("X-Flipwise-Cache", "hit");
      return c.json(a.body, a.status as any);
    } catch (e) {
      if (e instanceof DwInputError) return c.json(err("bad_input", e.message), 400);
      throw e;
    }
  });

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
    return c.json(err("server_error", "Something went wrong on the local server."), 500);
  });

  // ---------- web UI: landing page at /, the app at /app ----------
  app.get("/app", serveStatic({ path: "./public/app.html" }));
  app.use("/*", serveStatic({ root: "./public" }));
  return app;
}
