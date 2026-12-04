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
import { cardTimeHypotheses, type TimeHypothesis } from "./time";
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
  "These checks catch numbers that contradict each other or the market. A careful fake built on real prices passes them, " +
  "so “No contradictions found” is not proof that the trade happened.";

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

function checkLiqOpen({ p }: Ctx): CheckResult {
  const title = "Liquidation price against the current price";
  if (!p.liq) return { id: "liq_open", status: "skipped", title, summary: "No liquidation price on the card.", evidence: [] };
  if (!p.isOpen || !p.exit || !p.side) {
    return { id: "liq_open", status: "skipped", title, summary: "Applies to open positions with a current price.", evidence: [] };
  }
  const { exit, liq, side } = { exit: p.exit, liq: p.liq, side: p.side };
  const beyond = side === "long" ? (liq.value - exit.value) / liq.value : (exit.value - liq.value) / liq.value;
  const evidence: Evidence[] = [{ kind: "formula", text: `${side}: current ${exit.text}, liquidation ${liq.text}` }];
  if (beyond > 0.005) {
    return {
      id: "liq_open",
      status: "fail",
      title,
      summary: `The current price ${exit.text} is already past the liquidation price ${liq.text}: an open ${side} would have been closed.`,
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
  const fullHistory = agg.some((s) => s.sinceListing);
  const closest = agg
    .map((s) => ({ s, ...closestApproach(s, b, pc, opts.now) }))
    .sort((x, y) => x.distance - y.distance)[0];
  const evidence: Evidence[] = closest?.candle
    ? [
        {
          kind: "range",
          source: closest.s.label,
          from: closest.candle.t,
          to: closest.candle.t + closest.s.resolutionMs,
          low: closest.candle.l,
          high: closest.candle.h,
          price: p.exit.value * pc.factor(closest.s, closest.candle.t),
          note: `closest approach: ${fmtPct(closest.distance)} away`,
        },
      ]
    : [];
  if (!fullHistory) {
    const from = Math.min(...[...agg, ...venue].map((s) => s.coverage?.from ?? opts.now));
    return {
      result: {
        id: "exit_history",
        status: "inconclusive",
        title,
        summary: `${p.exit.text} did not trade since ${utc(from, false)}; older history was not available.`,
        evidence,
      },
      exitLatest: null,
    };
  }
  const doubt = otherReadingTraded(c, p.exit, opts.now) ?? sinceLastCandle(c, p.exit, opts.now) ?? beforeListing(c, opts.now);
  if (doubt) return { result: { id: "exit_history", status: "inconclusive", title, summary: doubt, evidence }, exitLatest: null };
  const coinName = c.data.coin?.name ?? p.symbol?.base ?? "this coin";
  return {
    result: {
      id: "exit_history",
      status: "fail",
      title,
      summary: `CoinGecko never recorded ${coinName} at ${p.exit.text}${closest ? ` (closest: ${fmtPct(closest.distance)} away)` : ""}.`,
      evidence,
    },
    exitLatest: null,
  };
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
  const recent = c.all.filter((s) => s.candles.length && s.coverage).sort((a, b) => b.coverage!.to - a.coverage!.to)[0];
  if (!recent) return null;
  const last = recent.candles[recent.candles.length - 1]!;
  const gap = Math.max(0, now - recent.coverage!.to);
  const room = Math.min(0.5, 0.02 + (0.1 * gap) / HOUR);
  const f = c.pc.factor(recent, last.t);
  const lo = (price.value - price.halfStep) * f;
  const hi = (price.value + price.halfStep) * f;
  if (hi < last.l * (1 - room) || lo > last.h * (1 + room)) return null;
  return `${price.text} is beyond every candle so far, but the latest data is from ${utc(recent.coverage!.to)} (${displayName(recent.label)}) and the market could have reached it since.`;
}

/**
 * CoinGecko's history starts when it lists a coin. Perps often trade before that (pre-market), so
 * for a coin listed less than a year ago a price outside its history is not ruled out.
 */
function beforeListing(c: Ctx, now: number): string | null {
  const full = c.agg.find((s) => s.sinceListing && s.candles.length);
  if (!full) return null;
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
  if (near || !agg.some((s) => s.sinceListing)) {
    return {
      result: {
        id: "entry_before_exit",
        status: "inconclusive",
        title,
        summary: near
          ? `${p.entry.text} came within ${fmtPct(near.distance)} of the market before the exit, but not inside a candle.`
          : `${p.entry.text} was not found before the exit in the history that was available.`,
        evidence: near ? [rangeEvidence(near, c.all, p.entry, pc)] : [],
      },
      entry: null,
    };
  }
  const doubt = otherReadingTraded(c, p.entry, ref) ?? beforeListing(c, c.opts.now);
  if (doubt) return { result: { id: "entry_before_exit", status: "inconclusive", title, summary: doubt, evidence: [] }, entry: null };
  return {
    result: {
      id: "entry_before_exit",
      status: "fail",
      title,
      summary: `${p.entry.text} never traded before the exit price ${p.exit!.text} was last seen (${describeEpisode(exitLatest)}).`,
      evidence: [],
    },
    entry: null,
  };
}

type HypStatus = WindowStatus | "before";

interface PrintedTimeOut {
  result: CheckResult;
  fits: TimeHypothesis[];
}

function checkPrintedTime(c: Ctx): PrintedTimeOut {
  const title = "Prices at the time printed on the card";
  const { card, p, pc, venue, agg, opts } = c;
  const skip = (summary: string): PrintedTimeOut => ({ result: { id: "printed_time", status: "skipped", title, summary, evidence: [] }, fits: [] });
  if (!card.datetimeText) return skip("No date on the card.");
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, opts.postSeenAt ?? opts.now, opts.postSeenAt != null);
  if (!readings) return skip(`Could not read a date from “${card.datetimeText}”.`);
  if (!p.exit) return skip("No price to compare at that time.");
  if (!venue.length && !agg.length) return skip("No price history was available.");
  const { parsed, tz, hyps } = readings;
  if (hyps.length === 0) {
    return {
      result: {
        id: "printed_time",
        status: "inconclusive",
        title,
        summary: `The printed date “${card.datetimeText}” is later than ${opts.postSeenAt ? "the time you saw the post" : "now"}.`,
        evidence: [],
      },
      fits: [],
    };
  }
  // The card's minute, plus the minute before it for a price shown a few seconds late.
  const lead = parsed.precision === "day" ? 0 : MINUTE;
  const exitBand = band(p.exit);
  const entryBand = p.entry ? band(p.entry) : null;
  const liveCard = p.isOpen;
  const dt = card.datetimeText;

  /** One price at one reading of the time, within one source. */
  const statusIn = (list: Series[], b: Band, h: TimeHypothesis, isExit: boolean): HypStatus => {
    if (!list.length) return "no_data";
    const to = h.end;
    const w = inWindow(list, b, pc, h.start - lead, to);
    if (w.status === "match" || !isExit || liveCard) return w.status;
    // A closed trade can be shared after it closed: an exit in the week before counts, and an
    // older close is possible too, so a closed trade never contradicts its printed time.
    const before = latestAcross(list, b, pc, to);
    if (before && before.end >= h.start - 7 * DAY) return "before";
    return w.status === "no_data" ? "no_data" : "near";
  };
  // The venue's own candles decide wherever they cover the time; CoinGecko elsewhere.
  const judge = (b: Band, h: TimeHypothesis, isExit: boolean) => {
    const v = statusIn(venue, b, h, isExit);
    const a = statusIn(agg, b, h, isExit);
    return { v, a, s: v !== "no_data" ? v : a };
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
    const list = r.exit.v !== "no_data" ? venue : agg;
    const w = inWindow(list, b, pc, r.h.start - lead, r.h.end);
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
        note: `printed time read as ${r.h.label}`,
      },
    ];
  };
  const pass = (summary: string, evidence: Evidence[], fits: TimeHypothesis[]): PrintedTimeOut => ({
    result: { id: "printed_time", status: "pass", title, summary, evidence },
    fits,
  });

  const exitFits = rows.filter((r) => r.exit.s === "match");
  if (exitFits.length) {
    return pass(
      `At “${dt}”${yearNote(exitFits)} the market was at ${p.exit.text} if the card's time zone is ${zones(exitFits)}.${tzNote}`,
      evidenceAt(exitFits[0]!, exitBand, p.exit),
      exitFits.map((r) => r.h),
    );
  }
  const closedBefore = rows.filter((r) => r.exit.s === "before");
  if (closedBefore.length) {
    return pass(`${p.exit.text} traded in the week before “${dt}”, as a closed trade shared later allows.`, [], []);
  }
  const entryFits = rows.filter((r) => r.entry?.s === "match");
  if (entryFits.length && p.entry) {
    return pass(
      `At “${dt}”${yearNote(entryFits)} the market was at the entry price ${p.entry.text} (time zone ${zones(entryFits)}): the printed time may be when the position was opened.`,
      evidenceAt(entryFits[0]!, entryBand!, p.entry),
      [],
    );
  }
  const evidence: Evidence[] = [];
  if (rows.some((r) => r.exit.s === "near" || r.entry?.s === "near")) {
    return {
      result: {
        id: "printed_time",
        status: "inconclusive",
        title,
        summary: `At “${dt}” the prices are close to the market but not inside it in any time zone. Too close to call.`,
        evidence,
      },
      fits: [],
    };
  }
  if (rows.every((r) => r.exit.s === "no_data")) return skip(`No candles for “${dt}”.`);
  if (rows.some((r) => r.exit.s === "no_data")) {
    return {
      result: { id: "printed_time", status: "inconclusive", title, summary: `No match where data exists, and no data for the other readings of “${dt}”.`, evidence },
      fits: [],
    };
  }
  // Every reading misses. If the venue's minute data misses but CoinGecko's hour range fits, the two
  // sources disagree and the card gets the benefit of the doubt.
  if (rows.some((r) => (r.exit.v === "miss" && r.exit.a === "match") || (r.entry?.v === "miss" && r.entry.a === "match"))) {
    return {
      result: {
        id: "printed_time",
        status: "inconclusive",
        title,
        summary: `The exchange's minute candles never show these prices at “${dt}”, but CoinGecko's hourly range does. Not enough to decide.`,
        evidence,
      },
      fits: [],
    };
  }
  const which = venue.length ? `${SOURCE_NAME[venue[0]!.source]} candles` : "CoinGecko candles";
  const years = parsed.candidates[0]?.year == null ? ` in ${[...new Set(hyps.map((h) => h.parts.year))].join(", ")}` : "";
  if (!SHARE_TIME_APPS.test(card.platform ?? "")) {
    // Some apps print when the position was opened, and an averaged entry need not have traded at
    // that minute: only apps known to print the share time can contradict their own clock.
    return {
      result: {
        id: "printed_time",
        status: "inconclusive",
        title,
        summary: `At “${dt}” the market was at neither the entry nor the exit price in any time zone${years} (${which}). This app may print when the position was opened, so it is not counted.${tzNote}`,
        evidence,
      },
      fits: [],
    };
  }
  return {
    result: {
      id: "printed_time",
      status: "fail",
      title,
      summary: `At “${dt}” the market was at neither the entry nor the exit price in any time zone${years} (${which}).${tzNote}`,
      evidence,
    },
    fits: [],
  };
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
    if (entryT >= exitT) {
      evaluated.push({ crossed: false, clearly: false, at: null, label: null });
      continue;
    }
    const r = crossedInside(all, level, direction, pc, entryT, exitT);
    if (!r.covered) continue;
    const clearly = r.crossed && crossedInside(all, level, direction, pc, entryT, exitT, "outer").crossed;
    evaluated.push({ crossed: r.crossed, clearly, at: r.at?.t ?? null, label: r.series?.label ?? null });
  }
  if (!evaluated.length) return skip("No candles between entry and exit.");
  const evidence: Evidence[] = [{ kind: "note", text: `Liquidation level: ${levelText}.` }];
  if (evaluated.every((e) => e.crossed)) {
    const first = evaluated[0]!;
    // A contradiction needs the card's own level on an isolated position, crossed beyond doubt.
    // The formula ignores margin added later, so on its own it only warns.
    const contradiction = card.marginMode === "isolated" && printed != null && evaluated.every((e) => e.clearly);
    return {
      id: "liq_path",
      status: contradiction ? "fail" : "warn",
      title,
      summary:
        `Between entry and exit the price went past ${levelText}${first.at ? ` (${utc(first.at)}, ${displayName(first.label ?? "")})` : ""}. ` +
        (contradiction ? "An isolated position would have been liquidated." : "Unless margin was added, the position would have been liquidated."),
      evidence,
    };
  }
  return { id: "liq_path", status: "pass", title, summary: `Between entry and exit the price stayed clear of ${levelText}.`, evidence };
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
    if (afterwards && opts.postSeenAt != null) {
      return {
        result: {
          id: "freshness",
          status: "warn",
          title,
          summary: `The market reached ${p.exit.text} only after the time you saw the post (first on ${describeEpisode(afterwards)}).`,
          evidence: [],
        },
        exitRef: null,
      };
    }
    return skip("The card's price was not found in the market history.");
  }
  const gap = Math.max(0, R - shown.end);
  const evidence: Evidence[] = [rangeEvidence(shown, all, p.exit, pc)];
  let status: CheckResult["status"];
  let summary: string;
  if (opts.postSeenAt != null) {
    if (gap <= FRESH_WINDOW_MS) {
      status = "pass";
      summary = `The market was at ${p.exit.text} within 24 hours before you saw the post (${describeEpisode(shown)}).`;
    } else {
      status = "warn";
      summary = `The market was last at ${p.exit.text} on ${describeEpisode(shown)}, ${describeAgo(gap)} before you saw the post. The screenshot is at least that much older than the post, or its prices were edited.`;
    }
  } else {
    status = "info";
    summary = gap <= HOUR ? `The market is at ${p.exit.text} right now (${describeEpisode(shown)}).` : `The market was last at ${p.exit.text} on ${describeEpisode(shown)}, ${describeAgo(gap)} ago.`;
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

function buildChart(c: Ctx, exitRef: Episode | null): ChartData | null {
  const { p, pc, all } = c;
  const series = exitRef ? all.find((s) => s.label === exitRef.seriesLabel) : (c.agg[0] ?? c.venue[0]);
  if (!series || series.candles.length === 0) return null;
  const t = exitRef ? exitRef.end : series.candles[series.candles.length - 1]!.t;
  const candles = sliceAround(series, t);
  const f = pc.factor(series, t);
  const markers: ChartData["markers"] = [];
  if (p.entry) markers.push({ label: "Entry", price: p.entry.value * f, t: null });
  if (p.exit) markers.push({ label: p.isOpen ? "Current" : "Exit", price: p.exit.value * f, t: exitRef?.end ?? null });
  if (p.liq) markers.push({ label: "Liquidation", price: p.liq.value * f, t: null });
  return { source: displayName(series.label), resolutionMs: series.resolutionMs, candles, markers };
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

  const checks: CheckResult[] = [checkMath(p, card.platform), checkPnlAmount(p), checkSizeMargin(p), checkLiqOpen(c), checkCoin(c)];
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

  const { verdict, reasons } = decideVerdict(checks);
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
