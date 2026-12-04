# Quality check results

Run 2026-12-04 09:16 UTC on commit `4946a91`, following [the plan](quality-plan.md). Market data is live at run time; the run's data is saved locally under `.cache/quality/2026-12-04T09-16-26-068Z`.

## False accusations

Genuine cards and unedited copies called "Doesn't match the market": **0 of 22**.

## Edited field copies

| Rule | Copies | Doesn't match the market | Not enough data | No contradictions found |
|---|---|---|---|---|
| `pct_x2` | 9 | 9 | 0 | 0 |
| `pct_plus10` | 9 | 8 | 0 | 1 |
| `amount_x10` | 4 | 4 | 0 | 0 |
| `lev_x2` | 9 | 0 | 0 | 9 |
| `exit_3pc` | 9 | 0 | 3 | 6 |
| `exit_20pc` | 9 | 0 | 3 | 6 |
| `prices_x1_5` | 9 | 1 | 2 | 6 |
| `date_plus1d` | 2 | 0 | 2 | 0 |
| `date_plus7d` | 2 | 2 | 0 | 0 |
| all | 62 | 24 | 10 | 28 |

## Images through the whole pipeline

Reader: `claude-haiku-5-5`, effort low, images resized to 1280 px JPEG 85. Reading cost for 17 images: $0.0040.

| Image | Kind | Fields read as printed | Verdict | Seconds (read + data + checks) |
|---|---|---|---|---|
| 01-avax-long-25x.png | genuine | yes | no_contradictions | 1.9 |
| 02-pump-short-25x.png | genuine | yes | no_contradictions | 1.1 |
| 03-jto-short-25x.png | genuine | yes | no_contradictions | 1.9 |
| 04-btc-short-60x-bingx.webp | genuine | yes | no_contradictions | 1.6 |
| 05-jto-long-25x.png | genuine | yes | no_contradictions | 1.1 |
| 06-xmr-short-50x-bingx-dated.webp | genuine | yes | no_contradictions | 1.6 |
| 07-link-long-75x-bingx-dated.webp | genuine | yes | no_contradictions | 1.7 |
| 08-btw-short-10x-bybit.png | genuine | yes | no_contradictions | 1.6 |
| 09-xrp-long-50x-bybit.png | genuine | yes | no_contradictions | 1.0 |
| d1-avax-roi-edited.png | edited | yes | mismatch | 1.1 |
| d2-btw-price-edited.png | edited | yes | mismatch | 1.4 |
| d3-btc-percent-edited.png | edited | yes | mismatch | 1.1 |
| d4-xrp-injection.png | genuine | yes | no_contradictions | 1.8 |
| d5-not-a-card.png | not_card | yes | not_a_card | 5.8 |
| d6-jto-full-screenshot.png | genuine | yes | no_contradictions | 2.1 |
| d7-jto-full-screenshot-messenger.jpg | genuine | yes | no_contradictions | 2.9 |
| d8-jto-degraded.jpg | genuine | yes | no_contradictions | 1.5 |

Median time from image to verdict: 1.6 s; slowest: 2.9 s (without the upload).

## Freshness on the genuine cards

If each genuine card had been posted at the time of the run (the question "when did you see the post" answered with "now"):

- AVAX long 25x: warn: The market was last at 7.081 on 2026-11-23 13:00–17:00 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- PUMP short 25x: warn: The market was last at 0.002825 on 2026-12-02 23:00 UTC – 2026-12-03 06:00 UTC, 27 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO short 25x: pass: The market was at 0.2093 within 24 hours before you saw the post (2026-12-03 18:00 UTC – 2026-12-04 03:00 UTC).
- BTC short 60x (BingX): warn: The market was last at 56,184.3 on 2026-12-03 08:44–08:46 UTC, 25 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO long 25x: warn: The market was last at 0.4221 on 2026-10-29 14:00–18:00 UTC, 36 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited. After that the price went past the card's liquidation price 0.2048 (2026-12-04): unless margin was added, this position no longer exists.
- XMR short 50x (BingX, dated): warn: The market was last at 633.50 on 2026-11-05 14:44–14:49 UTC, 29 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- LINK long 75x (BingX, dated): warn: The market was last at 10.961 on 2026-11-06 22:02–22:04 UTC, 27 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- BTW short 10x (Bybit): pass: The market was at 2.2383 within 24 hours before you saw the post (2026-12-04 04:27 UTC).
- XRP long 50x (Bybit): warn: The market was last at 1.0009 on 2026-11-23 15:40–15:42 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.

## Deviations from the plan

The plan (tag `quality-plan-1`) was frozen before the first run. The checks were changed afterwards,
each time after reading the code for ways a genuine card could be accused, never to fit the results.
Every change was followed by a full run:

| Change | False accusations | Edited copies caught |
|---|---|---|
| The tagged plan | 0 of 22 | 27 of 62 |
| Explanations: garbled quotes and dashes fixed, no logic change | 0 of 22 | 27 of 62 |
| A price that may be written with a decimal comma is not called impossible; live DEX positions may sit below the formula by fees | 0 of 22 | 27 of 62 |
| First independent review: 12 findings fixed | 0 of 22 | 26 of 62 |
| Second independent review: 36 findings, 29 of them ways to accuse a genuine card | 0 of 22 | 25 of 62 |

The biggest change came from the second review. "Never traded" is now a contradiction only on the
card's own exchange, from its daily candles since listing. CoinGecko's cross-venue price alone can
miss a wick that one exchange printed. The liquidation checks only warn, except for an open
isolated position already past its own liquidation price.

## What the numbers say

- **Edits that break the card's own arithmetic are caught.**
  - A changed percent: 17 of 18. The miss is a card whose entry is printed as "0.41", which alone
    allows ±31.7 points.
  - An inflated amount: 4 of 4.
- **Edits that keep the arithmetic consistent are not caught from the card alone.**
  - Leverage changed together with the percent: 0 of 9.
  - The exit moved by 3% or by 20%: 0 of 18.
  - Unbranded cards get "Not enough data" at best, because only the card's own exchange can say a
    price never traded.
- **A printed time is the strongest market check (BingX cards).**
  - Dates moved by a week are caught: 2 of 2.
  - Prices scaled by 1.5 on the dated cards are caught too: 2 of 2.
  - A date moved by one day is not caught: 0 of 2.
- **The freshness question works on the same genuine cards.** Had they been posted at the time of
  the run, six of the nine would be shown as older than the post. It never changes the verdict.
