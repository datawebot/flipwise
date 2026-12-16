// Loads public/app.js outside a browser so its functions (fees, profit, link parsing, the example results) can be tested.
// The DOM is a do-nothing stub and start() is not run. fetch throws, so nothing can reach the network.
import { readFileSync } from "node:fs";

// a stand-in DOM element: any property is another stand-in (callable), and values set on it are kept
function stubEl(init: Record<string, unknown> = {}): any {
  const t: any = Object.assign(function () {}, { style: {}, dataset: {} }, init);
  return new Proxy(t, {
    get: (o, k) => (k in o ? o[k] : k === "then" ? undefined : k === Symbol.iterator ? function* () {} : k === Symbol.toPrimitive ? () => "" : typeof k === "string" ? stubEl() : undefined),
    set: (o, k, v) => { o[k] = v; return true; },
    apply: () => stubEl(),
  });
}

// storage: an optional localStorage stand-in (the default forgets everything)
// elements: form fields the code reads, e.g. { "#minRoi": { value: "30" } }
export function loadApp(storage: { getItem(k: string): string | null; setItem(k: string, v: string): void } = { getItem: () => null, setItem() {} }, elements: Record<string, Record<string, unknown>> = {}) {
  let src = readFileSync("public/app.js", "utf8").replace(/\nstart\(\);\s*$/, "\n");
  const els = new Map(Object.entries(elements).map(([k, v]) => [k, stubEl(v)]));
  const document = { querySelector: (s: string) => els.get(s) ?? stubEl(), querySelectorAll: () => [], createElement: () => stubEl(), addEventListener() {} };
  const window = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const fees = JSON.parse(readFileSync("config/fees.json", "utf8"));
  const api = new Function("document", "window", "localStorage", "history", "location", "fetch",
    src + "; return { calc, breakEven, maxBuy, fbaFee, parseLinks, judge, browserApi, loadDemo, finishResult, priceGapPct, state, setFees: (f) => { FEES = f; } };")(
    document, window, storage, { replaceState() {} }, { hash: "" },
    () => { throw new Error("tests must not fetch"); });
  api.setFees(fees);
  return { ...api, fees };
}
