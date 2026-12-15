// All calls to the datawebot REST API (docs/openapi.json). The browser asks this server, which adds the
// key, keeps answers in cache/ and passes datawebot's own errors back.
// Local mode: the key is the one in .env and the browser never sees it.
// Hosted mode: the key is the visitor's own, passed in for one request only. It is used for the
// Authorization header and nothing else: never logged, stored, cached, hashed into a cache key or returned.
//
// The browser speaks in the same three "tools" as the datawebot MCP server. POST /v1/requests is the
// router those MCP tools use, so the answers have the same shape:
//   search_products -> POST /v1/requests {capability: "search", ...}
//   get_product     -> POST /v1/requests {capability: "product", ...}
//   get_results     -> GET  /v1/requests/{id}           (free; finishes a request that answered "working")
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { config } from "./config";

export type DwAnswer = { status: number; body: any; cached: boolean };

type Call = { method: "GET" | "POST"; path: string; body?: Record<string, unknown> };

const pick = (input: Record<string, unknown>, keys: string[]) => {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (input[k] !== undefined && input[k] !== null && input[k] !== "") out[k] = input[k];
  return out;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// only these fields reach datawebot, so the browser can't send anything the app doesn't use
const TOOLS: Record<string, (input: Record<string, unknown>) => Call> = {
  search_products: (i) => ({
    method: "POST",
    path: "/v1/requests",
    body: { capability: "search", ...pick(i, ["query", "site", "country", "limit", "max_credits", "request_key"]) },
  }),
  get_product: (i) => ({
    method: "POST",
    path: "/v1/requests",
    body: { capability: "product", ...pick(i, ["url", "product_id", "country", "max_credits", "request_key"]) },
  }),
  get_results: (i) => {
    const id = String(i.request_id ?? "");
    if (!UUID.test(id)) throw new DwInputError("request_id must be the id datawebot returned");
    const cursor = i.cursor ? `?cursor=${encodeURIComponent(String(i.cursor))}` : "";
    return { method: "GET", path: `/v1/requests/${id}${cursor}` };
  },
};

export class DwInputError extends Error {}

export const isTool = (name: string) => Object.hasOwn(TOOLS, name);

const errorBody = (code: string, message: string, retryable = false) => ({ error: { code, message, retryable } });

// ---------- cache ----------
// The cache key is the datawebot request only (method, path, whitelisted body), never the API key, and a
// cache file holds the request and datawebot's answer, never the key. Search and product answers are public
// retail data, so in hosted mode one visitor's cached answer may serve another (that saves credits and is
// harmless). The two answers that are about one account are never cached: the balance (getAccount) and, in
// hosted mode, get_results (a request id belongs to the visitor who made it). credits_left is removed before
// writing, so no visitor's balance lands in a cache file.
const cacheable = (call: Call) => config.useCache && !(config.hosted && call.method === "GET");

const cacheFile = (call: Call) =>
  join(config.cacheDir, createHash("sha256").update(`${call.method} ${call.path} ${JSON.stringify(call.body ?? null)}`).digest("hex").slice(0, 32) + ".json");

async function readCache(call: Call): Promise<any | null> {
  if (!cacheable(call)) return null;
  const f = Bun.file(cacheFile(call));
  if (!(await f.exists())) return null;
  try {
    const saved = await f.json();
    const ageMin = (Date.now() - Date.parse(saved.saved_at)) / 60000;
    if (!(ageMin <= config.cacheTtlMinutes)) return null;
    return saved.body;
  } catch {
    return null;
  }
}

async function writeCache(call: Call, body: any) {
  // only finished answers are kept; "working" and failures are always asked again
  if (!cacheable(call) || !body || body.status !== "done") return;
  const meta = body.meta && typeof body.meta === "object" ? { ...body.meta } : undefined;
  if (meta) delete meta.credits_left;
  const saved = meta ? { ...body, meta } : body;
  try {
    await mkdir(config.cacheDir, { recursive: true });
    await Bun.write(cacheFile(call), JSON.stringify({ saved_at: new Date().toISOString(), request: { method: call.method, path: call.path, body: call.body ?? null }, body: saved }, null, 2));
  } catch {
    // a cache that can't be written only costs credits later; the answer itself is still good
  }
}

// ---------- HTTP ----------
export const noKeyAnswer = (): DwAnswer =>
  config.hosted
    ? { status: 401, body: errorBody("no_api_key", "Add your datawebot API key to run live scans (Add your key, top right). Get a key at https://www.datawebot.com. The saved demo scan works without a key."), cached: false }
    : { status: 503, body: errorBody("no_api_key", "No datawebot API key. Add DATAWEBOT_API_KEY to .env and restart the server."), cached: false };

async function send(call: Call, key: string): Promise<DwAnswer> {
  if (!key) return noKeyAnswer();
  let res: Response;
  try {
    res = await fetch(config.baseUrl + call.path, {
      method: call.method,
      headers: {
        Authorization: `Bearer ${key}`,
        Accept: "application/json",
        ...(call.body ? { "Content-Type": "application/json" } : {}),
        "User-Agent": "flipwise/1.0",
      },
      body: call.body ? JSON.stringify(call.body) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
  } catch (e: any) {
    const timeout = e && (e.name === "TimeoutError" || e.name === "AbortError");
    return { status: 504, body: errorBody(timeout ? "timeout" : "network_error", timeout ? "datawebot did not answer within 60 seconds." : "Could not reach datawebot. Check your internet connection.", true), cached: false };
  }
  let body: any = null;
  try {
    // defensive: if an answer ever quoted the key back, it must not reach the browser or the cache
    const text = (await res.text()).split(key).join("[redacted]");
    body = JSON.parse(text);
  } catch { body = null; }
  if (!body || typeof body !== "object") body = errorBody("bad_response", `datawebot answered ${res.status} without JSON.`, res.status >= 500);
  // 429: datawebot says how long to wait; pass it on so the browser can wait
  const ra = Number(res.headers.get("retry-after"));
  if (res.status === 429 && body.error && body.error.retry_after == null && Number.isFinite(ra)) body.error.retry_after = ra;
  return { status: res.status, body, cached: false };
}

// key: the key for this one request (.env key locally, the visitor's key when hosted)
export async function callTool(tool: string, input: Record<string, unknown>, key: string): Promise<DwAnswer> {
  if (!key) return noKeyAnswer();
  const call = TOOLS[tool](input || {});
  const hit = await readCache(call);
  if (hit) {
    // a cached answer cost nothing now; its credits_left is from when it was read, so it is dropped
    const meta = { ...(hit.meta || {}), credits_used: 0, from_cache: true };
    delete meta.credits_left;
    return { status: 200, body: { ...hit, meta }, cached: true };
  }
  const ans = await send(call, key);
  if (ans.status === 200) await writeCache(call, ans.body);
  return ans;
}

// wallet balance; free, never cached
export const getAccount = (key: string) => send({ method: "GET", path: "/v1/account" }, key);
