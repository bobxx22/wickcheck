# Wickcheck design system

Taken from two reference sites, inspected at desktop (1440×900) and phone (390×844) sizes:

- **Look, palette, type and data density:** traderank.ai, a warm light "paper" theme.
- **Tool-first layout:** the QuillBot detector page (quillbot.com). The tool sits above the fold, with
  sample chips under it, a quiet inset for limits, and a split result view.

Only the system and the rhythm are reused: no logos, text, images or code from either site.

## 1. Colors

Defined once in `src/app/globals.css` (`@theme`), used as Tailwind colors (`bg-canvas`, `text-ink`).

| Role | Token | Value | Used for |
|---|---|---|---|
| Page | `canvas` | `#FBFBF9` | Page background |
| Inset | `subtle` | `#F5F6F3` | Formula boxes, disclaimers, sample strip |
| Card | `card` | `#FFFFFF` | Panels, inputs |
| Hover | `hover` | `#F1F2EF` | Hover fill of chips and secondary buttons |
| Ink | `ink` | `#0F1110` | Headings, primary buttons, key numbers |
| Ink, body | `ink-2` | `#3D423F` | Body text |
| Muted | `muted` | `#646A66` | Labels, eyebrows, timestamps, attribution |
| Line | `line` | `#E8E9E6` | 1 px borders and dividers |
| Line, strong | `line-strong` | `#CFD2CD` | Hover borders, the dashed drop zone |
| Chart grid | `grid` | `#E1E3DF` | Chart grid lines |
| Consistent | `good` | `#0E7A43` | "No contradictions found", passing checks, rising candles |
| Contradiction | `bad` | `#B42318` | "Doesn't match the market", failing checks, falling candles |
| Not enough data | `warn` | `#8F5100` | "Not enough data", checks that cannot tell, notes, liquidation line |
| Reference | `info` | `#1D4ED8` | Entry line on the chart, matched time zone |

Tints are the same colors at 6–9% opacity (`bg-good/8`), borders at 22–26% (`border-good/25`).

## 2. Type

Loaded with `next/font/google`:

- **Sans (`font-sans`):** Space Grotesk 400, 500, 600, 700, for all text.
- **Mono (`font-mono`):** JetBrains Mono 400, 500, 600, for numbers, formulas, eyebrows.

Prices, percents, times and formulas always use `tabular-nums`.

| Element | Desktop | Phone (≤ 640 px) | Weight |
|---|---|---|---|
| Hero title | 44 px, line 1.1, tracking −0.035em | 27 px | 500 |
| Verdict | 32 px, line 1.12, tracking −0.03em | 24 px | 600 |
| Section title | 32 px | 24 px | 400 |
| Panel title | 16 px | 15 px | 600 |
| Eyebrow (`01 · MATH`) | 11 px mono caps, tracking 0.06em | 10.5 px | 600 |
| Body | 15 px, line 1.55 | 14 px | 400 |
| Formula | 12–13 px mono | 12 px | 500 |
| Badge | 10.5–12 px | 11 px | 500–600 |

## 3. Shapes

- Panel: white, 1 px `line` border, radius 16 px, shadow `0 1px 2px rgba(15,17,16,.04), 0 8px 24px rgba(15,17,16,.045)`.
- Inset: `subtle` fill, 1 px `line` border, radius 10–12 px.
- Primary button: `ink` fill, white text, weight 600, fully rounded; secondary: white with a `line-strong` border.
- Sample chips: 32 px high, fully rounded, white, 1 px `line` border.
- Status badges: radius 6 px, 10.5 px mono caps, tinted fill and border in the status color.
- Inputs: 36 px high, radius 8 px, `line` border, `ink` border and a soft ring on focus.

## 4. Layout

- **Header:** sticky, 60 px, translucent `canvas` with blur, bottom hairline. Left: the Wickcheck mark
  and wordmark. Right: "No login" note. (The wallet tab arrives with the wallet step.)
- **Width:** content up to 1160 px, 20 px side padding (14 px on phones).
- **Home: one action.**
  - Short hero: "Did the market really go there?" and one sentence under it.
  - The workspace panel: a large dashed drop zone (drag and drop, Ctrl+V anywhere on the page,
    "Choose image", "Paste", "Enter numbers by hand"), then a strip of three sample chips, each
    marked as a sample.
  - Below the fold: "How it works" in three flat columns, then the honest limit in an inset.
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
       again" when it failed.
    2. "When the market was last at these prices": the main answer, with the question "When did you
       see this post?" (Just now, Yesterday, or a date and time). The answer never changes the
       verdict.
    3. The price chart: candles with wicks, dashed entry line, solid exit line, dotted liquidation
       line, the matched time marked, hover readout, source and attribution under it.
    4. The checks, as numbered cards: those that decided the verdict first, then passes and notes;
       checks that could not run are folded away. Each card shows the status badge, the summary, the
       formula with the card's numbers, and the price ranges with their source and time.
  - A line with the sources used and "Market data by CoinGecko".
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
