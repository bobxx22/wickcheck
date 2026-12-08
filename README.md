# Wickcheck

**Did the market really go there?** PnL screenshots lie. Drop one in and see if the market agrees.

**Live:** https://wickcheck.vercel.app. No login, nothing to install, works on a phone. No screenshot
at hand? Press one of the three samples under the drop zone.

**Video:** https://www.youtube.com/watch?v=IZEUfGdNb0o (2 minutes, demo with narration).

Wickcheck is for anyone deciding whether to pay for a trading chat, or to copy a trade, because of a
PnL card: the picture an exchange app makes when you share a trade's result. It reads the numbers
printed on the card and checks them against each other and against the market: CoinGecko prices,
plus the exchange's own candles for Bybit, BingX and Phoenix cards. Most cards print no date, so it
also shows when the market was last at the card's prices.

A picture can only be checked for contradictions. A trade on Phoenix, a perpetuals exchange on
Solana, can be found in the wallet's public record: paste a wallet to see its record after fees, or
to find a card's trade among its positions.

![The result screen for one of the site's samples](docs/result.png)

## The problem

Paid trading chats and "signal" channels sell themselves with PnL cards: "+480% on SOL, 50x". A card
is a picture. It is easy to edit, and easy to repost weeks later as today's win. Someone deciding
whether to pay for the chat, or to copy the trade, has no quick way to check it.

## What Wickcheck does

1. **Drop a screenshot**: drag it in, press Ctrl+V, or choose a file: PNG, JPEG, WebP, or an iPhone
   HEIC photo, which is decoded in the browser. A share card or a positions screen from any exchange
   is accepted; the tested set so far covers Bybit, BingX and one unbranded exchange. A picture that
   is not a card gets an explanation of what a PnL card is and where it comes from. You can also
   type the numbers in by hand.
2. **The card's printed fields are read** into a form you can correct: exchange, pair, side,
   leverage, margin mode, prices, PnL, size, margin, liquidation price, date and time zone. Nothing
   is guessed, and names, nicknames and referral codes are left out. A correction is checked again
   at once, without reading the image again.
3. **Plain code with tests gives the verdict, not a model.** There are three verdicts:
   - **Doesn't match the market**: a clear contradiction in the numbers or with the market.
   - **No contradictions found**: the market was at the card's prices, and nothing that could be
     checked contradicts the card.
   - **Not enough data**: the data cannot decide either way.

   Each verdict says what it means in plain words, and the limit of the check always sits next to
   it: a careful fake built on real prices, or a trade on a demo account, passes these checks. So
   "No contradictions found" is the best a screenshot can get, never "Confirmed". What does show a
   trade is the exchange's own record of it, and on Phoenix anyone can read a wallet's trades (see
   the next section).
4. **Every finding shows its evidence**: the formula with the card's own numbers, the price range
   with its source and time, and a candle chart. The chart can be dragged and zoomed. Its interval
   goes up to 1 week, and down to 1 minute when the card's exchange gave minute candles.

<details>
<summary><b>The checks in detail</b></summary>

- **Leverage math.** The PnL % is checked against the entry, the exit, the side and the leverage.
  The PnL amount is checked against the size and the margin, and, on an open position, the
  liquidation price against the current price and the entry. Fees and funding get an allowance and a
  grey zone. Costs that grow with time (funding on a closed trade, a perp DEX's borrow fees) never
  count against a percent below the formula; a live position gets no allowance for funding above it.
- **Prices against the market.** The entry and exit are compared with CoinGecko's cross-venue price
  history and with the card's own exchange: last-price and mark-price candles from Bybit, BingX and
  Phoenix. The tolerances allow for the gap between venues.
- **When the market was last at these prices.** Most cards print no date. Wickcheck finds the last
  time the market traded at the card's prices. It also asks one optional question: "When did you
  see this post?" With the answer, a win from weeks ago posted as today's stands out. The answer
  never changes the verdict.
- **The printed date and time.** A card that prints no time zone is read in every time zone, and in
  every possible year when it prints no year. Only BingX cards, which print the moment of sharing,
  can be contradicted by their time; on other cards a miss gives "Not enough data".
- **The liquidation path.** When the exit time is known (a closed trade found in a wallet, or a
  live card that prints its time to the minute), the check asks whether the position would have
  survived the price path to the exit. Without a known entry time it starts from the latest moment
  the market was at the entry price, the shortest path. The answer is a warning, never a
  contradiction.
- **Tickers shared by several coins.** When several coins use the card's ticker, the card's prices
  pick the coin (BTW: Bitway at about 2.2, not a token at 0.00003), or one at least ten times larger
  by market cap. When the prices fit more than one, the user picks, and until then the market is not
  counted. Any pick can be changed.

</details>

## Solana: a Phoenix wallet's record

A card shows one trade; a wallet shows the trader's record.

- **The Wallet tab.** Paste a Solana address to see its Phoenix perpetuals positions, newest first
  (up to 300), in the cross-margin account and the isolated subaccounts. The numbers come from
  Phoenix's public API, read only: nothing to connect or sign. The tab shows the result after fees
  and funding, the share of winning trades, the worst and best trades, liquidations, and the trades
  themselves.
- **Fees are counted.** Phoenix's own PnL figure leaves trading fees out. On one active wallet, read
  on 5 December 2026, Phoenix showed a profit of under $900, while more than $4,400 of trading fees
  made the account's result a loss of more than $3,500. The Wallet tab shows both figures.
- **Find a card's trade in a wallet.** On the result screen of a Phoenix card, paste the wallet the
  trade is said to be from. Wickcheck looks for a position in the same market and on the same side
  whose average entry is within the card's rounding (for a card that prints no entry, whose average
  exit is).
  - When one position fits (or only one fits both the entry and the exit) and the card's date does
    not rule it out, the checks use its real opening time, and its closing time when the card shows
    that close at the position's average exit. With both times, the liquidation path is judged on
    the real trade.
  - For a position in the cross-margin account, no liquidation price is estimated from the card's
    leverage: its liquidation depends on the whole account.
  - A match shows that the trade is in that wallet, not who owns the wallet. Not finding one says
    nothing about the card. Other wallets of the same trader are not visible.

## Share a result

- **An image** with the verdict, its reasons and the card's numbers: no screenshot, no names, no
  wallet. The limit of the check is always on it.
- **A link** that carries the printed numbers. Opening it runs the check again on the server; the
  verdict is never taken from the link.

## How well it works

The quality check follows a plan committed before the first run ([docs/quality-plan.md](docs/quality-plan.md),
tag `quality-plan-1`). Results are in [docs/quality.md](docs/quality.md).

- **False accusations: 0 of 22.** The 22 are the 9 unedited cards, each typed in and as an image,
  plus 4 more images of them: a full phone screenshot, a copy after messenger compression, a 330 px
  copy at JPEG quality 35, and one with an injected instruction. This number matters most: a false
  accusation is worse than a miss.
- **Edited copies caught: 24 of 62**, and 8 more get "Not enough data". The 62 are typed-in copies of
  the 9 cards, edited by fixed rules. By rule:
  - doubled percent: 9 of 9 caught;
  - percent raised by 10%: 8 of 9;
  - PnL amount × 10: 4 of 4;
  - printed date moved a week: 2 of 2;
  - entry and exit × 1.5: 1 of 9;
  - leverage doubled with the percent: 0 of 9;
  - exit moved 3% or 20%, percent recomputed: 0 of 18;
  - printed date moved a day: 0 of 2.

  Edits that keep the arithmetic consistent and stay inside real prices pass. That is by design, and
  it is the limit shown with every verdict.
- **Freshness:** with the post time set to the moment of the run, the check showed all 9 unedited
  cards as older than the post. The smallest gap it could prove was 30 hours, the largest 37 days.
- **All 17 test images were read correctly**: nine key fields (pair, side, leverage, entry, exit,
  PnL percent and amount, liquidation price, printed time) matched a hand transcription, numbers
  compared by value, and the picture that is not a card was read as not a card.
- **164 public screenshots** (8 December 2026, outside the plan): posts from open Telegram signal
  channels, Binance Square and Gate Square, run through the same reading and checks. None got
  "Doesn't match the market". 65 were not cards and were read as not cards. 97 were cards or position
  screens from 8 exchanges: 92 got "No contradictions found" and 5 "Not enough data". Two more, a
  chart and a summary table, were taken for cards and got "Not enough data". A field-by-field manual
  check found every read field correct on 95 of the 97 cards; the other 2 had one or two wrong digits
  in text 5–6 px high, and neither verdict changed. As a second source, on 56 of 58 dated cards the
  exit price was inside Bybit's or Binance's hourly candles near the printed time; the other 2 are a
  trade closed hours before it was shared and a screen that prints two times on one line. The images
  are others' posts, so they are not in the repository.
- **Speed and cost:** the median is 2.0 s from image to verdict and the slowest is 2.9 s, not
  counting the upload. Reading one image costs about $0.0003.
- **Code reviews:** four rounds, each looking for ways the checks could accuse an unedited card.
  Every change made after the plan is listed with the numbers it produced.

## Privacy and cost limits

- **The image.** The screenshot is shrunk in the browser (1280 px, JPEG; an iPhone HEIC photo is
  decoded there first) and sent to the Claude API only to read its fields. Wickcheck never stores or
  logs it.
- **The cache.** Only the read fields are kept, by the image's hash. They are reused for 24 hours and
  deleted after two days, when the next reading is saved.
- **No names.** Names, nicknames, user IDs and referral codes are not extracted: the reader is told
  to leave them out of every field.
- **Limits without a login.** A network is identified by a salted hash of its address (an IPv6 /64
  or an IPv4 address); the address itself is never stored. Each reading keeps that hash, its time
  and its cost.
  - 20 readings an hour per network.
  - 60 readings a minute for everyone together.
  - A daily and a total spending cap.

  The counters and the cache live in Supabase, so every server instance shares them. When a cap is
  reached, typing the numbers in still works.
- **Other sites.** Requests sent from another site's page are refused.

## Built with

- Next.js 16, React 19, TypeScript, Tailwind CSS 4. Deployed on Vercel, with functions in Frankfurt.
- Supabase (Postgres) for the limits and the reading cache.
- Market data:
  - [CoinGecko](https://www.coingecko.com) Pro API: cross-venue prices;
  - Bybit, BingX and Phoenix public market data: the exchanges' own candles;
  - Phoenix public API: wallets.
- Reading: the Claude API (`claude-haiku-5-5`) with structured outputs. The image is treated as data,
  not instructions, and the call has no tools.
- [heic-to](https://github.com/hoppergee/heic-to) (libheif, LGPL-3.0) decodes HEIC photos in the
  browser, in a worker. It loads only for such a photo.
- Vitest tests for the engine, the data clients, the server routes' logic and the wallet code. CI
  runs lint, type checks and the tests on every push.

## Run it locally

Use Node.js 24, as CI does. The test runner (Vitest 5) does not run on Node 20.

```bash
npm ci                        # the versions in package-lock.json, as CI installs them
cp .env.example .env          # Windows cmd: copy .env.example .env; then fill in the values
npm run dev                   # http://localhost:3000
npm test
npm run quality -- --fields   # the field copies only; needs COINGECKO_API_KEY; rewrites docs/quality.md without the image results
npm run quality               # also the images: needs CLAUDE_API_KEY and the samples/ and research/stage0/ folders, which are not in the repository; rewrites docs/quality.md
```

With every value left empty, `npm run dev` and `npm test` still work: typed-in numbers get the
arithmetic checks, and the Wallet tab reads Phoenix.

The environment variables are listed in [.env.example](.env.example):

| Variable | What it is for |
|---|---|
| `COINGECKO_API_KEY` | CoinGecko prices. The code calls the Pro API, so it needs a Pro key. Without it, only Bybit, BingX and Phoenix cards are compared with the market, on those exchanges' own candles; the samples name no exchange, so two of the three then get "Not enough data". |
| `CLAUDE_API_KEY` | Reading screenshots. Without it, the numbers can still be typed in. |
| `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Shared limits and cache; without them both stay in memory. The schema is [supabase/schema.sql](supabase/schema.sql). |
| `IP_HASH_SALT` | The salt for the network hash. Set it: without it a fixed public salt is used. |
| `AI_BUDGET_DAILY_USD`, `AI_BUDGET_TOTAL_USD` | The spending caps (defaults $3 and $60). |
| `HELIUS_API_KEY`, `NEXT_PUBLIC_SITE_URL` | Not used by the current code; leave them empty. |

## Where things are

| Path | What it holds |
|---|---|
| `src/lib/check` | The verdict engine: parsing printed numbers and times, the checks, the verdict. Pure functions with tests. |
| `src/lib/market-data` | CoinGecko and exchange candle clients, and choosing which data a card needs. |
| `src/lib/extract` | Reading a card's fields from an image. |
| `src/lib/wallet` | Phoenix wallet positions, their summary, and matching a card to a position. |
| `src/lib/server` | The routes' logic: checks, reading with limits, the Supabase store, wallet reads. |
| `src/lib/client` | Browser-side code: opening (HEIC too) and shrinking the image before upload, the share image and link, the chart's candles. |
| `src/app`, `src/components` | The pages and the interface. |
| `scripts/quality` | The quality run. |

## Data and attribution

Market data by [CoinGecko](https://www.coingecko.com). Exchange candles come from the Bybit, BingX
and Phoenix public APIs, and wallet positions from Phoenix's public API. Wickcheck is not financial
or trading advice.

Built for the Solana Perps and Prediction Markets hackathon, December 2026.
