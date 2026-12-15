// Start Flipwise: `bun run dev` (reloads on change) or `bun run start`.
import { createApp } from "./app";
import { config, hasKey } from "./config";
import { openStore } from "./store";

// hosted mode keeps no per-user data on the server, so there is no database to open
if (!config.hosted) openStore();
const app = createApp();

const server = Bun.serve({ port: config.port, hostname: config.host, fetch: app.fetch, maxRequestBodySize: config.maxBodyBytes });

const shown = server.hostname === "127.0.0.1" ? "localhost" : server.hostname;
console.log(`Flipwise running at http://${shown}:${server.port}${config.hosted ? " (hosted mode)" : ""}`);
if (config.hosted) console.log("Hosted mode: no server key; visitors bring their own datawebot key. Watchlist and scans stay in each browser.");
else console.log(hasKey() ? "datawebot API key loaded from .env" : "No DATAWEBOT_API_KEY in .env: the saved demo scan works, live scans don't");
console.log(config.useCache ? `Cache on: identical requests are answered from ${config.cacheDir}/ for ${config.cacheTtlMinutes} min` : "Cache off: every request goes to datawebot");
if (config.rateLimitPerMinute) console.log(`Rate limit: ${config.rateLimitPerMinute} live requests per minute per IP`);
