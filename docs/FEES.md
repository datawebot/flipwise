# Fees and profit math

Every fee number Flipwise uses is in [`config/fees.json`](../config/fees.json). Nothing is hard-coded in the code; the browser loads the file from `/api/fees`. The **Fees & math** tab in the app shows the same table.

## The formula

```
Cost per unit = store price × (1 + sales tax) + shipping to Amazon + prep
Referral fee  = max(Amazon price × category rate, minimum referral fee)
Net profit    = Amazon price − referral fee − FBA fee − cost per unit
ROI           = net profit ÷ cost per unit
Margin        = net profit ÷ Amazon price
Break-even    = lowest Amazon price with net profit ≥ $0
Max buy       = highest store price that still meets Min ROI and Min profit
```

Full precision is kept; numbers are rounded only for display. Break-even rounds **up** and max buy rounds **down**, so both prices shown are safe.

## Cost defaults (`cost_defaults`)

| Item | Value |
|---|---|
| Sales tax on the buy price | 7% |
| Shipping to Amazon, per unit | $0.75 |
| Prep and label, per unit | $0.50 |

The Professional selling plan ($39.99/month) is assumed. The Individual plan's $0.99 per item is not included.

## Referral fees (`referral`) — verified

Copied from Amazon's official pricing page, https://sell.amazon.com/pricing (checked 2 Dec 2026). Minimum referral fee $0.30 unless noted.

| Category | Rate |
|---|---|
| Toys & Games | 15% |
| Home & Kitchen | 15% |
| Sports & Outdoors | 15% |
| Office Products | 15% |
| Pet Supplies | 15% (veterinary diets 22%, not modeled) |
| Consumer Electronics & Computers | 8% |
| Electronics Accessories | 15% of the first $100, 8% of the rest |
| Beauty, Health & Personal Care | 8% up to $10, 15% above |
| Baby Products | 8% up to $10, 15% above |
| Grocery & Gourmet | 8% up to $15, 15% above; no minimum |
| Other / unknown | 15% |

"Up to $10, 15% above" means the rate for the whole price is set by the tier the price falls in. Electronics Accessories is the exception: each rate applies only to its portion of the price (`tier_basis: "portion"`).

## FBA fees (`fba`) — estimates

Amazon does not publish the full FBA fee table on a public page, so these are **not verified**.

- **When the Amazon page gives size and weight**, the fee comes from the 2026 size tiers (`fba.size_tiers`): small standard, large standard, small bulky, large bulky, extra-large. Billable weight uses the dimensional divisor 139 where the tier calls for it. The fee also depends on the price band (under $10, $10–$50, over $50). Sources: sellerlabs.com (tiers) and amzprep.com (fees), both third-party, non-peak rates from 15 Jan 2026.
- **Otherwise** a per-category average is used (`fba.default_fee_by_category_usd`, $3.50–$5.00).
- Both include the 3.5% fulfillment surcharge (`fulfillment_fee_surcharge_pct`).
- **Holiday peak fees (15 Oct – 14 Jan) are not included.**

To verify: open Amazon's FBA Revenue Calculator, enter 3–5 real ASINs from your categories, and update the numbers in `config/fees.json`.

## Status thresholds (`status_thresholds`)

| Key | Value | Used for |
|---|---|---|
| `min_roi_pct` | 30 | Default Min ROI filter |
| `min_profit_usd` | 3.00 | Default Min profit filter |
| `good_match_score` | 80 | Title score needed for a title match |
| `max_amazon_sellers_before_warning` | 20 | "Too many sellers" warning |
| `low_sales_rank` | 100,000 | "Low sales rank" warning |
| `max_search_price_gap_pct` | 25 | "Search and page prices differ" warning |
| `trusted_seller_min_rating` | 4.5 | Trusted marketplace seller |
| `trusted_seller_min_reviews` | 1,000 | Trusted marketplace seller |

See [STATUS-RULES.md](STATUS-RULES.md) for how they are applied.

## Changing fees

1. Edit `config/fees.json`. Keep the structure; add a note or source for every change.
2. Update `_meta.last_updated` and, for referral changes, `_meta.verification.referral.checked_on`.
3. Run `bun test` (the profit tests read the file).
4. Reload the app. No restart is needed: the file is read on every page load.
