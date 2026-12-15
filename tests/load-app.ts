// Loads public/app.js outside a browser so its pure functions (fees, profit, link parsing) can be tested.
// The DOM is a do-nothing stub and start() is not run, so nothing is fetched.
import { readFileSync } from "node:fs";

// storage: an optional localStorage stand-in (the default forgets everything)
export function loadApp(storage: { getItem(k: string): string | null; setItem(k: string, v: string): void } = { getItem: () => null, setItem() {} }) {
  let src = readFileSync("public/app.js", "utf8").replace(/\nstart\(\);\s*$/, "\n");
  const el = (): any => new Proxy({ style: {}, dataset: {} }, { get: (t: any, k) => (k in t ? t[k] : typeof k === "string" && /^[a-z]/.test(k) ? () => el() : undefined) });
  const document = { querySelector: el, querySelectorAll: () => [], createElement: el, addEventListener() {} };
  const window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const fees = JSON.parse(readFileSync("config/fees.json", "utf8"));
  const api = new Function("document", "window", "localStorage", "history", "location", "fetch",
    src + "; return { calc, breakEven, maxBuy, fbaFee, parseLinks, judge, browserApi, setFees: (f) => { FEES = f; } };")(
    document, window, storage, { replaceState() {} }, { hash: "" },
    () => { throw new Error("tests must not fetch"); });
  api.setFees(fees);
  return { ...api, fees };
}
