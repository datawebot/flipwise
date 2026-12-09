# Flipwise brand

The source files are in [`flipwise/`](../flipwise/): the brand sheet, the key visuals and the logo kit. The web app uses copies in `public/brand/`.

## Name and voice

- **Flipwise**, one word, capital F. Never "FlipWise" or "Flip Wise".
- Tagline: **Buy low. Sell smart.**
- One-liner: *Flipwise scans Walmart and Target deals and matches them to Amazon, so you see the profit before you buy.*
- Calls to action: **Start finding flips**, **See how it works**.
- Voice: plain, confident, honest. Say what is an estimate. Never promise profit.
- Data partner: write "datawebot" in lowercase.

## Colors

| Name | Hex | Use |
|---|---|---|
| Indigo | `#4F46E5` | Primary: logo tile, buttons, links, active tabs, hero background |
| Amber | `#F59E0B` | Profit accent, used sparingly: logo dot, "Profit, before you buy" pill, highlights |
| Amber Light | `#FCD34D` | Highlight text on Indigo ("Sell smart.") |
| Ink | `#18181B` | Main text, the "Flip" in the wordmark |
| Mist | `#EEF0FF` | Calm areas: selected rows, active tab, labels, cards |

Status colors (green Good deal, amber-brown Check, gray Not worth it, blue Couldn't read) are separate from the brand colors and always come with an icon and a word, never color alone.

In code: `public/styles.css` → `:root` (`--indigo`, `--amber`, `--amber-light`, `--mist`, `--ink`).

## Type

| Role | Font |
|---|---|
| Headlines, logo, big numbers | **Space Grotesk** Bold |
| Body and UI | **Inter** (tabular numbers for prices) |

Both load from Google Fonts in `public/index.html` and `public/app.html`, with system fonts as fallback.

## Logo

Use the files from the logo kit; never retype the wordmark or redraw the icon.

| File (`flipwise/Flipwise-logo-kit_1/`) | Use |
|---|---|
| `svg/flipwise-logo-horizontal.svg` | Default, on light backgrounds (app header, README) |
| `svg/flipwise-logo-horizontal-on-dark.svg` | On Indigo or dark backgrounds |
| `svg/flipwise-logo-stacked.svg` | Square spaces |
| `svg/flipwise-logo-mono-black.svg`, `…-mono-white.svg` | One-color print or overlays |
| `svg/flipwise-icon.svg`, `png/flipwise-icon-512.png` | App icon, avatars |
| `png/favicon.ico`, `png/favicon-32.png`, `png/apple-touch-icon-180.png` | Browser and home-screen icons |

Keep clear space around the logo of at least the height of the amber dot's tile corner (about a quarter of the icon). Don't stretch, recolor, rotate or add effects.

## Key visuals

- `flipwise/Flipwise-key-visual-hero-16x9.png`: hero and slides. The app's start screen rebuilds this layout in HTML/CSS (Indigo panel, tagline, BUY and SELL cards, amber pill) so it stays sharp at every size.
- `flipwise/Flipwise-key-visual-social-1x1.png`: social posts; also `public/brand/og-image.png` for link previews.
