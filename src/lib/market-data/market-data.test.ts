import { describe, expect, it } from "vitest";

import { HOUR, MINUTE } from "../check/market";
import { parseSymbol } from "../check/parse";
import { card } from "../check/testing";
import { CoinGeckoClient, pointsToSeries, toSeries, type CoinRow } from "./coingecko";
import { chooseCoin, gatherMarketData } from "./gather";
import { MemoryCache, type FetchLike } from "./http";
import { VenueClient, venueContract, venueFromPlatform } from "./venues";

const NOW = Date.UTC(2026, 11, 4, 12);

function fakeFetch(route: (url: URL) => unknown, log: string[] = []): FetchLike {
  return async (input) => {
    const url = new URL(input);
    log.push(url.pathname + url.search);
    const body = route(url);
    if (body instanceof Response) return body;
    return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
  };
}

const row = (id: string, price: number, mcap: number, ath = price * 2, atl = price / 2): CoinRow => ({
  id,
  symbol: "x",
  name: id,
  current_price: price,
  market_cap: mcap,
  ath,
  atl,
});

describe("toSeries", () => {
  it("turns close-time rows into open-time candles and measures the spacing", () => {
    const rows: [number, number, number, number, number][] = [
      [NOW - 2 * HOUR, 1, 2, 0.5, 1.5],
      [NOW - HOUR, 1.5, 2.5, 1, 2],
      [NOW, 2, 3, 1.5, 2.5],
    ];
    const s = toSeries(rows, "CoinGecko 1-hour candles", NOW - 10 * MINUTE);
    expect(s.resolutionMs).toBe(HOUR);
    expect(s.candles[0]).toEqual({ t: NOW - 3 * HOUR, o: 1, h: 2, l: 0.5, c: 1.5 });
    expect(s.coverage).toEqual({ from: NOW - 3 * HOUR, to: NOW - 10 * MINUTE });
  });
});

describe("pointsToSeries", () => {
  it("keeps 5-minute prices as samples", () => {
    const s = pointsToSeries([[NOW - 10 * MINUTE, 1], [NOW - 5 * MINUTE, 2], [NOW, 3]], "CoinGecko 5-minute prices", NOW);
    expect(s.points).toBe(true);
    expect(s.resolutionMs).toBe(5 * MINUTE);
    expect(s.candles[1]).toMatchObject({ t: NOW - 5 * MINUTE, h: 2, l: 2 });
    expect(s.coverage).toEqual({ from: NOW - 10 * MINUTE, to: NOW });
  });
});

describe("chooseCoin", () => {
  it("lets the price settle a shared ticker", () => {
    const c = chooseCoin([row("bitway", 2.2, 2.19e9), row("banana-tape-wall", 0.00003, 29e3)], [2.3604, 2.2383])!;
    expect(c.id).toBe("bitway");
    expect(c.confidence).toBe("price");
    expect(c.alternatives.find((a) => a.id === "banana-tape-wall")!.plausible).toBe(false);
  });

  it("takes a far larger coin when bridged copies share the price", () => {
    const c = chooseCoin([row("binance-peg-avalanche", 6.2, 12e6), row("avalanche-2", 6.2, 2.78e9)], [7.002])!;
    expect(c.id).toBe("avalanche-2");
    expect(c.confidence).toBe("market_cap");
  });

  it("does not let a coin with no market cap lose to a dead one", () => {
    const dead = row("dead", 0.001, 1e5, 4.1, 0.0009);
    expect(chooseCoin([dead, { ...row("fresh", 0.0011, 0, 0.002, 0.0005), total_volume: 5e6 }], [0.0011])!.confidence).toBe("ambiguous");
    expect(chooseCoin([dead, { ...row("fresh", 0.0011, 0, 0.002, 0.0005), total_volume: null }], [0.0011])!.confidence).toBe("ambiguous");
    expect(chooseCoin([dead, { ...row("junk", 0.0011, 0, 0.002, 0.0005), total_volume: 0 }], [0.0011])!.confidence).toBe("market_cap");
  });

  it("asks when only the smaller coin trades near the card's prices today", () => {
    // Both ranges hold 0.50, but the large coin is at 3.00 now and the small one at 0.48.
    const big = row("big-coin", 3.0, 5e9, 4.0, 0.3);
    const small = row("small-coin", 0.48, 2e7, 0.9, 0.2);
    expect(chooseCoin([big, small], [0.5, 0.52])!.confidence).toBe("ambiguous");
  });

  it("does not claim the price settled it when the other coin has no data at all", () => {
    const known = row("known", 2.2, 2e9);
    const blank: CoinRow = { id: "blank", symbol: "x", name: "blank", current_price: null, market_cap: null, ath: null, atl: null };
    // Not "price": the blank coin was never ruled out by its price. It is outweighed by size.
    expect(chooseCoin([known, blank], [2.3])!.confidence).toBe("market_cap");
    // A small coin with no data at all does not outweigh anything.
    expect(chooseCoin([row("small", 2.2, 0), blank], [2.3])!.confidence).toBe("ambiguous");
  });

  it("asks rather than pick a large coin whose range never held the card's prices", () => {
    // ABC Protocol (2B, never above 2.00) and ABC Game (80M, trading at 2.60): the card is at 2.40-2.60.
    const protocol = row("abc-protocol", 1.2, 2e9, 2.0, 0.4);
    const game = row("abc-game", 2.6, 8e7, 3.1, 0.5);
    expect(chooseCoin([protocol, game], [2.4, 2.6])!.confidence).toBe("ambiguous");
    expect(chooseCoin([protocol, game], [1.1, 1.2])!.confidence).toBe("market_cap");
  });

  it("never picks a coin with no data over one that trades, nor calls a blank one a price match", () => {
    const blank: CoinRow = { id: "blank", symbol: "x", name: "blank", current_price: null, market_cap: null, ath: null, atl: null };
    // Listed first, with a market cap as missing as the other's, the blank token still comes second.
    const c = chooseCoin([blank, row("real", 2.2, 0)], [2.3])!;
    expect(c.id).toBe("real");
    expect(c.alternatives[0]!.id).toBe("real");
    // The only coin the prices do not rule out has no data at all: nothing is settled.
    expect(chooseCoin([row("far", 100, 1e9), blank], [2.3])!.confidence).toBe("ambiguous");
    expect(chooseCoin([blank], [2.3])!.confidence).toBe("ambiguous");
  });

  it("admits ambiguity instead of guessing", () => {
    expect(chooseCoin([row("a", 0.001, 5e6), row("b", 0.0012, 3e6)], [0.0011])!.confidence).toBe("ambiguous");
    expect(chooseCoin([row("only", 100, 1e9)], [0.5])!.confidence).toBe("ambiguous");
    expect(chooseCoin([row("only", 100, 1e9)], [120])!.confidence).toBe("only");
    expect(chooseCoin([], [1])).toBeNull();
  });
});

describe("venue contracts", () => {
  it.each([
    ["Bybit", "BTCUSDT", "bybit", "BTCUSDT", "linear"],
    ["BingX", "XMRUSDT", "bingx", "XMR-USDT", "linear"],
    ["BingX", "1000PEPEUSDT", "bingx", "1000PEPE-USDT", "linear"],
    ["Bybit", "SHIB1000USDT", "bybit", "SHIB1000USDT", "linear"],
    ["Bybit", "1000000MOGUSDT", "bybit", "1000000MOGUSDT", "linear"],
    ["Bybit", "BTCUSD", "bybit", "BTCUSD", "inverse"],
    ["Phoenix", "SOL-PERP", "phoenix", "SOL", "linear"],
    ["Phoenix", "kBONK", "phoenix", "kBONK", "linear"],
  ] as const)("%s %s", (platform, symbol, venue, expected, category) => {
    expect(venueFromPlatform(platform)).toBe(venue);
    expect(venueContract(venue, parseSymbol(symbol)!)).toEqual({ symbol: expected, category });
  });

  it("does not guess a contract the card does not name", () => {
    // Bybit's BTCPERP is the USDC perp: without a quote the USDT contract is not assumed.
    expect(venueContract("bybit", parseSymbol("BTCPERP")!)).toBeNull();
    expect(venueContract("bingx", parseSymbol("ETH-PERP")!)).toBeNull();
  });

  it("knows only the venues it has candles for", () => {
    expect(venueFromPlatform("Binance")).toBeNull();
    expect(venueFromPlatform(null)).toBeNull();
  });
});

describe("VenueClient", () => {
  const from = NOW - 3 * MINUTE;

  it("reads Bybit's newest-first rows", async () => {
    const client = new VenueClient({
      clock: () => NOW,
      fetch: fakeFetch(() => ({
        retCode: 0,
        retMsg: "OK",
        result: { list: [2, 1, 0].map((i) => [String(from + i * MINUTE), "1", "1.2", "0.9", "1.1", "0", "0"]) },
      })),
    });
    const { last, mark } = await client.candles({ venue: "bybit", symbol: "XRPUSDT", interval: "1m", from, to: NOW });
    expect(last!.candles.map((c) => c.t)).toEqual([from, from + MINUTE, from + 2 * MINUTE]);
    expect(last!.coverage).toEqual({ from, to: NOW });
    expect(mark!.kind).toBe("mark");
    expect(last!.label).not.toBe(mark!.label);
  });

  it("treats an error code in a 200 answer as no data", async () => {
    const client = new VenueClient({ clock: () => NOW, fetch: fakeFetch(() => ({ code: 109425, msg: "symbol not exist" })) });
    const r = await client.candles({ venue: "bingx", symbol: "NOPE-USDT", interval: "1m", from, to: NOW });
    expect(r).toMatchObject({ last: null, mark: null });
  });

  it("drops Phoenix's zero-trade padding from the traded series but keeps the mark", async () => {
    const rows = [0, 1, 2].map((i) => ({
      time: from + i * MINUTE,
      low: 1,
      high: 1,
      open: 1,
      close: 1,
      markLow: 0.99,
      markHigh: 1.01,
      markOpen: 1,
      markClose: 1,
      tradeCount: i === 1 ? 0 : 5,
    }));
    const client = new VenueClient({ clock: () => NOW, fetch: fakeFetch(() => rows) });
    const { last, mark } = await client.candles({ venue: "phoenix", symbol: "SOL", interval: "1m", from, to: NOW });
    expect(last!.candles).toHaveLength(2);
    expect(last!.coverage!.from).toBe(from);
    expect(mark!.candles).toHaveLength(3);
    expect(last!.quote).toBe("USDC");
  });

  it("does not keep a failed answer, and shares one request between identical loads", async () => {
    let calls = 0;
    let failing = true;
    const client = new VenueClient({
      clock: () => NOW,
      cache: new MemoryCache(() => NOW),
      fetch: fakeFetch(() => {
        calls++;
        return failing ? { code: 100410, msg: "rate limited" } : { code: 0, data: [{ open: "1", close: "1", high: "1", low: "1", time: from }] };
      }),
    });
    const req = { venue: "bingx" as const, symbol: "XMR-USDT", interval: "1m" as const, from, to: NOW };
    expect((await client.candles(req)).last).toBeNull();
    failing = false;
    const before = calls;
    const [a, b] = await Promise.all([client.candles(req), client.candles(req)]);
    expect(a.last).not.toBeNull();
    expect(b).toBe(a);
    expect(calls - before).toBe(2); // one request for last and one for mark, shared by both loads
  });

  it("does not keep an answer whose traded-price half failed", async () => {
    let calls = 0;
    const client = new VenueClient({
      clock: () => NOW,
      cache: new MemoryCache(() => NOW),
      fetch: fakeFetch((url) => {
        calls++;
        return url.pathname.includes("mark") ? { code: 0, data: [{ open: "1", close: "1", high: "1", low: "1", openTime: from }] } : { code: 100410, msg: "rate limited" };
      }),
    });
    const req = { venue: "bingx" as const, symbol: "XMR-USDT", interval: "1m" as const, from, to: NOW };
    const first = await client.candles(req);
    expect(first.last).toBeNull();
    expect(first.mark).not.toBeNull();
    await client.candles(req);
    expect(calls).toBe(4); // asked again, not served from the cache
  });

  it("does not keep an answer whose mark-price half failed", async () => {
    let calls = 0;
    const client = new VenueClient({
      clock: () => NOW,
      cache: new MemoryCache(() => NOW),
      fetch: fakeFetch((url) => {
        calls++;
        return url.pathname.includes("mark") ? { code: 100410, msg: "rate limited" } : { code: 0, data: [{ open: "1", close: "1", high: "1", low: "1", openTime: from }] };
      }),
    });
    const req = { venue: "bingx" as const, symbol: "XMR-USDT", interval: "1m" as const, from, to: NOW };
    const first = await client.candles(req);
    expect(first.last).not.toBeNull();
    expect(first.mark).toBeNull();
    await client.candles(req);
    expect(calls).toBe(4);
  });

  it("does not call a history whole when a later page failed", async () => {
    let page = 0;
    const client = new VenueClient({
      clock: () => NOW,
      fetch: fakeFetch(() => {
        page++;
        if (page > 2) return { retCode: 10006, retMsg: "too many visits" };
        const start = NOW - page * 1000 * 86_400_000;
        return { retCode: 0, retMsg: "OK", result: { list: Array.from({ length: 1000 }, (_, i) => [String(start + (999 - i) * 86_400_000), "1", "1", "1", "1", "0", "0"]) } };
      }),
    });
    const pair = await client.sinceListing("bybit", { symbol: "BTCUSDT", category: "linear" }, NOW);
    expect(pair.complete).toBe(false);
    expect(pair.last?.sinceListing).toBe(false);
  });

  it("asks Bybit for coin-margined contracts in the inverse category", async () => {
    const log: string[] = [];
    const client = new VenueClient({ clock: () => NOW, fetch: fakeFetch(() => ({ retCode: 0, retMsg: "OK", result: { list: [] } }), log) });
    await client.candles({ venue: "bybit", symbol: "BTCUSD", category: "inverse", interval: "1m", from, to: NOW });
    expect(log.every((l) => l.includes("category=inverse"))).toBe(true);
  });

  it("starts coverage where the venue's history starts", async () => {
    const late = from + 2 * MINUTE;
    const client = new VenueClient({
      clock: () => NOW,
      fetch: fakeFetch(() => ({ code: 0, data: [{ open: "1", close: "1", high: "1", low: "1", time: late }] })),
    });
    const { last } = await client.candles({ venue: "bingx", symbol: "NEW-USDT", interval: "1m", from: from - HOUR, to: NOW });
    expect(last!.coverage!.from).toBe(late);
  });
});

describe("gatherMarketData", () => {
  // 90 days of hourly CoinGecko rows at 10, and tether at 1.
  const hourlyRows = (price: number) =>
    Array.from({ length: 2160 }, (_, i) => {
      const close = NOW - (2159 - i) * HOUR;
      return [close, price, price * 1.003, price * 0.997, price];
    });

  function setup(cardPrice: number) {
    const log: string[] = [];
    const fetchFn = fakeFetch((url) => {
      const p = url.pathname;
      if (p.endsWith("/coins/markets")) return [row("test-coin", 10, 1e9, 20, 1)];
      if (p.endsWith("/coins/tether/ohlc")) return hourlyRows(1);
      if (p.endsWith("/coins/test-coin/ohlc") && url.searchParams.get("days") === "90") return hourlyRows(10);
      if (p.endsWith("/coins/test-coin/ohlc") && url.searchParams.get("days") === "max") return [[NOW - 400 * 86_400_000, 5, 12, 4, 6], [NOW, 6, 13, 5, 10]];
      if (p.endsWith("/ohlc/range")) return hourlyRows(10).slice(0, 48);
      if (p.endsWith("/market_chart")) return { prices: [[NOW - 10 * MINUTE, 12.4], [NOW - 5 * MINUTE, 12.5]] };
      return new Response("not found", { status: 404 });
    }, log);
    const cg = new CoinGeckoClient({ apiKey: "test", fetch: fetchFn, cache: new MemoryCache(() => NOW), clock: () => NOW });
    const fields = card({ symbol: "TSTUSDT", side: "long", leverage: "10x", entryPrice: "10.00", exitPrice: String(cardPrice), pnlPercent: "+1%", positionStatus: "open" });
    return { log, cg, fields };
  }

  it("asks for 90 days and tether, nothing more, when the prices are recent", async () => {
    const { log, cg, fields } = setup(10.01);
    const data = await gatherMarketData(fields, {}, { coingecko: cg, venues: null, now: NOW });
    expect(data.coin!.id).toBe("test-coin");
    expect(data.aggregate).toHaveLength(1);
    expect(data.usdtUsd).not.toBeNull();
    expect(log.some((l) => l.includes("days=max"))).toBe(false);
  });

  it("fetches the whole history and the latest minutes when a price is not in the last 90 days", async () => {
    const { log, cg, fields } = setup(12.5);
    const data = await gatherMarketData(fields, {}, { coingecko: cg, venues: null, now: NOW });
    expect(log.some((l) => l.includes("days=max"))).toBe(true);
    expect(log.some((l) => l.includes("/market_chart"))).toBe(true);
    expect(data.aggregate).toHaveLength(3);
    expect(data.aggregate.find((s) => s.sinceListing)).toBeDefined();
    expect(data.aggregate.find((s) => s.points)).toBeDefined();
  });

  it("fetches every year a printed date without a year could be from", async () => {
    const { log, cg, fields } = setup(10.01);
    await gatherMarketData({ ...fields, datetimeText: "11-04 20:57", timezoneText: "UTC+3" }, {}, { coingecko: cg, venues: null, now: NOW });
    // 2026 is inside the last 90 days; 2025 and 2024, and both years of the April reading, need ranges.
    expect(log.filter((l) => l.includes("/ohlc/range")).length).toBe(5);
  });

  it("keeps the other coins with the ticker on offer after the user picks one", async () => {
    const { cg, fields } = setup(10.01);
    const data = await gatherMarketData(fields, { coinId: "test-coin" }, { coingecko: cg, venues: null, now: NOW });
    expect(data.coin).toMatchObject({ id: "test-coin", confidence: "user" });
    expect(data.coin!.alternatives.map((a) => a.id)).toEqual(["test-coin"]);
  });

  it("fetches hourly candles around an old printed date", async () => {
    const { log, cg, fields } = setup(10.01);
    await gatherMarketData({ ...fields, datetimeText: "2026-06-01 10:00", timezoneText: "UTC" }, {}, { coingecko: cg, venues: null, now: NOW });
    expect(log.some((l) => l.includes("/ohlc/range"))).toBe(true);
  });

  it("keeps the readings a post time adds when a date without a year has too many", async () => {
    const { log, cg, fields } = setup(10.01);
    const postSeenAt = Date.UTC(2023, 11, 1);
    const data = await gatherMarketData({ ...fields, datetimeText: "11-04 20:57", timezoneText: "UTC+3" }, { postSeenAt }, { coingecko: cg, venues: null, now: NOW });
    const starts = log.filter((l) => l.includes("/ohlc/range")).map((l) => Number(new URLSearchParams(l.split("?")[1]).get("from")) * 1000);
    // 12 readings (two day orders, three years before now and three before the post): 8 fetched.
    expect(starts.length).toBeLessThanOrEqual(8);
    expect(starts.some((t) => t > Date.UTC(2025, 0, 1))).toBe(true);
    expect(starts.some((t) => t < Date.UTC(2023, 0, 1))).toBe(true);
    expect(data.notes.some((n) => /Only 8 of 12 readings/.test(n))).toBe(true);
  });

  it("fetches minute candles around an old printed date where the exchange keeps them", async () => {
    const log: string[] = [];
    const fetchFn = fakeFetch((url) => {
      if (url.host === "api.bybit.com") return { retCode: 0, retMsg: "OK", result: { list: [] } };
      if (url.host === "open-api.bingx.com") return { code: 0, data: [] };
      return new Response("not found", { status: 404 });
    }, log);
    const venues = new VenueClient({ fetch: fetchFn, clock: () => NOW });
    const old = card({ platform: "Bybit", symbol: "SOLUSDT", side: "long", leverage: "10x", entryPrice: "150.00", exitPrice: "151.00", pnlPercent: "+6.67%", positionStatus: "open", datetimeText: "2025-06-01 10:00", timezoneText: "UTC" });
    const starts = (key: string, param: string) => log.filter((l) => l.includes(key)).map((l) => Number(new URLSearchParams(l.split("?")[1]).get(param)));
    // Bybit keeps minute candles for years.
    await gatherMarketData(old, {}, { coingecko: null, venues, now: NOW });
    expect(starts("interval=1&", "start").some((t) => t < Date.UTC(2025, 5, 2))).toBe(true);
    // BingX keeps about a year of them: older dates are judged on its daily history.
    log.length = 0;
    await gatherMarketData({ ...old, platform: "BingX" }, {}, { coingecko: null, venues, now: NOW });
    expect(starts("interval=1m", "startTime")).toEqual([]);
    expect(log.some((l) => l.includes("interval=1d"))).toBe(true);
  });

  it("leaves out a source that does not answer in time, with a note", async () => {
    const { cg, fields } = setup(10.01);
    const hanging = new VenueClient({ clock: () => NOW, fetch: () => new Promise<Response>(() => {}) });
    const started = performance.now();
    const data = await gatherMarketData({ ...fields, platform: "Bybit" }, {}, { coingecko: cg, venues: hanging, now: NOW, budgetMs: 300 });
    expect(performance.now() - started).toBeLessThan(2000);
    expect(data.notes.some((n) => /did not answer in time|time for one check ran out/.test(n))).toBe(true);
    expect(data.aggregate.length).toBeGreaterThan(0);
  });

  it("checks a coin Phoenix names by id at the contract's real scale (kBONK = 1000 BONK)", async () => {
    const fetchFn = fakeFetch((url) => {
      if (url.host === "perp-api.phoenix.trade" && url.pathname.includes("/view/exchange/market/")) return { metadata: { coinGeckoId: "bonk" } };
      if (url.host === "perp-api.phoenix.trade") return [];
      if (url.pathname.endsWith("/coins/markets")) return [{ ...row("bonk", 0.000002, 2e9, 0.00006, 0.0000001), symbol: "bonk" }];
      if (url.pathname.endsWith("/ohlc")) return hourlyRows(0.000002);
      return new Response("not found", { status: 404 });
    });
    const cg = new CoinGeckoClient({ apiKey: "test", fetch: fetchFn, clock: () => NOW });
    const venues = new VenueClient({ fetch: fetchFn, clock: () => NOW });
    const fields = card({ platform: "Phoenix", symbol: "kBONK", side: "short", leverage: "3x", entryPrice: "0.002500", exitPrice: "0.002060", pnlPercent: "+52.80%", positionStatus: "open" });
    const data = await gatherMarketData(fields, {}, { coingecko: cg, venues, now: NOW });
    expect(data.coin).toMatchObject({ id: "bonk", confidence: "venue" });
    expect(data.multiplier).toBe(1000);
  });

  it("says why it fetched nothing", async () => {
    const euro = await gatherMarketData(card({ symbol: "BTC/EUR", exitPrice: "1" }), {}, { coingecko: null, venues: null, now: NOW });
    expect(euro.notes[0]).toMatch(/not quoted in dollars/);
    const keyless = await gatherMarketData(card({ symbol: "BTCUSDT", exitPrice: "1" }), {}, { coingecko: null, venues: null, now: NOW });
    expect(keyless.notes[0]).toMatch(/No market data source/);
    expect(keyless.aggregate).toHaveLength(0);
  });
});
