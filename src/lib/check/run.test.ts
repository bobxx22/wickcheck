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
    expect(check(r, "freshness").summary).toMatch(/only after/);
  });
});

describe("a price the coin never had", () => {
  const fake = { ...LONG, exitPrice: "20.00", pnlPercent: "+1000.00%" };
  const fourDay = {
    ...series({ bars: path([5, 7, 12, 8, 6, 9]), start: NOW - 400 * DAY, res: 4 * DAY, label: "CoinGecko 4-day candles", coverage: { from: NOW - 400 * DAY, to: NOW } }),
    sinceListing: true,
  };

  it("is a mismatch when the whole history was checked", () => {
    const r = runChecks(fake, market([cgHourly(MIDS), fourDay]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("fail");
    expect(r.verdict).toBe("mismatch");
    expect(r.verdictLabel).toBe("Doesn't match the market");
  });

  it("is not enough data when only 90 days were available", () => {
    const r = runChecks(fake, market([cgHourly(MIDS)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("inconclusive");
    expect(r.verdict).toBe("not_enough_data");
  });

  it("is not counted while the coin is ambiguous", () => {
    const r = runChecks(fake, market([cgHourly(MIDS), fourDay], { coin: { ...COIN, confidence: "ambiguous" } }), { now: NOW });
    expect(check(r, "coin").status).toBe("warn");
    expect(check(r, "exit_history").status).toBe("inconclusive");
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

  it("still fails when the data reaches now", () => {
    const r = runChecks(nine, market([cgHourly(repeat(9, 2160)), listed(800)]), { now: NOW });
    expect(check(r, "exit_history").status).toBe("fail");
  });

  it("allows for trading before a young coin was listed", () => {
    const far = { ...nine, exitPrice: "12.00", pnlPercent: "+333.33%" };
    const young = runChecks(far, market([cgHourly(repeat(9, 2160)), listed(100)]), { now: NOW });
    expect(check(young, "exit_history").status).toBe("inconclusive");
    expect(check(young, "exit_history").summary).toMatch(/before a listing/);
    const old = runChecks(far, market([cgHourly(repeat(9, 2160)), listed(800)]), { now: NOW });
    expect(check(old, "exit_history").status).toBe("fail");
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
  it("is a mismatch when an open position is already past its liquidation price", () => {
    const r = runChecks(card({ ...LONG, exitPrice: "5.00", pnlPercent: "-500.00%", liquidationPrice: "6.00" }), EMPTY_MARKET, { now: NOW });
    expect(check(r, "liq_open").status).toBe("fail");
    expect(r.verdict).toBe("mismatch");
  });

  // entry at 100, a dip to about 94, then 103: a 50x long (liquidation about 98) dies on the way.
  const mids = [...repeat(100, 50), ...repeat(101, 3), 94, ...repeat(101, 3), ...repeat(103, 3)];
  const agg = cgHourly(mids);
  const entryTime = NOW - (mids.length - 50) * HOUR;
  const exitTime = NOW - HOUR;
  const fifty = card({ symbol: "TSTUSDT", side: "long", leverage: "50x", entryPrice: "100.00", exitPrice: "103.00", pnlPercent: "+150.00%", positionStatus: "open" });

  it("fails an isolated position whose own liquidation price was crossed", () => {
    const r = runChecks({ ...fifty, marginMode: "isolated", liquidationPrice: "98.00" }, market([agg]), { now: NOW, entryTime, exitTime });
    expect(check(r, "liq_path").status).toBe("fail");
    expect(r.verdict).toBe("mismatch");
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
