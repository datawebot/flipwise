// Settings read from the environment. Bun loads .env automatically, so nothing here reads the file itself.
// The API key is only ever read here and sent in the Authorization header; it is never logged or returned.
//
// Two modes:
//   local  (default)   the server holds one key from .env (DATAWEBOT_API_KEY) and listens on 127.0.0.1
//   hosted (HOSTED=1)  the server holds NO key: each visitor sends their own key with each request
//                      (X-Datawebot-Key header), and the watchlist, preferences and recent scans stay in
//                      the visitor's browser. DATAWEBOT_API_KEY is ignored even if it is set.

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return v != null && v !== "" && Number.isFinite(n) && n >= 0 ? n : fallback;
};

export function loadConfig(env: Record<string, string | undefined> = process.env) {
  const hosted = env.HOSTED === "1" || env.HOSTED === "true";
  return {
    hosted,
    // hosted: never read a server-side key, so visitors can't spend the owner's credits
    apiKey: hosted ? "" : (env.DATAWEBOT_API_KEY ?? "").trim(),
    baseUrl: (env.DATAWEBOT_BASE_URL ?? "https://api.datawebot.com").replace(/\/+$/, ""),
    // 1 = answer repeated identical requests from cache/ (saves credits while developing)
    useCache: env.DATAWEBOT_USE_CACHE === "1",
    // a cached answer older than this is read again from datawebot, so prices never get too stale
    cacheTtlMinutes: num(env.DATAWEBOT_CACHE_TTL_MINUTES, 60),
    port: num(env.PORT, 3000),
    // localhost only by default: a local server holds your API key, so it should not be reachable from other machines
    host: env.HOST || "127.0.0.1",
    cacheDir: env.FLIPWISE_CACHE_DIR ?? "cache",
    dbPath: env.FLIPWISE_DB ?? "data/flipwise.db",
    feesPath: "config/fees.json",
    // abuse limits: live datawebot calls per client IP per minute (0 = off), and the largest request body
    rateLimitPerMinute: num(env.RATE_LIMIT_PER_MINUTE, hosted ? 120 : 0),
    maxBodyBytes: num(env.MAX_BODY_BYTES, 6_000_000),
    // header that carries the real client IP behind a proxy you trust (e.g. cf-connecting-ip); otherwise
    // the last X-Forwarded-For entry (the one Cloud Run's front end adds) or the socket address is used
    clientIpHeader: (env.CLIENT_IP_HEADER ?? "").trim().toLowerCase(),
  };
}

export type Config = ReturnType<typeof loadConfig>;

// one shared object; tests may Object.assign(config, loadConfig({...})) to switch modes
export const config: Config = loadConfig();

export const hasKey = () => config.apiKey.length > 0;
