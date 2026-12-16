// Flipwise web UI: scan, match, profit math, watchlist. Runs in the browser; datawebot calls go through the Flipwise server (src/datawebot.ts).
// Hosted version (/api/health says hosted): the visitor's own datawebot key is kept in sessionStorage and sent per request,
// and the watchlist, preferences and recent scans are kept in this browser's localStorage instead of on the server.
// Business rules here mirror docs/STATUS-RULES.md. Fees always come from config/fees.json via /api/fees.
"use strict";
/* ======================= fees (config/fees.json, loaded from /api/fees in start()) ======================= */
let FEES = null;
const MAX_LINKS = 10;
// product pages datawebot reads from a URL: walmart.com/ip/...<item id> and target.com/p/.../A-<tcin>
function parseLinks(text) {
  const ok = [], bad = []; const seen = new Set();
  for (const line of String(text || "").split(/\s+/).map((x) => x.trim()).filter(Boolean)) {
    let u; try { u = new URL(line.startsWith("http") ? line : "https://" + line); } catch { bad.push(line); continue; }
    const host = u.hostname.replace(/^www\./, "");
    let site = null, key = null;
    if (host === "walmart.com") { const m = u.pathname.match(/^\/ip\/(?:.*\/)?(\d{5,})\/?$/); if (m) { site = "walmart"; key = "w" + m[1]; } }
    else if (host === "target.com") { const m = u.pathname.match(/^\/p\/.*\/A-(\d+)\/?$/); if (m) { site = "target"; key = "t" + m[1]; } }
    if (!site) { bad.push(line); continue; }
    if (seen.has(key)) continue; seen.add(key);
    u.hash = ""; ok.push({ url: "https://www." + host + u.pathname + u.search, site });
  }
  return { ok, bad };
}
const SERVER = "datawebot";
const SITES = { walmart: "walmart.com", target: "target.com" };

/* ======================= small helpers ======================= */
const $ = (s) => document.querySelector(s);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function esc(v) { return String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c])); }
function safeUrl(u) { return typeof u === "string" && u.startsWith("https://") ? u : null; }
function round2(x) { return Math.round(x * 100 + (x >= 0 ? 1e-7 : -1e-7)) / 100; }
function money(x) { if (x == null || !isFinite(x)) return "–"; const r = round2(x); return (r < 0 ? "−$" : "$") + Math.abs(r).toFixed(2); }
function pct(x, d = 0) { if (x == null || !isFinite(x)) return "–"; return (x < 0 ? "−" : "") + Math.abs(x).toFixed(d) + "%"; }
function when(iso) { if (!iso) return "–"; const d = new Date(iso); if (isNaN(d)) return "–"; return d.toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }); }
function hashId(s) { let h = 2166136261; for (const ch of String(s)) { h ^= ch.charCodeAt(0); h = Math.imul(h, 16777619); } return "w" + (h >>> 0).toString(36); }
function lsGet(k, d) { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } }
function lsSet(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} }

/* ======================= profit math (pure) ======================= */
function catDef(cat) { return FEES.referral.categories[cat] || FEES.referral.categories.other; }
function referral(cat, price) {
  const c = catDef(cat);
  const min = c.minimum_fee_usd ?? FEES.referral.minimum_fee_usd;
  let fee = 0;
  if (c.tier_basis === "portion") {
    let lo = 0;
    for (const t of c.tiers) { const hi = t.up_to ?? Infinity; if (price > lo) fee += (Math.min(price, hi) - lo) * t.rate; lo = hi; }
  } else {
    const t = c.tiers.find((t) => t.up_to == null || t.up_to >= price);
    fee = price * t.rate;
  }
  return Math.max(fee, min);
}
function refRateLabel(cat, price) {
  const c = catDef(cat);
  if (c.tier_basis === "portion") return "15% / 8%";
  const t = c.tiers.find((t) => t.up_to == null || t.up_to >= price);
  return Math.round(t.rate * 100) + "%";
}
// FBA fee: from the item's size tier when the Amazon page gives size and weight, else the category average
function fbaFor(cat, size, price) {
  const sur = 1 + FEES.fba.fulfillment_fee_surcharge_pct, T = FEES.fba.size_tiers;
  const d = FEES.fba.default_fee_by_category_usd;
  const avg = { fee: (d[cat] ?? d.other) * sur, tier: null, billLb: null };
  if (!T || !size || !size.sides || !(size.lb > 0)) return avg;
  const [L, M, S] = size.sides;
  const bandIx = price == null ? 1 : price < T.price_bands_usd[0] ? 0 : price <= T.price_bands_usd[1] ? 1 : 2;
  for (const t of T.tiers) {
    const bulky = t.max_length_girth_in != null || t.max_sides_in == null;
    const m = bulky ? Math.max(M, T.bulky_min_side_in) : M, sh = bulky ? Math.max(S, T.bulky_min_side_in) : S;
    let lb = t.dim_weight ? Math.max(size.lb, (L * m * sh) / T.dim_divisor) : size.lb;
    if (t.unit_weight_over_lb != null && size.lb > t.unit_weight_over_lb) lb = size.lb;
    if (t.max_sides_in && (L > t.max_sides_in[0] || M > t.max_sides_in[1] || S > t.max_sides_in[2])) continue;
    if (t.max_length_girth_in != null && L + 2 * (M + S) > t.max_length_girth_in) continue;
    if (t.max_lb != null && lb > t.max_lb) continue;
    const band = t.bands.find((x) => x.up_to_lb == null || lb <= x.up_to_lb + 1e-9);
    let fee = band.fee[bandIx];
    if (band.above_lb != null && lb > band.above_lb) fee += Math.ceil((lb - band.above_lb) / band.step_lb - 1e-9) * band.per_step;
    return { fee: fee * sur, tier: t.label, billLb: lb };
  }
  return avg;
}
function fbaFee(cat, size, price) { return fbaFor(cat, size, price).fee; }
function unitCost(buy) { const c = FEES.cost_defaults; return buy * (1 + c.sales_tax_pct) + c.inbound_shipping_per_unit_usd + c.prep_per_unit_usd; }
function calc(buy, sell, cat, size) {
  const c = FEES.cost_defaults; const fb = fbaFor(cat, size, sell);
  const cost = unitCost(buy), ref = referral(cat, sell), fba = fb.fee, profit = sell - ref - fba - cost;
  return { buy, sell, tax: buy * c.sales_tax_pct, ship: c.inbound_shipping_per_unit_usd, prep: c.prep_per_unit_usd, cost, ref, fba, fbaTier: fb.tier, fbaLb: fb.billLb, profit, roi: (profit / cost) * 100, margin: (profit / sell) * 100 };
}
function breakEven(buy, cat, size) {
  const base = unitCost(buy);   // the FBA fee depends on the price band, so it is worked out at each price
  for (let cents = Math.ceil((base + fbaFee(cat, size, 0)) * 100); cents <= 2000000; cents++) {
    const p = cents / 100;
    if (p - referral(cat, p) - fbaFee(cat, size, p) - base >= -1e-9) return p;
  }
  return null;
}
function maxBuy(sell, cat, minRoi, minProfit, size) {
  const c = FEES.cost_defaults;
  const net = sell - referral(cat, sell) - fbaFee(cat, size, sell);
  const cmax = Math.min(net / (1 + minRoi / 100), net - minProfit);
  const b = (cmax - c.inbound_shipping_per_unit_usd - c.prep_per_unit_usd) / (1 + c.sales_tax_pct);
  return b > 0 ? Math.floor(b * 100 + 1e-7) / 100 : null;
}
function judge(r, f) {
  // r: result with calc + match; f: {minRoi,minProfit}
  if (!r.match && r.error && !r.capped) return { status: "error", reason: r.noMatchReason || r.error };
  if (!r.match) return { status: "skip", reason: r.noMatchReason || "No identical product on Amazon" };
  if (r.storeAvailable === false) return { status: "skip", reason: "Out of stock at the store" };
  const m = r.m;
  const warns = r.warnings || [];
  if (m.profit <= 0) return { status: "skip", reason: "Loses money after fees" };
  const meets = m.roi >= f.minRoi && m.profit >= f.minProfit;
  if (meets && (r.match === "gtin" || r.match === "evidence" || (r.match === "title" && r.titleGood)) && warns.length === 0)
    return { status: "good", reason: r.match === "evidence" ? `Meets your targets · same product by evidence, ${evGap(r)}`
      : r.match === "title" ? `Meets your targets · matched by title (${r.matchScore}/100, same brand${(r.matchReasons || []).some((x) => x.startsWith("same numbers")) ? " and numbers" : ""}); Target lists no barcode` : "Meets your ROI and profit targets" };
  if (!meets) return { status: "check", reason: `Profit ${money(m.profit)}, ROI ${pct(m.roi, 1)}: below your targets` };
  return { status: "check", reason: warns[0] || "Match confirmed by model number only" };
}
const STATUS_LABEL = { good: "Good deal", check: "Check", error: "Couldn't read", skip: "Not worth it" };
const STATUS_RANK = { good: 0, check: 1, error: 2, skip: 3 };
// small inline icons (stroke paths, 24×24); statuses always show an icon and a word, never color alone
const ICON = {
  good: '<path d="M20 6 9 17l-5-5"/>',
  check: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  skip: '<path d="M18 6 6 18M6 6l12 12"/>',
  error: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 8h.01M11 12h1v4h1"/>',
  na: '<path d="M6 12h12"/>',
  ext: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M19 14v5a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1h5"/>',
  bell: '<path d="M6 8a6 6 0 1 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
  box: '<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="M3 8l9 5 9-5M12 13v8"/>',
  back: '<path d="M15 18l-6-6 6-6"/>',
};
const icon = (k) => `<svg viewBox="0 0 24 24" aria-hidden="true">${ICON[k] || ""}</svg>`;
// star = why a Good is not a barcode match (text for the tooltip and screen readers), or false
function pill(s, star) {
  if (!STATUS_LABEL[s]) return "–";
  const why = typeof star === "string" ? star : "Matched by evidence, not barcode";
  return `<span class="chip-status ${s}"${star ? ` title="${esc(why)}"` : ""}>${icon(s)}${STATUS_LABEL[s]}${star ? `*<span class="sr-only"> (${esc(why.toLowerCase())})</span>` : ""}</span>`;
}

const evStar = (x) => !!(x && x.status === "good") && (x.match === "evidence" ? "Matched by evidence, not barcode" : x.match === "title" && x.titleGood ? "Matched by title, the store lists no barcode" : false);
const evGap = (r) => (r.amazon && r.amazon.gtin && r.amazon.gtin.length && r.storeGtin && r.storeGtin.length ? "barcodes differ" : "no barcode to compare");
function moneyHtml(x) { const t = money(x); return x != null && isFinite(x) && round2(x) < 0 ? `<span aria-label="loss of ${t.replace("\u2212", "")}">${t}</span>` : t; }

/* ======================= title matching ======================= */
function tokens(s) { return new Set(String(s).toLowerCase().match(/[a-z0-9]+/g) || []); }
function bigrams(s) { const t = String(s).toLowerCase().replace(/\s+/g, " "); const out = []; for (let i = 0; i < t.length - 1; i++) out.push(t.slice(i, i + 2)); return out; }
function dice(a, b) { const A = bigrams(a), B = bigrams(b); if (!A.length || !B.length) return 0; const m = new Map(); for (const x of A) m.set(x, (m.get(x) || 0) + 1); let hit = 0; for (const x of B) { const n = m.get(x); if (n) { hit++; m.set(x, n - 1); } } return (2 * hit) / (A.length + B.length); }
function similarity(a, b) { const ta = tokens(a), tb = tokens(b); let o = 0; for (const x of ta) if (tb.has(x)) o++; return 0.5 * dice(a, b) + 0.5 * (o / Math.max(1, ta.size)); }
// PRD section 10 score, used only when the store gives no barcode or model: brand +30, title up to +40,
// same key numbers (piece count, set number, size) +30, bundle on one side -30, Amazon over 4x the store price -20
function titleMatchScore(storeTitle, brand, amzTitle, storePrice, amzPrice) {
  const squash = (x) => String(x || "").toLowerCase().replace(/[^a-z0-9]/g, "");
  const nums = (t) => new Set((String(t).toLowerCase().match(/\d+(?:\.\d+)?/g) || []).filter((n) => n.replace(".", "").length >= 2));
  const bundle = /\b(pack of|bundle|set of \d|\d+\s*-?\s*pack|lot of)\b/i;
  const extra = /(?:^|\s)(with|w\/|plus|\+)\s[^,|;]{0,40}?\b(cables?|case|charger|stand|mount|adapter|bag|headset|mouse|keyboard|controller|sd card|memory card|accessor(?:y|ies)|accessory kit|screen protector)\b/i;
  let score = 0; const reasons = [];
  const b = squash(brand || String(storeTitle).split(/\s+/)[0]);
  if (b && squash(amzTitle).includes(b)) { score += 30; reasons.push("same brand"); }
  const ta = tokens(storeTitle), tb = tokens(amzTitle); let o = 0; for (const x of tb) if (ta.has(x)) o++;
  const sim = 0.5 * dice(storeTitle, amzTitle) + 0.5 * (o / Math.max(1, Math.min(ta.size, tb.size)));
  score += Math.round(40 * Math.min(1, sim)); reasons.push(`title ${Math.round(sim * 100)}% similar`);
  const n1 = nums(storeTitle), n2 = nums(amzTitle);
  if (n1.size && [...n1].every((n) => n2.has(n))) { score += 30; reasons.push("same numbers " + [...n1].join(", ")); }
  else if (n1.size) reasons.push("numbers differ");
  // neither title has a number to compare (e.g. "Nerf Rebel Ops Doom Cannon"): the 30 points for numbers go to
  // title similarity instead, otherwise an identical title could never reach 80
  else if (!n2.size) {
    // but only when one title is fully inside the other ("Nerf Rebel Ops Doom Cannon" inside "Nerf Rebel Ops Doom
    // Cannon Toy Launchers and Blasters"); another colour or model ("Mistletoe" vs "Foggy Tide") gets nothing
    const stop = new Set(["and", "for", "with", "the", "a", "of", "toy", "toys", "kids", "new"]);
    const A = [...ta].filter((x) => !stop.has(x)), B = [...tb].filter((x) => !stop.has(x));
    const [small, big] = A.length <= B.length ? [A, new Set(B)] : [B, new Set(A)];
    if (small.length >= 3 && small.every((x) => big.has(x))) { score += 30; reasons.push("no numbers; every word of one title is in the other"); }
    else reasons.push("no numbers in either title");
  }
  if (bundle.test(storeTitle) !== bundle.test(amzTitle)) { score -= 30; reasons.push("bundle on one side"); }
  else if (extra.test(storeTitle) !== extra.test(amzTitle)) { score -= 20; reasons.push("extra item on one side (e.g. “with … cable”)"); }
  if (storePrice && amzPrice > 4 * storePrice) { score -= 20; reasons.push("Amazon price over 4×"); }
  return { score: Math.max(0, Math.min(100, score)), reasons };
}
// Evidence match: barcodes differ or are missing, so compare what both product pages say. The maker's own
// description and feature list, the same size and no bundle difference point to one item sold under two
// barcodes (for example a retailer item number). Shown as "Good*", never as a barcode match.
function normText(t) { return String(t || "").toLowerCase().replace(/[\u200b-\u200d\ufeff]/g, "").replace(/[^a-z0-9]+/g, " ").trim(); }
function wordOverlap(a, b) {
  const A = new Set(normText(a).split(" ").filter((w) => w.length > 2)), B = new Set(normText(b).split(" ").filter((w) => w.length > 2));
  if (A.size < 15 || B.size < 15) return null;
  let o = 0; for (const w of A) if (B.has(w)) o++;
  return o / Math.max(A.size, B.size);
}
function specOf(d, re) { const x = ((d && d.specs_raw) || []).find((sp) => sp && re.test(sp.name || "")); return x ? x.value : null; }
function dims3(t) { const m = String(t || "").match(/\d+(?:\.\d+)?/g); return m && m.length >= 3 ? m.slice(0, 3).map(Number).sort((a, b) => a - b) : null; }
function lbOf(t) {
  const m = String(t || "").toLowerCase().match(/(\d+(?:\.\d+)?)\s*(lb|pound|oz|ounce|kg|kilogram|g\b|gram)/);
  if (!m) return null; const v = Number(m[1]), u = m[2];
  return u.startsWith("lb") || u.startsWith("pound") ? v : u.startsWith("oz") || u.startsWith("ounce") ? v / 16 : u.startsWith("kg") || u.startsWith("kilo") ? v * 2.2046 : v / 453.6;
}
// item size for the FBA tier: three sides in inches (longest first) and weight in lb; null when either is missing
function sizeOf(d) {
  d = d || {};
  const t = specOf(d, /package dimension/i) || d.dimensions || specOf(d, /dimension/i);
  const w = lbOf(specOf(d, /package weight/i) || d.weight || specOf(d, /^(item |assembled product )?weight$/i));
  const s = dims3(t); if (!s || !(w > 0) || s[0] <= 0) return null;
  const k = /\bmm\b|millimet/i.test(t) ? 1 / 25.4 : /\bcm\b|centimet/i.test(t) ? 1 / 2.54 : 1;
  return { sides: s.map((v) => v * k).reverse(), lb: w, text: String(t), fromPackage: !!specOf(d, /package dimension/i) };
}
function infoOf(d, title, price) {
  d = d || {};
  return { title: title || "", brand: d.brand || "", manufacturer: d.manufacturer || "", description: d.description || "", bullets: d.feature_bullets || [],
    dimensions: d.dimensions || specOf(d, /dimension/i), weight: d.weight || specOf(d, /^(item |assembled product )?weight$/i), price: price || null };
}
function evidenceMatch(st, am) {
  const checks = []; const add = (name, ok, note) => checks.push({ name, ok, note });
  const sAll = " " + normText([st.title, st.brand, st.manufacturer, st.description].join(" ")) + " ";
  const aAll = " " + normText([am.title, am.brand, am.manufacturer, am.description].join(" ")) + " ";
  const sb = normText(st.brand || st.manufacturer).split(" ")[0], ab = normText(am.brand || am.manufacturer).split(" ")[0];
  add("Same brand", !!((sb && aAll.includes(" " + sb + " ")) || (ab && sAll.includes(" " + ab + " "))), [st.brand || st.manufacturer, am.brand || am.manufacturer].filter(Boolean).join(" / "));
  const d = wordOverlap(st.description, am.description);
  add("Same product description", d == null ? null : d >= 0.85, d == null ? "not given on both pages" : `${Math.round(d * 100)}% of words in common`);
  const sl = (st.bullets || []).map(normText).filter((x) => x.split(" ").length >= 4), al = (am.bullets || []).map(normText).filter((x) => x.split(" ").length >= 4);
  const need = Math.min(sl.length, al.length); let hits = 0;
  for (const x of sl) if (al.some((y) => dice(x, y) >= 0.9)) hits++;
  add("Same feature list", need >= 3 ? hits >= Math.ceil(need * 0.6) : null, need >= 3 ? `${Math.min(hits, need)} of ${need} points identical` : "not given on both pages");
  const sd = dims3(st.dimensions), adm = dims3(am.dimensions);
  add("Same size", sd && adm ? sd.every((v, i) => Math.abs(v - adm[i]) <= Math.max(0.1, v * 0.03)) : null, sd && adm ? `${st.dimensions} / ${am.dimensions}` : "not given on both pages");
  const sw = lbOf(st.weight), aw = lbOf(am.weight);
  add("Similar weight", sw && aw ? Math.abs(sw - aw) / Math.max(sw, aw) <= 0.15 : null, sw && aw ? `${st.weight} / ${am.weight}` : "not given on both pages");
  const bundle = /\b(pack of|bundle|set of \d|\d+\s*-?\s*pack|lot of|two pack)\b/i;
  const packOk = bundle.test(st.title) === bundle.test(am.title);
  add("Same pack size", packOk, packOk ? "" : "one side is a bundle or multi-pack");
  const priceOk = !(st.price && am.price && am.price > 4 * st.price);
  add("Price in a normal range", priceOk, priceOk ? "" : "Amazon price is over 4× the store price");
  const passed = checks.filter((c) => c.ok === true).length, known = checks.filter((c) => c.ok !== null).length;
  const strong = checks[0].ok === true && checks[1].ok === true && (checks[2].ok === true || checks[3].ok === true) && !checks.some((c) => c.ok === false);
  return { strong, passed, known, checks };
}
function amazonQuery(title, brand) {
  let t = String(title).split(/,| - | \| /)[0];
  t = t.replace(/\b(new|best|gift|for kids|for boys|for girls|ages? [\d\-+ ]+\w*)\b/gi, " ");
  t = t.split(/\s+/).filter(Boolean).slice(0, 12).join(" ");
  if (brand && !t.toLowerCase().includes(String(brand).toLowerCase())) t = brand + " " + t;
  // keep model codes from the rest of the title ("…, 1800W Stainless Steel CTOA-122NAS"): cutting at the
  // first comma dropped them, and without the model the Amazon search returned other models
  // put them right after the brand with a short product name ("Cuisinart CTOA-122NAS Air Fryer Toaster Oven"):
  // a long title with the code at the end still ranked other models first on Amazon
  const codes = modelCodes(title);
  if (codes.length) {
    const words = t.split(/\s+/).filter((w) => !(brand && w.toLowerCase() === String(brand).toLowerCase()) && !codes.includes(w.toUpperCase()) && !/\d/.test(w));
    t = [brand || "", ...codes, ...words.slice(0, 4)].filter(Boolean).join(" ");
  }
  return t.slice(0, 190);
}
// tokens that look like a model number: letters and digits, 5+ characters (CTOA-122NAS, LC34G55TWDNXZA, KSM150PSAQ),
// not a unit or size (1800W, 30oz, 6QT, 165Hz, 7-in-1, 1080p)
function modelCodes(title) {
  const unit = /^\d+(?:\.\d+)?(?:W|V|OZ|QT|HZ|MM|CM|IN|FT|LB|LBS|MAH|GB|TB|MP|K|P|PCS|PC|PK|PACK|CT|ML|L|G|KG)$/i;
  return [...new Set((String(title).match(/[A-Za-z0-9][A-Za-z0-9-]{4,}/g) || [])
    .filter((w) => /\d/.test(w) && /[A-Za-z]/.test(w) && !unit.test(w) && !/-in-\d/i.test(w) && w === w.toUpperCase())
    .map((w) => w.toUpperCase()))].slice(0, 2);
}
// some pages put the barcode only in the specs table (UPC / EAN / GTIN / "Global Trade Identification Number")
function specGtins(details) {
  return ((details && details.specs_raw) || []).filter((sp) => sp && /^(upc|ean|gtin|global trade identification number)$/i.test(String(sp.name || "").trim()) && sp.value)
    .map((sp) => String(sp.value).replace(/\D/g, "")).filter((d) => [8, 12, 13, 14].includes(d.length));
}
function gtinsOf(details) {
  const ids = (details && details.identifiers) || [];
  const all = ids.filter((i) => i && i.type === "gtin" && i.value).map((i) => String(i.value).replace(/\D/g, "")).concat(specGtins(details));
  return [...new Set(all.map((d) => d.replace(/^0+/, "")).filter(Boolean))];
}
// GS1 check digit: pad to 14 digits; from the right (check digit excluded) weights are 3,1,3,1...
function validGtin(raw) {
  const d = String(raw || "").replace(/\D/g, "");
  if (![8, 12, 13, 14].includes(d.length) || /^0+$/.test(d)) return false;
  const p = d.padStart(14, "0");
  let sum = 0;
  for (let i = 0; i < 13; i++) sum += Number(p[i]) * (i % 2 === 0 ? 3 : 1);
  return (10 - (sum % 10)) % 10 === Number(p[13]);
}
function rawGtinsOf(details) {
  const ids = (details && details.identifiers) || [];
  return [...new Set(ids.filter((i) => i && i.type === "gtin" && i.value).map((i) => String(i.value).replace(/\D/g, "")).concat(specGtins(details)).filter(Boolean))];
}
// every model / part number a page gives: the mpn identifier, model_number, part_number and the spec rows
// "Model Number", "Item model number", "Manufacturer Part Number", "Part Number", "Model". Amazon often puts the
// maker's number only in "Manufacturer Part Number" (e.g. Gui Gui 90431), so reading one field is not enough.
const mpnKey = (v) => String(v || "").toLowerCase().replace(/[^a-z0-9]/g, "");
function mpnsOf(details) {
  const d = details || {}; const out = [];
  const add = (v) => { const t = String(v || "").trim().toLowerCase(); const k = mpnKey(t); if (k.length >= 3 && !/^(n\/?a|none|na|not applicable)$/.test(t) && !out.some((x) => mpnKey(x) === k)) out.push(t); };
  for (const i of d.identifiers || []) if (i && i.type === "mpn") add(i.value);
  add(d.model_number); add(d.part_number);
  for (const sp of d.specs_raw || []) if (sp && /^(model number|item model number|manufacturer part number|part number|model)$/i.test(String(sp.name || "").trim())) add(sp.value);
  return out;
}
function mpnOf(details) { return mpnsOf(details)[0] || null; }
function asinOf(details) { const ids = (details && details.identifiers) || []; const a = ids.find((i) => i && i.type === "asin"); return a ? a.value : null; }

/* ======================= state ======================= */
const state = {
  mcp: null, db: null, health: null,
  connected: null, credits: null, billingUrl: null,
  mode: "keyword",
  running: false, results: [], selected: null, scanCredits: 0, scanCap: 0, scanAt: null, demo: false,
  fromHistory: false, scanTotal: 0, tab: "all", sort: "best", recent: [],
  watch: [], watchRef: null, prefsRef: null, prefs: { autoRecheck: false, lastAuto: 0 },
};

/* ======================= datawebot via the local Flipwise server ======================= */
function unwrap(res) {
  let p = res && (res.payload !== undefined ? res.payload : res);
  if (typeof p === "string") { try { p = JSON.parse(p); } catch { return { text: p }; } }
  if (p && typeof p === "object" && p.data && typeof p.data === "object" && !Array.isArray(p.data)) {
    return Object.assign({}, p.data, { meta: p.meta || p.data.meta, summary: p.summary });
  }
  return p || {};
}
class DwError extends Error { constructor(code, message, extra) { super(message); this.code = code; Object.assign(this, extra || {}); } }
// ---------- hosted version: bring your own key ----------
// The key lives only in this tab (sessionStorage, gone when the tab closes) and is sent in a header with each
// datawebot request; the server uses it for that request only and never stores, logs or returns it.
const KEY_HEADER = "X-Datawebot-Key", KEY_SS = "fw.dwKey";
const isHosted = () => !!(state.health && state.health.hosted);
function getKey() { try { return sessionStorage.getItem(KEY_SS) || ""; } catch { return ""; } }
function setKey(k) { try { if (k) sessionStorage.setItem(KEY_SS, k); else sessionStorage.removeItem(KEY_SS); } catch {} }
const NO_KEY_MSG = "Add your datawebot API key to run live scans (Add your key, top right). Get a key at datawebot.com. You can still look at example results.";
// datawebot reports its own failures as {"error":{code,message,reason,retryable}}, inside a tool_error message
function dwErrorOf(e) {
  if (!e) return null;
  const raw = e.message || (e.result && e.result.content && e.result.content[0] && e.result.content[0].text) || "";
  try { const j = JSON.parse(raw); return (j && (j.error || (j.data && j.data.error))) || null; } catch { return null; }
}
function mcpMessage(e) {
  const code = e && e.code;
  if (code === "tool_error") {
    const de = dwErrorOf(e);
    if (de && de.code === "insufficient_credits") { const buy = safeUrl(de.buy_url) || state.billingUrl; return "You're out of datawebot credits. Results already on screen stay here." + (buy ? " Buy more at " + buy : " Buy more in your datawebot dashboard."); }
    if (de && de.code === "no_api_key") return isHosted() ? NO_KEY_MSG : "No datawebot API key. Add DATAWEBOT_API_KEY to .env and restart the server.";
    if (de && de.message) return de.message;
  }
  switch (code) {
    case "server_unavailable": return isHosted() ? "The Flipwise server did not answer. Check your connection and try again." : "The local Flipwise server did not answer. Check that `bun run dev` is still running.";
    case "dw_failed": return e.message;
    case "tool_error": return "datawebot couldn't complete this request. Try again in a minute.";
    default: return (e && e.message) || "Something went wrong talking to datawebot.";
  }
}
async function retryPause(tool, input) {
  // a datawebot failure that says retryable was not charged, so one automatic retry is free
  if (state.running && !$("#progressPanel").hidden) log(`${input.site || (tool === "get_product" ? "A product page" : "The store")} couldn't be read; trying once more…`, "run");
  await sleep(3000 + Math.random() * 2000);
}
// datawebot allows 30 requests a minute per account; stay under it with 5 products running at once
const PARALLEL = 5;
// most credits one product page costs per shop (GET /v1/sites, checked 15 Dec 2026). datawebot refuses a read whose
// max_credits is below its price (price_exceeds_max, not charged), so each read carries its shop's price.
const PRODUCT_CREDITS = { walmart: 2, target: 1, amazon: 1 };
// worst case for one product: store page 2 + Amazon barcode search 5 (charged even when empty) + Amazon title search 5 + 2 Amazon pages
const CHECK_COST = 14;
const RATE = { limit: 25, stamps: [] };
async function rateGate() {
  for (;;) {
    const now = Date.now();
    RATE.stamps = RATE.stamps.filter((t) => now - t < 60000);
    if (RATE.stamps.length < RATE.limit) { RATE.stamps.push(now); return; }
    await sleep(60000 - (now - RATE.stamps[0]) + 50);
  }
}
async function callDw(tool, input) { await rateGate(); return state.mcp.callTool(SERVER, tool, input, { cache: false }); }
// credits of requests still running are held, so parallel products can never pass the scan's credit limit
async function dw(tool, input, cost) {
  if (!state.mcp) throw new DwError("no_mcp", "datawebot is not available in this view.");
  const c = cost || 0;
  if (c && state.scanCap && state.scanCredits + (state.scanReserved || 0) + c > state.scanCap) throw new DwError("cap", "Credit limit for this scan reached.");
  state.scanReserved = (state.scanReserved || 0) + c;
  try { return await dwInner(tool, input, false); } finally { state.scanReserved -= c; }
}
async function dwInner(tool, input, retried) {
  let res;
  try { res = await callDw(tool, input); }
  catch (e) {
    const de = e && e.code === "tool_error" ? dwErrorOf(e) : null;
    if (de && de.retryable && !retried) { await retryPause(tool, input); return dwInner(tool, input, true); }
    if (de) throw new DwError("dw_failed", mcpMessage(e), { reason: de.code, retryable: !!de.retryable });
    if (e && e.retryable && tool !== "search_products" && tool !== "get_product") { await sleep((e.retryAfterMs || 1500) + Math.random() * 800); res = await callDw(tool, input); }
    else throw e;
  }
  let d = unwrap(res);
  let polls = 0;
  while (d && d.status === "working" && d.request_id && polls < 24) {
    await sleep(Math.max(2, Number(d.check_after_seconds) || 5) * 1000);
    d = unwrap(await callDw("get_results", { request_id: d.request_id }));
    polls++;
  }
  if (d && d.status === "working") throw new DwError("dw_failed", "datawebot is still working on this request; it was skipped.");
  if (d && d.status === "failed") {
    if (d.error && d.error.retryable && !retried) { await retryPause(tool, input); return dwInner(tool, input, true); }
    throw new DwError("dw_failed", (d.error && (d.error.message || d.error.code)) || "datawebot could not read this page.", { reason: d.error && d.error.code, retryable: !!(d.error && d.error.retryable) });
  }
  const used = Number(d && d.meta && d.meta.credits_used) || 0;
  state.scanCredits += used;
  if (d && d.meta && d.meta.credits_left != null) setCredits(d.meta.credits_left);
  return d;
}
function setCredits(n) { state.credits = n; renderStatus(); }
// datawebot reports a search with no results as an error ("no_results", not charged); treat it as an empty list
function isNoResults(e) {
  const de = e && (e.reason ? { code: e.reason } : e.code === "tool_error" ? dwErrorOf(e) : null);
  return !!(de && de.code === "no_results");
}
async function searchDw(input, cost) {
  try { return await dw("search_products", input, cost); }
  catch (e) { if (isNoResults(e)) return { products: [], empty: true }; throw e; }
}

/* ======================= scan ======================= */
function filters() { return { minRoi: Number($("#minRoi").value) || 0, minProfit: Number($("#minProfit").value) || 0 }; }
// one search box: store product links switch it to links mode, anything else is a keyword
const looksLikeLinks = (t) => /(^|\s)(https?:\/\/)?(www\.)?(walmart|target)\.com\//i.test(t) || /^\s*https?:\/\//i.test(t);
function scanPlan() {
  const text = $("#q").value;
  const sites = [];
  if ($("#srcWalmart").checked) sites.push("walmart");
  if ($("#srcTarget").checked) sites.push("target");
  if (looksLikeLinks(text)) {
    const parsed = parseLinks(text);
    const links = parsed.ok.slice(0, MAX_LINKS);
    return { mode: "links", sites: [], kws: [], links, bad: parsed.bad, extra: Math.max(0, parsed.ok.length - MAX_LINKS), n: links.length, searchCost: 0, checkCost: links.length * CHECK_COST, total: links.length * CHECK_COST };
  }
  const kws = [text.trim().replace(/\s+/g, " ")].filter((k) => k.length >= 2);
  const n = Math.min(15, Math.max(1, Number($("#candidates").value) || 3));
  const searchCost = kws.length * sites.length * 5;
  const checkCost = n * CHECK_COST;
  return { mode: "keyword", sites, kws, n, searchCost, checkCost, total: searchCost + checkCost };
}
function renderEstimate() {
  const p = scanPlan();
  const links = p.mode === "links";
  state.mode = p.mode;
  $("#modeBadge").textContent = links ? `Links · ${p.n}` : "Keyword";
  // a pasted link already names the store and the product, so these keyword-only settings are hidden
  for (const id of ["#storesField", "#saleField", "#candField", "#maxBuyField"]) $(id).hidden = links;
  const catSel = $("#feeCat");
  const catLabel = catSel.selectedOptions && catSel.selectedOptions[0] ? catSel.selectedOptions[0].textContent : "";
  $("#filterSummary").textContent = ["Filters", catLabel, links ? "" : `${p.n} product${p.n === 1 ? "" : "s"}`, `${Number($("#minRoi").value) || 0}% ROI`].filter(Boolean).join(" · ");
  const ok = links ? p.n > 0 : p.kws.length && p.sites.length;
  $("#scanBtn").disabled = !ok || state.running || state.connected === false;
  $("#scanLabel").textContent = state.running ? "Scanning…" : "Find deals";
  $("#scanCost").textContent = ok && !state.running ? `up to ${p.total} credits` : "";
  const typed = $("#q").value.trim().length > 0;
  let note = "";
  if (links) {
    const extra = [p.bad.length ? `${p.bad.length} line${p.bad.length > 1 ? "s are" : " is"} not a Walmart or Target product link and will be skipped.` : "", p.extra ? `Only the first ${MAX_LINKS} links are checked (${p.extra} more pasted).` : ""].filter(Boolean).join(" ");
    note = p.n
      ? `${p.n} link${p.n === 1 ? "" : "s"} × up to ${CHECK_COST} credits (store page + Amazon check), ${PARALLEL} at a time, about ${Math.max(1, Math.round((Math.ceil(p.n / PARALLEL) * 90) / 60))} min. Each request is capped, so the scan cannot cost more. ${extra}`
      : "Paste at least one Walmart or Target product link. " + extra;
  } else if (ok) {
    const s = p.kws.length * p.sites.length;
    note = `${s} store search${s > 1 ? "es" : ""} × 5 + ${p.n} product${p.n === 1 ? "" : "s"} × up to ${CHECK_COST} credits, ${PARALLEL} at a time, about ${Math.max(1, Math.round((s * 20 + Math.ceil(p.n / PARALLEL) * 60) / 60))} min. Each request is capped, so the scan cannot cost more. Failed reads are free.`;
  } else if (!p.sites.length) note = "Pick at least one store.";
  else if (typed) note = "Type at least 2 characters.";
  $("#estimate").textContent = note;
}

function log(text, cls) {
  const li = document.createElement("li");
  if (cls) li.className = cls;
  li.textContent = text;
  $("#log").appendChild(li);
  $("#log").scrollTop = $("#log").scrollHeight;
  return li;
}
// A marketplace seller on Walmart/Target is fine when it is the brand's own store (seller name contains the
// brand) or a large, well-rated seller. Everyone else keeps the warning, so the product cannot be Good.
const SELLER_STOP = new Set(["toys", "toy", "store", "shop", "official", "inc", "llc", "the", "kids", "home", "company", "brands", "brand", "products", "group", "direct", "usa", "and", "unbranded", "nobrand", "generic"]);
function brandWords(t) { return normText(t).split(" ").filter((w) => w.length >= 4 && !SELLER_STOP.has(w)); }
function sellerIsBrand(sellerName, brandText) {
  const sq = normText(sellerName).replace(/ /g, "");
  return !!sq && brandWords(brandText).some((w) => sq.includes(w));
}
function marketplaceTrust(seller, brandText) {
  const t = FEES.status_thresholds;
  if (sellerIsBrand(seller.name, brandText)) return { ok: true, note: `Sold by the brand's own store on this marketplace (${seller.name})` };
  const rating = Number(seller.rating), reviews = Number(seller.review_count);
  if (rating >= t.trusted_seller_min_rating && reviews >= t.trusted_seller_min_reviews)
    return { ok: true, note: `Sold by a marketplace seller with a strong record: ${seller.name}, ${rating.toFixed(1)}★ from ${reviews.toLocaleString("en-US")} ratings` };
  return { ok: false };
}
function storeSeller(p, site) {
  let s = p.seller;
  if (typeof s === "string") s = { name: s, type: /walmart\.com|target/i.test(s) ? "official" : "marketplace" };
  if (!s && site === "target") s = { name: "Target", type: "official" };
  return s || { name: null, type: null };
}
async function runScan() {
  const plan = scanPlan();
  const f = filters();
  const cat = $("#feeCat").value;
  const maxPrice = Number($("#maxBuyPrice").value) || Infinity;
  state.running = true; state.demo = false; state.fromHistory = false; state.results = []; state.selected = null; state.tab = "all"; state.scanTotal = 0;
  state.scanCredits = 0; state.scanCap = plan.total; state.scanAt = new Date().toISOString();
  $("#detail").hidden = true; $("#log").innerHTML = ""; $("#progressPanel").hidden = false;
  $("#progressTitle").textContent = "Scanning…"; $("#scanNotice").innerHTML = ""; setProgress(0, 0, "");
  renderEstimate(); renderResults();
  const failures = [];
  try {
    let picked;
    if (plan.mode === "links") {
      // pasted links: no store search, each product page is read in the check below
      picked = plan.links.map((l) => ({ product_id: null, _url: l.url, url: l.url, canonical_url: l.url, title: l.url, price: { amount: null }, _site: l.site, _seller: { name: "" }, _asOf: null }));
      if (plan.bad.length) log(`${plan.bad.length} line${plan.bad.length > 1 ? "s" : ""} skipped: not a Walmart or Target product link.`, "err");
      log(`Checking ${picked.length} pasted product link${picked.length === 1 ? "" : "s"}.`, "ok");
    } else {
    // 1. store searches
    const pool = new Map();
    for (const kw of plan.kws) for (const s of plan.sites) {
      const li = log(`Searching ${s === "walmart" ? "Walmart" : "Target"} for "${kw}"…`, "run");
      setProgress(0, 0, `Searching ${s === "walmart" ? "Walmart" : "Target"} for "${kw}"…`);
      try {
        const d = await searchDw({ query: kw, site: SITES[s], country: "US", limit: 20, max_credits: 5 }, 5);
        const prods = Array.isArray(d.products) ? d.products : [];
        for (const p of prods) { const key = p.canonical_url || p.url || p.product_id; if (key && !pool.has(key)) pool.set(key, Object.assign({}, p, { _site: s, _kw: kw, _asOf: d.meta && d.meta.as_of })); }
        li.className = "ok"; li.textContent = `${s === "walmart" ? "Walmart" : "Target"} "${kw}": ${prods.length} products`;
      } catch (e) {
        li.className = "err"; li.textContent = `${s === "walmart" ? "Walmart" : "Target"} "${kw}": ${mcpMessage(e)}`;
        if (["server_not_connected", "needs_reauth", "not_in_manifest", "approval_required", "blocked_by_policy", "selection_required", "no_mcp"].includes(e && e.code)) throw e;
      }
      setProgress(0, 0);
    }
    // 2. free filter
    // keyword mode = "check this product": no discount pre-check, closest titles first.
    // category mode = "find deals": store-sold first, discounted (unless turned off), free max-buy pre-check.
    const keyword = state.mode === "keyword";
    const onlySale = $("#onlySale").checked;
    const counts = { total: pool.size, seller: 0, sale: 0, category: 0, price: 0, pre: 0 };
    const cands = [];
    for (const p of pool.values()) {
      const seller = storeSeller(p, p._site);
      const buy = p.price && p.price.amount;
      const was = p.original_price && p.original_price.amount > buy ? p.original_price.amount : null;
      if (!buy || (p.availability && p.availability !== "in_stock")) continue;
      // only a seller the search names as a marketplace seller is dropped; an unknown one is checked on its product page
      if (!keyword && seller.type === "marketplace" && !sellerIsBrand(seller.name, p._kw)) continue; counts.seller++;
      if (onlySale && !was) continue; counts.sale++;
      if (!keyword && Array.isArray(p.category_path) && p.category_path.length && p.category_path[0] !== "Toys") continue; counts.category++;
      if (buy > maxPrice) continue; counts.price++;
      if (!keyword && was) { const mb = maxBuy(was, cat, f.minRoi, f.minProfit); if (mb == null || mb < buy) continue; }
      counts.pre++;
      p._was = was; p._discount = was ? (1 - buy / was) * 100 : 0; p._seller = seller;
      p._sim = keyword ? similarity(plan.kws[0], p.title) : 0;
      cands.push(p);
    }
    cands.sort((a, b) => keyword ? b._sim - a._sim : b._discount - a._discount);
    picked = cands.slice(0, plan.n);
    log(keyword
      ? `${counts.total} products → ${counts.sale} ${onlySale ? "on sale" : "in stock"} → ${counts.price} under your max buy price. Checking the ${picked.length} closest to "${plan.kws[0]}" on Amazon.`
      : `${counts.total} products → ${counts.seller} sold by the store (or seller unknown) → ${counts.sale} ${onlySale ? "on sale" : "in stock"} → ${counts.pre} pass the free max-buy check. Checking ${picked.length} on Amazon.`, "ok");
    state.counts = counts;
    }
    // 3. amazon check, up to 5 products at the same time
    const total = picked.length; let next = 0, done = 0, stop = false, active = 0;
    state.scanTotal = total; setProgress(0, total, total ? `Checking ${total} product${total === 1 ? "" : "s"} on Amazon, ${PARALLEL} at a time…` : ""); renderResults();
    const worker = async () => {
      while (!stop && next < total) {
        // a product starts only when its worst case fits next to the products still running,
        // so every product that starts can finish (none stops halfway after paying for a search)
        while (state.scanCap && active > 0 && state.scanCredits + (active + 1) * CHECK_COST > state.scanCap) await sleep(400);
        if (stop || next >= total) break;
        if (state.scanCap && state.scanCredits + CHECK_COST > state.scanCap) { stop = true; break; }
        const idx = next++; const p = picked[idx];
        const li = log(`[${idx + 1}/${total}] ${p._url ? "Reading " + p.title.replace(/^https:\/\/www\./, "").slice(0, 60) + "…" : p.title.slice(0, 70)}`, "run");
        active++;
        let r; try { r = await checkProduct(p, f, cat); } finally { active--; }
        done++;
        if (r.capped) { stop = true; li.className = "err"; li.textContent = `[${idx + 1}/${total}] Not checked: credit limit for this scan reached.`; }
        else if (r.error) failures.push(r.title);
        const v = judge(r, f); r.status = v.status; r.reason = v.reason;
        state.results.push(r);
        if (li.className === "run") { li.className = r.error ? "err" : "ok"; li.textContent = `[${idx + 1}/${total}] ${STATUS_LABEL[r.status]} · ${p.title.slice(0, 60)}`; }
        setProgress(done, total, `${done} of ${total} checked`);
        renderResults();
      }
    };
    await Promise.all(Array.from({ length: Math.min(PARALLEL, total) }, worker));
    // products the budget did not reach: listed as not checked, with a button to check them one by one
    for (let idx = next; idx < total; idx++) {
      const p = picked[idx];
      const r = { id: hashId(p.product_id || p._url), title: p.title, store: p._site, storeUrl: safeUrl(p.canonical_url) || safeUrl(p.url), storeProductId: p.product_id,
        image: safeUrl(p.image_url), buy: p.price.amount, was: p._was || null, discount: p._discount || 0, storeSeller: p._seller.name, storeAsOf: p._asOf, cat,
        warnings: [], match: null, _src: p, capped: true, error: "Credit limit for this scan reached.", noMatchReason: "Not checked: credit limit for this scan reached. Nothing was spent on it" };
      const v = judge(r, f); r.status = v.status; r.reason = v.reason; state.results.push(r);
      log(`[${idx + 1}/${total}] Not checked: credit limit for this scan reached (nothing spent on it).`, "err");
    }
    if (!picked.length) log(plan.mode === "links" ? "No product links to check." : "No products passed the checks. Try another keyword, a higher max buy price, or turn off \u201cOnly products on sale\u201d.", "err");
    $("#progressTitle").textContent = "Scan finished"; setProgress(1, 1, `${state.results.length} product${state.results.length === 1 ? "" : "s"} checked. Open the scan log for every step.`);
  } catch (e) {
    $("#progressTitle").textContent = "Scan stopped";
    showNotice("#scanNotice", "err", mcpMessage(e));
  } finally {
    state.running = false;
    if (failures.length) log(`${failures.length} product${failures.length > 1 ? "s" : ""} couldn't be read. Nothing was charged for ${failures.length > 1 ? "them" : "it"}; open ${failures.length > 1 ? "one" : "it"} and press "Retry this product".`, "err");
    renderEstimate(); renderResults(); refreshAccount(); saveScan(plan);
  }
}
function setProgress(done, total, text) {
  const p = total ? Math.round((done / total) * 100) : 0;
  $("#progressFill").style.width = p + "%"; $("#progressBar").setAttribute("aria-valuenow", String(p));
  if (text != null) $("#progressText").textContent = text;
  $("#progressCredits").textContent = `${state.scanCredits} of up to ${state.scanCap} credits used`;
}
const hasDetails = (prod) => !!(prod && prod.details && typeof prod.details === "object" && Object.keys(prod.details).length);
// datawebot sometimes returns a product page with title and price only. Read it once more (one more page read);
// if it is still partial, say so instead of concluding anything about barcodes.
async function readProductPage(ref, site) {
  const cost = PRODUCT_CREDITS[site] || 2;
  const q = /^https?:/.test(String(ref)) ? { url: ref, max_credits: cost } : { product_id: ref, max_credits: cost };
  let res = await dw("get_product", q, cost);
  if (hasDetails(res.product)) return { res, partial: false };
  try { const again = await dw("get_product", q, cost); if (hasDetails(again.product)) return { res: again, partial: false }; res = again.product ? again : res; }
  catch (e) { if (e && e.code === "cap") return { res, partial: true }; throw e; }
  return { res, partial: true };
}
async function checkProduct(p, f, cat, resume) {
      const r = {
        id: hashId(p.product_id || p._url), title: p.title, store: p._site, storeUrl: safeUrl(p.canonical_url) || safeUrl(p.url), storeProductId: p.product_id,
        image: safeUrl(p.image_url), buy: p.price.amount, was: p._was || null, discount: p._discount || 0, storeSeller: p._seller.name,
        storeAsOf: p._asOf, cat, warnings: [], match: null, _src: p,
      };
      try {
        let wd = {};
        if (resume) {
          // "Check by title": the store page and barcode search were already paid for in the first check
          for (const k of ["buy", "storeSeller", "storeAsOf", "storeGtin", "storeMpn", "storeMpns", "brand", "weight", "storeAvailable", "searchedBy", "searchedBarcode", "storeInfo", "info"]) if (resume[k] !== undefined) r[k] = resume[k];
          r.warnings = (resume.warnings || []).slice(); r.amazonChecked = (resume.amazonChecked || []).slice();
        } else {
        const read = await readProductPage(p.product_id || p._url, r.store);
        if (read.partial) throw new DwError("partial_page", `The ${r.store === "walmart" ? "Walmart" : "Target"} product page was read only partly (no barcode or product details), so it was not compared. Retry in a minute`);
        const wp = read.res;
        const wpp = wp.product || {}; wd = wpp.details || {};
        const live = wpp.price && wpp.price.amount;
        if (p._url) {
          // a pasted link: title, price, discount and image come from the product page itself
          if (wpp.title) { r.title = wpp.title; p.title = wpp.title; }
          if (wpp.product_id) { r.storeProductId = wpp.product_id; p.product_id = wpp.product_id; }
          r.storeUrl = safeUrl(wpp.canonical_url) || safeUrl(wpp.url) || r.storeUrl; r.image = safeUrl(wpp.image_url) || r.image;
          if (!live) throw new DwError("dw_failed", "The store page shows no price for this product right now");
          r.buy = live; p.price = { amount: live };
          const was = wpp.original_price && wpp.original_price.amount > live ? wpp.original_price.amount : null;
          r.was = was; r.discount = was ? (1 - live / was) * 100 : 0; p._was = was; p._discount = r.discount;
        }
        if (live && Math.abs(live - r.buy) > 0.009) { r.warnings.push(`Store price changed to ${money(live)} during the scan`); r.buy = live; }
        if (wpp.availability && wpp.availability !== "in_stock") r.storeAvailable = false;
        const ds = wd.seller && typeof wd.seller === "object" ? wd.seller : null;
        if (ds && ds.name) r.storeSeller = ds.name;
        if (ds && ds.type === "marketplace") {
          const trust = marketplaceTrust(ds, [wd.brand, wd.manufacturer, state.mode === "keyword" ? "" : p._kw].filter(Boolean).join(" "));
          if (trust.ok) r.info = [trust.note];
          else r.warnings.push(`Sold on ${r.store === "walmart" ? "Walmart" : "Target"} by a marketplace seller (${ds.name || "third party"}${Number(ds.rating) ? `, ${Number(ds.rating).toFixed(1)}★ from ${Number(ds.review_count || 0).toLocaleString("en-US")} ratings` : ""}), not the store itself`);
        }
        r.storeInfo = infoOf(wd, wpp.title || p.title, r.buy);
        r.storeGtin = gtinsOf(wd); r.storeMpns = mpnsOf(wd); r.storeMpn = r.storeMpns[0] || null; r.brand = wd.brand || null; r.weight = wd.weight || null; r.storeAsOf = (wp.meta && wp.meta.as_of) || r.storeAsOf;
        r.amazonChecked = [];
        }
        const openAmazon = async (h, tm) => {
          let aread;
          try { aread = await readProductPage(h.product_id, "amazon"); }
          catch (e) {
            // a temporary datawebot failure on one Amazon page (not charged): note it and try the next candidate.
            // Out of credits, the scan's credit limit and connection problems still stop the product.
            if (!(e && e.code === "dw_failed" && e.reason !== "insufficient_credits")) throw e;
            r.amazonFailed = (r.amazonFailed || 0) + 1; r.amazonFailMsg = e.message; return false;
          }
          if (aread.partial) { r.amazonPartial = (r.amazonPartial || 0) + 1; return false; }
          const ap = aread.res;
          const app = ap.product || {}; const ad = app.details || {};
          const g = gtinsOf(ad), amzMpns = mpnsOf(ad);
          const storeKeys = (r.storeMpns || (r.storeMpn ? [r.storeMpn] : [])).map(mpnKey);
          const sharedMpn = amzMpns.find((x) => storeKeys.includes(mpnKey(x)));
          const mpn = sharedMpn || amzMpns[0] || null;
          const sameG = g.some((x) => r.storeGtin.includes(x));
          const sameM = !!sharedMpn;
          const bsr = (ad.best_sellers_rank || []).find((b) => b && b.category === "Toys & Games") || (ad.best_sellers_rank || [])[0] || null;
          const c = {
            title: app.title || h.title, url: safeUrl(app.url) || safeUrl(h.url), productId: h.product_id, price: (app.price && app.price.amount) || (h.price && h.price.amount) || null, searchPrice: (h.price && h.price.amount) || null,
            gtin: g, mpn, asin: asinOf(ad), sameG, sameM, seller: ad.seller && ad.seller.name, offers: ad.offers_count, lowest: ad.offers_min_price,
            bsr, sold: ad.sold_count, soldBasis: ad.sold_count_basis, fba: ad.fulfilled_by_amazon, weight: ad.weight || null, size: sizeOf(ad), asOf: ap.meta && ap.meta.as_of,
            available: app.availability,
          };
          c.evidence = !sameG && !sameM && r.storeInfo ? evidenceMatch(r.storeInfo, infoOf(ad, app.title || h.title, c.price)) : null;
          r.amazonChecked.push(c);
          if ((sameG || sameM) && !c.price) { r.listedNoPrice = true; return true; }
          if (sameG || sameM) { r.amazon = c; r.match = sameG ? "gtin" : "mpn"; return true; }
          if (c.evidence && c.evidence.strong) {
            if (!c.price) { r.listedNoPrice = true; return true; }
            r.amazon = c; r.match = "evidence"; r.evidence = c.evidence; return true;
          }
          // no shared barcode or model. When the barcodes can't be compared (the store or Amazon lists none),
          // a high title score is accepted as a probable match, never a certain one. Two different barcodes = different product.
          const comparable = r.storeGtin.length > 0 && g.length > 0;
          if (tm && tm.score >= FEES.status_thresholds.good_match_score && !comparable) {
            if (!c.price) { r.listedNoPrice = true; return true; }
            r.amazon = c; r.match = "title"; r.matchScore = tm.score; r.matchReasons = tm.reasons; return true;
          }
          return false;
        };
        // 1. barcode search: finds the identical listing whatever its title says
        const rawG = rawGtinsOf(wd);
        const goodG = rawG.filter(validGtin);
        if (rawG.length && !goodG.length) r.warnings.push("The store's barcode fails its check digit, so it was not searched");
        let barcodeListedNoPrice = false, titleSearchNeeded = true;
        if (goodG.length) {
          r.searchedBy = "barcode"; r.searchedBarcode = goodG[0];
          const sg = await searchDw({ query: goodG[0], site: "amazon.com", country: "US", limit: 5, max_credits: 5 }, 5);
          // a barcode search can also return bundles that contain the item; open the closest single listings first
          const all = (sg.products || []).filter((h) => h.product_id)
            .map((h, i) => ({ h, i, s: titleMatchScore(p.title, r.brand, h.title || "", r.buy, (h.price && h.price.amount) || null).score }))
            .sort((a, b) => b.s - a.s || a.i - b.i).map((x) => x.h);
          // a barcode hit can come back without a price in search; its product page has the real price, so open it anyway
          if (all.length) titleSearchNeeded = false;
          for (const h of all.slice(0, 2)) { if (await openAmazon(h)) break; }
          barcodeListedNoPrice = !!r.listedNoPrice;
        }
        // 2. title search: only when there is no usable barcode or the barcode found nothing (an empty search is free)
        let titleHits = [];
        if (!r.match && titleSearchNeeded) {
          const left = state.scanCap ? state.scanCap - state.scanCredits - (state.scanReserved || 0) : Infinity;
          if (left >= 6) {
            r.searchedBy = r.searchedBy ? "barcode, then title" : "title";
            const sa = await searchDw({ query: amazonQuery(p.title, r.brand), site: "amazon.com", country: "US", limit: 10, max_credits: 5 }, 5);
            // a search hit can come back without a price; its product page has the real price, so keep it
            titleHits = (sa.products || []).filter((h) => h.product_id);
            const scored = titleHits.map((h) => Object.assign({ h }, titleMatchScore(p.title, r.brand, h.title, r.buy, (h.price && h.price.amount) || null))).sort((a, b) => b.score - a.score);
            if (!r.storeGtin.length && !r.storeMpn) {
              const best = scored[0];
              if (best && best.score >= FEES.status_thresholds.good_match_score) await openAmazon(best.h, best);
              else r.noMatchReason = best ? `The store lists no barcode or model, and no Amazon title matched closely enough (best ${best.score}/100)` : "The store lists no barcode or model, and Amazon returned nothing similar";
            } else {
              // closest 2 titles: each must share the barcode or model, or score 80+ when Amazon lists no barcode
              for (const x of scored.slice(0, 2)) { if (await openAmazon(x.h, x)) break; }
              if (!r.match && r.amazonChecked.length && r.amazonChecked.every((c) => !c.gtin.length) && scored[0]) {
                r.noMatchReason = `Amazon lists no barcode for the closest listings, and their titles don't match closely enough (best ${scored[0].score}/100)`;
              }
            }
          } else if (r.searchedBy) {
            r.titleSkipped = true;
            r.noMatchReason = "Barcode not found on Amazon; the title search was skipped to stay within this scan's credit limit. Use “Check by title” to run it";
          }
        }
        if (!r.match && (r.amazonPartial || r.amazonFailed)) {
          // an Amazon page we could not read (fully) may be the match: never call this "not the same"
          const parts = [];
          if (r.amazonPartial) parts.push(`${r.amazonPartial} Amazon product page${r.amazonPartial > 1 ? "s were" : " was"} read only partly (no barcode or product details)`);
          if (r.amazonFailed) parts.push(`${r.amazonFailed} Amazon product page${r.amazonFailed > 1 ? "s" : ""} couldn't be read right now (datawebot said: “${r.amazonFailMsg}”)`);
          r.error = r.amazonFailed ? "An Amazon product page couldn't be read" : "An Amazon product page was read only partly";
          r.noMatchReason = `${parts.join("; ")}, so the comparison is incomplete. Failed reads are not charged; retry in a minute`;
        }
        if (!r.match) {
          r.noMatchReason = r.noMatchReason
            || (barcodeListedNoPrice ? "Listed on Amazon under this barcode, but no listing has a price right now"
            : !r.storeGtin.length && !r.storeMpn ? "The store lists no barcode or model, so a match cannot be confirmed"
            : r.amazonChecked.length ? "Amazon results have a different barcode and model"
            : "Not found on Amazon");
        } else {
          finishResult(r, f);
        }
      } catch (e) {
        r.error = mcpMessage(e);
        r.noMatchReason = e && e.code === "partial_page" ? e.message
          : e && e.code === "dw_failed" && e.reason !== "insufficient_credits" ? `datawebot couldn't read a page right now (it said: “${r.error}”). Failed reads are not charged; retry in a minute`
          : "Couldn't be read: " + r.error;
        if (e && e.code === "cap") { r.capped = true; r.noMatchReason = "Not checked: credit limit for this scan reached"; }
      }
      return r;
}
async function retryProduct(r) {
  const btn = $("#retryBtn"); const msg = $("#retryMsg");
  if (btn) { btn.disabled = true; btn.textContent = "Retrying…"; }
  const cap = state.scanCap; state.scanCap = 0;
  let nr;
  try { nr = await checkProduct(r._src, filters(), r.cat); } finally { state.scanCap = cap; }
  const v = judge(nr, filters()); nr.status = v.status; nr.reason = v.reason;
  const idx = state.results.indexOf(r); if (idx >= 0) state.results[idx] = nr;
  openDetail(nr);
  if (nr.error) { const m = $("#retryMsg"); if (m) m.textContent = "Still couldn't be read. Nothing was charged; try again in a few minutes."; }
  refreshAccount();
}
async function checkByTitle(r) {
  const btn = $("#titleBtn");
  if (btn) { btn.disabled = true; btn.textContent = "Checking by title…"; }
  const cap = state.scanCap; state.scanCap = 0;
  let nr;
  try { nr = await checkProduct(r._src, filters(), r.cat, r); } finally { state.scanCap = cap; }
  const v = judge(nr, filters()); nr.status = v.status; nr.reason = v.reason;
  const idx = state.results.indexOf(r); if (idx >= 0) state.results[idx] = nr;
  openDetail(nr);
  if (nr.error) { const m = $("#titleMsg"); if (m) m.textContent = "Couldn't be read. A failed request is not charged; try again in a few minutes."; }
  refreshAccount();
}
// how far apart Amazon's search price and product-page price are, in % of the lower one (0 when either is missing).
// A big gap means the page price can't be trusted to sell: in a real scan a $9.97 set showed $26 on its page.
function priceGapPct(searchPrice, pagePrice) {
  const s = Number(searchPrice), p = Number(pagePrice);
  if (!(s > 0) || !(p > 0) || Math.abs(s - p) < 1) return 0;
  return (Math.abs(s - p) / Math.min(s, p)) * 100;
}
function finishResult(r, f) {
  const a = r.amazon;
  r.m = calc(r.buy, a.price, r.cat, a.size);
  r.breakEven = breakEven(r.buy, r.cat, a.size);
  r.maxBuy = maxBuy(a.price, r.cat, f.minRoi, f.minProfit, a.size);
  // shown as information, not a warning: the deal can still be Good, but the user should know Amazon competes for the sale
  if (a.seller && /amazon/i.test(a.seller)) r.info = (r.info || []).concat("Amazon itself also sells this listing, so winning the sale (Buy Box) can be harder");
  if ((a.offers || 0) > FEES.status_thresholds.max_amazon_sellers_before_warning) r.warnings.push(`${a.offers} sellers on the listing`);
  if (a.bsr && a.bsr.rank > FEES.status_thresholds.low_sales_rank) r.warnings.push(`Low sales rank #${a.bsr.rank.toLocaleString()}: this price may not sell`);
  const gap = priceGapPct(a.searchPrice, a.price);
  if (gap > (FEES.status_thresholds.max_search_price_gap_pct ?? 25)) r.warnings.push(`Amazon showed ${money(a.searchPrice)} in search but ${money(a.price)} on the product page: the higher price may be temporary or one seller's. Check the listing before buying`);
  if (r.match === "mpn") r.warnings.push("Matched by model number; barcodes differ or are missing");
  if (r.match === "title") {
    // Target product pages carry no barcode, model or description, so a title is all there is to compare.
    // A title match there may be Good*, but only when it is strong: same brand, every key number the same
    // (model, size, piece count) and no bundle, extra item or price-gap flag.
    const why = r.matchReasons || [];
    r.titleGood = r.store === "target" && !(r.storeGtin || []).length && !r.storeMpn
      && why.includes("same brand")
      && (why.some((x) => x.startsWith("same numbers")) || why.some((x) => x.startsWith("no numbers; every word")))
      && !why.some((x) => /bundle|extra item|numbers differ|over 4/.test(x));
    if (r.titleGood) r.info = (r.info || []).concat(`Matched by title (${r.matchScore}/100): Target lists no barcode or model number. Check the model on the box before buying in bulk`);
    else r.warnings.push(`Matched by title only (${r.matchScore}/100): ${r.storeGtin && r.storeGtin.length ? "Amazon lists no barcode to compare" : "the store lists no barcode"}. Check the barcode on the box before buying`);
  }
}
function rejudgeAll() {
  const f = filters();
  for (const r of state.results) {
    if (r.amazon && r.m) r.maxBuy = maxBuy(r.amazon.price, r.cat, f.minRoi, f.minProfit, r.amazon.size);
    const v = judge(r, f); r.status = v.status; r.reason = v.reason;
  }
  renderResults(); if (state.selected) renderDetail(state.selected);
}

/* ======================= results UI ======================= */
function showNotice(sel, kind, text) {
  const el = $(sel); el.innerHTML = "";
  if (!text) return;
  const d = document.createElement("div"); d.className = "notice " + kind; d.setAttribute("role", kind === "err" ? "alert" : "status"); d.textContent = text; el.appendChild(d);
}
const storeLabel = (s) => (s === "walmart" ? "Walmart" : "Target");
const thumbHtml = (img) => `<span class="thumb" aria-hidden="true">${safeUrl(img) ? `<img src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : icon("box")}</span>`;
// how the match was made, in a few words: shown under each title, never stronger than the evidence
function matchHow(r) {
  if (r.match === "gtin") return "Same barcode";
  if (r.match === "mpn") return "Same model number";
  if (r.match === "evidence") return `Same product by evidence, ${evGap(r)}`;
  if (r.match === "title") return `Probable match by title (${r.matchScore}/100)`;
  return "";
}
function matchLine(r) {
  if (!r.match) return r.noMatchReason || "No identical product on Amazon";
  const extra = r.status === "good" ? (r.was ? `${pct(r.discount)} off at ${storeLabel(r.store)}` : "") : r.reason;
  return [matchHow(r), extra].filter(Boolean).join(" · ");
}
const SORTS = {
  best: (a, b) => STATUS_RANK[a.status] - STATUS_RANK[b.status] || ((b.m ? b.m.profit : -1e9) - (a.m ? a.m.profit : -1e9)),
  profit: (a, b) => (b.m ? b.m.profit : -1e9) - (a.m ? a.m.profit : -1e9),
  roi: (a, b) => (b.m ? b.m.roi : -1e9) - (a.m ? a.m.roi : -1e9),
  price: (a, b) => (a.buy ?? 1e9) - (b.buy ?? 1e9),
};
const TABS = [["all", "All"], ["good", "Good"], ["check", "Check"], ["skip", "Not worth it"], ["error", "Couldn't read"]];
function renderResults() {
  const area = $("#resultsArea");
  area.setAttribute("aria-busy", String(state.running));
  const rs = state.results;
  $("#view-find").classList.toggle("has-results", !!(rs.length || state.running));
  if (!rs.length && !state.running) { area.innerHTML = ""; renderRecent(); return; }
  const count = { all: rs.length };
  for (const k of Object.keys(STATUS_RANK)) count[k] = rs.filter((r) => r.status === k).length;
  if (state.tab !== "all" && !count[state.tab]) state.tab = "all";
  const shown = rs.slice().sort(SORTS[state.sort] || SORTS.best).filter((r) => state.tab === "all" || r.status === state.tab);
  const pending = state.running ? Math.max(0, (state.scanTotal || 0) - rs.length) : 0;
  const title = state.running && !rs.length ? (state.scanTotal ? `Checking ${state.scanTotal} products on Amazon…` : "Searching the stores…")
    : `${count.good} good deal${count.good === 1 ? "" : "s"} in ${rs.length}${pending ? ` of ${state.scanTotal}` : ""} product${(state.scanTotal || rs.length) === 1 ? "" : "s"}`;
  const meta = state.demo ? "Example data with made-up products and prices · no credits used"
    : `${state.fromHistory ? "Saved scan, prices may have changed since · " : ""}Prices read ${when(state.scanAt)} · ${state.scanCredits} credits used · fees are estimates`;
  area.innerHTML = `
    <div class="res-head"><div><h2>${esc(title)}</h2><p>${esc(meta)}</p></div>${state.running ? "" : `<button type="button" class="btn small" id="newSearch">${icon("back")}New search</button>`}</div>
    <div class="res-tools" role="group" aria-label="Show"${rs.length ? "" : " hidden"}>
      ${TABS.filter(([k]) => k !== "error" || count.error).map(([k, label]) => `<button type="button" class="tabbtn" data-tab="${k}" aria-pressed="${state.tab === k}">${label}<span class="n">${count[k]}</span></button>`).join("")}
      <label class="sort">Sort <select id="sortSel">
        <option value="best">Best first</option><option value="profit">Profit</option><option value="roi">ROI</option><option value="price">Store price</option>
      </select></label>
    </div>
    <div id="resNotice"></div>
    <ul class="deal-list" id="dealList" aria-label="Products, ${esc(TABS.find(([k]) => k === state.tab)[1])}"></ul>`;
  $("#sortSel").value = state.sort;
  $("#sortSel").onchange = (e) => { state.sort = e.target.value; lsSet("fw.sort", state.sort); renderResults(); };
  for (const b of area.querySelectorAll("[data-tab]")) b.onclick = () => { state.tab = b.dataset.tab; renderResults(); };
  const ns = $("#newSearch"); if (ns) ns.onclick = newSearch;
  if (!state.running) {
    const errs = count.error;
    if (errs && errs === rs.length) showNotice("#resNotice", "", `datawebot couldn't read ${errs === 1 ? "this product" : `any of these ${errs} products`} right now, so nothing was judged. Failed reads are not charged: open one and press Retry, or search again in a few minutes.`);
    else if (!count.good && rs.length) {
      const withM = rs.filter((r) => r.m);
      const best = withM.length ? withM.slice().sort((a, b) => b.m.roi - a.m.roi)[0] : null;
      showNotice("#resNotice", "warn", best && best.m.profit > 0
        ? `No safe deals right now. ${rs.length} products checked, best ROI ${pct(best.m.roi, 1)}. Watch the promising ones: "pay at most" tells you when the store price is low enough.`
        : `No deals right now: ${withM.length ? `every matched product loses money at today's prices` : "no identical product was found on Amazon"}. Try another keyword or store, or watch a product to hear when its store price drops.`);
    } else if (errs) showNotice("#resNotice", "", `${errs} product${errs === 1 ? "" : "s"} couldn't be read by datawebot. Open ${errs === 1 ? "it" : "each"} and press Retry; a failed read is not charged.`);
  }
  const list = $("#dealList");
  for (const r of shown) {
    const li = document.createElement("li");
    const b = document.createElement("button"); b.type = "button"; b.className = "deal" + (state.selected === r ? " sel" : ""); b.dataset.id = r.id;
    if (state.selected === r) b.setAttribute("aria-current", "true");
    const profitCls = r.status === "good" ? "pos" : r.m && r.m.profit < 0 ? "neg" : "";
    b.innerHTML = `${thumbHtml(r.image)}
      <span class="deal-main"><span class="deal-title">${esc(r.title)}</span><span class="deal-sub">${esc(storeLabel(r.store))} · ${esc(matchLine(r))}</span></span>
      <span class="deal-nums"><span class="deal-figs">
        <span><span class="k">Buy → Sell</span><span class="v">${money(r.buy)} → ${r.amazon ? money(r.amazon.price) : "–"}</span></span>
        <span class="profit"><span class="k">Profit</span><span class="v ${profitCls}">${r.m ? moneyHtml(r.m.profit) : "–"}</span></span>
        <span><span class="k">ROI</span><span class="v">${r.m ? pct(r.m.roi) : "–"}</span></span></span>
        ${pill(r.status, evStar(r))}
      </span>`;
    b.onclick = () => openDetail(r);
    b.onkeydown = (e) => {
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const sib = e.key === "ArrowDown" ? li.nextElementSibling : li.previousElementSibling;
      const t = sib && sib.querySelector("button.deal"); if (t) t.focus();
    };
    li.appendChild(b); list.appendChild(li);
  }
  // products still being checked: a placeholder row each, instead of a technical log
  for (let i = 0; i < Math.min(pending, 15); i++) {
    const li = document.createElement("li");
    li.innerHTML = `<div class="deal skeleton" aria-hidden="true"><span class="thumb"></span><span class="deal-main"><span class="line" style="width:${60 + ((i * 13) % 30)}%"></span><span class="line" style="width:40%"></span></span><span class="small muted">Checking on Amazon…</span></div>`;
    list.appendChild(li);
  }
  if (!shown.length && !pending) list.innerHTML = `<li class="empty-state"><h3>Nothing here</h3><p>No product in this scan has this label.</p></li>`;
}
function newSearch() {
  state.results = []; state.demo = false; state.fromHistory = false; state.selected = null; state.tab = "all";
  $("#detail").hidden = true; $("#progressPanel").hidden = true; $("#scanNotice").innerHTML = "";
  if (location.hash === "#demo") history.replaceState(null, "", "#find");
  renderResults(); $("#q").focus();
}
function openDetail(r) {
  state.selected = r; state.returnFocusId = r.id;
  renderResults(); renderDetail(r);
  const h = $("#detailTitle"); if (h) h.focus();
}
function closeDetail() {
  $("#detail").hidden = true;
  const id = state.returnFocusId; state.selected = null; renderResults();
  if (id) { const el = [...document.querySelectorAll("#dealList [data-id]")].find((e) => e.dataset.id === id); if (el) el.focus(); }
}
function sameAnswer(r) {
  if (r.match === "gtin") return "Yes, same barcode";
  if (r.match === "mpn") return "Probably: same model number, barcodes differ or are missing";
  if (r.match === "evidence") return `Very likely, by evidence (${evGap(r)})`;
  if (r.match === "title") return r.titleGood ? "Probably: strong title match, Target lists no barcode" : "Not sure: matched by title only";
  return "No identical Amazon listing found";
}
function renderDetail(r) {
  const el = $("#detail"); el.hidden = false;
  const a = r.amazon; const f = filters();
  const storeName = storeLabel(r.store);
  const watched = state.watch.some((w) => w._id === r.id);
  let money1 = "", receipt = "";
  if (r.m) {
    const m = r.m;
    let verdict;
    if (r.status === "good") verdict = `Worth buying at ${money(r.buy)}. Keep the store price at or below ${money(r.maxBuy)}.`;
    else if (r.maxBuy != null) verdict = `Worth buying at ${money(r.maxBuy)} or less at ${storeName}${r.breakEven ? `, or if Amazon rises above ${money(r.breakEven)} (break-even)` : ""}.`;
    else verdict = `At ${money(a.price)} on Amazon no store price meets your targets.`;
    money1 = `<div class="d-profit${m.profit > 0 ? "" : " loss"}">
        <div><div class="k">Profit per unit</div><div class="v${m.profit < 0 ? " neg" : ""}">${moneyHtml(m.profit)}</div></div>
        <div class="side">${pct(m.roi)} ROI · ${pct(m.margin)} margin<br>Pay at most <b>${r.maxBuy == null ? "none" : money(r.maxBuy)}</b></div>
      </div>
      <p class="d-verdict">${esc(verdict)}</p>`;
    receipt = `<div class="receipt" aria-label="How the profit is calculated">
      <div class="row"><span>Amazon price</span><span>${money(m.sell)}</span></div>
      <div class="row"><span>Referral fee ${esc(refRateLabel(r.cat, m.sell))}</span><span>−${money(m.ref)}</span></div>
      <div class="row"><span>FBA fee${m.fbaTier ? `, ${esc(m.fbaTier)}` : ", category average"}<i class="est">est.</i></span><span>−${money(m.fba)}</span></div>
      <div class="row"><span>${storeName} price + ${pct(FEES.cost_defaults.sales_tax_pct * 100)} tax</span><span>−${money(m.buy + m.tax)}</span></div>
      <div class="row"><span>Ship to Amazon + prep</span><span>−${money(m.ship + m.prep)}</span></div>
      <div class="row sum"><span>Net profit</span><span class="${m.profit > 0 ? "pos" : "neg"}">${moneyHtml(m.profit)}</span></div>
      <div class="row"><span>Break-even Amazon price</span><span>${money(r.breakEven)}</span></div>
      <div class="row"><span>Pay at most, for ${esc(f.minRoi)}% ROI and ${money(f.minProfit)} profit</span><span>${r.maxBuy == null ? "none" : money(r.maxBuy)}</span></div>
      ${m.fbaTier ? `<div class="row"><span class="small">FBA size: ${m.fbaLb.toFixed(1)} lb billed</span><span></span></div>` : ""}
    </div>`;
  } else {
    receipt = `<div class="notice ${r.error ? "" : "warn"}">${esc(r.noMatchReason || "No identical product found on Amazon.")}${r.error ? "" : " No profit is calculated for a product that may not be the same."}</div>`;
  }
  const notes = (r.warnings || []).map((w) => `<li class="warn">${icon("check")}<span>${esc(w)}</span></li>`).join("")
    + (r.info || []).map((w) => `<li class="info">${icon("info")}<span>${esc(w)}</span></li>`).join("");
  const evid = r.match === "evidence" && r.evidence ? `<p class="small">${evGap(r) === "barcodes differ" ? "Makers often give one item a second barcode, for example for a specific retailer or a new production run. Here the maker's own description, feature list and size match, which points to the same item." : "One of the pages lists no barcode, so the pages themselves were compared."} Check the box and model number before buying in bulk.</p>
      <ul class="d-list small">${r.evidence.checks.map((c) => `<li class="${c.ok === true ? "ok" : c.ok === false ? "no" : "na"}">${icon(c.ok === true ? "good" : c.ok === false ? "skip" : "na")}<span>${esc(c.name)}${c.note ? `: <span class="muted">${esc(c.note)}</span>` : ""}</span></li>`).join("")}</ul>` : "";
  const isMatch = (c) => c === a || (a && c.url && c.url === a.url && c.price === a.price);
  const cmp = (r.amazonChecked || []).map((c) => `
    <div class="kv">
      <div class="h"></div><div class="h">${storeName}</div><div class="h">Amazon${isMatch(c) ? " (match)" : ""}</div>
      <div class="muted">Title</div><div>${esc(r.title)}</div><div>${esc(c.title)}</div>
      <div class="muted">Barcode</div><div>${esc((r.storeGtin || []).join(", ") || "not listed")}</div><div class="${c.sameG ? "same" : "diff"}">${esc((c.gtin || []).join(", ") || "not listed")} ${c.sameG ? "same" : "differs"}</div>
      <div class="muted">Model</div><div>${esc(r.storeMpn || "not listed")}</div><div class="${c.sameM ? "same" : "diff"}">${esc(c.mpn || "not listed")} ${c.sameM ? "same" : "differs"}</div>
      <div class="muted">Price</div><div>${money(r.buy)}</div><div>${money(c.price)}</div>
    </div>`).join("");
  const facts = a ? `<div class="facts">
      <div><span>Sold by</span>${esc(a.seller || "not shown")}</div>
      <div><span>Sellers on listing</span>${a.offers != null ? esc(a.offers) : "not shown"}${a.lowest ? ` · lowest ${money(a.lowest)}` : ""}</div>
      <div><span>Sales rank</span>${a.bsr ? `#${esc(Number(a.bsr.rank).toLocaleString())} in ${esc(a.bsr.category)}` : "not shown"}</div>
      <div><span>Bought recently</span>${a.sold ? `${esc(Number(a.sold).toLocaleString())}+ ${a.soldBasis === "monthly" ? "a month" : ""}` : "not shown"}</div>
      <div><span>Weight</span>${esc(a.weight || r.weight || "not shown")}</div>
      <div><span>Size for FBA</span>${a.size ? `${esc(a.size.sides.map((v) => +v.toFixed(1)).join(" × "))} in${a.size.fromPackage ? "" : " (item size)"}` : "not shown"}</div>
      <div><span>Amazon read</span>${when(a.asOf)}</div>
      <div><span>${storeName} read</span>${when(r.storeAsOf || state.scanAt)}</div>
    </div>` : "";
  const ext = (href, label) => `<a class="btn" href="${esc(href)}" target="_blank" rel="noopener">${label}${icon("ext")}<span class="sr-only"> (opens in a new tab)</span></a>`;
  const canWatch = r.m && !state.demo && !watched;
  const actions = [
    r.error && r._src && !state.demo ? `<button class="btn primary wide" id="retryBtn" type="button">${icon("error")}${r.capped ? "Check this product" : "Retry this product"} · up to ${CHECK_COST} credits</button>` : "",
    r.titleSkipped && !r.match && r._src && !state.demo ? `<button class="btn wide" id="titleBtn" type="button">Check by title · up to 7 credits</button>` : "",
    r.m ? `<button class="btn ${r.error ? "" : "primary "}wide" id="watchBtn" type="button" ${canWatch ? "" : "disabled"}>${icon("bell")}${watched ? "On your watchlist" : `Watch price${r.maxBuy != null ? ` · alert me at ${money(r.maxBuy)}` : ""}`}</button>` : "",
    safeUrl(r.storeUrl) ? ext(r.storeUrl, `Open on ${storeName}`) : "",
    a && safeUrl(a.url) ? ext(a.url, "Open on Amazon") : "",
  ].join("");
  el.innerHTML = `
    <div class="d-head">
      <div style="min-width:0">${pill(r.status, evStar(r))}<h2 id="detailTitle" tabindex="-1">${esc(r.title)}</h2><p>${esc(r.reason)}</p></div>
      <button class="iconbtn" id="closeDetail" type="button" aria-label="Close details">${icon("skip")}</button>
    </div>
    ${money1}
    ${receipt}
    ${notes ? `<div class="d-box"><b>Before you buy</b><ul class="d-list">${notes}</ul></div>` : ""}
    <div class="d-box"><b>Same product? ${esc(sameAnswer(r))}</b>
      ${r.searchedBy ? `<p class="small muted">Amazon searched by ${r.searchedBy === "barcode" ? "barcode " + esc(r.searchedBarcode) : esc(r.searchedBy) + (r.searchedBarcode ? " (" + esc(r.searchedBarcode) + ")" : "")}${r.match === "title" ? ` · ${esc((r.matchReasons || []).join(", "))}` : ""}</p>` : ""}
      ${evid}
      ${cmp ? `<details class="d-more"><summary>Compare the two pages</summary>${cmp}</details>` : `<p class="small muted">No Amazon listing was compared.</p>`}
    </div>
    <div class="d-actions">${actions}</div>
    <p class="d-msg" id="watchMsg" role="status">${state.demo ? "Example data can't be watched." : !r.m ? "Only matched products can be watched." : ""}</p>
    <p class="d-msg" id="retryMsg" role="status"></p><p class="d-msg" id="titleMsg" role="status"></p>
    ${facts ? `<div class="d-box"><b>Amazon listing</b>${facts}</div>` : ""}`;
  $("#closeDetail").onclick = closeDetail;
  const rb = $("#retryBtn"); if (rb) rb.onclick = () => { if (!state.running) retryProduct(r); };
  const tb = $("#titleBtn"); if (tb) tb.onclick = () => { if (!state.running) checkByTitle(r); };
  const wb = $("#watchBtn"); if (wb && !wb.disabled) wb.onclick = () => addToWatch(r);
}

/* ======================= recent scans (data/flipwise.db) ======================= */
async function loadRecent() {
  try { state.recent = (await api("GET", "/api/scans")).items || []; } catch { state.recent = []; }
  renderRecent();
}
function renderRecent() {
  const el = $("#recent");
  if (!state.recent || !state.recent.length) { el.innerHTML = ""; return; }
  el.innerHTML = `<h2>Recent scans</h2>`;
  for (const s of state.recent.slice(0, 6)) {
    const b = document.createElement("button"); b.type = "button"; b.className = "recent-item";
    b.innerHTML = `<span class="ri-main"><b>${esc(s.label || "Scan")}</b><span class="small muted">${esc(s.stores || "")} · ${esc(s.n)} product${s.n === 1 ? "" : "s"} · ${esc(s.good)} good · ${esc(s.credits)} credits · ${esc(when(s.scanAt || s.at))}</span></span>
      <span class="ri-best ${s.best > 0 ? "pos" : ""}">${s.best != null ? `best ${moneyHtml(s.best)}` : "no match"}</span>`;
    b.onclick = () => openScan(s.id);
    el.appendChild(b);
  }
  const p = document.createElement("p"); p.className = "small muted"; p.style.margin = "0";
  p.textContent = "Opening a saved scan is free. Its prices are from the time shown, so check again before you buy.";
  el.appendChild(p);
}
async function saveScan(plan) {
  // a scan where nothing could be read has nothing worth reopening
  if (state.demo || !state.results.length || state.results.every((r) => r.status === "error")) return;
  const withM = state.results.filter((r) => r.m);
  const summary = {
    label: plan.mode === "links" ? `${plan.n} pasted link${plan.n === 1 ? "" : "s"}` : plan.kws[0],
    mode: plan.mode, cat: $("#feeCat").value, scanAt: state.scanAt,
    stores: [...new Set(state.results.map((r) => r.store))].map(storeLabel).join(" + "),
    n: state.results.length, good: state.results.filter((r) => r.status === "good").length,
    best: withM.length ? Math.max(...withM.map((r) => r.m.profit)) : null, credits: state.scanCredits,
  };
  try { await api("POST", "/api/scans", { summary, results: JSON.parse(JSON.stringify(state.results)) }); } catch { return; }
  loadRecent();
}
async function openScan(id) {
  let s;
  try { s = await api("GET", "/api/scans/" + encodeURIComponent(id)); }
  catch { showNotice("#scanNotice", "err", "That scan could not be opened."); return; }
  Object.assign(state, { results: s.results || [], scanAt: s.scanAt || s.at, scanCredits: s.credits || 0, demo: false, fromHistory: true, selected: null, tab: "all" });
  $("#detail").hidden = true; $("#progressPanel").hidden = true; $("#scanNotice").innerHTML = "";
  renderResults(); $("#resultsArea").focus();
}

/* ======================= watchlist (db) ======================= */
async function api(method, path, body) {
  if (isHosted() && /^\/api\/(watch|prefs|scans)(\/|$)/.test(path)) return browserApi(method, path, body);
  let res;
  try { res = await fetch(path, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined }); }
  catch { throw new DwError("server_unavailable", "The local Flipwise server did not answer."); }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new DwError((j.error && j.error.code) || "http_" + res.status, (j.error && j.error.message) || "The local server answered " + res.status);
  return j;
}
// Hosted version: the same routes, answered from this browser's localStorage, so visitors never share data.
// Not durable: clearing site data (or another browser/device) starts empty.
const BROWSER_MAX_WATCH = 200, BROWSER_MAX_SCANS = 10;
function browserApi(method, path, body) {
  const [, kind, rawId] = path.match(/^\/api\/(watch|prefs|scans)(?:\/(.+))?$/) || [];
  const id = rawId ? decodeURIComponent(rawId) : null;
  const now = new Date().toISOString();
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } };
  if (kind === "prefs") {
    if (method === "GET") return lsGet("fw.prefs", {});
    if (!save("fw.prefs", body || {})) throw new DwError("storage_full", "This browser's storage is full.");
    return { ok: true };
  }
  if (kind === "watch") {
    const all = lsGet("fw.watch", {});
    if (method === "GET") return { items: Object.entries(all).sort((a, b) => (a[1].added_at < b[1].added_at ? -1 : 1)).map(([k, v]) => ({ ...v.doc, _id: k })) };
    if (!id) throw new DwError("bad_id", "Invalid id");
    if (method === "PUT") {
      if (!all[id] && Object.keys(all).length >= BROWSER_MAX_WATCH) throw new DwError("quota_exceeded", "The watchlist is full.");
      const { _id, ...doc } = body || {};
      all[id] = { doc, added_at: (all[id] && all[id].added_at) || now };
    } else if (method === "PATCH") {
      if (!all[id]) throw new DwError("not_found", "That product is not on the watchlist.");
      const { _id, ...fields } = body || {};
      all[id].doc = { ...all[id].doc, ...fields };
    } else if (method === "DELETE") delete all[id];
    if (!save("fw.watch", all)) throw new DwError("storage_full", "This browser's storage is full.");
    return { ok: true };
  }
  // recent scans: newest first; the oldest are dropped when the browser runs out of room
  let scans = lsGet("fw.scans", []);
  if (method === "GET" && !id) return { items: scans.map((x) => ({ ...x.summary, id: x.id, at: x.at })) };
  if (method === "GET") { const x = scans.find((y) => y.id === id); if (!x) throw new DwError("not_found", "That scan is no longer saved."); return { ...x.summary, id: x.id, at: x.at, results: x.results }; }
  if (method === "DELETE") { save("fw.scans", scans.filter((y) => y.id !== id)); return { ok: true }; }
  const entry = { id: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())), at: now, summary: body.summary, results: body.results };
  scans = [entry, ...scans].slice(0, BROWSER_MAX_SCANS);
  while (!save("fw.scans", scans)) { if (scans.length <= 1) throw new DwError("too_large", "This scan is too large to keep in the browser."); scans.pop(); }
  return { id: entry.id, at: entry.at };
}
// the watchlist lives in data/flipwise.db (hosted: in this browser); these refs keep the same small interface the rest of the app uses
async function reloadWatch() { state.watch = (await api("GET", "/api/watch")).items || []; renderWatch(); }
async function initDb() {
  const path = (id) => "/api/watch/" + encodeURIComponent(id);
  state.watchRef = { doc: (id) => ({
    set: async (doc) => { await api("PUT", path(id), doc); await reloadWatch(); },
    update: async (fields) => { await api("PATCH", path(id), fields); await reloadWatch(); },
    delete: async () => { await api("DELETE", path(id)); await reloadWatch(); },
  }) };
  state.prefsRef = { get: async () => { const d = await api("GET", "/api/prefs"); return { exists: true, data: () => d }; }, set: (p) => api("PUT", "/api/prefs", p) };
  try { state.db = true; await reloadWatch(); }
  catch (e) { state.db = null; renderWatch(); showNotice("#watchNotice", "err", "The watchlist could not be loaded (" + (e.code || "error") + "). Check that the Flipwise server is running, then reload."); return; }
  try { const p = await state.prefsRef.get(); if (p.exists) state.prefs = Object.assign(state.prefs, p.data()); } catch {}
  $("#autoRecheck").checked = !!state.prefs.autoRecheck;
  maybeAutoRecheck();
}
async function addToWatch(r) {
  const msg = $("#watchMsg");
  if (!state.watchRef) { msg.textContent = "The watchlist is not available. Is the Flipwise server running?"; return; }
  const f = filters();
  const doc = {
    title: r.title, store: r.store, storeUrl: r.storeUrl || null, storeProductId: r.storeProductId, image: safeUrl(r.image),
    amazonUrl: r.amazon.url || null, amazonProductId: r.amazon.productId, size: r.amazon.size || null, cat: r.cat, match: r.match, titleGood: !!r.titleGood,
    buy: r.buy, sell: r.amazon.price, target: r.maxBuy, breakEven: r.breakEven, profit: r.m.profit, roi: r.m.roi,
    status: r.status, minRoi: f.minRoi, minProfit: f.minProfit,
    notes: { reason: r.reason || "", warnings: (r.warnings || []).slice(0, 6), info: (r.info || []).slice(0, 6), at: new Date().toISOString() },
    history: [{ t: new Date().toISOString(), buy: r.buy, sell: r.amazon.price }],
    addedAt: new Date().toISOString(), checkedAt: new Date().toISOString(), alerted: false,
  };
  try { await state.watchRef.doc(r.id).set(doc); if (state.selected === r) renderDetail(r); const m2 = $("#watchMsg"); if (m2) m2.textContent = "Added to your watchlist."; }
  catch (e) { msg.textContent = e && e.code === "quota_exceeded" ? "Watchlist is full. Remove some products first." : "Could not save (" + (e && e.code) + ")."; }
}
function sparkline(hist) {
  const pts = (hist || []).filter((h) => isFinite(h.buy));
  if (pts.length < 2) return "";
  const w = 110, h = 30, ys = pts.map((p) => p.buy), lo = Math.min(...ys), hi = Math.max(...ys), span = hi - lo || 1;
  const xy = pts.map((p, i) => [4 + (i * (w - 8)) / (pts.length - 1), 4 + (h - 8) * (1 - (p.buy - lo) / span)]);
  const d = xy.map((p, i) => (i ? "L" : "M") + p[0].toFixed(1) + "," + p[1].toFixed(1)).join(" ");
  const last = xy[xy.length - 1];
  const label = `Store price from ${money(ys[0])} to ${money(ys[ys.length - 1])} over ${pts.length} checks`;
  return `<svg class="spark" role="img" aria-label="${esc(label)}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}"><path d="${d}" fill="none" stroke="var(--indigo)" stroke-width="2"/><circle cx="${last[0]}" cy="${last[1]}" r="4" fill="var(--indigo)" stroke="#fff" stroke-width="2"/></svg>`;
}
function watchButtons(w) {
  const re = document.createElement("button"); re.className = "btn small"; re.type = "button";
  re.textContent = rechecking && state.recheckingId === w._id ? "Re-checking…" : "Re-check · 2 credits";
  re.disabled = rechecking; if (rechecking) re.title = "A re-check is running; wait for it to finish";
  re.onclick = () => recheck([w]);
  const ed = document.createElement("button"); ed.className = "btn small link"; ed.type = "button"; ed.textContent = "Edit target";
  ed.onclick = () => editTarget(w, ed);
  const rm = document.createElement("button"); rm.className = "btn small link danger"; rm.type = "button"; rm.textContent = "Remove";
  rm.onclick = async () => {
    if (rm.dataset.armed) { try { await state.watchRef.doc(w._id).delete(); } catch {} }
    else { rm.dataset.armed = "1"; rm.textContent = "Confirm remove"; setTimeout(() => { if (rm.isConnected) { delete rm.dataset.armed; rm.textContent = "Remove"; } }, 4000); }
  };
  return [re, ed, rm];
}
// your own target price; the computed "pay at most" stays visible next to it
function editTarget(w, btn) {
  const card = btn.closest(".wcard");
  if (card.querySelector(".w-edit")) return;
  const box = document.createElement("form"); box.className = "w-edit";
  const fid = "tgt-" + w._id;
  box.innerHTML = `<div class="field"><label for="${esc(fid)}">Alert me at or below ($)</label><input id="${esc(fid)}" type="number" min="0.01" step="0.01" value="${w.target != null ? round2(w.target) : ""}"></div>
    <button class="btn small primary" type="submit">Save</button><button class="btn small link" type="button">Cancel</button>`;
  box.querySelector("button[type=button]").onclick = () => box.remove();
  box.onsubmit = async (e) => {
    e.preventDefault();
    const v = Number(box.querySelector("input").value);
    if (!(v > 0)) { box.querySelector("input").focus(); return; }
    try { await state.watchRef.doc(w._id).update({ target: v, customTarget: true, alerted: w.buy <= v ? w.alerted : false }); } catch { showNotice("#watchNotice", "err", "The target could not be saved."); }
  };
  card.querySelector(".w-actions").before(box);
  box.querySelector("input").focus();
}
function renderWatch() {
  $("#watchCount").textContent = state.watch.length ? String(state.watch.length) : "";
  const area = $("#watchArea");
  if (!state.db) { area.innerHTML = `<div class="panel empty-state"><h3>Watchlist not available</h3><p>The watchlist is stored by the local Flipwise server in data/flipwise.db. Start the server with <code>bun run dev</code> and reload this page.</p></div>`; return; }
  if (!state.watch.length) { area.innerHTML = `<div class="panel empty-state"><h3>No products watched yet</h3><p>Open a deal and press "Watch price". Each product keeps the highest price worth paying as its target, and Flipwise tells you when the store price drops to it.</p><p><a class="btn primary" href="#find">Find deals</a></p></div>`; return; }
  const items = state.watch.slice().sort((a, b) => (a.buy - (a.target ?? 0)) - (b.buy - (b.target ?? 0)));
  area.innerHTML = `<div class="watch-grid" id="watchGrid"></div>`;
  const grid = $("#watchGrid");
  for (const w of items) {
    const storeName = storeLabel(w.store);
    const hit = w.target != null && w.buy <= w.target;
    const gap = w.target != null && !hit ? w.buy - w.target : null;
    const close = gap != null && gap <= Math.max(1, w.buy * 0.1);
    const k = w.lastError ? "far" : hit ? "hit" : close ? "close" : "far";
    const chip = w.lastError ? `<span class="chip-status error">${icon("error")}Retry</span>`
      : hit ? `<span class="chip-status good">${icon("good")}At target</span>`
      : w.target == null ? `<span class="chip-status skip">No target</span>`
      : `<span class="chip-status ${close ? "check" : "skip"}">${money(gap)} to go</span>`;
    const pctTo = w.target == null ? 0 : hit ? 100 : Math.max(4, Math.min(96, (w.target / w.buy) * 100));
    const prev = (w.history || []).length > 1 ? w.history[w.history.length - 2] : null;
    const trend = prev && prev.buy !== w.buy ? `Was ${money(prev.buy)} on ${when(prev.t)}` : (w.history || []).length > 1 ? `Price unchanged for ${w.history.length} checks` : "";
    const card = document.createElement("article"); card.className = "wcard" + (k === "far" ? "" : " " + k);
    card.innerHTML = `
      <div class="w-top">${thumbHtml(w.image)}
        <div class="w-main"><b>${esc(w.title)}</b><span class="w-meta">${storeName} → Amazon ${money(w.sell)} · ${w.lastError ? "could not read on last check" : "checked " + esc(when(w.checkedAt))}</span></div>
        ${chip}</div>
      <div class="w-price"><span>Now <b>${money(w.buy)}</b></span><span>${w.customTarget ? "Your target" : "Target"} <b>${w.target == null ? "none" : money(w.target)}</b></span></div>
      <div class="w-bar" role="img" aria-label="${hit ? "At or below the target" : w.target == null ? "No target price" : `${money(gap)} above the target`}"><span style="width:${pctTo.toFixed(0)}%"></span></div>
      <div class="w-note">
        ${w.lastError ? `<span class="neg">${esc(w.lastError)}</span>` : ""}
        <span>${pill(w.status, evStar(w))} Profit now ${moneyHtml(w.profit)} · ${pct(w.roi)} ROI${w.prevStatus && w.prevStatus !== w.status && STATUS_LABEL[w.prevStatus] ? ` · was ${esc(STATUS_LABEL[w.prevStatus])}` : ""}</span>
        ${trend ? `<span>${esc(trend)}</span>` : ""}
        ${watchNotesHtml(w)}
      </div>
      ${sparkline(w.history)}
      <div class="w-actions"></div>`;
    card.querySelector(".w-actions").append(...watchButtons(w));
    grid.appendChild(card);
  }
}

// notes for a watched product, built from the pages just read (the same checks a scan makes)
function recheckNotes(w, wp, ap, m, meets) {
  const t = FEES.status_thresholds;
  const wd = (wp.product && wp.product.details) || {}, ad = (ap.product && ap.product.details) || {};
  const warnings = [], info = [];
  if (w.match === "mpn") warnings.push("Matched by model number; barcodes differ or are missing");
  if (w.match === "title" && !w.titleGood) warnings.push("Matched by title only: check the barcode on the box before buying");
  if (w.match === "title" && w.titleGood) info.push("Matched by title: Target lists no barcode or model number. Check the model on the box before buying in bulk");
  if (w.match === "evidence") info.push("Same product by evidence, barcodes differ. Check the box before buying in bulk");
  const ds = wd.seller && typeof wd.seller === "object" ? wd.seller : null;
  if (ds && ds.type === "marketplace") {
    const trust = marketplaceTrust(ds, [wd.brand, wd.manufacturer].filter(Boolean).join(" "));
    if (trust.ok) info.push(trust.note); else warnings.push(`Sold on ${w.store === "walmart" ? "Walmart" : "Target"} by a marketplace seller (${ds.name || "third party"}), not the store itself`);
  }
  if (wp.product && wp.product.availability === "out_of_stock") warnings.push(`Out of stock at ${w.store === "walmart" ? "Walmart" : "Target"}`);
  if ((ad.offers_count || 0) > t.max_amazon_sellers_before_warning) warnings.push(`${ad.offers_count} sellers on the listing`);
  const bsr = (ad.best_sellers_rank || [])[0];
  if (bsr && bsr.rank > t.low_sales_rank) warnings.push(`Low sales rank #${Number(bsr.rank).toLocaleString()}: this price may not sell`);
  if (ad.seller && /amazon/i.test(ad.seller.name || "")) info.push("Amazon itself also sells this listing, so winning the sale (Buy Box) can be harder");
  const reason = m.profit <= 0 ? "Loses money after fees"
    : !meets ? `Profit ${money(m.profit)}, ROI ${pct(m.roi, 1)}: below your targets`
    : warnings[0] || "Meets your ROI and profit targets";
  return { reason, warnings, info, at: new Date().toISOString() };
}
// why the status is what it is, as of the last capture
function watchNotesHtml(w) {
  const n = w.notes;
  if (!n) return `<span>Saved before notes were kept. Re-check to capture them.</span>`;
  const warn = (n.warnings || []).filter((x) => x !== n.reason);
  const items = warn.map((x) => `<li class="warn">${icon("check")}<span>${esc(x)}</span></li>`).join("")
    + (n.info || []).map((x) => `<li class="info">${icon("info")}<span>${esc(x)}</span></li>`).join("");
  return items ? `<details class="d-more small"><summary>Notes as of ${esc(when(n.at))}</summary><ul class="d-list">${items}</ul></details>` : "";
}

let rechecking = false;
// a re-check waits at most this long per product, so one slow page can't lock the watchlist
const RECHECK_LIMIT_MS = 180000;
function withTimeout(promise, ms, message) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new DwError("dw_failed", message)), ms); })]).finally(() => clearTimeout(timer));
}
async function recheck(list) {
  if (rechecking) { showNotice("#watchNotice", "", "A re-check is already running. Wait for it to finish."); return; }
  if (!state.mcp || state.connected === false) { showNotice("#watchNotice", "err", "datawebot is not connected, so prices can't be re-checked."); return; }
  rechecking = true; $("#recheckAll").disabled = true;
  const alerts = []; let below = 0, failed = 0;
  state.scanCap = 0;
  try {
  for (const [i, w] of list.entries()) {
    state.recheckingId = w._id; renderWatch();
    showNotice("#watchNotice", "", `Re-checking ${list.length > 1 ? `${i + 1} of ${list.length}: ` : ""}${w.title.slice(0, 60)}… (up to 3 minutes)`);
    const upd = { checkedAt: new Date().toISOString(), lastError: null };
    try {
      const [wp, ap] = await withTimeout(Promise.all([
        dw("get_product", { product_id: w.storeProductId, max_credits: PRODUCT_CREDITS[w.store] || 2 }),
        dw("get_product", { product_id: w.amazonProductId, max_credits: PRODUCT_CREDITS.amazon }),
      ]), RECHECK_LIMIT_MS, "datawebot didn't answer within 3 minutes. Try again later; an unanswered read is not charged");
      const buy = wp.product && wp.product.price && wp.product.price.amount;
      const sell = ap.product && ap.product.price && ap.product.price.amount;
      if (!buy || !sell) throw new DwError("dw_failed", "A price was missing on this check");
      const size = sizeOf(ap.product && ap.product.details) || w.size || null;
      const m = calc(buy, sell, w.cat, size);
      const target = w.customTarget ? w.target : maxBuy(sell, w.cat, w.minRoi ?? 30, w.minProfit ?? 3, size);
      const meets = m.roi >= (w.minRoi ?? 30) && m.profit >= (w.minProfit ?? 3);
      const notes = recheckNotes(w, wp, ap, m, meets);
      const status = m.profit <= 0 ? "skip" : meets && (w.match === "gtin" || w.match === "evidence" || (w.match === "title" && w.titleGood)) && !notes.warnings.length ? "good" : "check";
      const history = (w.history || []).concat([{ t: upd.checkedAt, buy, sell }]).slice(-60);
      const nowBelow = target != null && buy <= target;
      Object.assign(upd, { buy, sell, target, profit: m.profit, roi: m.roi, status, prevStatus: w.status, history, breakEven: breakEven(buy, w.cat, size), size, alerted: nowBelow, notes });
      if (nowBelow) below++;
      if (nowBelow && !w.alerted) alerts.push(`${w.title.slice(0, 60)}: ${money(buy)} at ${w.store === "walmart" ? "Walmart" : "Target"}, at or below your target ${money(target)}`);
    } catch (e) { upd.lastError = mcpMessage(e).slice(0, 140); failed++; }
    try { await withTimeout(state.watchRef.doc(w._id).update(upd), 20000, "save timed out"); } catch {}
  }
  } finally { rechecking = false; state.recheckingId = null; $("#recheckAll").disabled = false; renderWatch(); }
  const summary = `Re-checked ${list.length} product${list.length > 1 ? "s" : ""}: ${below} at or below target${failed ? `, ${failed} couldn't be read (marked Retry)` : ""}.`;
  if (alerts.length) {
    showNotice("#watchNotice", "ok", "Price alert: " + alerts.join(" · "));
    if (typeof Notification !== "undefined" && Notification.permission === "granted") { for (const a of alerts.slice(0, 3)) { try { new Notification("Flipwise price alert", { body: a.slice(0, 300), icon: "/brand/flipwise-icon-512.png" }); } catch {} } }
  } else showNotice("#watchNotice", failed ? "warn" : "", summary);
  refreshAccount();
}
async function maybeAutoRecheck() {
  if (!state.prefs.autoRecheck || !state.watch.length && !(await waitForWatch())) return;
  if (Date.now() - (state.prefs.lastAuto || 0) < 20 * 3600 * 1000) return;
  if (state.connected !== true) return;
  state.prefs.lastAuto = Date.now();
  try { await state.prefsRef.set(state.prefs); } catch {}
  recheck(state.watch.slice());
}
async function waitForWatch() { for (let i = 0; i < 20 && !state.watch.length; i++) await sleep(500); return state.watch.length > 0; }

/* ======================= connection + desktop ======================= */
function renderStatus() {
  const el = $("#connStatus");
  el.classList.toggle("warn", state.connected === false);
  const kb = $("#keyBtn");
  if (kb && isHosted()) { kb.hidden = false; kb.textContent = getKey() ? "Your key" : "Add your key"; }
  const cache = state.health && state.health.use_cache ? `Identical requests within ${state.health.cache_ttl_minutes} minutes are answered from cache and cost nothing. ` : "";
  if (state.connected === true) {
    el.innerHTML = `<span class="dot on"></span>${state.credits != null ? `<span class="num">${esc(Number(state.credits).toLocaleString())}</span>&nbsp;credits` : "datawebot connected"}`;
    el.title = `datawebot connected. ${cache}Credits are read from your datawebot account.`;
  } else if (state.connected === false && isHosted() && !getKey()) { el.innerHTML = `<span class="dot off"></span>No key`; el.title = "Add your datawebot API key to run live scans. Example results still work."; }
  else if (state.connected === false) { el.innerHTML = `<span class="dot off"></span>Not connected`; el.title = "datawebot is not connected. Example results still work."; }
  else { el.innerHTML = `<span class="dot"></span>Checking…`; el.title = ""; }
  renderEstimate();
}

async function refreshAccount() {
  if (!state.mcp) return;
  try {
    const d = unwrap(await state.mcp.callTool(SERVER, "get_account", {}));
    state.connected = true;
    if (d.credits != null) state.credits = d.credits;
  } catch (e) {
    const de = dwErrorOf(e);
    state.connected = false;
    const msg = de && de.code === "no_api_key" ? (isHosted() ? NO_KEY_MSG.replace(" You can still look at example results.", "") : "No datawebot API key yet. Add DATAWEBOT_API_KEY to the .env file and restart the server.")
      : e && e.status === 401 ? (isHosted() ? "datawebot did not accept your API key. Check it under Your key (top right)." : "datawebot did not accept the API key in .env. Check the key and restart the server.")
      : mcpMessage(e);
    showNotice("#scanNotice", "err", msg + " You can still look at example results.");
  }
  renderStatus();
}
// local: the browser never holds the API key; every datawebot call goes to this app's own server, which adds it.
// hosted: the browser sends the visitor's own key with each call (see getKey) and the server passes it on.
const LOCAL_DW = {
  async callTool(_server, tool, input) {
    const path = tool === "get_account" ? "/api/account" : "/api/dw/" + tool;
    for (let attempt = 0; ; attempt++) {
      let res;
      const headers = tool === "get_account" ? {} : { "Content-Type": "application/json" };
      if (isHosted() && getKey()) headers[KEY_HEADER] = getKey();
      try { res = await fetch(path, tool === "get_account" ? { headers } : { method: "POST", headers, body: JSON.stringify(input || {}) }); }
      catch { throw new DwError("server_unavailable", "The local Flipwise server did not answer."); }
      let body = null; try { body = await res.json(); } catch {}
      if (res.ok) return body || {};
      const er = (body && body.error) || { code: "http_" + res.status, message: "The local server answered " + res.status + ".", retryable: res.status >= 500 };
      // 429: datawebot says how long to wait (Retry-After); wait and try again, at most twice
      if (res.status === 429 && attempt < 2) { await sleep(Math.min(Number(er.retry_after) || 10, 60) * 1000 + 250); continue; }
      const e = new Error(JSON.stringify({ error: er })); e.code = "tool_error"; e.status = res.status; throw e;
    }
  },
};
async function loadHealth() {
  try { state.health = await api("GET", "/api/health"); } catch { state.health = null; }
}
async function initMcp() {
  state.mcp = LOCAL_DW;
  if (state.health && state.health.hosted) {
    if (!getKey()) { state.connected = false; renderStatus(); showNotice("#scanNotice", "warn", NO_KEY_MSG); return; }
    refreshAccount(); return;
  }
  if (!state.health) { state.connected = false; renderStatus(); showNotice("#scanNotice", "err", "The local Flipwise server is not answering. Start it with `bun run dev`. You can still look at example results."); return; }
  if (!state.health.has_key) { state.connected = false; renderStatus(); showNotice("#scanNotice", "warn", "No datawebot API key yet. Add DATAWEBOT_API_KEY to the .env file and restart the server. You can still look at example results."); return; }
  refreshAccount();
}

/* ======================= example data (illustrative, not real) ======================= */
function loadDemo() {
  const f = filters(); const cat = "toys_games";
  const rows = [
    { title: "Example: Building Brick Creative Box, 790 pieces", buy: 24.99, was: 49.99, sell: 49.99, match: "gtin", seller: "Example Toy Co.", offers: 9, bsr: 1840 },
    { title: "Example: Foam Dart Blaster with 12 darts", buy: 12.00, was: 24.99, sell: 29.99, match: "evidence", seller: "Example Seller LLC", offers: 4, bsr: 5200 },
    { title: "Example: Magnetic Tiles Mini Set, 101 pieces", buy: 22.99, was: 34.99, sell: 35.99, match: "gtin", seller: "Example Brand Store", offers: 6, bsr: 15400 },
    // Amazon search showed 9.97 but the product page 26: held back from Good by the price-gap warning
    { title: "Example: Unicorn Building Set, 3-in-1, 145 pieces", buy: 9.97, was: 14.99, sell: 26.00, search: 9.97, match: "gtin", seller: "Example Brick Shop", offers: 7, bsr: 2300 },
    { title: "Example: Wooden Play Food Counter", buy: 25.10, was: 59.99, sell: 25.10, match: "gtin", seller: "Amazon.com", offers: 12, bsr: 1219 },
    { title: "Example: Doll Playset, brunette version", buy: 15.00, was: 32.39, sell: null, match: null },
  ];
  state.results = rows.map((x, i) => {
    const r = { id: "demo" + i, title: x.title, store: "walmart", buy: x.buy, was: x.was, discount: (1 - x.buy / x.was) * 100, cat, warnings: [], match: x.match, storeGtin: x.match ? ["000000000" + i] : ["111111111"], storeMpn: "ex-" + i, storeUrl: null };
    if (x.match) {
      r.amazon = { title: x.title.replace("Example: ", "Example listing: "), price: x.sell, gtin: ["000000000" + i], mpn: "ex-" + i, searchPrice: x.search || x.sell, sameG: true, sameM: true, seller: x.seller, offers: x.offers, bsr: { rank: x.bsr, category: "Toys & Games" }, url: null, asOf: null };
      if (x.match === "evidence") {
        r.amazon.gtin = ["222222222" + i]; r.amazon.sameG = false; r.amazon.sameM = false;
        r.evidence = { strong: true, passed: 6, known: 6, checks: [
          { name: "Same brand", ok: true, note: "Example Brand" }, { name: "Same product description", ok: true, note: "98% of words in common" },
          { name: "Same feature list", ok: true, note: "5 of 5 points identical" }, { name: "Same size", ok: true, note: "12 x 4 x 9 in / 12 x 4 x 9 inches" },
          { name: "Similar weight", ok: null, note: "not given on both pages" }, { name: "Same pack size", ok: true, note: "" }, { name: "Price in a normal range", ok: true, note: "" }] };
      }
      r.amazonChecked = [r.amazon];
      finishResult(r, f);
    } else { r.noMatchReason = "Different variant on Amazon (barcodes differ)"; r.amazonChecked = []; }
    const v = judge(r, f); r.status = v.status; r.reason = v.reason; return r;
  });
  state.demo = true; state.fromHistory = false; state.scanCredits = 0; state.selected = null; state.tab = "all"; $("#detail").hidden = true; $("#progressPanel").hidden = true;
  showNotice("#scanNotice", "warn", "Example data: made-up products and prices, to show how results look. Search above for real data.");
  renderResults();
}

/* ======================= fees view ======================= */
function renderFees() {
  $("#feeMeta").textContent = `Referral rates copied from Amazon's official pricing page (checked ${FEES.checked_on}). FBA fees are estimates: when the Amazon page gives size and weight, the fee comes from the 2026 size tier (third-party summary of Amazon's rate card, non-peak rates); otherwise from the category average below. Both include the 3.5% surcharge; holiday peak fees (15 Oct to 14 Jan) are not included. Check real items in Amazon's FBA Revenue Calculator.`;
  const rows = Object.entries(FEES.referral.categories).map(([k, c]) => {
    const tiers = c.tier_basis === "portion" ? "15% up to $100, 8% above (per portion)" : c.tiers.map((t) => `${Math.round(t.rate * 100)}%${t.up_to != null ? ` ≤ $${t.up_to}` : c.tiers.length > 1 ? " above" : ""}`).join(", ");
    const min = c.minimum_fee_usd ?? FEES.referral.minimum_fee_usd;
    return `<tr><td>${esc(c.label)}</td><td>${esc(tiers)}</td><td class="r">${min ? money(min) : "none"}</td><td class="r">${money(fbaFee(k))} <span class="est">est.</span></td></tr>`;
  }).join("");
  $("#feeTable").innerHTML = `<thead><tr><th>Category</th><th>Referral fee (official)</th><th class="r">Min. fee</th><th class="r">FBA fee</th></tr></thead><tbody>${rows}</tbody>`;
  const c = FEES.cost_defaults;
  $("#costTiles").innerHTML = `
    <div class="tile"><b>${pct(c.sales_tax_pct * 100)}</b><span>Sales tax on the buy price</span></div>
    <div class="tile"><b>${money(c.inbound_shipping_per_unit_usd)}</b><span>Shipping to Amazon, per unit</span></div>
    <div class="tile"><b>${money(c.prep_per_unit_usd)}</b><span>Prep and label, per unit</span></div>
    <div class="tile"><b>Pro</b><span>Professional selling plan assumed ($0.99/item Individual fee not included)</span></div>`;
}

/* ======================= wiring ======================= */
const VIEWS = ["find", "watchlist", "how"];
function showView(v) {
  // /app#demo opens example results without spending anything
  if (v === "demo") { showView("find"); history.replaceState(null, "", "#demo"); loadDemo(); return; }
  if (!VIEWS.includes(v)) v = "find";
  for (const id of VIEWS) $("#view-" + id).hidden = id !== v;
  for (const a of document.querySelectorAll("[data-view]")) { if (a.dataset.view === v) a.setAttribute("aria-current", "page"); else a.removeAttribute("aria-current"); }
  if (location.hash.slice(1) !== v) history.replaceState(null, "", "#" + v);
  document.title = "Flipwise · " + ({ find: "Find deals", watchlist: "Watchlist", how: "How we calculate" })[v];
  lsSet("fw.view", v);
}
function autosize() { const q = $("#q"); q.style.height = "auto"; q.style.height = Math.min(q.scrollHeight, 220) + "px"; q.style.overflowY = q.scrollHeight > 220 ? "auto" : "hidden"; }
function init() {
  const sel = $("#feeCat");
  for (const [k, c] of Object.entries(FEES.referral.categories)) { const o = document.createElement("option"); o.value = k; o.textContent = c.label; sel.appendChild(o); }
  sel.value = FEES.referral.categories[lsGet("fw.cat", "")] ? lsGet("fw.cat", "") : "toys_games";
  renderFees();
  state.sort = SORTS[lsGet("fw.sort", "best")] ? lsGet("fw.sort", "best") : "best";
  state.tab = "all";
  $("#srcWalmart").checked = lsGet("fw.walmart", true);
  $("#srcTarget").checked = lsGet("fw.target", false);
  window.addEventListener("hashchange", () => { showView(location.hash.slice(1)); window.scrollTo(0, 0); });
  document.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    if ($("#filtersBox").open) { $("#filtersBox").open = false; $("#filterSummary").focus(); }
    else if (!$("#detail").hidden) closeDetail();
  });
  document.addEventListener("click", (e) => { const fb = $("#filtersBox"); if (fb.open && !fb.contains(e.target)) fb.open = false; });
  const q = $("#q");
  q.addEventListener("input", () => { autosize(); renderEstimate(); });
  q.addEventListener("keydown", (e) => { if (e.key === "Enter" && !e.shiftKey && !e.isComposing) { e.preventDefault(); $("#scanForm").requestSubmit(); } });
  for (const id of ["#srcWalmart", "#srcTarget", "#candidates", "#maxBuyPrice", "#feeCat", "#onlySale"]) $(id).addEventListener("input", renderEstimate);
  $("#srcWalmart").addEventListener("change", (e) => lsSet("fw.walmart", e.target.checked));
  $("#srcTarget").addEventListener("change", (e) => lsSet("fw.target", e.target.checked));
  $("#feeCat").addEventListener("change", (e) => lsSet("fw.cat", e.target.value));
  for (const id of ["#minRoi", "#minProfit"]) $(id).addEventListener("input", () => { rejudgeAll(); renderEstimate(); });
  $("#filtersDone").onclick = () => { $("#filtersBox").open = false; $("#filterSummary").focus(); };
  for (const b of document.querySelectorAll("#suggest [data-q]")) b.onclick = () => { q.value = b.dataset.q; autosize(); renderEstimate(); q.focus(); };
  $("#scanForm").addEventListener("submit", (e) => { e.preventDefault(); if (!state.running && !$("#scanBtn").disabled) runScan(); });
  $("#demoBtn").onclick = loadDemo;
  $("#recheckAll").onclick = () => { if (state.watch.length) recheck(state.watch.slice()); };
  $("#autoRecheck").onchange = async (e) => { state.prefs.autoRecheck = e.target.checked;
    if (e.target.checked && typeof Notification !== "undefined" && Notification.permission === "default") Notification.requestPermission().catch(() => {}); if (state.prefsRef) { try { await state.prefsRef.set(state.prefs); } catch {} } };
  renderStatus(); renderResults();
  showView(location.hash.slice(1) || lsGet("fw.view", "find"));
  initKeyDialog();
  loadHealth().then(() => { initMcp(); initDb(); loadRecent(); });
}
// hosted version: paste, replace or forget your own datawebot key
function initKeyDialog() {
  const dlg = $("#keyDialog"), input = $("#keyInput"), msg = $("#keyMsg");
  if (!dlg || !dlg.showModal) return;
  $("#keyBtn").onclick = () => { input.value = ""; msg.textContent = getKey() ? "A key is saved in this tab. Paste a new one to replace it, or forget it." : ""; dlg.showModal(); input.focus(); };
  $("#keyCancel").onclick = () => dlg.close();
  $("#keyForget").onclick = () => {
    setKey(""); input.value = ""; dlg.close();
    Object.assign(state, { connected: false, credits: null });
    renderStatus(); showNotice("#scanNotice", "warn", "Your key was forgotten in this browser. " + NO_KEY_MSG);
  };
  $("#keyForm").addEventListener("submit", (e) => {
    const k = input.value.trim();
    if (!/^[\x21-\x7e]{8,256}$/.test(k)) { e.preventDefault(); msg.textContent = "That doesn't look like a datawebot API key (it usually starts with dwb_)."; return; }
    setKey(k); input.value = "";
    $("#scanNotice").innerHTML = ""; state.connected = null; renderStatus(); refreshAccount();
  });
}

async function start() {
  try {
    const res = await fetch("/api/fees");
    if (!res.ok) throw new Error("status " + res.status);
    FEES = await res.json();
    FEES.checked_on = (FEES._meta && FEES._meta.verification && FEES._meta.verification.referral && FEES._meta.verification.referral.checked_on) || (FEES._meta && FEES._meta.last_updated) || "unknown";
  } catch (e) {
    document.querySelector("main").innerHTML = `<div class="panel empty"><h3>Flipwise can't load its fee table</h3><p>config/fees.json could not be read from the local server. Check that the server is running (<code>bun run dev</code>) and reload.</p></div>`;
    return;
  }
  init();
}
start();
