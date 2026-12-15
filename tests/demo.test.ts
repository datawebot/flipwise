// The demo ("Try the demo", "Saved real scan (free)") replays a recorded real scan, public/demo/scan-*.json,
// through the app's own runScan. These tests replay it with fetch stubbed to throw: no live API, no credits.
import { describe, expect, test } from "bun:test";
import { readFileSync, readdirSync } from "node:fs";
import { loadApp } from "./load-app";

const file = "public/demo/" + readdirSync("public/demo").find((f) => /^scan-\d{4}-\d{2}-\d{2}\.json$/.test(f));
const text = readFileSync(file, "utf8");
const rec = JSON.parse(text);
const form = { "#minRoi": { value: "30" }, "#minProfit": { value: "3" } };

describe("recorded demo scan", () => {
  test("app.js loads the recorded file that is in public/demo", () => {
    expect(readFileSync("public/app.js", "utf8")).toContain(`"/${file.replace("public/", "")}"`);
    expect(file).toContain(rec.scanned_at.slice(0, 10));
  });

  test("holds no key and no account data", () => {
    for (const bad of ["dwb_", "credits_left", "request_id", "Bearer"]) expect(text).not.toContain(bad);
    for (const c of rec.calls) {
      expect(["search_products", "get_product"]).toContain(c.tool);
      expect(Object.keys(c.body.meta || {}).sort()).toEqual(c.body.meta ? ["as_of", "country", "credits_used"] : []);
    }
  });

  test("replays through runScan with no network and lands on the recorded results", async () => {
    const app = loadApp(undefined, form);
    await app.runScan(app.demoReplay(rec));
    const rs = app.state.results;
    expect(app.state.demo).toBe(true);
    expect(app.state.scanAt).toBe(rec.scanned_at);
    expect(rs.length).toBe(rec.plan.products);
    expect(rs.filter((r: any) => r.error).length).toBe(0);
    // every product was judged from recorded pages: matched ones carry the profit math, the rest say why not
    const matched = rs.filter((r: any) => r.m);
    expect(matched.length).toBe(5);
    expect(rs.filter((r: any) => r.status === "skip").length).toBe(13);
    for (const r of matched) expect(r.match).toBe("gtin");
    for (const r of rs.filter((r: any) => !r.m)) expect(r.noMatchReason).toBeTruthy();
    const rd6 = rs.find((r: any) => /Commander RD-6/.test(r.title));
    expect(rd6.buy).toBe(8.99);
    expect(rd6.amazon.price).toBe(8.99);
    expect(rd6.m.profit).toBeLessThan(0);
  });

  test("a request that is not in the recording fails instead of going live", async () => {
    const t = loadApp().replayTransport(rec);
    await expect(t.callTool("datawebot", "get_product", { product_id: "p_not_recorded", max_credits: 1 })).rejects.toThrow(/not part of the saved scan/);
  });
});
