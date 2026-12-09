import { describe, expect, test } from "bun:test";
import { loadApp } from "./load-app";

const app = loadApp();
const c = app.fees.cost_defaults;

describe("profit math (fees from config/fees.json)", () => {
  test("net profit = Amazon price - referral - FBA - cost per unit", () => {
    const m = app.calc(24.99, 49.99, "toys_games", null);
    const cost = 24.99 * (1 + c.sales_tax_pct) + c.inbound_shipping_per_unit_usd + c.prep_per_unit_usd;
    const ref = 49.99 * app.fees.referral.categories.toys_games.tiers[0].rate;
    expect(m.cost).toBeCloseTo(cost, 9);
    expect(m.ref).toBeCloseTo(ref, 9);
    expect(m.profit).toBeCloseTo(49.99 - ref - m.fba - cost, 9);
    expect(m.roi).toBeCloseTo((m.profit / cost) * 100, 9);
  });

  test("referral fee never goes below the minimum", () => {
    const m = app.calc(1, 1.5, "toys_games", null);
    expect(m.ref).toBeCloseTo(app.fees.referral.minimum_fee_usd, 9);
  });

  test("break-even is the lowest price with profit >= $0", () => {
    const be = app.breakEven(12, "home_kitchen", null);
    expect(be).not.toBeNull();
    expect(app.calc(12, be, "home_kitchen", null).profit).toBeGreaterThanOrEqual(-1e-9);
    expect(app.calc(12, Math.round((be - 0.01) * 100) / 100, "home_kitchen", null).profit).toBeLessThan(0);
  });

  test("max buy meets Min ROI and Min profit, one cent more does not", () => {
    const mb = app.maxBuy(39.99, "toys_games", 30, 3, null);
    expect(mb).not.toBeNull();
    const ok = app.calc(mb, 39.99, "toys_games", null);
    expect(ok.roi).toBeGreaterThanOrEqual(30 - 1e-9);
    expect(ok.profit).toBeGreaterThanOrEqual(3 - 1e-9);
    const over = app.calc(Math.round((mb + 0.01) * 100) / 100, 39.99, "toys_games", null);
    expect(over.roi < 30 || over.profit < 3).toBe(true);
  });
});

describe("pasted links", () => {
  test("keeps Walmart and Target product pages, drops the rest and duplicates", () => {
    const { ok, bad } = app.parseLinks([
      "https://www.walmart.com/ip/LEGO-Classic-Box/123456789",
      "walmart.com/ip/123456789#reviews",
      "https://www.target.com/p/some-toy/-/A-87654321",
      "https://www.amazon.com/dp/B000000000",
      "not-a-product-link",
    ].join("\n"));
    expect(ok.map((x: any) => x.site)).toEqual(["walmart", "target"]);
    expect(bad.length).toBe(2);
  });
});
