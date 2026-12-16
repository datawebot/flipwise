// Hosted mode (HOSTED=1): no server key, bring-your-own-key, nothing shared between visitors.
// fetch is replaced by a stub, so these never reach the live datawebot API.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadApp } from "./load-app";

const tmp = mkdtempSync(join(tmpdir(), "flipwise-hosted-"));
const OWNER_KEY = "dwb_owner_secret_must_never_be_used";
const VISITOR_A = "dwb_visitor_a_not_real_123";
const VISITOR_B = "dwb_visitor_b_not_real_456";

const sent: { url: string; init: RequestInit }[] = [];
let reply: (init: RequestInit) => Response = () => Response.json({ status: "done", products: [{ title: "Toy" }], meta: { credits_used: 5, credits_left: 995 } });
const realFetch = globalThis.fetch;
let saved: any;
let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };
let config: any;

beforeAll(async () => {
  globalThis.fetch = (async (url: string, init: RequestInit) => { sent.push({ url: String(url), init }); return reply(init); }) as any;
  const cfg = await import("../src/config");
  config = cfg.config;
  saved = { ...config };
  // the owner's key is in the environment, as it would be if .env were present: hosted mode must ignore it
  Object.assign(config, cfg.loadConfig({ HOSTED: "1", DATAWEBOT_API_KEY: OWNER_KEY, DATAWEBOT_USE_CACHE: "1", FLIPWISE_CACHE_DIR: join(tmp, "cache") }));
  const { openStore } = await import("../src/store");
  const { createApp } = await import("../src/app");
  openStore(":memory:");
  app = createApp();
});
afterAll(() => { Object.assign(config, saved); globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

const post = (path: string, body: unknown, key?: string, extra: Record<string, string> = {}) =>
  app.request(path, { method: "POST", headers: { "Content-Type": "application/json", ...(key ? { "X-Datawebot-Key": key } : {}), ...extra }, body: JSON.stringify(body) });
const authOf = (i: number) => (sent[i].init.headers as any).Authorization;
const fullText = async (res: Response) => JSON.stringify([...res.headers.entries()]) + (await res.text());

describe("hosted mode ignores the server key", () => {
  test("DATAWEBOT_API_KEY is not read when HOSTED=1", async () => {
    const { loadConfig } = await import("../src/config");
    expect(loadConfig({ HOSTED: "1", DATAWEBOT_API_KEY: OWNER_KEY }).apiKey).toBe("");
    expect(loadConfig({ DATAWEBOT_API_KEY: OWNER_KEY }).apiKey).toBe(OWNER_KEY); // local mode unchanged
    const h = await (await app.request("/api/health")).json();
    expect(h).toMatchObject({ hosted: true, has_key: false });
  });

  test("a live call without a visitor key is refused with a clear message and never reaches datawebot", async () => {
    sent.length = 0;
    const res = await post("/api/dw/search_products", { query: "lego", site: "walmart.com" });
    expect(res.status).toBe(401);
    const body = await res.json();
    expect(body.error.code).toBe("no_api_key");
    expect(body.error.message).toContain("datawebot.com");
    const acc = await app.request("/api/account");
    expect(acc.status).toBe(401);
    expect(sent.length).toBe(0);
  });

  test("a malformed key is refused", async () => {
    expect((await post("/api/dw/search_products", { query: "x" }, "short")).status).toBe(400);
  });

  test("the visitor's key is used for that request, never the owner's", async () => {
    sent.length = 0;
    reply = () => Response.json({ status: "done", products: [], meta: { credits_used: 5, credits_left: 42 } });
    await post("/api/dw/search_products", { query: "nerf", site: "walmart.com" }, VISITOR_A);
    await app.request("/api/account", { headers: { "X-Datawebot-Key": VISITOR_B } });
    expect(authOf(0)).toBe(`Bearer ${VISITOR_A}`);
    expect(authOf(1)).toBe(`Bearer ${VISITOR_B}`);
    expect(JSON.stringify(sent)).not.toContain(OWNER_KEY);
  });
});

describe("the key never appears in responses or the cache", () => {
  test("even if datawebot quoted the key back, it is redacted", async () => {
    reply = (init) => Response.json({ error: { code: "invalid_key", message: `Key ${(init.headers as any).Authorization.slice(7)} is not valid`, retryable: false } }, { status: 401 });
    const res = await post("/api/dw/get_product", { product_id: "p1" }, VISITOR_A);
    expect(res.status).toBe(401);
    const text = await fullText(res);
    expect(text).not.toContain(VISITOR_A);
    expect(text).toContain("[redacted]");
  });

  test("search answers are cached without key or balance, and shared harmlessly", async () => {
    sent.length = 0;
    reply = () => Response.json({ status: "done", products: [{ title: "Brick box" }], meta: { credits_used: 5, credits_left: 777 } });
    const a = await post("/api/dw/search_products", { query: "lego classic", site: "walmart.com" }, VISITOR_A);
    expect(await fullText(a)).not.toContain(VISITOR_A);
    const b = await post("/api/dw/search_products", { query: "lego classic", site: "walmart.com" }, VISITOR_B);
    expect(sent.length).toBe(1); // B's identical search came from the cache
    expect(b.headers.get("X-Flipwise-Cache")).toBe("hit");
    const bb = await b.json();
    expect(bb.meta.credits_left).toBeUndefined(); // A's balance is not shown to B
    expect(bb.meta.credits_used).toBe(0);
    const files = readdirSync(join(tmp, "cache"));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const text = readFileSync(join(tmp, "cache", f), "utf8");
      for (const k of [VISITOR_A, VISITOR_B, OWNER_KEY, "dwb_"]) expect(text).not.toContain(k);
      expect(text).not.toContain("credits_left");
    }
  });

  test("get_results (one visitor's request) is never cached in hosted mode", async () => {
    sent.length = 0;
    reply = () => Response.json({ status: "done", products: [] });
    const id = "0f8fad5b-d9cb-469f-a165-70867728950e";
    await post("/api/dw/get_results", { request_id: id }, VISITOR_A);
    const r = await post("/api/dw/get_results", { request_id: id }, VISITOR_B);
    expect(sent.length).toBe(2);
    expect(r.headers.get("X-Flipwise-Cache")).toBeNull();
  });
});

describe("per-visitor data isolation", () => {
  test("server-side watchlist, preferences and recent scans are switched off", async () => {
    const { setWatch, setPrefs, addScan } = await import("../src/store");
    // rows that a local user saved: a hosted visitor must not see them
    setWatch("w1", { title: "Someone else's toy" });
    setPrefs({ autoRecheck: true });
    addScan({ query: "private" }, []);
    for (const [method, path] of [["GET", "/api/watch"], ["PUT", "/api/watch/w2"], ["GET", "/api/prefs"], ["PUT", "/api/prefs"], ["GET", "/api/scans"], ["POST", "/api/scans"]]) {
      const res = await app.request(path, { method, headers: { "Content-Type": "application/json" }, body: method === "GET" ? undefined : "{}" });
      expect(res.status).toBe(404);
      const text = await res.text();
      expect(JSON.parse(text).error.code).toBe("browser_storage");
      expect(text).not.toContain("Someone else");
      expect(text).not.toContain("private");
    }
  });

  test("in the browser, each visitor's data lives in their own localStorage", () => {
    const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
    const a = loadApp(store()), b = loadApp(store());
    a.browserApi("PUT", "/api/watch/w1", { title: "Toy", buy: 10 });
    a.browserApi("PATCH", "/api/watch/w1", { buy: 8 });
    expect(a.browserApi("GET", "/api/watch").items).toEqual([{ title: "Toy", buy: 8, _id: "w1" }]);
    expect(b.browserApi("GET", "/api/watch").items).toEqual([]);
    const s = a.browserApi("POST", "/api/scans", { summary: { label: "lego" }, results: [{ id: "x" }] });
    expect(a.browserApi("GET", "/api/scans/" + s.id).results).toEqual([{ id: "x" }]);
    expect(b.browserApi("GET", "/api/scans").items).toEqual([]);
    a.browserApi("PUT", "/api/prefs", { autoRecheck: true });
    expect(b.browserApi("GET", "/api/prefs")).toEqual({});
  });
});

describe("abuse limits", () => {
  test("live endpoints are rate limited per IP", async () => {
    config.rateLimitPerMinute = 3;
    try {
      reply = () => Response.json({ status: "done", products: [] });
      const ip = (n: string) => ({ "X-Forwarded-For": `203.0.113.${n}` });
      for (let i = 0; i < 3; i++) expect((await post("/api/dw/get_product", { product_id: "r" + i }, VISITOR_A, ip("7"))).status).toBe(200);
      const blocked = await post("/api/dw/get_product", { product_id: "r9" }, VISITOR_A, ip("7"));
      expect(blocked.status).toBe(429);
      expect(Number(blocked.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect((await blocked.json()).error.retry_after).toBeGreaterThan(0);
      expect((await post("/api/dw/get_product", { product_id: "r9" }, VISITOR_A, ip("8"))).status).toBe(200);
    } finally { config.rateLimitPerMinute = 0; }
  });

  test("oversized request bodies are refused", async () => {
    const res = await post("/api/dw/search_products", { query: "x".repeat(40_000) }, VISITOR_A);
    expect(res.status).toBe(413);
  });
});
