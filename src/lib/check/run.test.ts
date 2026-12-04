import { describe, expect, it } from "vitest";

import { DAY, HOUR, MINUTE } from "./market";
import { decideVerdict, runChecks } from "./run";
import { card, path, repeat, series } from "./testing";
import { EMPTY_CARD, EMPTY_MARKET, type CheckReport, type CoinChoice, type MarketData, type Series } from "./types";

const NOW = Date.UTC(2026, 11, 4, 12); // 2026-12-04 12:00 UTC
const COIN: CoinChoice = { id: "test-coin", name: "Test", symbol: "TST", confidence: "only", alternatives: [] };

function cgHourly(mids: number[], end = NOW): Series {
  return series({ bars: path(mids), start: end - mids.length * HOUR, res: HOUR, label: "CoinGecko 1-hour candles" });
}

function market(aggregate: Series[], extra: Partial<MarketData> = {}): MarketData {
  return { ...EMPTY_MARKET, coin: COIN, aggregate, ...extra };
}

const check = (r: CheckReport, id: string) => r.checks.find((c) => c.id === id)!;

// 90 days of hourly candles: 10 until 11 days ago, then 3 hours at 11, then 9 until now.
const EP_START = 2160 - 11 * 24;
const MIDS = [...repeat(10, EP_START), ...repeat(11, 3), ...repeat(9, 2160 - EP_START - 3)];
const EP_END = NOW - (2160 - EP_START - 3) * HOUR;

const LONG = card({
  symbol: "TSTUSDT",
  side: "long",
  leverage: "10x",
  entryPrice: "10.00",
  exitPrice: "11.00",
  exitPriceLabel: "mark",
  pnlPercent: "+100.00%",
  positionStatus: "open",
});

describe("an undated card", () => {
  const data = market([cgHourly(MIDS)]);

  it("finds when the market was last at its prices", () => {
    const r = runChecks(LONG, data, { now: NOW });
    expect(r.verdict).toBe("no_contradictions");
    expect(r.verdictLabel).toBe("No contradictions found");
    expect(r.lastSeen!.exit!.end).toBe(EP_END);
    expect(r.lastSeen!.entryBefore!.end).toBe(EP_END - 3 * HOUR);
    expect(check(r, "freshness").status).toBe("info");
    expect(check(r, "freshness").summary).toContain("11 days ago");
    expect(r.chart!.candles.length).toBeGreaterThan(10);
    // The chart can build other intervals from the whole hourly series, on its own scale.
    expect(r.chart!.views[0]).toMatchObject({ resolutionMs: HOUR, factor: 1 });
    expect(r.chart!.views[0]!.candles.length).toBeGreaterThan(r.chart!.candles.length);
    expect(r.chart!.markers[0]).toMatchObject({ label: "Entry", value: 10 });
    expect(r.sources).toEqual(["CoinGecko"]);
    expect(r.disclaimer).toMatch(/careful fake/);
  });

  it("flags a screenshot that is older than the post, without calling it a mismatch", () => {
    const r = runChecks(LONG, data, { now: NOW, postSeenAt: NOW - HOUR });
    expect(check(r, "freshness").status).toBe("warn");
    expect(check(r, "freshness").summary).toMatch(/11 days before you saw the post/);
    expect(r.verdict).toBe("no_contradictions");
  });

  it("accepts a post made within a day of the prices", () => {
    const r = runChecks(LONG, data, { now: NOW, postSeenAt: EP_END + 2 * HOUR });
    expect(check(r, "freshness").status).toBe("pass");
  });

  it("notices prices that appeared only after the post", () => {
    const r = runChecks(LONG, data, { now: NOW, postSeenAt: EP_END - 10 * DAY });
    expect(check(r, "freshness").status).toBe("warn");
    expect(check(r, "freshness").summary).toMatch(/traded there later/);
  });

  it("measures a post seen on some day from the start of that day when calling the screenshot older", () => {
    const day = (start: number) => ({ now: NOW, postSeenFrom: start, postSeenAt: start + DAY - 60_000 });
    // Seen during a day that starts 2 h after the prices: maybe 2 h, maybe 26 h later. Neither fresh nor old.
    const unsure = check(runChecks(LONG, data, day(EP_END + 2 * HOUR)), "freshness");
    expect(unsure.status).toBe("info");
    expect(unsure.summary).toMatch(/between 2 h and 26 h before you saw the post/);
    // A day that starts 30 h after the prices: older at any moment of it.
    const old = check(runChecks(LONG, data, day(EP_END + 30 * HOUR)), "freshness");
    expect(old.status).toBe("warn");
    expect(old.summary).toMatch(/30 h before you saw the post/);
    // A day that ends within a day of the prices: fresh at any moment of it.
    expect(check(runChecks(LONG, data, day(EP_END - 12 * HOUR)), "freshness").status).toBe("pass");
  });
});

describe("a price the coin never had", () => {
  const fake = { ...LONG, exitPrice: "20.00", pnlPercent: "+1000.00%" };
  const fourDay = {
    ...series({ bars: path([5, 7, 12, 8, 6, 9]), start: NOW - 400 * DAY, res: 4 * DAY, label: "CoinGecko 4-day candles", coverage: { from: NOW - 400 * DAY, to: NOW } }),
    sinceListing: true,
  };

  // The card's own exchange, with its whole daily history: the only witness that can say "never".
  const bybitDaily = (hi: number) => ({
    ...series({ bars: Array.from({ length: 400 }, () => [5, hi] as [number, number]), start: NOW - 400 * DAY, res: DAY, source: "bybit", label: "Bybit TSTUSDT daily last price since listing" }),
    sinceListing: true,
  });
  const onBybit = (hi: number) => ({ venue: { id: "bybit" as const, symbol: "TSTUSDT", series: [bybitDaily(hi)] } });

  it("shows that the card's own exchange never traded the price, without calling it a mismatch", () => {
    // Averages after partial closes, or a dated future checked on the perpetual, can look like this.
    const r = runChecks({ ...fake, platform: "Bybit" }, market([cgHourly(MIDS), fourDay], onBybit(12)), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(check(r, "exit_history").summary).toMatch(/Bybit never traded/);
    expect(r.verdict).toBe("not_enough_data");
  });

  it("is not counted on CoinGecko's word alone: one exchange's wick can go past it", () => {
    const r = runChecks(fake, market([cgHourly(MIDS), fourDay]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(check(r, "exit_history").summary).toMatch(/wick/);
    expect(r.verdict).toBe("not_enough_data");
  });

  it("passes when the exchange did trade there, even past CoinGecko's range", () => {
    const r = runChecks({ ...fake, platform: "Bybit" }, market([cgHourly(MIDS), fourDay], onBybit(20.5)), { now: NOW });
    expect(check(r, "exit_history").status).toBe("pass");
  });

  it("is not enough data when only 90 days were available", () => {
    const r = runChecks(fake, market([cgHourly(MIDS)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(r.verdict).toBe("not_enough_data");
  });

  it("is never 'no contradictions' while the coin is ambiguous", () => {
    const r = runChecks(LONG, market([cgHourly(MIDS)], { coin: { ...COIN, confidence: "ambiguous" } }), { now: NOW });
    expect(check(r, "coin").status).toBe("warn");
    expect(check(r, "exit_history").status).toBe("pass");
    expect(r.verdict).toBe("not_enough_data");
  });

  it("does not call a price impossible when it may be in another number format", () => {
    // "11,000" read as eleven thousand never traded; read as 11.000 it did.
    const comma = { ...LONG, entryPrice: "10,000", exitPrice: "11,000" };
    const r = runChecks(comma, market([cgHourly(MIDS), fourDay]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(check(r, "exit_history").summary).toMatch(/comma for decimals/);
    expect(r.verdict).toBe("not_enough_data");
  });

  it("is a grey zone just outside the candles", () => {
    const near = { ...LONG, exitPrice: "11.20", pnlPercent: "+120.00%" }; // 1.5% above 11.033
    const r = runChecks(near, market([cgHourly(MIDS)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(r.verdict).toBe("not_enough_data");
  });
});

describe("a dated card", () => {
  // BingX-like minute candles: 620 everywhere, the exit price in the minute 17:57Z on Nov 4
  // (20:57 at UTC+3), the entry price at 15:23Z.
  const from = Date.UTC(2026, 10, 3, 12);
  const minutes = 4 * 24 * 60;
  const bars: [number, number][] = Array.from({ length: minutes }, () => [620, 620.5]);
  const at = (iso: string) => (Date.parse(iso) - from) / MINUTE;
  bars[at("2026-11-04T17:57:00Z")] = [632.37, 633.55];
  bars[at("2026-11-04T15:23:00Z")] = [643.49, 644.33];
  bars[at("2026-11-04T14:57:00Z")] = [643.6, 644.4]; // the entry price at 20:57 in UTC+6
  bars[at("2026-11-04T14:56:00Z")] = [643.6, 644.4];
  const venue = series({ bars, start: from, res: MINUTE, source: "bingx", label: "BingX XMR-USDT 1-minute last price" });
  const agg = cgHourly(repeat(600, 2160));
  const data = market([agg], { venue: { id: "bingx", symbol: "XMR-USDT", series: [venue] } });
  const xmr = card({
    platform: "BingX",
    symbol: "XMRUSDT",
    side: "short",
    leverage: "50X",
    entryPrice: "644.33",
    exitPrice: "633.50",
    exitPriceLabel: "last",
    pnlPercent: "+84.04%",
    positionStatus: "open",
    datetimeText: "11-04 20:57",
  });

  it("fits only the time zone where the market was there", () => {
    const r = runChecks(xmr, data, { now: NOW });
    const pt = check(r, "printed_time");
    expect(pt.status).toBe("pass");
    expect(pt.summary).toContain("UTC+3");
    expect(pt.summary).not.toContain("UTC+2");
    expect(r.verdict).toBe("no_contradictions");
    expect(check(r, "liq_path").status).toBe("pass");
  });

  it("does not pass a live card on the entry alone: this app prints the live price", () => {
    // The exit was edited; the entry 644.33 still fits 15:23Z at some time zone.
    const r = runChecks({ ...xmr, exitPrice: "614.50", pnlPercent: "+231.18%" }, data, { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
    expect(check(r, "printed_time").summary).toMatch(/not at the live price/);
  });

  it("is a mismatch when the printed date was moved", () => {
    const r = runChecks({ ...xmr, datetimeText: "2026-11-05 20:57" }, data, { now: NOW });
    expect(check(r, "printed_time").status).toBe("fail");
    expect(r.verdict).toBe("mismatch");
  });

  it("does not accuse a closed trade shared later", () => {
    const closed = { ...xmr, positionStatus: "closed" as const, exitPriceLabel: "close" as const, datetimeText: "2026-11-05 20:57" };
    const r = runChecks(closed, data, { now: NOW });
    expect(check(r, "printed_time").status).not.toBe("fail");
  });

  it("gives the benefit of the doubt when the sources disagree", () => {
    const agreeingAgg = cgHourly(repeat(633.5, 2160));
    const r = runChecks({ ...xmr, datetimeText: "2026-11-05 20:57" }, market([agreeingAgg], { venue: data.venue }), { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
  });

  it("does not accuse a price typed in another number format", () => {
    // "633,500" is 633500 on a card with decimal dots; read as 633.500 it fits 17:57Z (20:57 at UTC+3).
    const r = runChecks({ ...xmr, exitPrice: "633,500", datetimeText: "2026-11-04 20:57", timezoneText: "UTC+3" }, data, { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
    expect(check(r, "printed_time").summary).toMatch(/other decimal separator/);
    expect(r.verdict).not.toBe("mismatch");
  });

  it("does not rule out a price the card calls the mark on traded prices alone", () => {
    // Only BingX's last-price candles answered: a mark price is not ruled out by them.
    const r = runChecks({ ...xmr, exitPriceLabel: "mark", datetimeText: "2026-11-05 20:57" }, data, { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
    // A last price is.
    expect(check(runChecks({ ...xmr, datetimeText: "2026-11-05 20:57" }, data, { now: NOW }), "printed_time").status).toBe("fail");
  });
});

describe("a BingX card from before the exchange's history starts", () => {
  // BingX's daily history restarts on 2025-09-01 (a relisted contract); the card is from July 2024.
  const relisted = Date.UTC(2025, 8, 1);
  const bingxDaily = {
    ...series({ bars: Array.from({ length: Math.ceil((NOW - relisted) / DAY) }, () => [600, 601] as [number, number]), start: relisted, res: DAY, source: "bingx", label: "BingX XMR-USDT daily last price since listing" }),
    sinceListing: true,
  };
  // CoinGecko: 600 around the printed time, and the exit price two days before it.
  const from = Date.UTC(2024, 6, 3);
  const bars: [number, number][] = Array.from({ length: 9 * 24 }, () => [600, 601]);
  bars[(Date.UTC(2024, 6, 8, 10) - from) / HOUR] = [633, 634];
  const cgJuly = series({ bars, start: from, res: HOUR, label: "CoinGecko 1-hour candles from 2024-07-03" });
  const data = market([cgHourly(repeat(600, 2160)), cgJuly], { venue: { id: "bingx", symbol: "XMR-USDT", series: [bingxDaily] } });
  const closed = card({
    platform: "BingX",
    symbol: "XMRUSDT",
    side: "short",
    leverage: "50X",
    entryPrice: "644.33",
    exitPrice: "633.50",
    exitPriceLabel: "close",
    pnlPercent: "+84.04%",
    positionStatus: "closed",
    datetimeText: "2024-07-10 15:30",
    timezoneText: "UTC+8",
  });

  it("lets CoinGecko decide: a closed trade shared two days after it closed", () => {
    const r = runChecks(closed, data, { now: NOW });
    expect(check(r, "printed_time").status).toBe("pass");
    expect(r.verdict).not.toBe("mismatch");
  });

  it("still rules out a live price that CoinGecko does not show at that time either", () => {
    const live = { ...closed, exitPriceLabel: "last" as const, positionStatus: "open" as const };
    expect(check(runChecks(live, data, { now: NOW }), "printed_time").status).toBe("fail");
  });
});

describe("a BingX card from three years ago, checked on its anniversary", () => {
  // Shared 2023-12-24 22:00 UTC (08:00 on Dec 25 at UTC+10), checked 2026-12-25 00:30 UTC: the zones
  // from UTC+8 east read 2026, 2025 and 2024, the others 2025, 2024 and 2023.
  const now = Date.UTC(2026, 11, 25, 0, 30);
  const listed = Date.UTC(2023, 11, 1);
  const days = Math.ceil((now - listed) / DAY);
  const sharedDay = (Date.UTC(2023, 11, 24) - listed) / DAY;
  const daily = {
    ...series({
      bars: Array.from({ length: days }, (_, i) => (i === sharedDay ? [0.79, 1.01] : [30, 40]) as [number, number]),
      start: listed,
      res: DAY,
      source: "bingx",
      label: "BingX ANV-USDT daily last price since listing",
    }),
    sinceListing: true,
  };
  const cgSince = {
    ...series({ bars: Array.from({ length: Math.ceil(days / 4) }, () => [30, 40] as [number, number]), start: listed, res: 4 * DAY, label: "CoinGecko 4-day candles since listing" }),
    sinceListing: true,
  };
  const anv = card({ platform: "BingX", symbol: "ANVUSDT", side: "long", leverage: "10X", entryPrice: "0.8000", exitPrice: "1.0020", exitPriceLabel: "last", pnlPercent: "+252.50%", positionStatus: "open", datetimeText: "12-25 08:00" });

  it("asks the exchange's history about the year some zones did not read", () => {
    const data = market([cgHourly(repeat(35, 2160), now), cgSince], { venue: { id: "bingx", symbol: "ANV-USDT", series: [daily] } });
    const pt = check(runChecks(anv, data, { now }), "printed_time");
    expect(pt.status).toBe("inconclusive");
    expect(pt.summary).toMatch(/prices fit 2023/);
  });
});

describe("doubts that keep a missing price from being called impossible", () => {
  // 9.80 is 8.6% above anything the coin ever traded at (9.027): beyond even the widest band.
  const nine = card({ symbol: "TSTUSDT", side: "long", leverage: "10x", entryPrice: "9.00", exitPrice: "9.80", pnlPercent: "+88.89%", positionStatus: "open" });
  const listed = (daysAgo: number) => ({
    // Multi-day candles end at the last full candle, days before now.
    ...series({ bars: [[8, 9.03]], start: NOW - daysAgo * DAY, res: daysAgo * DAY, label: "CoinGecko candles since listing", coverage: { from: NOW - daysAgo * DAY, to: NOW - 2 * DAY } }),
    sinceListing: true,
  });

  it("allows for the minutes after the latest candle", () => {
    const lagging = cgHourly(repeat(9, 2160), NOW - 50 * MINUTE);
    const r = runChecks(nine, market([lagging, listed(800)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(check(r, "exit_history").summary).toMatch(/could have reached it since/);
  });

  it("without a gap it is still only CoinGecko's word, so it is not counted", () => {
    const r = runChecks(nine, market([cgHourly(repeat(9, 2160)), listed(800)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(check(r, "exit_history").summary).toMatch(/wick/);
  });

  it("allows for trading before a young coin was listed", () => {
    const far = { ...nine, exitPrice: "12.00", pnlPercent: "+333.33%" };
    const young = runChecks(far, market([cgHourly(repeat(9, 2160)), listed(100)]), { now: NOW });
    expect(check(young, "exit_history").status).toBe("inconclusive");
    expect(check(young, "exit_history").summary).toMatch(/before a listing/);
  });

  it("does not let 5-minute samples shrink the allowance after the last candle", () => {
    // Hourly candles end 50 minutes ago; samples since then are flat at 9, one spike between them.
    const lagging = cgHourly(repeat(9, 2160), NOW - 50 * MINUTE);
    const samples = {
      ...series({ bars: Array.from({ length: 10 }, () => [9, 9] as [number, number]), start: NOW - 50 * MINUTE, res: 5 * MINUTE, label: "CoinGecko 5-minute prices" }),
      points: true,
    };
    const r = runChecks(nine, market([lagging, listed(800), samples]), { now: NOW });
    expect(check(r, "exit_history").summary).toMatch(/could have reached it since/);
  });
});

describe("an old BingX card without a year", () => {
  // Shared in 2023: the three latest readings (2026, 2025, 2024) all miss.
  const link = card({ platform: "BingX", symbol: "LINKUSDT", side: "long", leverage: "10X", entryPrice: "20.00", exitPrice: "21.00", exitPriceLabel: "last", pnlPercent: "+50.00%", positionStatus: "open", datetimeText: "11-04 20:57" });
  const covering = (y: number, m: number, d: number, price: number) =>
    series({ bars: Array.from({ length: 60 }, () => [price, price * 1.002] as [number, number]), start: Date.UTC(y, m - 1, d) - 14 * HOUR, res: HOUR, label: `CoinGecko 1-hour candles from ${y}-${m}-${d}` });
  const recent = [
    cgHourly(repeat(9, 2160)),
    covering(2025, 11, 4, 14),
    covering(2024, 11, 4, 12),
    covering(2026, 4, 11, 15),
    covering(2025, 4, 11, 13),
    covering(2024, 4, 11, 11),
  ];
  // BingX's own daily candles since 2021-01-01 at 5-10, except on 2023-11-04 (day 1037).
  const listed = Date.UTC(2021, 0, 1);
  const bingxDaily = (priceIn2023: number) => ({
    ...series({
      bars: Array.from({ length: Math.ceil((NOW - listed) / DAY) }, (_, i) => (i === 1037 ? [priceIn2023, priceIn2023 * 1.05] : [5, 10]) as [number, number]),
      start: listed,
      res: DAY,
      source: "bingx",
      label: "BingX LINK-USDT daily last price since listing",
    }),
    sinceListing: true,
  });
  const onBingx = (priceIn2023: number) => ({ venue: { id: "bingx" as const, symbol: "LINK-USDT", series: [bingxDaily(priceIn2023)] } });

  it("can still be a mismatch when the exchange's own history rules out every year", () => {
    const r = runChecks(link, market(recent, onBingx(5)), { now: NOW });
    expect(check(r, "printed_time").status).toBe("fail");
    expect(check(r, "printed_time").summary).toMatch(/BingX's own candles/);
  });

  it("is not counted when the exchange traded those prices on that day in an older year", () => {
    const r = runChecks(link, market(recent, onBingx(20.5)), { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
    expect(check(r, "printed_time").summary).toMatch(/prices fit 2023/);
  });

  it("is not counted when only CoinGecko decided some readings", () => {
    const r = runChecks(link, market(recent, { venue: { id: "bingx" as const, symbol: "LINK-USDT", series: [] } }), { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
  });

  it("is not counted without the coin's history", () => {
    const r = runChecks(link, market(recent), { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
  });
});

describe("a card from an earlier year", () => {
  // The XMR card again, but shared on 2025-11-04 and checked in December 2026.
  const from = Date.UTC(2025, 10, 3, 12);
  const bars: [number, number][] = Array.from({ length: 48 }, () => [600, 601]);
  bars[(Date.UTC(2025, 10, 4, 17) - from) / HOUR] = [632, 634];
  const old = series({ bars, start: from, res: HOUR, label: "CoinGecko 1-hour candles from 2025-11-03T12h" });
  const xmr = card({
    platform: "BingX",
    symbol: "XMRUSDT",
    side: "short",
    leverage: "50X",
    entryPrice: "644.33",
    exitPrice: "633.50",
    exitPriceLabel: "last",
    pnlPercent: "+84.04%",
    positionStatus: "open",
    datetimeText: "11-04 20:57",
  });

  it("is matched in the year it is from", () => {
    const r = runChecks(xmr, market([cgHourly(repeat(600, 2160)), old]), { now: NOW });
    const pt = check(r, "printed_time");
    expect(pt.status).toBe("pass");
    expect(pt.summary).toContain("read as 2025");
    expect(r.verdict).not.toBe("mismatch");
  });

  it("is not a contradiction when an app may print the opening time", () => {
    const r = runChecks({ ...xmr, platform: "SomeApp", datetimeText: "2026-11-05 20:57" }, market([cgHourly(repeat(600, 2160))]), { now: NOW });
    expect(check(r, "printed_time").status).toBe("inconclusive");
  });
});

describe("liquidation", () => {
  it("is a mismatch when an open isolated position's liquidation price is on the profit side of its entry", () => {
    // A long (entry 10.00, liquidation 9.10, mark 11.00) relabelled as a short.
    const r = runChecks(card({ ...LONG, side: "short", marginMode: "isolated", liquidationPrice: "9.10", pnlPercent: "-100.00%" }), EMPTY_MARKET, { now: NOW });
    expect(check(r, "liq_open").status).toBe("fail");
    expect(r.verdict).toBe("mismatch");
  });

  it("only warns when the mark is past a liquidation price on the losing side: liquidation can run in stages", () => {
    const r = runChecks(card({ ...LONG, marginMode: "isolated", exitPrice: "5.00", pnlPercent: "-500.00%", liquidationPrice: "6.00" }), EMPTY_MARKET, { now: NOW });
    expect(check(r, "liq_open").status).toBe("warn");
    expect(check(r, "liq_open").summary).toMatch(/in stages/);
  });

  it("does not count a gap within the rounding of the two prints", () => {
    // One tick apart on a coarse grid: 0.0149 can stand for 0.01495, and 0.0150 for 0.01495 cut off.
    const tick = card({ ...LONG, side: "short", entryPrice: "0.0150", exitPrice: "0.0150", liquidationPrice: "0.0149", marginMode: "isolated", pnlPercent: "0.00%" });
    const r = check(runChecks(tick, EMPTY_MARKET, { now: NOW }), "liq_open");
    expect(r.status).toBe("warn");
    expect(r.summary).toMatch(/rounding/);
  });

  it("only warns when the card shows the last price: liquidation follows the mark", () => {
    const r = runChecks(card({ ...LONG, marginMode: "isolated", exitPriceLabel: "last", exitPrice: "5.00", pnlPercent: "-500.00%", liquidationPrice: "6.00" }), EMPTY_MARKET, { now: NOW });
    expect(check(r, "liq_open").status).toBe("warn");
  });

  it("only warns when a field reads fine in the other number format", () => {
    const r = runChecks(card({ ...LONG, marginMode: "isolated", exitPrice: "11.00", liquidationPrice: "9,500" }), EMPTY_MARKET, { now: NOW });
    expect(check(r, "liq_open").status).toBe("warn");
  });

  it("only warns on cross margin, where the price belongs to the whole account (hedge mode)", () => {
    const hedge = card({ platform: "Binance", symbol: "BTCUSDT Perp", side: "long", leverage: "20x", marginMode: "cross", entryPrice: "60,000.0", exitPrice: "59,000.0", exitPriceLabel: "mark", pnlPercent: "-33.33%", liquidationPrice: "63,735.2", positionStatus: "open" });
    expect(check(runChecks(hedge, EMPTY_MARKET, { now: NOW }), "liq_open").status).toBe("warn");
    expect(check(runChecks({ ...hedge, marginMode: null }, EMPTY_MARKET, { now: NOW }), "liq_open").status).toBe("warn");
  });

  // entry at 100, a dip to about 94, then 103: a 50x long (liquidation about 98) dies on the way.
  const mids = [...repeat(100, 50), ...repeat(101, 3), 94, ...repeat(101, 3), ...repeat(103, 3)];
  const agg = cgHourly(mids);
  const entryTime = NOW - (mids.length - 50) * HOUR;
  const exitTime = NOW - HOUR;
  const fifty = card({ symbol: "TSTUSDT", side: "long", leverage: "50x", entryPrice: "100.00", exitPrice: "103.00", pnlPercent: "+150.00%", positionStatus: "open" });

  it("warns, and never accuses, when an isolated position's own liquidation price was crossed", () => {
    const r = runChecks({ ...fifty, marginMode: "isolated", liquidationPrice: "98.00" }, market([agg]), { now: NOW, entryTime, exitTime });
    expect(check(r, "liq_path").status).toBe("warn");
    expect(check(r, "liq_path").summary).toMatch(/unless margin was added during the trade/);
    expect(r.verdict).toBe("no_contradictions");
  });

  it("only warns on the approximate formula, which ignores margin added later", () => {
    const r = runChecks({ ...fifty, marginMode: "isolated" }, market([agg]), { now: NOW, entryTime, exitTime });
    expect(check(r, "liq_path").status).toBe("warn");
    expect(r.verdict).toBe("no_contradictions");
  });

  it("only warns when the margin mode is unknown", () => {
    const r = runChecks({ ...fifty, liquidationPrice: "98.00" }, market([agg]), { now: NOW, entryTime, exitTime });
    expect(check(r, "liq_path").status).toBe("warn");
    expect(r.verdict).toBe("no_contradictions");
  });

  it("only warns when the cross is within the grey zone", () => {
    const shallow = cgHourly([...repeat(100, 50), ...repeat(101, 3), 97, ...repeat(101, 3), ...repeat(103, 3)]);
    const r = runChecks({ ...fifty, marginMode: "isolated", liquidationPrice: "98.00" }, market([shallow]), { now: NOW, entryTime, exitTime });
    expect(check(r, "liq_path").status).toBe("warn");
  });

  it("notes when the market later went past a live card's liquidation price", () => {
    const jto = card({ symbol: "JTOUSDT", side: "long", leverage: "25X", entryPrice: "0.41", exitPrice: "0.4221", exitPriceLabel: "mark", pnlPercent: "+73.78%", liquidationPrice: "0.2048", positionStatus: "open" });
    const path36 = [...repeat(0.41, 1200), ...repeat(0.4221, 4), ...repeat(0.3, 36 * 24 - 30), ...repeat(0.19, 26)];
    const r = runChecks(jto, market([cgHourly(path36)]), { now: NOW });
    const f = check(r, "freshness");
    expect(f.summary).toMatch(/liquidation price 0\.2048/);
    expect(r.verdict).toBe("no_contradictions");
  });
});

describe("verdict", () => {
  it("is not enough data for an empty card", () => {
    const r = runChecks(EMPTY_CARD, EMPTY_MARKET, { now: NOW });
    expect(r.verdict).toBe("not_enough_data");
  });

  it("puts any core failure first", () => {
    expect(
      decideVerdict([
        { id: "exit_history", status: "pass", title: "", summary: "", evidence: [] },
        { id: "math", status: "fail", title: "", summary: "bad math", evidence: [] },
      ]),
    ).toEqual({ verdict: "mismatch", reasons: ["bad math"] });
  });

  it("ignores warnings and context", () => {
    const v = decideVerdict([
      { id: "exit_history", status: "pass", title: "", summary: "ok", evidence: [] },
      { id: "size_margin", status: "warn", title: "", summary: "", evidence: [] },
      { id: "freshness", status: "warn", title: "", summary: "", evidence: [] },
    ]);
    expect(v.verdict).toBe("no_contradictions");
  });
});
