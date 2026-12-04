import type { Candle, ChartView } from "../check/types";

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const WEEK = 7 * DAY;

export interface Interval {
  label: string;
  ms: number;
}

/** The intervals a chart offers, as on trading terminals. */
export const STANDARD: Interval[] = [
  { label: "1m", ms: MINUTE },
  { label: "5m", ms: 5 * MINUTE },
  { label: "15m", ms: 15 * MINUTE },
  { label: "1h", ms: HOUR },
  { label: "4h", ms: 4 * HOUR },
  { label: "1D", ms: DAY },
  { label: "1W", ms: WEEK },
];

export function intervalLabel(ms: number): string {
  if (ms % WEEK === 0) return `${ms / WEEK}W`;
  if (ms % DAY === 0) return `${ms / DAY}D`;
  if (ms % HOUR === 0) return `${ms / HOUR}h`;
  return `${Math.round(ms / MINUTE)}m`;
}

/** The start of the interval a time falls in, in UTC; weeks start on Monday. */
export function bucketStart(t: number, ms: number): number {
  if (ms === WEEK) return Math.floor((t - 4 * DAY) / WEEK) * WEEK + 4 * DAY;
  return Math.floor(t / ms) * ms;
}

/** Candles of a finer resolution grouped into an interval: first open, highest high, lowest low, last close. */
export function aggregate(candles: Candle[], ms: number): Candle[] {
  const out: Candle[] = [];
  for (const c of candles) {
    const t = bucketStart(c.t, ms);
    const last = out[out.length - 1];
    if (last && last.t === t) {
      last.h = Math.max(last.h, c.h);
      last.l = Math.min(last.l, c.l);
      if (c.c != null) last.c = c.c;
    } else {
      out.push({ t, h: c.h, l: c.l, o: c.o ?? (c.h + c.l) / 2, c: c.c ?? (c.h + c.l) / 2 });
    }
  }
  return out;
}

/** The view an interval is built from: the coarsest one whose candles divide it (fewest to group, longest history). */
export function viewFor(views: ChartView[], ms: number): ChartView | null {
  const fits = views.filter((v) => v.resolutionMs <= ms && ms % v.resolutionMs === 0);
  return fits.sort((a, b) => b.resolutionMs - a.resolutionMs)[0] ?? null;
}

/**
 * The standard intervals some view can build into at least three candles, plus a view's own
 * resolution when none of them is it (CoinGecko's 4-day candles).
 */
export function offered(views: ChartView[]): Interval[] {
  const list = STANDARD.filter((i) => (build(views, i.ms)?.candles.length ?? 0) >= 3);
  for (const v of views) if (!list.some((i) => i.ms === v.resolutionMs)) list.push({ label: intervalLabel(v.resolutionMs), ms: v.resolutionMs });
  return list.sort((a, b) => a.ms - b.ms);
}

/** The candles and scale of one interval. */
export function build(views: ChartView[], ms: number): { candles: Candle[]; view: ChartView } | null {
  const view = viewFor(views, ms);
  if (!view) return null;
  return { view, candles: view.resolutionMs === ms ? view.candles : aggregate(view.candles, ms) };
}

/** The candle a moment falls in: the last one opening before it. */
export function indexAt(candles: Candle[], t: number): number {
  let idx = -1;
  for (let i = 0; i < candles.length && candles[i]!.t < t; i++) idx = i;
  return Math.max(0, idx);
}
