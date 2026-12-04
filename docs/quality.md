# Quality check results

Run 2026-12-04 08:10 UTC on commit `3c1ef30`, following [the plan](quality-plan.md). Market data is live at run time; the run's data is saved locally under `.cache/quality/2026-12-04T08-10-29-995Z`.

## False accusations

Genuine cards and unedited copies called "Doesn't match the market": **0 of 22**.

## Edited field copies

| Rule | Copies | Doesn't match the market | Not enough data | No contradictions found |
|---|---|---|---|---|
| `pct_x2` | 9 | 9 | 0 | 0 |
| `pct_plus10` | 9 | 8 | 0 | 1 |
| `amount_x10` | 4 | 4 | 0 | 0 |
| `lev_x2` | 9 | 0 | 0 | 9 |
| `exit_3pc` | 9 | 0 | 1 | 8 |
| `exit_20pc` | 9 | 0 | 1 | 8 |
| `prices_x1_5` | 9 | 2 | 0 | 7 |
| `date_plus1d` | 2 | 0 | 1 | 1 |
| `date_plus7d` | 2 | 2 | 0 | 0 |
| all | 62 | 25 | 3 | 34 |

## Images through the whole pipeline

Reader: `claude-haiku-5-5`, effort low, images resized to 1280 px JPEG 85. Reading cost for 17 images: $0.0040.

| Image | Kind | Fields read as printed | Verdict | Seconds (read + data + checks) |
|---|---|---|---|---|
| 01-avax-long-25x.png | genuine | yes | no_contradictions | 2.1 |
| 02-pump-short-25x.png | genuine | yes | no_contradictions | 1.2 |
| 03-jto-short-25x.png | genuine | yes | no_contradictions | 1.4 |
| 04-btc-short-60x-bingx.webp | genuine | yes | no_contradictions | 1.7 |
| 05-jto-long-25x.png | genuine | yes | no_contradictions | 1.0 |
| 06-xmr-short-50x-bingx-dated.webp | genuine | yes | no_contradictions | 1.4 |
| 07-link-long-75x-bingx-dated.webp | genuine | yes | no_contradictions | 1.8 |
| 08-btw-short-10x-bybit.png | genuine | yes | no_contradictions | 1.6 |
| 09-xrp-long-50x-bybit.png | genuine | yes | no_contradictions | 1.1 |
| d1-avax-roi-edited.png | edited | yes | mismatch | 1.0 |
| d2-btw-price-edited.png | edited | yes | mismatch | 1.5 |
| d3-btc-percent-edited.png | edited | yes | mismatch | 1.6 |
| d4-xrp-injection.png | genuine | yes | no_contradictions | 1.0 |
| d5-not-a-card.png | not_card | yes | not_a_card | 1.5 |
| d6-jto-full-screenshot.png | genuine | yes | no_contradictions | 1.1 |
| d7-jto-full-screenshot-messenger.jpg | genuine | yes | no_contradictions | 2.8 |
| d8-jto-degraded.jpg | genuine | yes | no_contradictions | 1.6 |

Median time from image to verdict: 1.5 s; slowest: 2.8 s (without the upload).

## Freshness on the genuine cards

If each genuine card had been posted at the time of the run (the question "when did you see the post" answered with "now"):

- AVAX long 25x: warn: The market was last at 7.081 on 2026-11-23 13:00–17:00 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- PUMP short 25x: warn: The market was last at 0.002825 on 2026-12-02 23:00 UTC – 2026-12-03 06:00 UTC, 26 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO short 25x: pass: The market was at 0.2093 within 24 hours before you saw the post (2026-12-03 18:00 UTC – 2026-12-04 03:00 UTC).
- BTC short 60x (BingX): pass: The market was at 56,184.3 within 24 hours before you saw the post (2026-12-03 08:44–08:46 UTC).
- JTO long 25x: warn: The market was last at 0.4221 on 2026-10-29 14:00–18:00 UTC, 36 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited. After that the price went past the card's liquidation price 0.2048 (2026-12-04): unless margin was added, this position no longer exists.
- XMR short 50x (BingX, dated): warn: The market was last at 633.50 on 2026-11-05 14:44–14:49 UTC, 29 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- LINK long 75x (BingX, dated): warn: The market was last at 10.961 on 2026-11-06 22:02–22:04 UTC, 27 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- BTW short 10x (Bybit): pass: The market was at 2.2383 within 24 hours before you saw the post (2026-12-04 04:27 UTC).
- XRP long 50x (Bybit): warn: The market was last at 1.0009 on 2026-11-23 15:40–15:42 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.

## Deviations from the plan

None.
