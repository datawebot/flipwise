// Start Flipwise: `bun run dev` (reloads on change) or `bun run start`.
import { createApp } from "./app";
import { config, hasKey } from "./config";
import { openStore } from "./store";

openStore();
const app = createApp();

const server = Bun.serve({ port: config.port, hostname: config.host, fetch: app.fetch });

console.log(`Flipwise running at http://${server.hostname === "127.0.0.1" ? "localhost" : server.hostname}:${server.port}`);
console.log(hasKey() ? "datawebot API key loaded from .env" : "No DATAWEBOT_API_KEY in .env: example results work, live scans don't");
console.log(config.useCache ? `Cache on: identical requests are answered from ${config.cacheDir}/ for ${config.cacheTtlMinutes} min` : "Cache off: every request goes to datawebot");
