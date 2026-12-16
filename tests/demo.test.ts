// "Try the demo" / "Example results (free)" shows made-up products. They must look made up, cost nothing,
// and still go through the real fee math and status rules.
import { describe, expect, test } from "bun:test";
import { loadApp } from "./load-app";

const form = { "#minRoi": { value: "30" }, "#minProfit": { value: "3" } };

describe("example results", () => {
  test("every product is labelled as an example and the set shows each status", () => {
    const app = loadApp(undefined, form);
    app.loadDemo();
    const rs = app.state.results;
    expect(app.state.demo).toBe(true);
    expect(app.state.scanCredits).toBe(0);
    for (const r of rs) expect(r.title.startsWith("Example: ")).toBe(true);
    const statuses = new Set(rs.map((r: any) => r.status));
    for (const s of ["good", "check", "skip"]) expect(statuses.has(s)).toBe(true);
  });

  test("the unicorn example is held back by the search-vs-page price gap", () => {
    const app = loadApp(undefined, form);
    app.loadDemo();
    const r = app.state.results.find((x: any) => /Unicorn/.test(x.title));
    expect(r.m.roi).toBeGreaterThan(30);
    expect(r.status).toBe("check");
    expect(r.reason).toContain("$9.97 in search but $26.00 on the product page");
  });
});

describe("search price vs product-page price", () => {
  test("gap is measured against the lower price and ignores small or missing prices", () => {
    const app = loadApp();
    expect(app.priceGapPct(9.97, 26)).toBeCloseTo(160.8, 1);
    expect(app.priceGapPct(26, 9.97)).toBeCloseTo(160.8, 1);
    expect(app.priceGapPct(null, 26)).toBe(0);
    expect(app.priceGapPct(3.49, 4.29)).toBe(0); // under $1 apart
    expect(app.priceGapPct(30, 33)).toBeCloseTo(10, 5);
  });

  test("a gap over the threshold adds a warning, so a profitable match becomes Check, not Good", () => {
    const app = loadApp();
    const f = { minRoi: 30, minProfit: 3 };
    const mk = (search: number | null) => ({
      buy: 9.97, cat: "toys_games", store: "walmart", warnings: [] as string[], match: "gtin", storeGtin: ["673419340083"],
      amazon: { price: 26, searchPrice: search, gtin: ["673419340083"], offers: 5, bsr: { rank: 2000 }, seller: "Some Seller" },
    });
    const ok = mk(26); app.finishResult(ok, f);
    expect(app.judge(ok, f).status).toBe("good");
    const gap = mk(9.97); app.finishResult(gap, f);
    expect(app.judge(gap, f).status).toBe("check");
    const unknown = mk(null); app.finishResult(unknown, f);
    expect(app.judge(unknown, f).status).toBe("good");
  });
});
