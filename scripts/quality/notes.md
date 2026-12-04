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
