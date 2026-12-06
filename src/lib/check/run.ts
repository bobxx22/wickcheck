/**
 * The verdict: every check runs on the card's printed numbers and on market candles that were
 * fetched beforehand, so the same inputs always give the same report.
 */
import { checkMath, checkPnlAmount, checkSizeMargin } from "./math";
import {
  closestApproach,
  crossedInside,
  DAY,
  displayName,
  distance,
  toleranceFor,
  HOUR,
  inWindow,
  latestAcross,
  MINUTE,
  sliceAround,
  type Band,
  type PriceContext,
  type WindowStatus,
} from "./market";
import { alternateReading, fmtPct, fmtSig, parseCard, type ParsedCard, type ParsedSymbol, type Printed } from "./parse";
import { cardTimeHypotheses, type DateParts, type TimeHypothesis } from "./time";
import {
  VERDICT_LABEL,
  type CardFields,
  type ChartData,
  type CheckId,
  type CheckOptions,
  type CheckReport,
  type CheckResult,
  type Episode,
  type Evidence,
  type MarketData,
  type Series,
  type Verdict,
} from "./types";

export const DISCLAIMER =
  "These checks catch numbers that contradict each other or the market. A careful fake built on real prices, or a trade on a demo account, " +
  "passes them, so “No contradictions found” is not proof that the trade happened.";

/** How long after the screenshot a post still counts as fresh. */
export const FRESH_WINDOW_MS = 24 * HOUR;

const CORE: ReadonlySet<CheckId> = new Set(["math", "pnl_amount", "liq_open", "exit_history", "entry_before_exit", "printed_time", "liq_path"]);
const MARKET: ReadonlySet<CheckId> = new Set(["exit_history", "entry_before_exit", "printed_time", "liq_path"]);

const SOURCE_NAME: Record<string, string> = { coingecko: "CoinGecko", bybit: "Bybit", bingx: "BingX", phoenix: "Phoenix" };

/**
 * Apps whose cards are known to print the moment the card was made, when the shown price was live
 * (checked on BingX cards: the price fits that minute in exactly one time zone).
 */
const SHARE_TIME_APPS = /bing\s*x/i;

function band(p: Printed): Band {
  return { lo: p.value - p.halfStep, hi: p.value + p.halfStep };
}

function valueAt(series: Series | null, t: number): number | null {
  if (!series || series.candles.length === 0) return null;
  const cs = series.candles;
  let lo = 0;
  let hi = cs.length - 1;
  if (t < cs[0]!.t - 2 * DAY || t > cs[hi]!.t + series.resolutionMs + 2 * DAY) return null;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (cs[mid]!.t <= t) lo = mid;
    else hi = mid - 1;
  }
  const c = cs[lo]!;
  return c.c ?? (c.h + c.l) / 2;
}

export function priceContext(data: MarketData, quote: ParsedSymbol["quote"]): PriceContext {
  const needsTether = quote !== "USD" && quote !== "USDC";
  return {
    factor(series, t) {
      if (series.source !== "coingecko") return 1;
      const usdt = needsTether ? (valueAt(data.usdtUsd, t) ?? 1) : 1;
      return usdt / data.multiplier;
    },
    extraTol(series) {
      if (series.source !== "coingecko") return 0;
      return needsTether && !data.usdtUsd ? 0.003 : 0;
    },
  };
}

function utc(t: number, withMinutes = true): string {
  const iso = new Date(t).toISOString();
  return withMinutes ? `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC` : iso.slice(0, 10);
}

/** "2026-11-23 15:00–16:00 UTC" or "2026-11-23 15:41 UTC" for a one-minute episode. */
export function describeEpisode(e: Episode): string {
  const sameDay = utc(e.start, false) === utc(e.end - 1, false);
  if (e.end - e.start <= MINUTE) return utc(e.start);
  if (e.resolutionMs >= DAY) return `${utc(e.start, false)} – ${utc(e.end - 1, false)}`;
  return sameDay ? `${utc(e.start)}`.replace(" UTC", `–${new Date(e.end).toISOString().slice(11, 16)} UTC`) : `${utc(e.start)} – ${utc(e.end)}`;
}

export function describeAgo(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

function later(a: Episode | null, b: Episode | null): Episode | null {
  if (!a) return b;
  if (!b) return a;
  return b.end > a.end ? b : a;
}

function rangeEvidence(e: Episode, series: Series[], price: Printed, ctx: PriceContext): Evidence {
  const s = series.find((x) => x.label === e.seriesLabel);
  const cs = s ? s.candles.filter((c) => c.t >= e.start && c.t < e.end) : [];
  const low = cs.length ? Math.min(...cs.map((c) => c.l)) : NaN;
  const high = cs.length ? Math.max(...cs.map((c) => c.h)) : NaN;
  const f = s ? ctx.factor(s, e.end) : 1;
  return {
    kind: "range",
    source: displayName(e.seriesLabel),
    from: e.start,
    to: e.end,
    low,
    high,
    price: price.value * f,
    note: f !== 1 ? `card price ${price.text} converted to ${s?.quote ?? "USD"} on the same scale` : undefined,
  };
}

interface Ctx {
  card: CardFields;
  p: ParsedCard;
  data: MarketData;
  opts: CheckOptions;
  pc: PriceContext;
  venue: Series[];
  agg: Series[];
  all: Series[];
}

function checkCoin({ p, data }: Ctx): CheckResult {
  const title = "Which coin";
  if (!p.symbol) return { id: "coin", status: "skipped", title, summary: "No ticker on the card.", evidence: [] };
  const coin = data.coin;
  const venueName = data.venue ? SOURCE_NAME[data.venue.id] : null;
  if (!coin) {
    return data.venue
      ? { id: "coin", status: "info", title, summary: `${p.symbol.base} was not found on CoinGecko; only ${venueName}'s own candles are used.`, evidence: [] }
      : { id: "coin", status: "skipped", title, summary: `${p.symbol.base} was not found on CoinGecko.`, evidence: [] };
  }
  const others = coin.alternatives.filter((a) => a.id !== coin.id);
  const ruledOut = others.filter((a) => !a.plausible).map((a) => a.name);
  const evidence: Evidence[] = others.length
    ? [{ kind: "note", text: `Other coins with this ticker: ${others.map((a) => a.name + (a.plausible ? "" : " (price never near the card)")).join(", ")}.` }]
    : [];
  switch (coin.confidence) {
    case "only":
      return { id: "coin", status: "pass", title, summary: `${coin.name} is the only coin with the ticker ${p.symbol.base}.`, evidence };
    case "price":
      return {
        id: "coin",
        status: "pass",
        title,
        summary: `${coin.name}: the only coin with the ticker ${p.symbol.base} whose price range fits the card${ruledOut.length ? ` (ruled out: ${ruledOut.join(", ")})` : ""}.`,
        evidence,
      };
    case "market_cap":
      return { id: "coin", status: "pass", title, summary: `${coin.name}: several coins use ${p.symbol.base}, this one is by far the largest.`, evidence };
    case "venue":
      return { id: "coin", status: "pass", title, summary: `${venueName ?? "The exchange"} maps ${p.symbol.raw} to ${coin.name}.`, evidence };
    case "user":
      return { id: "coin", status: "pass", title, summary: `${coin.name}, as you picked.`, evidence };
    case "ambiguous":
      return {
        id: "coin",
        status: "warn",
        title,
        summary: `${others.length + 1} coins use the ticker ${p.symbol.base} and the card's prices fit more than one. Checked against ${coin.name}; pick another if that is wrong. Until then a market mismatch is not counted.`,
        evidence,
      };
  }
}

function checkLiqOpen({ card, p }: Pick<Ctx, "card" | "p">): CheckResult {
  const title = "Liquidation price against the current price";
  if (!p.liq) return { id: "liq_open", status: "skipped", title, summary: "No liquidation price on the card.", evidence: [] };
  if (!p.isOpen || !p.exit || !p.side) {
    return { id: "liq_open", status: "skipped", title, summary: "Applies to open positions with a current price.", evidence: [] };
  }
  const { exit, liq, side } = { exit: p.exit, liq: p.liq, side: p.side };
  const beyond = side === "long" ? (liq.value - exit.value) / liq.value : (exit.value - liq.value) / liq.value;
  const evidence: Evidence[] = [{ kind: "formula", text: `${side}: current ${exit.text}, liquidation ${liq.text}` }];
  if (beyond > 0.005) {
    // On cross margin (and in hedge mode) the liquidation price belongs to the whole account and can
    // sit on the profit side of one position; liquidation runs on the mark price, which a last-price
    // wick can leave behind; and a number typed in another format reads a thousand times off.
    const isolated = card.marginMode === "isolated";
    const onMark = card.exitPriceLabel === "mark";
    const otherReading = [alternateReading(liq, p.decimalSep), alternateReading(exit, p.decimalSep)].some((alt, i) => {
      if (!alt) return false;
      const l = i === 0 ? alt.value : liq.value;
      const x = i === 1 ? alt.value : exit.value;
      return (side === "long" ? (l - x) / l : (x - l) / l) <= 0.005;
    });
    // From the far edges of both prints, a full step each (a price can be cut off rather than rounded).
    const pastEdges =
      side === "long"
        ? (liq.value - 2 * liq.halfStep - (exit.value + 2 * exit.halfStep)) / liq.value
        : (exit.value - 2 * exit.halfStep - (liq.value + 2 * liq.halfStep)) / liq.value;
    // Some exchanges liquidate a large position in stages and keep it open past its liquidation price
    // for a while. What no genuine isolated position shows is a liquidation price on the profit side
    // of its own entry: the side was changed.
    const entry = p.entry;
    const wrongSide =
      entry != null && (side === "long" ? liq.value - liq.halfStep >= entry.value + entry.halfStep : liq.value + liq.halfStep <= entry.value - entry.halfStep);
    const contradiction = isolated && onMark && !otherReading && pastEdges > 0.005 && wrongSide;
    return {
      id: "liq_open",
      status: contradiction ? "fail" : "warn",
      title,
      summary: contradiction
        ? `The mark price ${exit.text} is past the liquidation price ${liq.text}, which is on the profit side of the entry ${entry!.text}: no open isolated ${side} looks like this.`
        : `The price ${exit.text} is past the liquidation price ${liq.text}. ` +
          (otherReading
            ? "Read with the other decimal separator, it is not: check those fields."
            : !isolated
              ? "On cross margin or in hedge mode that price belongs to the whole account, so it is not counted."
              : !onMark
                ? "Liquidation follows the mark price, and this is not the mark price, so it is not counted."
                : pastEdges <= 0.005
                  ? "Within the rounding of the printed prices, so it is not counted."
                  : "Some exchanges liquidate large positions in stages and keep them open past the liquidation price for a while, so it is not counted."),
      evidence,
    };
  }
  if (beyond > 0) {
    return { id: "liq_open", status: "warn", title, summary: `The current price ${exit.text} is at the liquidation price ${liq.text}.`, evidence };
  }
  return {
    id: "liq_open",
    status: "pass",
    title,
    summary: `The liquidation price ${liq.text} is on the losing side of ${exit.text}, as it should be.`,
    evidence,
  };
}

interface HistoryOut {
  result: CheckResult;
  exitLatest: Episode | null;
}

function checkExitHistory(c: Ctx): HistoryOut {
  const title = "Did the market trade at the card's price";
  const { p, pc, venue, agg, opts } = c;
  if (!p.exit) return { result: { id: "exit_history", status: "skipped", title, summary: "No exit or current price on the card.", evidence: [] }, exitLatest: null };
  if (!venue.length && !agg.length) {
    return {
      result: { id: "exit_history", status: "skipped", title, summary: "No price history was available for this coin.", evidence: [] },
      exitLatest: null,
    };
  }
  const b = band(p.exit);
  const v = venue.length ? latestAcross(venue, b, pc, opts.now) : null;
  const a = agg.length ? latestAcross(agg, b, pc, opts.now) : null;
  // The venue's own candles are the precise witness; CoinGecko's wider band can match later.
  const shown = v ?? a;
  if (!v && a) {
    // CoinGecko's band holds the price, but the card's own exchange, over its whole history, never
    // printed it: the two sources disagree and the card is neither confirmed nor accused.
    const venueNever = neverOnVenue(c, p.exit, opts.now);
    if (venueNever) {
      return {
        result: {
          id: "exit_history",
          status: "inconclusive",
          title,
          summary: `${venueNever}, although CoinGecko's cross-venue price came within ${fmtPct(a.distance)} on ${describeEpisode(a)}. Not enough to decide.`,
          evidence: [rangeEvidence(a, c.all, p.exit, pc)],
        },
        exitLatest: a,
      };
    }
  }
  if (shown) {
    return {
      result: {
        id: "exit_history",
        status: "pass",
        title,
        summary: `${p.exit.text} traded as recently as ${describeEpisode(shown)} (${displayName(shown.seriesLabel)}).`,
        evidence: [v, a].filter((e): e is Episode => e != null).map((e) => rangeEvidence(e, c.all, p.exit!, pc)),
      },
      exitLatest: shown,
    };
  }
  const nearAgg = agg.length ? latestAcross(agg, b, pc, opts.now, "outer") : null;
  const nearVenue = venue.length ? latestAcross(venue, b, pc, opts.now, "outer") : null;
  const near = later(nearVenue, nearAgg);
  if (near) {
    return {
      result: {
        id: "exit_history",
        status: "inconclusive",
        title,
        summary: `${p.exit.text} is close to the market (${fmtPct(near.distance)} from a candle on ${describeEpisode(near)}) but never inside it. Too close to call.`,
        evidence: [rangeEvidence(near, c.all, p.exit, pc)],
      },
      exitLatest: null,
    };
  }
  const fullHistory = agg.some((s) => s.sinceListing && s.candles.length);
  const closest = agg
    .map((s) => ({ s, ...closestApproach(s, b, pc, opts.now) }))
    .sort((x, y) => x.distance - y.distance)[0];
  const evidence: Evidence[] = closest?.candle
    ? [
        {
          kind: "range",
          source: displayName(closest.s.label),
          from: closest.candle.t,
          to: closest.candle.t + closest.s.resolutionMs,
          low: closest.candle.l,
          high: closest.candle.h,
          price: p.exit.value * pc.factor(closest.s, closest.candle.t),
          note: `closest approach: ${fmtPct(closest.distance)} away`,
        },
      ]
    : [];
  const inconclusive = (summary: string): HistoryOut => ({ result: { id: "exit_history", status: "inconclusive", title, summary, evidence }, exitLatest: null });
  const misread = otherReadingTraded(c, p.exit, opts.now);
  if (misread) return inconclusive(misread);
  // The card's own exchange, with its whole daily history, is the only witness that can say "never".
  const venueNever = neverOnVenue(c, p.exit, opts.now);
  const coinName = c.data.coin?.name ?? p.symbol?.base ?? "this coin";
  const cg = fullHistory ? `CoinGecko never recorded ${coinName} at ${p.exit.text}${closest ? ` (closest: ${fmtPct(closest.distance)} away)` : ""}` : null;
  if (venueNever) {
    // Strong evidence, shown as such, but not a verdict: an average price after partial closes, a
    // dated future checked on the perpetual's candles, or a cut-short history can all look like this.
    return inconclusive(`${venueNever}${cg ? `; ${cg.charAt(0).toLowerCase()}${cg.slice(1)}` : ""}. Averaged or delivery-contract prices can look like this, so it is not counted.`);
  }
  if (!cg) {
    const from = Math.min(...[...agg, ...venue].map((s) => s.coverage?.from ?? opts.now));
    return inconclusive(`${p.exit.text} did not trade since ${utc(from, false)}; older history was not available.`);
  }
  const doubt = sinceLastCandle(c, p.exit, opts.now) ?? beforeListing(c, opts.now);
  if (doubt) return inconclusive(doubt);
  return inconclusive(`${cg}. One exchange's wick can reach past CoinGecko's price, and this exchange's own history is not available, so it is not counted.`);
}

/**
 * "Never traded" is a contradiction only on the card's own exchange: its daily candles since
 * listing hold every wick that exchange printed. Returns the sentence when that history has no
 * candle within the venue's outer band before `before`, null when it cannot say.
 */
function neverOnVenue(c: Ctx, price: Printed, before: number): string | null {
  const full = c.venue.filter((s) => s.sinceListing && s.candles.length);
  if (!full.length) return null;
  if (latestAcross(full, band(price), c.pc, before, "outer")) return null;
  const first = Math.min(...full.map((s) => s.candles[0]!.t));
  const name = SOURCE_NAME[full[0]!.source] ?? full[0]!.source;
  return `${name} never traded ${c.data.venue?.symbol ?? "this contract"} at ${price.text} (its daily candles since ${utc(first, false)})`;
}

/**
 * Before calling a price impossible: if the number reads the other way ("7,081" as 7.081 rather
 * than 7081) and that value did trade, the card is more likely in another number format.
 */
function otherReadingTraded(c: Ctx, price: Printed, before: number): string | null {
  const alt = alternateReading(price, c.p.decimalSep);
  if (!alt) return null;
  const b = band(alt);
  const ep = later(c.venue.length ? latestAcross(c.venue, b, c.pc, before) : null, c.agg.length ? latestAcross(c.agg, b, c.pc, before) : null);
  if (!ep) return null;
  return `${price.text} as ${fmtSig(price.value)} never traded, but ${fmtSig(alt.value)} did (${describeEpisode(ep)}). If the card uses a comma for decimals, correct the field.`;
}

/**
 * The data ends before now (CoinGecko's last full hour, a cache, a venue's last minute). A price
 * just beyond the latest candle may have traded since, so it is not called impossible while it is
 * within the move the market could make in the time not covered: 2% plus 10% per hour.
 */
function sinceLastCandle(c: Ctx, price: Printed, now: number): string | null {
  // Candles, not 5-minute samples: a spike between two samples is invisible to them.
  const recent = c.all.filter((s) => !s.points && s.candles.length && s.coverage).sort((a, b) => b.coverage!.to - a.coverage!.to)[0];
  if (!recent) return null;
  const last = recent.candles[recent.candles.length - 1]!;
  const gap = Math.max(0, now - recent.coverage!.to);
  const room = Math.min(0.5, 0.02 + (0.1 * gap) / HOUR);
  const f = c.pc.factor(recent, last.t);
  // Samples after the last candle can only widen the range the price is known to have reached.
  let low = last.l;
  let high = last.h;
  for (const s of c.all.filter((x) => x.points && x.source === recent.source)) {
    for (const p of s.candles) {
      if (p.t >= recent.coverage!.to) {
        low = Math.min(low, p.l);
        high = Math.max(high, p.h);
      }
    }
  }
  const lo = (price.value - price.halfStep) * f;
  const hi = (price.value + price.halfStep) * f;
  if (hi < low * (1 - room) || lo > high * (1 + room)) return null;
  return `${price.text} is beyond every candle so far, but the latest candle ends at ${utc(recent.coverage!.to)} (${displayName(recent.label)}) and the market could have reached it since.`;
}

/**
 * CoinGecko's history starts when it lists a coin. Perps often trade before that (pre-market), so
 * for a coin listed less than a year ago a price outside its history is not ruled out.
 */
function beforeListing(c: Ctx, now: number): string | null {
  const full = c.agg.find((s) => s.sinceListing);
  if (!full) return null;
  if (!full.candles.length) return "CoinGecko returned no history for this coin, so an older price cannot be ruled out.";
  const first = full.candles[0]!.t;
  if (now - first >= 365 * DAY) return null;
  return `CoinGecko's prices for this coin start on ${utc(first, false)}. Perps can trade before a listing, so an earlier price cannot be ruled out.`;
}

function checkEntryBeforeExit(c: Ctx, exitLatest: Episode | null): { result: CheckResult; entry: Episode | null } {
  const title = "Did the entry price trade before the exit";
  const { p, pc, venue, agg } = c;
  if (!p.entry || !exitLatest) {
    return {
      result: { id: "entry_before_exit", status: "skipped", title, summary: p.entry ? "Needs the exit price on the market first." : "No entry price on the card.", evidence: [] },
      entry: null,
    };
  }
  const b = band(p.entry);
  // Candles that start before the exit episode ends: within one candle the order is unknown.
  const ref = exitLatest.end - 1;
  const v = venue.length ? latestAcross(venue, b, pc, ref) : null;
  const a = agg.length ? latestAcross(agg, b, pc, ref) : null;
  const found = later(v, a);
  if (found) {
    const shown = v ?? a!;
    return {
      result: {
        id: "entry_before_exit",
        status: "pass",
        title,
        summary: `${p.entry.text} traded before that, last on ${describeEpisode(shown)}.`,
        evidence: [rangeEvidence(shown, c.all, p.entry, pc)],
      },
      entry: shown,
    };
  }
  const near = later(venue.length ? latestAcross(venue, b, pc, ref, "outer") : null, agg.length ? latestAcross(agg, b, pc, ref, "outer") : null);
  const inconclusive = (summary: string, evidence: Evidence[] = []) => ({
    result: { id: "entry_before_exit" as const, status: "inconclusive" as const, title, summary, evidence },
    entry: null,
  });
  if (near) {
    return inconclusive(`${p.entry.text} came within ${fmtPct(near.distance)} of the market before the exit, but not inside a candle.`, [rangeEvidence(near, c.all, p.entry, pc)]);
  }
  const misread = otherReadingTraded(c, p.entry, ref);
  if (misread) return inconclusive(misread);
  // Even the card's own exchange cannot settle the order: an average entry after adding to the
  // position, or after a partial close, need not have traded before the exit.
  const venueNever = neverOnVenue(c, p.entry, ref);
  if (venueNever) {
    return inconclusive(`${venueNever} before the exit price ${p.exit!.text} was last seen (${describeEpisode(exitLatest)}). Average prices after adding to a position can look like this, so it is not counted.`);
  }
  return inconclusive(
    `${p.entry.text} was not found before the exit in CoinGecko's history. One exchange's wick can reach past CoinGecko's price, and this exchange's own history is not available, so it is not counted.`,
  );
}

type HypStatus = WindowStatus | "before" | "coarse";

interface PrintedTimeOut {
  result: CheckResult;
  fits: TimeHypothesis[];
}

function checkPrintedTime(c: Ctx): PrintedTimeOut {
  const title = "Prices at the time printed on the card";
  const { card, p, pc, venue, agg, opts } = c;
  const skip = (summary: string): PrintedTimeOut => ({ result: { id: "printed_time", status: "skipped", title, summary, evidence: [] }, fits: [] });
  if (!card.datetimeText) return skip("No date on the card.");
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, opts.now, opts.postSeenAt);
  if (!readings) return skip(`Could not read a date from “${card.datetimeText}”.`);
  if (!p.exit) return skip("No price to compare at that time.");
  if (!venue.length && !agg.length) return skip("No price history was available.");
  const { parsed, tz, hyps } = readings;
  if (hyps.length === 0) {
    return {
      result: { id: "printed_time", status: "inconclusive", title, summary: `The printed date “${card.datetimeText}” is later than now.`, evidence: [] },
      fits: [],
    };
  }
  // The card's minute, plus the minute before it for a price shown a few seconds late.
  const lead = parsed.precision === "day" ? 0 : MINUTE;
  // For a printed minute, a candle longer than an hour cannot say "at that minute".
  const maxRes = parsed.precision === "day" ? DAY : HOUR;
  const exitBand = band(p.exit);
  const entryBand = p.entry ? band(p.entry) : null;
  const liveCard = p.isOpen;
  const shareTimeApp = SHARE_TIME_APPS.test(card.platform ?? "");
  const dt = card.datetimeText;

  /** One price at one reading of the time, within some series of one source. */
  const statusIn = (list: Series[], b: Band, h: TimeHypothesis, isExit: boolean): HypStatus => {
    if (!list.length) return "no_data";
    const from = h.start - lead;
    const to = h.end;
    let st: HypStatus = inWindow(
      list.filter((s) => s.resolutionMs <= maxRes),
      b,
      pc,
      from,
      to,
    ).status;
    if (st === "no_data") {
      // Only a day (or longer) candle covers this reading: a miss there is a miss at the minute too,
      // but a match says nothing about the minute.
      const coarse = inWindow(
        list.filter((s) => s.resolutionMs > maxRes),
        b,
        pc,
        from,
        to,
      ).status;
      st = coarse === "match" || coarse === "near" ? "coarse" : coarse;
    }
    if (st === "match" || !isExit || liveCard) return st;
    // A closed trade can be shared after it closed: an exit in the week before counts, and an
    // older close is possible too, so a closed trade never contradicts its printed time.
    const before = latestAcross(list, b, pc, to);
    if (before && before.end >= h.start - 7 * DAY) return "before";
    return st === "no_data" ? "no_data" : "near";
  };

  // The venue: either price series can show a match, but only the traded (last) price can rule a
  // minute out, since a trade can wick past the mark. Before the venue's history starts, the card
  // cannot come from it ("unlisted"), unless CoinGecko shows the price there (see judge).
  const venueLast = venue.filter((s) => s.kind === "last");
  const venueMark = venue.filter((s) => s.kind === "mark");
  const listedFrom = Math.min(...venueLast.filter((s) => s.sinceListing && s.coverage).map((s) => s.coverage!.from));
  // A price the card calls the last or close price is a trade; any other may be the mark.
  const tradedLabel = card.exitPriceLabel === "last" || card.exitPriceLabel === "close";
  const venueStatus = (b: Band, h: TimeHypothesis, isExit: boolean): HypStatus | "unlisted" => {
    if (!venue.length) return "no_data";
    if (Number.isFinite(listedFrom) && h.end <= listedFrom) return "unlisted";
    const last = statusIn(venueLast, b, h, isExit);
    const mark = statusIn(venueMark, b, h, isExit);
    for (const st of ["match", "before", "near", "coarse"] as const) if (last === st || mark === st) return st;
    // Without the mark's candles, the traded price alone does not rule out a price that may be the mark.
    if (last === "miss" && isExit && !tradedLabel && mark === "no_data") return "no_data";
    return last === "miss" ? "miss" : "no_data";
  };
  // The venue decides where it can; a day candle that holds the price leaves it to CoinGecko's hour.
  const judge = (b: Band, h: TimeHypothesis, isExit: boolean) => {
    const v = venueStatus(b, h, isExit);
    const a = statusIn(agg, b, h, isExit);
    let s: HypStatus;
    // Before the venue's history: a relisted contract, or a history that restarts, can hide a genuine
    // trade, so where CoinGecko holds the price (or the closed trade before), CoinGecko decides.
    if (v === "unlisted") s = a === "miss" || a === "no_data" ? "miss" : a === "coarse" ? "near" : a;
    else if (v === "coarse") s = a === "match" ? "match" : "near";
    else if (v !== "no_data") s = v;
    else s = a === "coarse" ? "near" : a;
    return { v, a, s };
  };
  const rows = hyps.map((h) => ({ h, exit: judge(exitBand, h, true), entry: entryBand ? judge(entryBand, h, false) : null }));
  type Row = (typeof rows)[number];
  const zones = (rs: Row[]) => {
    const names = [...new Set(rs.map((r) => r.h.label))];
    const total = new Set(hyps.map((h) => h.label)).size;
    return names.length <= 4 ? names.join(", ") : `one of ${names.length} out of ${total} time zones (${names.slice(0, 3).join(", ")}, …)`;
  };
  const tzNote = tz != null ? "" : " The card prints no time zone, so every zone was tried.";
  const yearNote = (rs: Row[]) =>
    parsed.candidates[0]?.year == null ? ` (read as ${[...new Set(rs.map((r) => r.h.parts.year))].join(" or ")})` : "";
  const evidenceAt = (r: Row, b: Band, price: Printed): Evidence[] => {
    const decidedByVenue = r.exit.v === "match" || r.exit.v === "before";
    const w = inWindow((decidedByVenue ? venue : agg).filter((s) => s.resolutionMs <= maxRes), b, pc, r.h.start - lead, r.h.end);
    if (!w.candle || !w.series) return [];
    return [
      {
        kind: "range",
        source: displayName(w.series.label),
        from: w.candle.t,
        to: w.candle.t + w.series.resolutionMs,
        low: w.candle.l,
        high: w.candle.h,
        price: price.value * pc.factor(w.series, w.candle.t),
        note: `printed time read as ${new Date(r.h.start).toISOString().slice(0, 10)} at ${r.h.label}`,
      },
    ];
  };
  const result = (status: CheckResult["status"], summary: string, evidence: Evidence[] = [], fits: TimeHypothesis[] = []): PrintedTimeOut => ({
    result: { id: "printed_time", status, title, summary, evidence },
    fits,
  });

  const exitFits = rows.filter((r) => r.exit.s === "match");
  if (exitFits.length) {
    const source = exitFits.some((r) => r.exit.v === "match") ? (SOURCE_NAME[venue[0]?.source ?? ""] ?? "the exchange") : "CoinGecko's hourly range";
    return result(
      "pass",
      `At “${dt}”${yearNote(exitFits)} the market was at ${p.exit.text} if the card's time zone is ${zones(exitFits)} (${source}).${tzNote}`,
      evidenceAt(exitFits[0]!, exitBand, p.exit),
      // A printed day is not an exit time; only a printed minute can anchor the liquidation path.
      parsed.precision === "day" ? [] : exitFits.map((r) => r.h),
    );
  }
  const closedBefore = rows.filter((r) => r.exit.s === "before");
  if (closedBefore.length) {
    return result("pass", `${p.exit.text} traded in the week before “${dt}”, as a closed trade shared later allows.`);
  }
  const entryFits = rows.filter((r) => r.entry?.s === "match");
  if (entryFits.length && p.entry) {
    if (liveCard && shareTimeApp) {
      // This app prints the live price at the moment of sharing: the entry fitting that moment
      // does not explain why the live price does not.
      return result(
        "inconclusive",
        `At “${dt}”${yearNote(entryFits)} the market was at the entry price ${p.entry.text}, but not at the live price ${p.exit.text} that this app prints for the moment of sharing.`,
        evidenceAt(entryFits[0]!, entryBand!, p.entry),
      );
    }
    return result(
      "pass",
      `At “${dt}”${yearNote(entryFits)} the market was at the entry price ${p.entry.text} (time zone ${zones(entryFits)}): the printed time may be when the position was opened.`,
      evidenceAt(entryFits[0]!, entryBand!, p.entry),
    );
  }
  if (rows.some((r) => r.exit.s === "near" || r.entry?.s === "near")) {
    return result("inconclusive", `At “${dt}” the prices are close to the market but not inside it in any reading of the time. Too close to call.`);
  }
  if (rows.every((r) => r.exit.s === "no_data")) return skip(`No candles for “${dt}”.`);
  if (rows.some((r) => r.exit.s === "no_data")) {
    return result("inconclusive", `No match where data exists, and no data for the other readings of “${dt}”.`);
  }
  // Every reading misses. If the venue misses but CoinGecko's hour range fits, the two sources
  // disagree and the card gets the benefit of the doubt.
  if (rows.some((r) => (r.exit.v === "miss" && r.exit.a === "match") || (r.entry?.v === "miss" && r.entry.a === "match"))) {
    return result("inconclusive", `The exchange's own candles never show these prices at “${dt}”, but CoinGecko's hourly range does. Not enough to decide.`);
  }
  const years = parsed.candidates[0]?.year == null ? ` in ${[...new Set(hyps.map((h) => h.parts.year))].sort().join(", ")}` : "";
  const zoneText = tz != null ? "" : " in any time zone";
  const missText = `At “${dt}” the market was at neither the entry nor the exit price${zoneText}${years}`;
  if (!shareTimeApp) {
    // Some apps print when the position was opened, and an averaged entry need not have traded at
    // that minute: only apps known to print the share time can contradict their own clock.
    return result("inconclusive", `${missText}. This app may print when the position was opened, so it is not counted.${tzNote}`);
  }
  // A contradiction needs the card's own exchange to have decided every reading.
  if (rows.some((r) => r.exit.v === "no_data" || (r.entry != null && r.entry.v === "no_data"))) {
    return result("inconclusive", `${missText}, but for some readings only CoinGecko's hourly range was available, and one exchange's wick can reach past it. Not counted.${tzNote}`);
  }
  // A number typed in another format ("7,081" for 7.081) reads a thousand times off: if the other
  // reading fits the printed time, the field is in doubt, not the card.
  for (const [price, isExit] of [
    [p.exit, true],
    [p.entry, false],
  ] as const) {
    const alt = price ? alternateReading(price, p.decimalSep) : null;
    if (alt && hyps.some((h) => ["match", "before", "near"].includes(judge(band(alt), h, isExit).s))) {
      return result("inconclusive", `${missText}, but read with the other decimal separator (${price!.text} as ${fmtSig(alt.value)}) it fits: check that field.${tzNote}`);
    }
  }
  if (parsed.candidates.some((d) => d.year == null)) {
    const older = olderYearPossible(c, parsed.candidates, hyps, exitBand, entryBand);
    if (older !== false) {
      return result(
        "inconclusive",
        `${missText}. ` +
          (older === null
            ? "The card prints no year and older years could not be checked, so it is not counted."
            : `The card prints no year, and the prices fit ${older}, so it is not counted.`),
      );
    }
  }
  const name = SOURCE_NAME[venue[0]!.source] ?? "the exchange";
  return result("fail", `${missText} (${name}'s own candles).${tzNote}`);
}

/**
 * A printed date without a year was read at the minute in the latest years. Could it be another
 * year? Every year not read in every zone is asked (zones do not all read the same years: near the
 * date's anniversary, and between the years read from now and from the post time). Within the time
 * the card's exchange has daily candles, those decide (a year is possible when, on that month and
 * day, a day either side for the zones, the exit or the entry traded there). Before that, CoinGecko's
 * history since listing decides with its widest band. Returns the first possible year, false when
 * every other year is ruled out, null when there is no history to ask.
 */
function olderYearPossible(c: Ctx, dates: DateParts[], hyps: TimeHypothesis[], exitBand: Band, entryBand: Band | null): number | null | false {
  const venueFull = c.venue.filter((s) => s.sinceListing && s.kind === "last" && s.candles.length);
  const cgFull = c.agg.find((s) => s.sinceListing && s.candles.length) ?? null;
  if (!venueFull.length && !cgFull) return null;
  const venueFrom = venueFull.length ? Math.min(...venueFull.map((s) => s.coverage?.from ?? s.candles[0]!.t)) : Infinity;
  const firstYear = Math.min(
    venueFull.length ? new Date(venueFrom).getUTCFullYear() : Infinity,
    cgFull ? new Date(cgFull.candles[0]!.t).getUTCFullYear() : Infinity,
  );
  const fits = (s: Series, from: number, to: number) =>
    s.candles.some((candle) => {
      if (candle.t + s.resolutionMs <= from || candle.t >= to) return false;
      const outer = toleranceFor(s, candle).outer + c.pc.extraTol(s);
      return [exitBand, entryBand].some((b) => b != null && distance(b, candle, c.pc.factor(s, candle.t)) <= outer);
    });
  const zones = [...new Set(hyps.map((h) => h.offsetMinutes))];
  for (const d of dates.filter((x) => x.year == null)) {
    const same = hyps.filter((h) => h.parts.month === d.month && h.parts.day === d.day && h.parts.hour === d.hour && h.parts.minute === d.minute);
    // A year is settled in a zone when it was read at the minute there, or when that reading would
    // lie in the future.
    const settled = (y: number, off: number) =>
      same.some((h) => h.offsetMinutes === off && h.parts.year === y) ||
      Date.UTC(y, d.month - 1, d.day, d.hour ?? 0, d.minute ?? 0, d.second ?? 0) - off * MINUTE > c.opts.now + 5 * MINUTE;
    const top = Math.max(new Date(c.opts.now).getUTCFullYear(), ...same.map((h) => h.parts.year!));
    for (let y = top; y >= firstYear; y--) {
      if (zones.every((off) => settled(y, off))) continue;
      const day = Date.UTC(y, d.month - 1, d.day);
      if (Number.isNaN(day) || new Date(day).getUTCDate() !== d.day) continue;
      const from = day - DAY - 14 * HOUR;
      const to = day + 2 * DAY + 12 * HOUR;
      if (to > venueFrom) {
        if (venueFull.some((s) => fits(s, from, to))) return y;
      } else if (!cgFull) {
        return y;
      } else if (fits(cgFull, from, to)) {
        return y;
      }
    }
  }
  return false;
}

function checkLiqPath(c: Ctx, fits: TimeHypothesis[]): CheckResult {
  const title = "Would the position have survived to the exit";
  const { card, p, pc, venue, agg, all, opts } = c;
  const skip = (summary: string): CheckResult => ({ id: "liq_path", status: "skipped", title, summary, evidence: [] });
  if (!p.side || !p.entry) return skip("Needs direction and entry price.");
  let level: number | null = null;
  let levelText = "";
  const printed = p.liq;
  if (printed) {
    // The printed level is rounded: give it the rounding in the position's favour.
    level = p.side === "long" ? printed.value - printed.halfStep : printed.value + printed.halfStep;
    levelText = `the card's liquidation price ${printed.text}`;
  } else if (p.leverage && card.marginMode !== "cross") {
    level = p.side === "long" ? p.entry.value * (1 - 1 / p.leverage) : p.entry.value * (1 + 1 / p.leverage);
    levelText = `about ${level.toPrecision(5)} (approximate: isolated margin, without maintenance margin and fees)`;
  }
  if (level == null) return skip("Cross margin without a printed liquidation price: it depends on the whole account.");
  const exitTimes = opts.exitTime != null ? [opts.exitTime] : p.isOpen ? fits.map((h) => h.start) : [];
  if (!exitTimes.length) return skip("Needs the time of the exit (a dated card or a known trade).");
  const entryBand = band(p.entry);
  const direction = p.side === "long" ? "below" : "above";
  const evaluated: { crossed: boolean; clearly: boolean; at: number | null; label: string | null }[] = [];
  for (const exitT of exitTimes) {
    let entryT = opts.entryTime ?? null;
    if (entryT == null) {
      // The latest possible entry gives the shortest path; if even that one crosses, every one does.
      const e = later(venue.length ? latestAcross(venue, entryBand, pc, exitT) : null, agg.length ? latestAcross(agg, entryBand, pc, exitT) : null);
      if (!e) continue;
      entryT = e.end;
    }
    if (entryT >= exitT) continue;
    const r = crossedInside(all, level, direction, pc, entryT, exitT);
    // Nothing between entry and exit was looked at: no statement either way.
    if (!r.covered || r.checked === 0) continue;
    const clearly = r.crossed && crossedInside(all, level, direction, pc, entryT, exitT, "outer").crossed;
    evaluated.push({ crossed: r.crossed, clearly, at: r.at?.t ?? null, label: r.series?.label ?? null });
  }
  if (!evaluated.length) return skip("No candles between entry and exit.");
  const between = opts.entryTime != null ? "Between entry and exit" : "Between the latest possible entry and the exit";
  const evidence: Evidence[] = [{ kind: "note", text: `Liquidation level: ${levelText}.` }];
  if (evaluated.every((e) => e.crossed)) {
    const first = evaluated[0]!;
    // Never a contradiction on its own: margin can be added or removed during the trade, funding
    // moves an isolated level, and the entry time is inferred. It is shown as a warning.
    const clearly = card.marginMode === "isolated" && printed != null && evaluated.every((e) => e.clearly);
    return {
      id: "liq_path",
      status: "warn",
      title,
      summary:
        `${between} the price went past ${levelText}${first.at ? ` (${utc(first.at)}, ${displayName(first.label ?? "")})` : ""}. ` +
        (clearly
          ? "An isolated position would have been liquidated there unless margin was added during the trade."
          : "Unless margin was added, the position would have been liquidated."),
      evidence,
    };
  }
  return { id: "liq_path", status: "pass", title, summary: `${between} the price stayed clear of ${levelText}.`, evidence };
}

function checkFreshness(c: Ctx): { result: CheckResult; exitRef: Episode | null } {
  const title = "When the market was last at these prices";
  const { p, pc, venue, agg, all, opts } = c;
  const skip = (summary: string) => ({ result: { id: "freshness" as const, status: "skipped" as const, title, summary, evidence: [] }, exitRef: null });
  if (!p.exit) return skip("No exit or current price on the card.");
  if (!venue.length && !agg.length) return skip("No price history was available.");
  const R = opts.postSeenAt ?? opts.now;
  const b = band(p.exit);
  const v = venue.length ? latestAcross(venue, b, pc, R) : null;
  const a = agg.length ? latestAcross(agg, b, pc, R) : null;
  // The venue's own candles are authoritative where they exist: the time shown is the time used.
  const shown = v ?? a;
  if (!shown) {
    const afterwards = later(venue.length ? latestAcross(venue, b, pc, opts.now) : null, agg.length ? latestAcross(agg, b, pc, opts.now) : null);
    // "Only after" needs data from well before the post; otherwise nothing is known about that time.
    const coveredBefore = all.some((s) => s.coverage && s.coverage.from <= R - 7 * DAY);
    if (afterwards && opts.postSeenAt != null && coveredBefore) {
      return {
        result: {
          id: "freshness",
          status: "warn",
          title,
          summary: `The market was not at ${p.exit.text} in the data before the time you saw the post; it traded there later (most recently on ${describeEpisode(afterwards)}). Check the time you entered.`,
          evidence: [],
        },
        exitRef: null,
      };
    }
    return skip("The card's price was not found in the market history before that time.");
  }
  const gap = Math.max(0, R - shown.end);
  // A post seen "yesterday" was seen at some moment of that day: fresh only if fresh at its end, old
  // only if old at its start.
  const gapMin = opts.postSeenAt != null ? Math.max(0, Math.min(opts.postSeenFrom ?? R, R) - shown.end) : gap;
  const evidence: Evidence[] = [rangeEvidence(shown, all, p.exit, pc)];
  let status: CheckResult["status"];
  let summary: string;
  if (opts.postSeenAt != null) {
    if (gap <= FRESH_WINDOW_MS) {
      status = "pass";
      summary = `The market was at ${p.exit.text} within 24 hours before you saw the post (${describeEpisode(shown)}).`;
    } else if (gapMin > FRESH_WINDOW_MS) {
      status = "warn";
      summary = `The market was last at ${p.exit.text} on ${describeEpisode(shown)}, ${describeAgo(gapMin)} before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.`;
    } else {
      status = "info";
      summary = `The market was last at ${p.exit.text} on ${describeEpisode(shown)}, between ${describeAgo(gapMin)} and ${describeAgo(gap)} before you saw the post. The time you saw it would tell more.`;
    }
  } else {
    status = "info";
    summary =
      gap <= HOUR
        ? `The market was at ${p.exit.text} within the last hour (${describeEpisode(shown)}).`
        : `The market was last at ${p.exit.text} on ${describeEpisode(shown)}, ${describeAgo(gap)} ago.`;
  }
  if (p.isOpen && p.liq && p.side) {
    const crossed = crossedInside(all, p.liq.value, p.side === "long" ? "below" : "above", pc, shown.end, R);
    if (crossed.crossed && crossed.at) {
      evidence.push({ kind: "note", text: `Price went past ${p.liq.text} on ${utc(crossed.at.t)} (${displayName(crossed.series?.label ?? "")}).` });
      summary += ` After that the price went past the card's liquidation price ${p.liq.text} (${utc(crossed.at.t, false)}): unless margin was added, this position no longer exists.`;
      if (status === "pass" || status === "info") status = opts.postSeenAt != null ? "warn" : "info";
    }
  }
  return { result: { id: "freshness", status, title, summary, evidence }, exitRef: shown };
}

/** How many candles of each kind the chart gets, around the marked time. */
const VIEW_SPAN = { minute: 720, hour: 1100, day: 2000 } as const;

function viewClass(s: Series): keyof typeof VIEW_SPAN {
  return s.resolutionMs < HOUR ? "minute" : s.resolutionMs < DAY ? "hour" : "day";
}

function buildChart(c: Ctx, exitRef: Episode | null): ChartData | null {
  const { p, pc, all } = c;
  const series = exitRef ? all.find((s) => s.label === exitRef.seriesLabel) : (c.agg[0] ?? c.venue[0]);
  if (!series || series.candles.length === 0) return null;
  const t = exitRef ? exitRef.end : series.candles[series.candles.length - 1]!.t;
  const candles = sliceAround(series, t);
  const f = pc.factor(series, t);
  const markers: ChartData["markers"] = [];
  if (p.entry) markers.push({ label: "Entry", price: p.entry.value * f, value: p.entry.value, t: null });
  if (p.exit) markers.push({ label: p.isOpen ? "Current" : "Exit", price: p.exit.value * f, value: p.exit.value, t: exitRef?.end ?? null });
  if (p.liq) markers.push({ label: "Liquidation", price: p.liq.value * f, value: p.liq.value, t: null });

  // Besides the series the price was found in, the finest and coarsest others, so the chart can
  // offer minutes to weeks. Traded or aggregate prices before mark prices; one that holds the
  // marked time before one that does not; venue before CoinGecko at the same resolution.
  const usable = all.filter((s) => !s.points && s.candles.length > 1);
  const holds = (s: Series) => s.candles[0]!.t <= t && s.candles[s.candles.length - 1]!.t + s.resolutionMs >= t;
  const rank = (s: Series) => (s.kind === "mark" ? 2 : 0) + (holds(s) ? 0 : 4) + (s.source === "coingecko" ? 1 : 0);
  const chosen: Series[] = [series];
  for (const cls of ["minute", "hour", "day"] as const) {
    if (chosen.some((s) => viewClass(s) === cls)) continue;
    const best = usable.filter((s) => viewClass(s) === cls).sort((a, b) => rank(a) - rank(b) || a.resolutionMs - b.resolutionMs)[0];
    if (best) chosen.push(best);
  }
  const views = chosen.map((s) => {
    const n = VIEW_SPAN[viewClass(s)];
    return { source: displayName(s.label), resolutionMs: s.resolutionMs, candles: sliceAround(s, t, n, Math.round(n / 3)), factor: pc.factor(s, t) };
  });
  return { source: displayName(series.label), resolutionMs: series.resolutionMs, candles, markers, views };
}

export function decideVerdict(checks: CheckResult[]): { verdict: Verdict; reasons: string[] } {
  const fails = checks.filter((c) => CORE.has(c.id) && c.status === "fail");
  if (fails.length) return { verdict: "mismatch", reasons: fails.map((c) => c.summary) };
  const marketChecked = checks.some((c) => (c.id === "exit_history" || c.id === "printed_time") && c.status === "pass");
  if (!marketChecked) {
    const why = checks.find((c) => c.id === "exit_history");
    return {
      verdict: "not_enough_data",
      reasons: [why && why.status !== "pass" ? why.summary : "The card's prices could not be compared with the market."],
    };
  }
  const grey = checks.filter((c) => CORE.has(c.id) && c.status === "inconclusive");
  if (grey.length) return { verdict: "not_enough_data", reasons: grey.map((c) => c.summary) };
  return {
    verdict: "no_contradictions",
    reasons: checks.filter((c) => CORE.has(c.id) && c.status === "pass").map((c) => c.summary),
  };
}

export function runChecks(card: CardFields, data: MarketData, opts: CheckOptions): CheckReport {
  const p = parseCard(card);
  const venue = data.venue?.series ?? [];
  const agg = data.aggregate;
  const c: Ctx = { card, p, data, opts, pc: priceContext(data, p.symbol?.quote ?? null), venue, agg, all: [...venue, ...agg] };

  const checks: CheckResult[] = [checkMath(p, card.platform), checkPnlAmount(p, card.platform), checkSizeMargin(p), checkLiqOpen(c), checkCoin(c)];
  const history = checkExitHistory(c);
  checks.push(history.result);
  const entry = checkEntryBeforeExit(c, history.exitLatest);
  checks.push(entry.result);
  const printed = checkPrintedTime(c);
  checks.push(printed.result);
  checks.push(checkLiqPath(c, printed.fits));
  const fresh = checkFreshness(c);
  checks.push(fresh.result);

  if (data.coin?.confidence === "ambiguous") {
    for (const ch of checks) {
      if (MARKET.has(ch.id) && ch.status === "fail") {
        ch.status = "inconclusive";
        ch.summary += " (Not counted until the coin is confirmed.)";
      }
    }
  }

  let { verdict, reasons } = decideVerdict(checks);
  if (verdict === "no_contradictions" && data.coin?.confidence === "ambiguous") {
    // A pass against what may be the wrong coin proves nothing.
    verdict = "not_enough_data";
    reasons = [checks.find((ch) => ch.id === "coin")!.summary];
  }
  const used = new Set<string>();
  for (const s of c.all) used.add(SOURCE_NAME[s.source] ?? s.source);
  const entryBefore = fresh.exitRef && p.entry ? checkEntryRef(c, fresh.exitRef) : null;
  return {
    verdict,
    verdictLabel: VERDICT_LABEL[verdict],
    reasons,
    lastSeen: p.exit ? { exit: fresh.exitRef, entryBefore, reference: opts.postSeenAt ?? opts.now } : null,
    checks,
    chart: buildChart(c, fresh.exitRef),
    disclaimer: DISCLAIMER,
    sources: [...used],
  };
}

function checkEntryRef(c: Ctx, exitRef: Episode): Episode | null {
  const b = band(c.p.entry!);
  return (
    (c.venue.length ? latestAcross(c.venue, b, c.pc, exitRef.end - 1) : null) ??
    (c.agg.length ? latestAcross(c.agg, b, c.pc, exitRef.end - 1) : null)
  );
}
