# Product status: Good deal, Check, Not worth it, Couldn't read

How Flipwise labels every product. Thresholds come from `config/fees.json` → `status_thresholds` and from the **Min ROI** and **Min profit** filters on screen (defaults 30% and $3).

## Order of evaluation

Rules are checked top to bottom. The first rule that applies sets the status.

| # | Condition | Status |
|---|---|---|
| 1 | No matching Amazon product yet, **and** datawebot failed to read a page | **Couldn't read** (`error`) |
| 2 | No matching Amazon product | **Not worth it** (`skip`) |
| 3 | Out of stock at the store (Walmart or Target) | **Not worth it** (`skip`) |
| 4 | Profit ≤ $0 after all fees | **Not worth it** (`skip`) |
| 5 | Profit and ROI meet the targets, the match is strong, **and there are no warnings** | **Good deal** or **Good deal\*** (`good`) |
| 6 | Profit is positive but below Min ROI or Min profit | **Check** (`check`) |
| 7 | Profit meets the targets, but there is a warning or the match is not strong enough | **Check** (`check`) |

## Good deal

All of these must hold:

- **ROI ≥ Min ROI** and **profit ≥ Min profit**.
- **A strong match**, one of:
  - **Same barcode** (UPC/GTIN, including one listed only in the specifications table) → **Good**.
  - **Evidence match**: the barcode or model differs, but the store and Amazon pages describe the same item (brand, description, and feature list or size agree; no evidence contradicts it) → **Good\***.
  - **Strong title match, Target only** (the Target page has no barcode or model number): title score ≥ 80, same brand, all key numbers equal (or, when neither title has numbers, every word of the shorter title appears in the other), and no sign of a bundle or extra item → **Good\***.
- **No warnings at all** (see the list below).

The asterisk (\*) means the match is not by barcode. Check the model number on the box before buying in bulk.

## Check

The product is the **same** and **profitable**, but something needs your own check:

**a. Profit below your targets.** The **Max buy** column shows the highest store price that would meet them.

**b. The match is not strong enough.**
- Matched by **model number** only (barcodes differ or are missing).
- Matched by **title** only, outside the Target rule above.

**c. A warning** (one is enough to hold back Good):

| Warning | Threshold |
|---|---|
| Too many sellers on the Amazon listing | more than 20 (`max_amazon_sellers_before_warning`) |
| Low Amazon sales rank: this price may not sell | rank above 100,000 (`low_sales_rank`) |
| Sold at the store by an untrusted **marketplace seller** | trusted = the brand's own store, or rating ≥ 4.5 with ≥ 1,000 reviews (`trusted_seller_min_rating`, `trusted_seller_min_reviews`) |
| Amazon search price and product-page price differ: the higher price may be temporary or one seller's | more than 25% apart, and at least $1 (`max_search_price_gap_pct`) |
| Store price changed during the scan | — |
| Store barcode fails its check digit | — |

**Information ⓘ** never holds back Good; it is there for you to know:
- Amazon itself also sells the listing (the Buy Box is harder to win).
- Sold by the brand's own store or a trusted seller.
- Matched by evidence or by Target title.

## Couldn't read

datawebot **could not read** a page, so Flipwise cannot tell whether the product is the same:
- a temporary datawebot failure (for example "Saved work is retained; retry later");
- a page read only partly (no barcode or details), already retried once;
- out of datawebot credits.

This is **not a verdict on the deal**. Open the product and press **Retry** after a minute. Failed reads are not charged.

## Not worth it

| Reason | Example message |
|---|---|
| The Amazon item is **different** (barcode and model differ, not enough evidence) | "Amazon results have a different barcode and model" |
| No Amazon title close enough (the store gives no barcode or model) | "…no Amazon title matched closely enough (best 58/100)" |
| Not on Amazon | "Not found on Amazon" |
| On Amazon but no listing has a price | "Listed on Amazon under this barcode, but no listing has a price right now" |
| **Loses money** after referral fee, FBA fee and cost | "Loses money after fees" |
| Out of stock at the store | "Out of stock at the store" |
| Not checked because the scan's credit limit was reached | "Not checked: credit limit for this scan reached" |

## Watchlist re-checks

A **Re-check** applies the same rules to fresh data: profit, ROI, seller, sales rank, marketplace seller and stock. The target and status use the Min ROI and Min profit in force when the product was added (shown under Target).

## The formula in short

```
Cost per unit = store price × (1 + sales tax) + shipping to Amazon + prep
Net profit    = Amazon price − referral fee − FBA fee − cost per unit
ROI           = net profit ÷ cost per unit
```

Details and sources: [FEES.md](FEES.md).
