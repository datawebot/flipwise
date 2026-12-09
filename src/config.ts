// Settings read from the environment. Bun loads .env automatically, so nothing here reads the file itself.
// The API key is only ever read here and sent in the Authorization header; it is never logged or returned.

const num = (v: string | undefined, fallback: number) => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export const config = {
  apiKey: (process.env.DATAWEBOT_API_KEY ?? "").trim(),
  baseUrl: (process.env.DATAWEBOT_BASE_URL ?? "https://api.datawebot.com").replace(/\/+$/, ""),
  // 1 = answer repeated identical requests from cache/ (saves credits while developing)
  useCache: process.env.DATAWEBOT_USE_CACHE === "1",
  // a cached answer older than this is read again from datawebot, so prices never get too stale
  cacheTtlMinutes: num(process.env.DATAWEBOT_CACHE_TTL_MINUTES, 60),
  port: num(process.env.PORT, 3000),
  // localhost only by default: the server holds your API key, so it should not be reachable from other machines
  host: process.env.HOST ?? "127.0.0.1",
  cacheDir: process.env.FLIPWISE_CACHE_DIR ?? "cache",
  dbPath: process.env.FLIPWISE_DB ?? "data/flipwise.db",
  feesPath: "config/fees.json",
};

export const hasKey = () => config.apiKey.length > 0;
