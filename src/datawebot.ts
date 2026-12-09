// All calls to the datawebot REST API (docs/openapi.json). The browser never sees the API key:
// it asks this server, which adds the key, keeps answers in cache/ and passes datawebot's own errors back.
//
// The browser speaks in the same three "tools" as the datawebot MCP server. POST /v1/requests is the
// router those MCP tools use, so the answers have the same shape:
//   search_products -> POST /v1/requests {capability: "search", ...}
//   get_product     -> POST /v1/requests {capability: "product", ...}
//   get_results     -> GET  /v1/requests/{id}           (free; finishes a request that answered "working")
import { createHash } from "node:crypto";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { config, hasKey } from "./config";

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
const cacheFile = (call: Call) =>
  join(config.cacheDir, createHash("sha256").update(`${call.method} ${call.path} ${JSON.stringify(call.body ?? null)}`).digest("hex").slice(0, 32) + ".json");

async function readCache(call: Call): Promise<any | null> {
  if (!config.useCache) return null;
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
  if (!body || body.status !== "done") return;
  try {
    await mkdir(config.cacheDir, { recursive: true });
    await Bun.write(cacheFile(call), JSON.stringify({ saved_at: new Date().toISOString(), request: { method: call.method, path: call.path, body: call.body ?? null }, body }, null, 2));
  } catch {
    // a cache that can't be written only costs credits later; the answer itself is still good
  }
}

// ---------- HTTP ----------
async function send(call: Call): Promise<DwAnswer> {
  if (!hasKey()) return { status: 503, body: errorBody("no_api_key", "No datawebot API key. Add DATAWEBOT_API_KEY to .env and restart the server."), cached: false };
  let res: Response;
  try {
    res = await fetch(config.baseUrl + call.path, {
      method: call.method,
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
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
  try { body = await res.json(); } catch { body = null; }
  if (!body || typeof body !== "object") body = errorBody("bad_response", `datawebot answered ${res.status} without JSON.`, res.status >= 500);
  // 429: datawebot says how long to wait; pass it on so the browser can wait
  const ra = Number(res.headers.get("retry-after"));
  if (res.status === 429 && body.error && body.error.retry_after == null && Number.isFinite(ra)) body.error.retry_after = ra;
  return { status: res.status, body, cached: false };
}

export async function callTool(tool: string, input: Record<string, unknown>): Promise<DwAnswer> {
  const call = TOOLS[tool](input || {});
  const hit = await readCache(call);
  if (hit) {
    // a cached answer cost nothing now; its credits_left is from when it was read, so it is dropped
    const meta = { ...(hit.meta || {}), credits_used: 0, from_cache: true };
    delete meta.credits_left;
    return { status: 200, body: { ...hit, meta }, cached: true };
  }
  const ans = await send(call);
  if (ans.status === 200) await writeCache(call, ans.body);
  return ans;
}

// wallet balance; free, never cached
export const getAccount = () => send({ method: "GET", path: "/v1/account" });
