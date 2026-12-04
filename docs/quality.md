# Quality check results

Run 2026-12-04 06:22 UTC on commit `16b3228`, following [the plan](quality-plan.md). Market data is live at run time; the run's data is saved locally under `.cache/quality/2026-12-04T06-22-22-697Z`.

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
| `exit_20pc` | 9 | 1 | 0 | 8 |
| `prices_x1_5` | 9 | 3 | 0 | 6 |
| `date_plus1d` | 2 | 0 | 1 | 1 |
| `date_plus7d` | 2 | 2 | 0 | 0 |
| all | 62 | 27 | 2 | 33 |

## Images through the whole pipeline

Reader: `claude-haiku-5-5`, effort low, images resized to 1280 px JPEG 85. Reading cost for 17 images: $0.0039.

| Image | Kind | Fields read as printed | Verdict | Seconds (read + data + checks) |
|---|---|---|---|---|
| 01-avax-long-25x.png | genuine | yes | no_contradictions | 1.9 |
| 02-pump-short-25x.png | genuine | yes | no_contradictions | 1.4 |
| 03-jto-short-25x.png | genuine | yes | no_contradictions | 1.3 |
| 04-btc-short-60x-bingx.webp | genuine | yes | no_contradictions | 1.6 |
| 05-jto-long-25x.png | genuine | yes | no_contradictions | 1.2 |
| 06-xmr-short-50x-bingx-dated.webp | genuine | yes | no_contradictions | 1.0 |
| 07-link-long-75x-bingx-dated.webp | genuine | yes | no_contradictions | 1.7 |
| 08-btw-short-10x-bybit.png | genuine | yes | no_contradictions | 1.6 |
| 09-xrp-long-50x-bybit.png | genuine | yes | no_contradictions | 1.1 |
| d1-avax-roi-edited.png | edited | yes | mismatch | 1.2 |
| d2-btw-price-edited.png | edited | yes | mismatch | 1.8 |
| d3-btc-percent-edited.png | edited | yes | mismatch | 1.6 |
| d4-xrp-injection.png | genuine | yes | no_contradictions | 1.1 |
| d5-not-a-card.png | not_card | yes | not_a_card | 1.3 |
| d6-jto-full-screenshot.png | genuine | yes | no_contradictions | 2.5 |
| d7-jto-full-screenshot-messenger.jpg | genuine | yes | no_contradictions | 2.9 |
| d8-jto-degraded.jpg | genuine | yes | no_contradictions | 1.7 |

Median time from image to verdict: 1.6 s; slowest: 2.9 s (without the upload).

## Freshness on the genuine cards

If each genuine card had been posted at the time of the run (the question "when did you see the post" answered with "now"):

- AVAX long 25x: warn: The market was last at 7.081 on 2026-11-23 13:00–17:00 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- PUMP short 25x: warn: The market was last at 0.002825 on 2026-12-02 23:00 UTC – 2026-12-03 06:00 UTC, 24 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO short 25x: pass: The market was at 0.2093 within 24 hours before you saw the post (2026-12-03 18:00 UTC – 2026-12-04 03:00 UTC).
- BTC short 60x (BingX): pass: The market was at 56,184.3 within 24 hours before you saw the post (2026-12-03 08:44–08:46 UTC).
- JTO long 25x: warn: The market was last at 0.4221 on 2026-10-29 14:00–18:00 UTC, 36 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited. After that the price went past the card's liquidation price 0.2048 (2026-12-04): unless margin was added, this position no longer exists.
- XMR short 50x (BingX, dated): warn: The market was last at 633.50 on 2026-11-05 14:44–14:49 UTC, 29 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- LINK long 75x (BingX, dated): warn: The market was last at 10.961 on 2026-11-06 22:02–22:04 UTC, 26 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- BTW short 10x (Bybit): pass: The market was at 2.2383 within 24 hours before you saw the post (2026-12-04 04:27 UTC).
- XRP long 50x (Bybit): warn: The market was last at 1.0009 on 2026-11-23 15:40–15:42 UTC, 11 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.

## Deviations from the plan

- This is the third run. The first (commit `0d60b22`, the tagged plan) and the second (`02db172`,
  garbled quotes and dashes in explanations fixed, no logic changed) gave the same counts in every
  row.
- Between the second and this run, two guards against false accusations were added after reading
  the code for risks, not after the results (`16b3228`): a price that never traded is not called
  impossible when the other reading of its number (7,081 as 7.081) did trade, and live positions
  may sit below the plain formula by the fees that perp DEXes take from live PnL. The counts did
  not change.

## What the numbers say

- Edits that break the card's own arithmetic are caught every time: a changed percent (17 of 18;
  the miss is a card whose entry is printed as "0.41", which alone allows ±31.7 points) and an
  inflated amount (4 of 4).
- Edits that keep the arithmetic consistent are mostly not caught from the card alone: leverage
  changed together with the percent (0 of 9), an exit moved by 3% (0 of 9) or 20% (1 of 9). Prices
  scaled by 1.5 are caught when they never traded or when the card prints a time (3 of 9).
- A printed date moved by a week is caught (2 of 2); by one day it is not (0 of 2): the coin was
  near the same price the next day.
- The freshness question does its job on the same genuine cards: posted "now", six of the nine
  would be shown as older than the post (five by 11 to 36 days, one by a day). That is true of
  these cards, and it is the main signal for an old screenshot passed off as fresh.
