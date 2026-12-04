import { describe, expect, it } from "vitest";

import type { ChartView } from "../check/types";
import { aggregate, bucketStart, build, indexAt, offered } from "./candles";

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const MON = Date.UTC(2026, 10, 30); // a Monday

const view = (resolutionMs: number, n: number, start = MON): ChartView => ({
  source: "x",
  resolutionMs,
  factor: 1,
  candles: Array.from({ length: n }, (_, i) => ({ t: start + i * resolutionMs, o: 10 + i, h: 11 + i, l: 9 + i, c: 10.5 + i })),
});

describe("aggregate", () => {
  it("keeps the first open, the extremes and the last close of each interval", () => {
    const four = aggregate(view(HOUR, 8).candles, 4 * HOUR);
    expect(four).toEqual([
      { t: MON, o: 10, h: 14, l: 9, c: 13.5 },
      { t: MON + 4 * HOUR, o: 14, h: 18, l: 13, c: 17.5 },
    ]);
  });

  it("starts weeks on Monday, in UTC", () => {
    expect(bucketStart(MON + 3 * DAY + 5 * HOUR, 7 * DAY)).toBe(MON);
    expect(bucketStart(MON - 1, 7 * DAY)).toBe(MON - 7 * DAY);
  });
});

describe("intervals", () => {
  const views = [view(HOUR, 48), view(MIN, 120), view(4 * DAY, 20)];

  it("offers what the candles can build into at least three candles, and the 4-day candles as they are", () => {
    // 48 hours make 2 days: too few for a daily chart.
    expect(offered(views).map((i) => i.label)).toEqual(["1m", "5m", "15m", "1h", "4h", "4D"]);
    expect(offered([view(HOUR, 60 * 24)]).map((i) => i.label)).toEqual(["1h", "4h", "1D", "1W"]);
  });

  it("builds each interval from the coarsest candles that divide it", () => {
    expect(build(views, 15 * MIN)!.view.resolutionMs).toBe(MIN);
    expect(build(views, 4 * HOUR)!.view.resolutionMs).toBe(HOUR);
    expect(build(views, 4 * HOUR)!.candles).toHaveLength(12);
    expect(build(views, 4 * DAY)!.candles).toHaveLength(20);
  });

  it("finds the candle a moment falls in", () => {
    const cs = view(HOUR, 10).candles;
    expect(indexAt(cs, MON + 3 * HOUR + 1)).toBe(3);
    expect(indexAt(cs, MON + 3 * HOUR)).toBe(2);
    expect(indexAt(cs, MON - DAY)).toBe(0);
  });
});
