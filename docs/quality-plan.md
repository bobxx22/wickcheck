# Quality check plan

Written and committed before the first measurement. Any change after that is listed under
"Deviations" in the results.

## What is measured

1. **False accusations:** how often a genuine card gets "Doesn't match the market". Target: zero.
   This matters more than anything else.
2. **Catches:** how many edited copies get "Doesn't match the market".
3. **Time:** seconds from image to verdict (reading + market data + checks), without the upload.

## The set

### Images (kept locally, never published: some show a nickname and a referral code)

- 9 genuine cards (Bybit, BingX and an unbranded exchange; long and short; 10x to 75x; two with a
  printed date).
- 8 images made from them: three edited copies (ROI changed, exit price changed, percent changed),
  one with an injected instruction, one picture that is not a card, a full phone screenshot of a
  card, the same screenshot after a messenger's compression, and a 330 px copy at JPEG quality 35.

Each image goes through the whole pipeline: resized to 1280 px on the long edge as JPEG 85 (what
the site will send), read by `claude-haiku-5-5` with effort `low`, then market data and checks.

### Field copies (typed-in numbers, no images)

The 9 genuine cards, plus edited copies of each made by fixed rules:

| Rule | Edit |
|---|---|
| `pct_x2` | PnL percent doubled |
| `pct_plus10` | PnL percent × 1.10 |
| `amount_x10` | PnL amount × 10 (cards that print an amount) |
| `lev_x2` | leverage and percent doubled together (amount too) |
| `exit_3pc` | exit price moved 3% in the profitable direction, percent recomputed |
| `exit_20pc` | exit price moved 20% in the profitable direction, percent recomputed |
| `prices_x1_5` | entry and exit × 1.5, percent unchanged |
| `date_plus1d`, `date_plus7d` | printed date moved forward (dated cards only) |

## How results are counted

- Every check gives one of three verdicts: Doesn't match the market, Not enough data, No
  contradictions found.
- A genuine card or an unedited image with "Doesn't match the market" is a false accusation.
- An edited copy with "Doesn't match the market" is caught. "Not enough data" is not counted as
  caught.
- The freshness question ("when did you see the post") is reported separately: it never changes
  the verdict.

## Fixed settings

Tolerances in `src/lib/check/market.ts` and `src/lib/check/math.ts` and the 24-hour fresh window in
`src/lib/check/run.ts` as of this commit. Market data is live at run time and saved locally with the
results, so the numbers can be recomputed from the saved data.

## Known limits of this set

- Nine genuine cards from three exchanges. No Binance, OKX, Bitget, Hyperliquid, Jupiter or Phoenix
  cards yet.
- The edits are made by rules, not by a person trying to fool the checks. A careful fake built on
  real prices passes by design.
