import { describe, expect, it } from "vitest";

import { crossedInside, distance, HOUR, IDENTITY, inWindow, latestAcross, latestEpisode, MINUTE, toleranceFor } from "./market";
import { path, repeat, series } from "./testing";

const T0 = Date.UTC(2026, 10, 1);

describe("distance", () => {
  it("is zero inside the candle and relative outside it", () => {
    const c = { t: 0, l: 100, h: 110 };
    expect(distance({ lo: 105, hi: 105 }, c)).toBe(0);
    expect(distance({ lo: 111, hi: 111 }, c)).toBeCloseTo(1 / 110);
    expect(distance({ lo: 99, hi: 99 }, c)).toBeCloseTo(0.01);
    expect(distance({ lo: 99, hi: 99 }, c, 1.02)).toBe(0); // converted into the candle's units
  });
});

describe("toleranceFor", () => {
  it("widens CoinGecko's band with the candle's range and keeps venues tight", () => {
    const calm = series({ bars: [[100, 100.5]], start: T0, res: HOUR });
    expect(toleranceFor(calm, calm.candles[0]!)).toEqual({ inner: 0.01, outer: 0.025 });
    const wild = series({ bars: [[100, 104]], start: T0, res: HOUR });
    const t = toleranceFor(wild, wild.candles[0]!);
    expect(t.inner).toBeCloseTo(0.02);
    expect(t.outer).toBeCloseTo(0.04);
    const venue = series({ bars: [[100, 104]], start: T0, res: MINUTE, source: "bingx" });
    expect(toleranceFor(venue, venue.candles[0]!)).toEqual({ inner: 0.0005, outer: 0.005 });
  });

  it("gives day candles the widest band, since they hide which hour was wild", () => {
    const daily = series({ bars: [[100, 101]], start: T0, res: 86_400_000 });
    expect(toleranceFor(daily, daily.candles[0]!)).toEqual({ inner: 0.02, outer: 0.06 });
  });
});

describe("latestEpisode", () => {
  // hours 0-9 at 10, hours 10-12 at 11, hours 13-19 at 9
  const s = series({ bars: path([...repeat(10, 10), ...repeat(11, 3), ...repeat(9, 7)]), start: T0, res: HOUR });

  it("finds the latest run of candles and merges it", () => {
    const e = latestEpisode(s, { lo: 11, hi: 11 }, IDENTITY, T0 + 30 * HOUR)!;
    expect(e.start).toBe(T0 + 10 * HOUR);
    expect(e.end).toBe(T0 + 13 * HOUR);
    expect(e.distance).toBe(0);
  });

  it("only looks at candles that start before the bound", () => {
    expect(latestEpisode(s, { lo: 11, hi: 11 }, IDENTITY, T0 + 9 * HOUR)).toBeNull();
    expect(latestEpisode(s, { lo: 10, hi: 10 }, IDENTITY, T0 + 30 * HOUR)!.end).toBe(T0 + 10 * HOUR);
  });

  it("does not merge across a gap in the data", () => {
    const g = series({ bars: path(repeat(11, 4)), start: T0, res: HOUR });
    g.candles.splice(2, 1); // no candle for hour 2
    const e = latestEpisode(g, { lo: 11, hi: 11 }, IDENTITY, T0 + 10 * HOUR)!;
    expect(e.start).toBe(T0 + 3 * HOUR);
  });

  it("can use the outer band", () => {
    expect(latestEpisode(s, { lo: 9.2, hi: 9.2 }, IDENTITY, T0 + 30 * HOUR)).toBeNull(); // 1.9% above 9.027
    expect(latestEpisode(s, { lo: 9.2, hi: 9.2 }, IDENTITY, T0 + 30 * HOUR, "outer")).not.toBeNull();
  });
});

describe("latestAcross with coarse and fine candles", () => {
  it("lets hourly candles, not a wide 4-day candle, answer for the days they cover", () => {
    // 4-day candles 9.97-10.03 cover the last 8 days; hourly candles cover the last 4 days at 10.
    // 10.15 is inside the 4-day 2% band but not the hourly 1% band.
    const fourDay = series({ bars: [[9.97, 10.03], [9.97, 10.03]], start: T0, res: 4 * 86_400_000 });
    const hourly = series({ bars: path(repeat(10, 96)), start: T0 + 4 * 86_400_000, res: HOUR });
    const e = latestAcross([hourly, fourDay], { lo: 10.15, hi: 10.15 }, IDENTITY, T0 + 8 * 86_400_000);
    expect(e?.resolutionMs).toBe(4 * 86_400_000);
    expect(e?.end).toBe(T0 + 4 * 86_400_000);
  });
});

describe("latestAcross", () => {
  it("prefers the finer series inside the coarse candle", () => {
    const hourly = series({ bars: path([10, 10, 11]), start: T0, res: HOUR, source: "bybit", label: "h" });
    const minutes = path([...repeat(10.5, 30), 11, ...repeat(11.2, 29)]);
    const fine = series({ bars: minutes, start: T0 + 2 * HOUR, res: MINUTE, source: "bybit", label: "m" });
    const e = latestAcross([hourly, fine], { lo: 11, hi: 11 }, IDENTITY, T0 + 5 * HOUR)!;
    expect(e.seriesLabel).toBe("m");
    expect(e.start).toBe(T0 + 2 * HOUR + 30 * MINUTE);
    expect(e.end).toBe(T0 + 2 * HOUR + 31 * MINUTE);
  });
});

describe("inWindow", () => {
  const v = series({ bars: path([...repeat(100, 10), 105, ...repeat(100, 10)], 0.0005), start: T0, res: MINUTE, source: "bingx" });

  it("matches inside the window", () => {
    expect(inWindow([v], { lo: 105, hi: 105 }, IDENTITY, T0 + 9 * MINUTE, T0 + 12 * MINUTE).status).toBe("match");
  });

  it("tells near from miss with the venue's tolerance", () => {
    expect(inWindow([v], { lo: 105.3, hi: 105.3 }, IDENTITY, T0 + 9 * MINUTE, T0 + 12 * MINUTE).status).toBe("near");
    expect(inWindow([v], { lo: 108, hi: 108 }, IDENTITY, T0 + 9 * MINUTE, T0 + 12 * MINUTE).status).toBe("miss");
  });

  it("says no data outside coverage", () => {
    expect(inWindow([v], { lo: 105, hi: 105 }, IDENTITY, T0 + 30 * MINUTE, T0 + 32 * MINUTE).status).toBe("no_data");
  });

  it("uses the last close when nothing traded inside the window", () => {
    const sparse = series({ bars: [[104.9, 105.1]], start: T0, res: MINUTE, source: "bingx", coverage: { from: T0, to: T0 + 10 * MINUTE } });
    expect(inWindow([sparse], { lo: 105, hi: 105 }, IDENTITY, T0 + 5 * MINUTE, T0 + 6 * MINUTE).status).toBe("match");
  });

  it("grades every candle with its own band", () => {
    // 2.7% below both candles: outside the calm one's band, inside the wild one's.
    const two = series({ bars: [[100, 100.5], [100, 106]], start: T0, res: HOUR });
    expect(inWindow([two], { lo: 97.3, hi: 97.3 }, IDENTITY, T0, T0 + 2 * HOUR).status).toBe("match");
  });

  it("does not use point samples for a window", () => {
    const pts = { ...series({ bars: [[100, 100], [100, 100]], start: T0, res: 5 * MINUTE }), points: true };
    expect(inWindow([pts], { lo: 100, hi: 100 }, IDENTITY, T0, T0 + MINUTE).status).toBe("no_data");
  });

  it("uses only the finest series that covers the window", () => {
    const coarse = series({ bars: path([200]), start: T0, res: HOUR, source: "bingx" });
    expect(inWindow([coarse, v], { lo: 200, hi: 200 }, IDENTITY, T0 + 9 * MINUTE, T0 + 12 * MINUTE).status).toBe("miss");
  });
});

describe("crossedInside", () => {
  const bars: [number, number][] = [
    [100, 101],
    [100, 101],
    [96.5, 99], // crosses 98 by more than 1%
    [100, 101],
  ];
  const s = series({ bars, start: T0, res: HOUR });

  it("finds a cross strictly inside the window", () => {
    const r = crossedInside([s], 98, "below", IDENTITY, T0, T0 + 4 * HOUR);
    expect(r.crossed).toBe(true);
    expect(r.at!.t).toBe(T0 + 2 * HOUR);
  });

  it("ignores candles cut by the window edge", () => {
    expect(crossedInside([s], 98, "below", IDENTITY, T0, T0 + 2.5 * HOUR).crossed).toBe(false);
  });

  it("is charitable within the tolerance", () => {
    const shallow = series({ bars: [[97.5, 99]], start: T0, res: HOUR });
    expect(crossedInside([shallow], 98, "below", IDENTITY, T0, T0 + HOUR).crossed).toBe(false);
    const venue = series({ bars: [[97.5, 99]], start: T0, res: HOUR, source: "bybit", kind: "mark" });
    expect(crossedInside([venue], 98, "below", IDENTITY, T0, T0 + HOUR).crossed).toBe(true);
  });

  it("reports missing coverage", () => {
    expect(crossedInside([s], 98, "below", IDENTITY, T0 - HOUR, T0 + HOUR).covered).toBe(false);
  });
});
