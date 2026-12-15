// Server tests. fetch is replaced by a stub, so these never reach the live datawebot API.
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const tmp = mkdtempSync(join(tmpdir(), "flipwise-test-"));
process.env.DATAWEBOT_API_KEY = "dwb_test_key_not_real";
process.env.DATAWEBOT_USE_CACHE = "1";
process.env.FLIPWISE_CACHE_DIR = join(tmp, "cache");

const sent: { url: string; init: RequestInit }[] = [];
let reply: () => Response = () => Response.json({ status: "done", products: [], meta: { credits_used: 5, credits_left: 995 } });
const realFetch = globalThis.fetch;

let app: { request: (path: string, init?: RequestInit) => Promise<Response> | Response };

beforeAll(async () => {
  globalThis.fetch = (async (url: string, init: RequestInit) => { sent.push({ url: String(url), init }); return reply(); }) as any;
  // config is shared by every test file, so set the mode explicitly (local, with a server key)
  const { config, loadConfig } = await import("../src/config");
  Object.assign(config, loadConfig({ ...process.env, HOSTED: "", DATAWEBOT_API_KEY: "dwb_test_key_not_real", DATAWEBOT_USE_CACHE: "1", FLIPWISE_CACHE_DIR: join(tmp, "cache") }));
  const { openStore } = await import("../src/store");
  const { createApp } = await import("../src/app");
  openStore(":memory:");
  app = createApp();
});
afterAll(() => { globalThis.fetch = realFetch; rmSync(tmp, { recursive: true, force: true }); });

const post = (path: string, body: unknown) => app.request(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

describe("datawebot proxy", () => {
  test("search_products becomes POST /v1/requests with capability search and the key in the header", async () => {
    sent.length = 0;
    const res = await post("/api/dw/search_products", { query: "lego classic", site: "walmart.com", country: "US", limit: 20, max_credits: 5, extra: "dropped" });
    expect(res.status).toBe(200);
    expect(sent.length).toBe(1);
    expect(sent[0].url).toBe("https://api.datawebot.com/v1/requests");
    expect((sent[0].init.headers as any).Authorization).toBe("Bearer dwb_test_key_not_real");
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ capability: "search", query: "lego classic", site: "walmart.com", country: "US", limit: 20, max_credits: 5 });
  });

  test("an identical request is answered from cache/ and reports 0 credits", async () => {
    sent.length = 0;
    const res = await post("/api/dw/search_products", { query: "lego classic", site: "walmart.com", country: "US", limit: 20, max_credits: 5 });
    const body = await res.json();
    expect(sent.length).toBe(0);
    expect(res.headers.get("X-Flipwise-Cache")).toBe("hit");
    expect(body.meta.credits_used).toBe(0);
    expect(body.meta.credits_left).toBeUndefined();
  });

  test("get_product maps to capability product", async () => {
    sent.length = 0;
    reply = () => Response.json({ status: "done", product: { title: "x" }, meta: { credits_used: 1 } });
    await post("/api/dw/get_product", { product_id: "abc", max_credits: 1 });
    expect(JSON.parse(String(sent[0].init.body))).toEqual({ capability: "product", product_id: "abc", max_credits: 1 });
  });

  test("get_results only accepts a request id and uses GET", async () => {
    expect((await post("/api/dw/get_results", { request_id: "../account" })).status).toBe(400);
    sent.length = 0;
    reply = () => Response.json({ status: "working", request_id: "0f8fad5b-d9cb-469f-a165-70867728950e", check_after_seconds: 3 });
    await post("/api/dw/get_results", { request_id: "0f8fad5b-d9cb-469f-a165-70867728950e" });
    expect(sent[0].url).toBe("https://api.datawebot.com/v1/requests/0f8fad5b-d9cb-469f-a165-70867728950e");
    expect(sent[0].init.method).toBe("GET");
  });

  test("402 and 429 pass through with datawebot's error body and Retry-After", async () => {
    reply = () => Response.json({ error: { code: "insufficient_credits", message: "Out of credits", retryable: false, buy_url: "https://datawebot.com/billing" } }, { status: 402 });
    const r402 = await post("/api/dw/get_product", { product_id: "zzz", max_credits: 1 });
    expect(r402.status).toBe(402);
    expect((await r402.json()).error.code).toBe("insufficient_credits");
    reply = () => Response.json({ error: { code: "rate_limited", message: "Slow down", retryable: true } }, { status: 429, headers: { "Retry-After": "7" } });
    const r429 = await post("/api/dw/get_product", { product_id: "yyy", max_credits: 1 });
    expect(r429.status).toBe(429);
    expect((await r429.json()).error.retry_after).toBe(7);
  });

  test("unknown tools are refused", async () => {
    expect((await post("/api/dw/submit_job", {})).status).toBe(404);
  });
});

describe("fees and watchlist", () => {
  test("/api/fees serves config/fees.json", async () => {
    const f = await (await app.request("/api/fees")).json();
    expect(f.referral.categories.toys_games).toBeDefined();
  });

  test("watchlist add, update, list and remove", async () => {
    const put = await app.request("/api/watch/w123", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ title: "Toy", buy: 10 }) });
    expect(put.status).toBe(200);
    await app.request("/api/watch/w123", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ buy: 8 }) });
    const list = await (await app.request("/api/watch")).json();
    expect(list.items).toEqual([{ title: "Toy", buy: 8, _id: "w123" }]);
    await app.request("/api/watch/w123", { method: "DELETE" });
    expect((await (await app.request("/api/watch")).json()).items).toEqual([]);
  });

  test("recent scans: save, list newest first, reopen, delete", async () => {
    const save = (q: string) => post("/api/scans", { summary: { query: q, good: 1 }, results: [{ id: "w1", title: q }] });
    const a = await (await save("lego")).json();
    await Bun.sleep(5);
    await save("nerf");
    const list = (await (await app.request("/api/scans")).json()).items;
    expect(list.map((s: any) => s.query)).toEqual(["nerf", "lego"]);
    const one = await (await app.request(`/api/scans/${a.id}`)).json();
    expect(one.results).toEqual([{ id: "w1", title: "lego" }]);
    await app.request(`/api/scans/${a.id}`, { method: "DELETE" });
    expect((await app.request(`/api/scans/${a.id}`)).status).toBe(404);
    expect((await post("/api/scans", { summary: "x" })).status).toBe(400);
  });

  test("the landing page is at / and the app at /app", async () => {
    expect(await (await app.request("/")).text()).toContain("Buy low.");
    expect(await (await app.request("/app")).text()).toContain('id="scanForm"');
  });

  test("health never reveals the key", async () => {
    const text = await (await app.request("/api/health")).text();
    expect(text).not.toContain("dwb_");
    expect(JSON.parse(text).has_key).toBe(true);
  });
});
