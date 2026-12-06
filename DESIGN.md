# Wickcheck design system

A calm, light "soft glass" look: one near-black blue ink, a light grey canvas, frosted white panels with a hairline
white rim, very large tight headlines in Sora, and a lime accent that appears only as light (a glow behind the working
panel and inside picture wells), never as text or status. The tool-first layout stays: the tool sits above the fold,
sample chips under it, the limit next to every verdict, a split result view.

## 1. Colors

Defined once in `src/app/globals.css` (`@theme`), used as Tailwind colors (`bg-canvas`, `text-ink`). Every text color
was checked for at least 4.5:1 on the canvas, on a panel and in a well.

| Role | Token | Value | Used for |
|---|---|---|---|
| Page | `canvas` | `#F0F0F2` | Page background |
| Well | `subtle` | `#E9E9ED` | Flat fills such as the stale bar |
| Card | `card` | `#FFFFFF` | Inputs, secondary buttons, the nav capsule |
| Hover | `hover` | `#E6E6EB` | Hover fill of small controls |
| Ink | `ink` | `#1C1C29` | Headings, primary buttons, key numbers |
| Ink, body | `ink-2` | `#4A4A57` | Body text (also `text-ink/75` for long copy) |
| Muted | `muted` | `#63636F` | Labels, eyebrows, timestamps, attribution |
| Line | `line` | `#E1E1E7` | Dividers inside panels |
| Line, strong | `line-strong` | `#C9C9D2` | Stronger borders |
| Chart grid | `grid` | `#E3E3E9` | Chart grid lines |
| Consistent | `good` | `#3B7A1E` | "No contradictions found", passing checks, rising candles |
| Contradiction | `bad` | `#B42318` | "Doesn't match the market", failing checks, falling candles |
| Not enough data | `warn` | `#8F5100` | "Not enough data", checks that cannot tell, notes, liquidation line |
| Reference | `info` | `#1D4ED8` | Entry line on the chart, matched time zone |
| Accent | `lime` | `#A7E478` | Glows, the "sample" tag, the candle in the logo. Never text. |
| Accent, deep | `lime-deep` | `#5FA830` | Small marks and icons on light backgrounds |

Status tints are the same colors at 6–9% opacity (`bg-good/8`), borders at 22–26% (`border-good/25`).

## 2. Type

Loaded with `next/font/google`:

- **Sans (`font-sans`):** Sora 300–600, for all text. 400 and 500 carry the page.
- **Mono (`font-mono`):** JetBrains Mono 400–600, for numbers, formulas and addresses, and for small caps labels:
  field labels, check badges and table headers.

Prices, percents, times and formulas always use `tabular-nums`.

| Element | Desktop | Phone (≤ 640 px) | Weight |
|---|---|---|---|
| Hero title | 72 px from 1024 px, 60 px from 640 px; line 1.02, tracking −0.04em | 38 px | 500 |
| Hero sub-line | 22 px, `ink` at 75% | 17 px | 400 |
| Section title | 48 px, centered | 30 px | 500 |
| Verdict | 38 px, line 1.1, tracking −0.035em | 28 px | 500 |
| Card title | 21 px | 20 px | 500 |
| Body | 15–16 px, line 1.6–1.7 | 15 px | 400 |
| Eyebrow | 11.5 px caps, tracking 0.08em | 11.5 px | 500 |
| Formula | 12–13 px mono | 12 px | 500 |

## 3. Shapes and depth

- Panel (`.panel`): white at 62% with a 14 px backdrop blur, 1 px white rim, radius 24 px, shadow
  `0 0 1px rgba(0,0,0,.1), inset 0 2px 0 rgba(255,255,255,.3)` plus a soft long one under it.
- Well (`.inset`): ink at 4.5%, 1 px white rim, radius 16 px; `.inset-glow` adds the lime light in its middle.
- Glow (`.glow`): a lime radial light behind the main working panel on the card and wallet pages.
- Buttons: `.btn-primary` ink fill, white 16 px, 48 px high, radius 8 px; `.btn-secondary` white with the glass shadow.
- Navigation: a white capsule with pill links; the active one is ink at 7.5%, never solid black.
- Chips: 34 px high, fully round, white with a white rim; pressed chips are ink.
- Inputs: 40 px high, radius 10 px, 1 px ink-at-12% border, ink border and a 3 px ring on focus.
- Status badges: the verdict tag is fully round, 11.5 px caps, tinted in the verdict color. Check badges are 10.5 px
  mono caps with a 4 px radius, a tinted fill and a border.

## 4. Layout

- **Header:** sticky, 68–76 px, translucent `canvas` with blur, no border. Left: the Wickcheck mark and
  wordmark. Middle: the Card / Wallet capsule. Right: the "No login" note in a white pill (from 768 px).
- **Width:** content up to 1160 px, 24 px side padding (14 px on phones).
- **Home: one action.**
  - Hero: "Did the market really go there?" very large, and one sentence under it.
  - The workspace panel: a large dashed drop zone (drag and drop, Ctrl+V anywhere on the page,
    "Choose image", "Paste", "Enter numbers by hand"), then a strip of three sample chips, each
    marked as a sample.
  - Below the fold: "How it works" as a centered title and three glass cards, each with a glowing picture
    well and a number, then the honest limit in a panel.
- **Result: one big verdict, the evidence under it.**
  - Two columns from 1024 px (`360px | 1fr`), one column on phones with the verdict first.
  - Left: the image preview (a smaller copy goes once to the reading service and is not kept) or
    the sample card; the coin picker when a ticker is shared; every field the card prints, editable
    as text, exactly as printed. Edits re-run the check after a short pause, without reading the
    image again.
  - Right, in order (first in the page's reading order too, so a phone shows the verdict first):
    1. The verdict panel: a 4 px top bar in the verdict color, the verdict, what it means in plain
       words, the reasons, and the limit of the check in an inset, titled "Why there is no
       'Confirmed'" for a pass and "The limit of the check" otherwise. Under every verdict the
       inset ends with a link to a Phoenix wallet's record: a trade's record, not a picture, is what
       shows a trade. When the numbers on screen are no longer the ones the verdict was computed
       for, the panel says "Out of date" and is dimmed until the new check arrives, or offers "Try
       again" when it failed. Under it, "Share the result": an image or a link.
    2. "When the market was last at these prices": the main answer, with the question "When did you
       see this post?" (Just now, Yesterday, or a date and time). The answer never changes the
       verdict.
    3. For a Phoenix card, or one that names no exchange: "Is this trade in a Phoenix wallet?", an
       optional wallet address that looks for the card's trade among its positions.
    4. The price chart: candles with wicks, dashed entry line, solid exit line, dotted liquidation
       line, the matched time marked, hover readout, source and attribution under it.
    5. The checks, as numbered cards: those that decided the verdict first, then passes and notes;
       checks that could not run are folded away. Each card shows the status badge, the summary, the
       formula with the card's numbers, and the price ranges with their source and time.
  - A line with the sources used and "Not financial or trading advice". "Powered by CoinGecko" sits under a chart
    drawn from CoinGecko data and in the footer.
  - When the reader sees no trading card in the image, the right column explains what a PnL card is
    and where it comes from (a share button on a position or a closed trade), and offers another
    upload and the samples; the fields stay open for typing.

## 5. Motion

- 150–200 ms transitions on color, border and shadow only.
- Loading shows the current step ("Opening the HEIC photo…", "Reading the card…", "Checking market
  candles…") and a running timer, since the target is an answer within 10 seconds.
- `prefers-reduced-motion: reduce` turns transitions off.

## 6. Words

- Verdicts exactly: "Doesn't match the market", "No contradictions found", "Not enough data".
- Never "fake", "scam", "real" or "genuine" about a card or a person.
- The limit is always next to a verdict: a careful fake built on real prices passes these checks.
- The best verdict is "No contradictions found", never "Confirmed": a picture cannot show that a
  trade was made. Every verdict says what it means in plain words.
