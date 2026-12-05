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
