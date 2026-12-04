/**
 * Comparing printed prices with candles: where a price lies against a candle, when the market
 * was last at a price, and what the market did inside a time window.
 */
import type { Candle, Episode, Series } from "./types";

export const MINUTE = 60_000;
export const HOUR = 3_600_000;
export const DAY = 86_400_000;

/** A printed price as an interval, in card units (the contract's quote currency). */
export interface Band {
  lo: number;
  hi: number;
}

/** Tolerances as fractions of the price. Inside `inner`: the price was there. Beyond `outer`: it was not. */
export interface Tol {
  inner: number;
  outer: number;
}

/**
 * CoinGecko is a cross-venue spot price; a perp's mark or last price sits a little off it.
 * Measured on 13 normal days: at most 0.56% outside the same-hour candle. On a crash day XMR was
 * 1.66% outside, so the band widens with the candle's own range, and between inner and outer the
 * answer is "not enough data" rather than a contradiction.
 */
const AGG_MIN: Tol = { inner: 0.01, outer: 0.025 };
const AGG_CAP: Tol = { inner: 0.03, outer: 0.06 };
/**
 * Day and multi-day candles hide which hour was wild, so they get the widest hourly band: a perp's
 * wick in a crash hour can sit several percent past the cross-venue price.
 */
const AGG_COARSE: Tol = { inner: 0.02, outer: 0.06 };
/** A venue's own candles for the same contract: only display rounding and last-versus-mark differences. */
const VENUE: Tol = { inner: 0.0005, outer: 0.005 };

export function toleranceFor(series: Series, c: Candle): Tol {
  if (series.source !== "coingecko") return VENUE;
  if (series.resolutionMs >= DAY) return AGG_COARSE;
  const range = c.l > 0 ? (c.h - c.l) / c.l : 0;
  return {
    inner: Math.min(AGG_CAP.inner, Math.max(AGG_MIN.inner, 0.5 * range)),
    outer: Math.min(AGG_CAP.outer, Math.max(AGG_MIN.outer, range)),
  };
}

/** Converts card prices into a series' units at a given time (contract multiplier, USDT to USD). */
export interface PriceContext {
  factor(series: Series, t: number): number;
  /** Extra tolerance for an uncertain conversion (for example no tether data). */
  extraTol(series: Series): number;
}

export const IDENTITY: PriceContext = { factor: () => 1, extraTol: () => 0 };

/** Relative distance from the band to the candle's range; 0 when they overlap. */
export function distance(band: Band, c: Candle, factor = 1): number {
  const lo = band.lo * factor;
  const hi = band.hi * factor;
  if (hi < c.l) return (c.l - hi) / c.l;
  if (lo > c.h) return (lo - c.h) / c.h;
  return 0;
}

function tolOf(series: Series, c: Candle, ctx: PriceContext, kind: keyof Tol): number {
  return toleranceFor(series, c)[kind] + ctx.extraTol(series);
}

/**
 * The latest run of consecutive candles (starting at or before `before`) that contain the price
 * within the inner tolerance. Returns null when there is none inside the series.
 */
export function latestEpisode(
  series: Series,
  band: Band,
  ctx: PriceContext,
  before: number,
  kind: keyof Tol = "inner",
  shadows: { from: number; to: number }[] = [],
): Episode | null {
  const cs = series.candles;
  const res = series.resolutionMs;
  // Candles lying inside a finer series' coverage are that series' to answer for.
  const shadowed = (c: Candle) => shadows.some((s) => s.from <= c.t && c.t + res <= s.to);
  const hit = (c: Candle) => {
    if (shadowed(c)) return null;
    const d = distance(band, c, ctx.factor(series, c.t));
    return d <= tolOf(series, c, ctx, kind) ? d : null;
  };
  let endIdx = -1;
  let best = Infinity;
  for (let i = cs.length - 1; i >= 0; i--) {
    const c = cs[i]!;
    if (c.t > before) continue;
    const d = hit(c);
    if (d != null) {
      endIdx = i;
      best = d;
      break;
    }
  }
  if (endIdx < 0) return null;
  let startIdx = endIdx;
  while (startIdx > 0) {
    const prev = cs[startIdx - 1]!;
    if (cs[startIdx]!.t - prev.t > res * 1.5) break;
    const d = hit(prev);
    if (d == null) break;
    best = Math.min(best, d);
    startIdx--;
  }
  return {
    start: cs[startIdx]!.t,
    end: cs[endIdx]!.t + res,
    source: series.source,
    seriesLabel: series.label,
    resolutionMs: res,
    distance: best,
  };
}

/**
 * The latest episode over several series of one source (for example a venue's hourly and minute
 * candles). A finer series wins when its episode ends inside the coarser one's last candle.
 */
export function latestAcross(
  seriesList: Series[],
  band: Band,
  ctx: PriceContext,
  before: number,
  kind: keyof Tol = "inner",
): Episode | null {
  const eps = seriesList
    .map((s) => {
      // Only the same kind of price can stand in: a mark-price minute does not hide a traded wick.
      const finer = seriesList.filter((f) => !f.points && f.kind === s.kind && f.coverage && f.resolutionMs < s.resolutionMs).map((f) => f.coverage!);
      return latestEpisode(s, band, ctx, before, kind, finer);
    })
    .filter((e): e is Episode => e != null)
    .sort((a, b) => b.end - a.end || a.resolutionMs - b.resolutionMs);
  const top = eps[0];
  if (!top) return null;
  const lastCandleStart = top.end - top.resolutionMs;
  const finer = eps
    .filter((e) => e.resolutionMs < top.resolutionMs && e.end > lastCandleStart && e.end <= top.end + e.resolutionMs)
    .sort((a, b) => a.resolutionMs - b.resolutionMs || b.end - a.end)[0];
  return finer ?? top;
}

/** The smallest distance between the price and any candle of the series up to `before`. */
export function closestApproach(
  series: Series,
  band: Band,
  ctx: PriceContext,
  before: number,
): { distance: number; candle: Candle | null; tol: Tol } {
  let best = Infinity;
  let bestCandle: Candle | null = null;
  for (const c of series.candles) {
    if (c.t > before) break;
    const d = distance(band, c, ctx.factor(series, c.t));
    if (d < best) {
      best = d;
      bestCandle = c;
    }
  }
  const tol = bestCandle
    ? { inner: tolOf(series, bestCandle, ctx, "inner"), outer: tolOf(series, bestCandle, ctx, "outer") }
    : AGG_MIN;
  return { distance: best, candle: bestCandle, tol };
}

/** The series answered for all of [from, to] (the recent end may lag by `lagMs`, e.g. a candle still forming). */
export function covers(series: Series, from: number, to: number, lagMs = 0): boolean {
  return series.coverage != null && series.coverage.from <= from && series.coverage.to >= to - lagMs;
}

/** A series' name for people: without the "from <time>" part that keeps internal labels unique. */
export function displayName(label: string): string {
  return label.replace(/ from \d{4}-\d{2}-\d{2}.*$/, "");
}

export type WindowStatus = "match" | "near" | "miss" | "no_data";

export interface WindowResult {
  status: WindowStatus;
  distance: number;
  series: Series | null;
  candle: Candle | null;
}

const RANK: Record<Exclude<WindowStatus, "no_data">, number> = { match: 2, near: 1, miss: 0 };

/**
 * Was the price on the market inside [from, to]? Uses the finest series that fully covers the
 * window. Every candle is graded with its own band and the best grade wins. A window without
 * candles inside covered data falls back to the previous candle's close (no trades means the last
 * price stood still). Point samples are not used: between two samples the price is unknown.
 */
export function inWindow(seriesList: Series[], band: Band, ctx: PriceContext, from: number, to: number): WindowResult {
  const usable = seriesList.filter((s) => !s.points && covers(s, from, to)).sort((a, b) => a.resolutionMs - b.resolutionMs);
  if (usable.length === 0) return { status: "no_data", distance: Infinity, series: null, candle: null };
  const finest = usable[0]!.resolutionMs;
  let best: WindowResult | null = null;
  const consider = (s: Series, c: Candle, tolCandle: Candle) => {
    const d = distance(band, c, ctx.factor(s, c.t));
    const status = d <= tolOf(s, tolCandle, ctx, "inner") ? "match" : d <= tolOf(s, tolCandle, ctx, "outer") ? "near" : "miss";
    if (!best || RANK[status] > RANK[best.status as keyof typeof RANK] || (RANK[status] === RANK[best.status as keyof typeof RANK] && d < best.distance)) {
      best = { status, distance: d, series: s, candle: c };
    }
  };
  // Same-resolution series (a venue's last and mark) are compared together; coarser ones are not needed.
  for (const s of usable.filter((x) => x.resolutionMs === finest)) {
    let found = false;
    let prev: Candle | null = null;
    for (const c of s.candles) {
      if (c.t + s.resolutionMs <= from) {
        prev = c;
        continue;
      }
      if (c.t >= to) break;
      found = true;
      consider(s, c, c);
    }
    if (!found && prev && prev.c != null) consider(s, { t: prev.t, h: prev.c, l: prev.c }, prev);
  }
  return best ?? { status: "no_data", distance: Infinity, series: null, candle: null };
}

/**
 * Did the price go past `level` strictly inside (from, to)? Charitable: a candle counts only if it
 * crossed by more than the tolerance (inner, or outer for a contradiction), and candles cut by the
 * window edges are ignored.
 */
export function crossedInside(
  seriesList: Series[],
  level: number,
  direction: "below" | "above",
  ctx: PriceContext,
  from: number,
  to: number,
  kind: keyof Tol = "inner",
): { crossed: boolean; at: Candle | null; series: Series | null; covered: boolean; checked: number } {
  // Up to "now" the latest candle may still be forming: two hours of lag are accepted.
  const usable = seriesList.filter((s) => !s.points && covers(s, from, to, 2 * HOUR)).sort((a, b) => a.resolutionMs - b.resolutionMs);
  // Liquidation runs on the mark price, so a venue's mark series is the best witness.
  const pick =
    usable.find((s) => s.kind === "mark") ?? usable.find((s) => s.kind === "last") ?? usable.find((s) => s.kind === "aggregate");
  if (!pick) return { crossed: false, at: null, series: null, covered: false, checked: 0 };
  let checked = 0;
  for (const c of pick.candles) {
    if (c.t < from) continue;
    if (c.t + pick.resolutionMs > to) break;
    checked++;
    const f = ctx.factor(pick, c.t);
    const tol = tolOf(pick, c, ctx, kind);
    const lvl = level * f;
    if (direction === "below" ? c.l * (1 + tol) < lvl : c.h * (1 - tol) > lvl) {
      return { crossed: true, at: c, series: pick, covered: true, checked };
    }
  }
  return { crossed: false, at: null, series: pick, covered: true, checked };
}

/** Candles of a series around a time, for a chart. */
export function sliceAround(series: Series, t: number, before = 36, after = 12): Candle[] {
  const cs = series.candles;
  let idx = cs.findIndex((c) => c.t + series.resolutionMs > t);
  if (idx < 0) idx = cs.length - 1;
  return cs.slice(Math.max(0, idx - before), Math.min(cs.length, idx + after + 1));
}
