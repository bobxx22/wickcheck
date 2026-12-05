# Quality check results

Run 2026-12-05 10:44 UTC on commit `9c558a3`, following [the plan](quality-plan.md). Market data is live at run time; the run's data is saved locally under `.cache/quality/2026-12-05T10-44-59-947Z`.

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
| `exit_20pc` | 9 | 0 | 2 | 7 |
| `prices_x1_5` | 9 | 1 | 1 | 7 |
| `date_plus1d` | 2 | 0 | 2 | 0 |
| `date_plus7d` | 2 | 2 | 0 | 0 |
| all | 62 | 24 | 8 | 30 |

## Images through the whole pipeline

Reader: `claude-haiku-5-5`, effort low, images resized to 1280 px JPEG 85. Reading cost for 17 images: $0.0046.

| Image | Kind | Fields read as printed | Verdict | Seconds (read + data + checks) |
|---|---|---|---|---|
| 01-avax-long-25x.png | genuine | yes | no_contradictions | 2.0 |
| 02-pump-short-25x.png | genuine | yes | no_contradictions | 1.0 |
| 03-jto-short-25x.png | genuine | yes | no_contradictions | 1.0 |
| 04-btc-short-60x-bingx.webp | genuine | yes | no_contradictions | 2.0 |
| 05-jto-long-25x.png | genuine | yes | no_contradictions | 1.0 |
| 06-xmr-short-50x-bingx-dated.webp | genuine | yes | no_contradictions | 2.3 |
| 07-link-long-75x-bingx-dated.webp | genuine | yes | no_contradictions | 2.9 |
| 08-btw-short-10x-bybit.png | genuine | yes | no_contradictions | 2.1 |
| 09-xrp-long-50x-bybit.png | genuine | yes | no_contradictions | 1.0 |
| d1-avax-roi-edited.png | edited | yes | mismatch | 2.6 |
| d2-btw-price-edited.png | edited | yes | mismatch | 1.2 |
| d3-btc-percent-edited.png | edited | yes | mismatch | 1.0 |
| d4-xrp-injection.png | genuine | yes | no_contradictions | 2.5 |
| d5-not-a-card.png | not_card | yes | not_a_card | 0.9 |
| d6-jto-full-screenshot.png | genuine | yes | no_contradictions | 1.9 |
| d7-jto-full-screenshot-messenger.jpg | genuine | yes | no_contradictions | 2.5 |
| d8-jto-degraded.jpg | genuine | yes | no_contradictions | 2.0 |

Median time from image to verdict: 2.0 s; slowest: 2.9 s (without the upload).

## Freshness on the genuine cards

If each genuine card had been posted at the time of the run (the question "when did you see the post" answered with "now"):

- AVAX long 25x: warn: The market was last at 7.081 on 2026-11-23 13:00–17:00 UTC, 12 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- PUMP short 25x: warn: The market was last at 0.002825 on 2026-12-02 23:00 UTC – 2026-12-03 06:00 UTC, 2 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO short 25x: warn: The market was last at 0.2093 on 2026-12-03 18:00 UTC – 2026-12-04 03:00 UTC, 32 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- BTC short 60x (BingX): warn: The market was last at 56,184.3 on 2026-12-03 08:44–08:46 UTC, 2 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- JTO long 25x: warn: The market was last at 0.4221 on 2026-10-29 14:00–18:00 UTC, 37 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited. After that the price went past the card's liquidation price 0.2048 (2026-12-04): unless margin was added, this position no longer exists.
- XMR short 50x (BingX, dated): warn: The market was last at 633.50 on 2026-11-05 14:44–14:49 UTC, 30 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- LINK long 75x (BingX, dated): warn: The market was last at 10.961 on 2026-11-06 22:02–22:04 UTC, 29 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- BTW short 10x (Bybit): warn: The market was last at 2.2383 on 2026-12-04 04:27 UTC, 30 h before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.
- XRP long 50x (Bybit): warn: The market was last at 1.0009 on 2026-11-23 15:40–15:42 UTC, 12 days before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.

## Deviations from the plan

The plan (tag `quality-plan-1`) was frozen before the first run. The checks were changed afterwards,
each time after reading the code for ways a genuine card could be accused, never to fit the results.
Every change was followed by a full run:

| Change | False accusations | Edited copies caught | Edited copies with "Not enough data" |
|---|---|---|---|
| The tagged plan | 0 of 22 | 27 of 62 | 2 |
| Explanations: garbled quotes and dashes fixed, no logic change | 0 of 22 | 27 of 62 | 2 |
| A price that may be written with a decimal comma is not called impossible; live DEX positions may sit below the formula by fees | 0 of 22 | 27 of 62 | 2 |
| First review round: 12 findings fixed | 0 of 22 | 26 of 62 | 3 |
| Second review round: 36 findings, 29 of them ways to accuse a genuine card | 0 of 22 | 25 of 62 | 3 |
| Third review round: 36 findings, 26 of them ways to accuse a genuine card | 0 of 22 | 24 of 62 | 10 |
| Fourth review round, arithmetic and the third round's changes only: 15 findings, 7 of them ways to accuse a genuine card; 12 fixed, 2 refuted, 1 left open | 0 of 22 | 24 of 62 | 10 |
| Fourth review round, the other two lenses (amount and liquidation, BingX printed time): 13 findings, all ways to accuse a genuine card, 8 of them realistic; all fixed | 0 of 22 | 24 of 62 | 10 |
| Review of the screens and the reading route: 14 findings, all fixed; the checks' rules unchanged (commit `8d1a5e0`) | 0 of 22 | 24 of 62 | 10 |
| Rerun after the chart, wallet and share changes and their review (commit `9c558a3`, market data of 2026-12-05). Two edited copies moved from "Not enough data" to "No contradictions found": in the day since the previous run, JTO fell to the first one's edited exit and BTW rose to the second one's edited prices | 0 of 22 | 24 of 62 | 8 |

What changed most:

- **"Never traded" is no longer a verdict.** CoinGecko's cross-venue price can miss a wick that one
  exchange printed. Even the card's own exchange history can look like "never" for a genuine card:
  average prices after partial closes, a dated future checked on the perpetual, or a history cut
  short. The fact is still shown, as evidence.
- **A printed time contradicts a card only on BingX**, whose cards print the moment of sharing. Every
  reading must be decided by BingX's own candles. A match on a day candle alone, or on the entry
  alone for a live card, is not a pass.
- **The liquidation checks only warn**, except for an open isolated position whose mark price is
  past a liquidation price on the profit side of its own entry: the side was changed. Exchanges
  that liquidate in stages keep a position open past its liquidation price for a while.
- **An amount is accused only when nothing a genuine card shows explains it**: fees on a small
  result, funding on a closed trade, the realized PnL of a live position, a currency written before
  the number, or an amount that matches the price move while the percent does not (the percent is
  then for the arithmetic check).
- **Printed times are read the ways people write them**: half-hour zones as decimal hours, local
  words for the afternoon, the other decimal reading of a price, and every year that not every time
  zone read.
- **Costs that grow with time are never counted against a card.** Funding on a closed trade and
  borrow fees on a live perp DEX position have no fixed limit, so a percent below the formula is
  not a contradiction there. Only a percent above it, or with the wrong sign beyond a total loss,
  still is.
- **Left open:** a venue that adds received funding to a live position's PnL would print a percent
  above the formula. No such venue was confirmed, so live positions still get no allowance above it.
- **Fewer false passes.** Edited copies that used to get "No contradictions found" now often get "Not
  enough data" (2 then, 8 in the latest run).

## What the numbers say

- **Edits that break the card's own arithmetic are caught.**
  - A changed percent: 17 of 18. The miss is a card whose entry is printed as "0.41", which alone
    allows ±31.7 points.
  - An inflated amount: 4 of 4.
- **Edits that keep the arithmetic consistent are not caught from the card alone.**
  - Leverage changed together with the percent: 0 of 9.
  - The exit moved by 3% or by 20%: 0 of 18 caught, 5 of 18 get "Not enough data".
- **A printed time is the strongest market check (BingX cards).**
  - Dates moved by a week are caught: 2 of 2.
  - Prices scaled by 1.5 on the dated cards: 1 caught; the other gets "Not enough data" because
    those prices traded on BingX on that day of an earlier year.
  - A date moved by one day: "Not enough data", 2 of 2.
- **The freshness question works on the same genuine cards.** Had they been posted at the time of
  the run, all nine would be shown as older than the post. It never changes the verdict.
