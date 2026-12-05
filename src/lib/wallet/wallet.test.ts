import { describe, expect, it } from "vitest";

import { EMPTY_CARD, type CardFields } from "../check/types";
import { chosenMatch, matchCard, matchTimes } from "./match";
import { readPhoenixWallet, toPosition, toTotals, WalletError, type WalletPosition } from "./phoenix";
import { summarize } from "./summary";

const NOW = Date.UTC(2026, 11, 5, 12);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;
const WALLET = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";

/** A position as Phoenix sends it (prices and amounts as strings, times in ISO). */
function raw(over: Record<string, unknown> = {}) {
  return {
    positionId: "2-477434918-18-3",
    marketSymbol: "BTC",
    side: "short",
    status: "closed",
    subaccountIndex: 0,
    openedAt: "2026-12-04T16:06:38Z",
    closedAt: "2026-12-04T16:11:58Z",
    avgEntryPrice: "51150.05405405405",
    avgExitPrice: "51276.99999999999",
    peakSize: "0.0074",
    realizedPnl: "-0.9394",
    fundingPayment: "0",
    fees: "0.265287",
    netPnl: "-1.204687",
    closeReason: "closed",
    ...over,
  };
}

function pos(over: Partial<WalletPosition> = {}): WalletPosition {
  return { ...toPosition(raw())!, ...over };
}

describe("Phoenix positions", () => {
  it("are read in plain numbers and times", () => {
    expect(toPosition(raw())).toEqual({
      id: "2-477434918-18-3",
      market: "BTC",
      side: "short",
      status: "closed",
      subaccount: 0,
      openedAt: Date.UTC(2026, 11, 4, 16, 6, 38),
      closedAt: Date.UTC(2026, 11, 4, 16, 11, 58),
      entryPrice: 51150.05405405405,
      exitPrice: 51276.99999999999,
      peakSize: 0.0074,
      realizedPnl: -0.9394,
      funding: 0,
      fees: 0.265287,
      netPnl: -1.204687,
      closeReason: "closed",
    });
  });

  it("count fees and funding when Phoenix sends no net result, and drop what is unusable", () => {
    expect(toPosition(raw({ netPnl: null, fundingPayment: "0.5" }))?.netPnl).toBeCloseTo(-0.9394 + 0.5 - 0.265287, 9);
    expect(toPosition(raw({ status: "open", closedAt: null, avgExitPrice: null }))).toMatchObject({ status: "open", closedAt: null, exitPrice: null });
    expect(toPosition(raw({ side: "flat" }))).toBeNull();
    expect(toPosition(raw({ avgEntryPrice: "0" }))).toBeNull();
    expect(toPosition(raw({ openedAt: "yesterday" }))).toBeNull();
  });
});

describe("Phoenix totals", () => {
  const yearAgo = NOW - 365 * DAY;
  const points = [
    { startTime: (NOW - 56 * DAY) / 1000, endTime: (NOW - 55 * DAY) / 1000, cumulativePnl: 10, cumulativeFundingPayment: 0, cumulativeTakerFee: 1, cumulativeMakerFee: 0 },
    { startTime: (NOW - DAY) / 1000, endTime: NOW / 1000, cumulativePnl: 924.44763, cumulativeFundingPayment: -0.752881, cumulativeTakerFee: 3963.867597, cumulativeMakerFee: 521.275382 },
  ];

  it("are the last running totals, fees taken off", () => {
    const t = toTotals(points, yearAgo)!;
    expect(t.realizedPnl).toBeCloseTo(924.44763, 6);
    expect(t.fees).toBeCloseTo(4485.142979, 6);
    expect(t.net).toBeCloseTo(924.44763 - 0.752881 - 4485.142979, 6);
    expect(t.since).toBe(NOW - 56 * DAY);
  });

  it("are left out for an account older than the year the series covers, or none", () => {
    expect(toTotals([{ ...points[1]!, startTime: yearAgo / 1000 }], yearAgo)).toBeNull();
    expect(toTotals([], yearAgo)).toBeNull();
    expect(toTotals({ error: "x" }, yearAgo)).toBeNull();
  });
});

describe("readPhoenixWallet", () => {
  /** Phoenix with one page per cursor; records the URLs asked. */
  function phoenix(pages: Record<string, { data: unknown[]; hasMore: boolean; nextCursor?: string }>, status = 200) {
    const urls: string[] = [];
    const fetchFn = async (url: string) => {
      urls.push(url);
      if (status !== 200) return new Response(JSON.stringify({ error: "Invalid user pubkey" }), { status });
      if (url.includes("/pnl?")) return Response.json([]);
      const cursor = new URL(url).searchParams.get("cursor") ?? "";
      return Response.json(pages[cursor] ?? { data: [], hasMore: false });
    };
    return { urls, fetchFn };
  }

  it("follows the pages, newest first, and says when it stopped before the end", async () => {
    const { urls, fetchFn } = phoenix({
      "": { data: [raw({ positionId: "a" })], hasMore: true, nextCursor: "c1" },
      c1: { data: [raw({ positionId: "b" })], hasMore: true, nextCursor: "c2" },
      c2: { data: [raw({ positionId: "c" })], hasMore: true, nextCursor: "c3" },
    });
    const h = await readPhoenixWallet(WALLET, { fetchFn, now: NOW, maxPages: 2 });
    expect(h.positions.map((p) => p.id)).toEqual(["a", "b"]);
    expect(h.truncated).toBe(true);
    expect(h.totals).toBeNull();
    const positionsUrl = urls.find((u) => u.includes("/positions?"))!;
    expect(positionsUrl).toContain(`/v1/users/${WALLET}/positions?`);
    expect(positionsUrl).toContain("traderPdaIndex=0");
  });

  it("reads a whole short history to its end", async () => {
    const { fetchFn } = phoenix({ "": { data: [raw()], hasMore: false } });
    const h = await readPhoenixWallet(WALLET, { fetchFn, now: NOW });
    expect(h.truncated).toBe(false);
    expect(h.positions).toHaveLength(1);
  });

  it("refuses what is not a Solana address before asking Phoenix", async () => {
    const { urls, fetchFn } = phoenix({});
    await expect(readPhoenixWallet("0x1234", { fetchFn, now: NOW })).rejects.toMatchObject({ kind: "invalid" });
    expect(urls).toHaveLength(0);
  });

  it("ends within its budget when Phoenix does not answer, without waiting for the totals", async () => {
    // Never answers, but gives up when the request is aborted.
    const hang = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError"))));
    const started = performance.now();
    await expect(readPhoenixWallet(WALLET, { fetchFn: hang, now: NOW, budgetMs: 800 })).rejects.toMatchObject({ kind: "unavailable" });
    expect(performance.now() - started).toBeLessThan(1_500);
    // Positions answer at once; the totals never do.
    const slowTotals = (url: string, init?: RequestInit) =>
      url.includes("/pnl?") ? hang(url, init) : Promise.resolve(Response.json({ data: [raw()], hasMore: false }));
    const t0 = performance.now();
    const h = await readPhoenixWallet(WALLET, { fetchFn: slowTotals, now: NOW, budgetMs: 800 });
    expect(h.positions).toHaveLength(1);
    expect(h.totals).toBeNull();
    expect(performance.now() - t0).toBeLessThan(1_500);
  });

  it("keeps a second try within the budget after a refused first one", async () => {
    let calls = 0;
    const flaky = (url: string, init?: RequestInit) => {
      if (url.includes("/pnl?")) return Promise.resolve(Response.json([]));
      calls++;
      // First a server error, then a Phoenix that hangs until the request is given up.
      if (calls === 1) return Promise.resolve(new Response("busy", { status: 503 }));
      return new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError"))));
    };
    const t0 = performance.now();
    await expect(readPhoenixWallet(WALLET, { fetchFn: flaky, now: NOW, budgetMs: 1_500 })).rejects.toMatchObject({ kind: "unavailable" });
    expect(calls).toBe(2);
    expect(performance.now() - t0).toBeLessThan(2_000);
  });

  it("asks for no totals when they are not wanted", async () => {
    const { urls, fetchFn } = phoenix({ "": { data: [raw()], hasMore: false } });
    await readPhoenixWallet(WALLET, { fetchFn, now: NOW, totals: false });
    expect(urls.some((u) => u.includes("/pnl?"))).toBe(false);
  });

  it("tells an address Phoenix rejects from Phoenix not answering", async () => {
    await expect(readPhoenixWallet(WALLET, { fetchFn: phoenix({}, 400).fetchFn, now: NOW })).rejects.toMatchObject({ kind: "invalid" });
    const down = phoenix({}, 503);
    await expect(readPhoenixWallet(WALLET, { fetchFn: down.fetchFn, now: NOW })).rejects.toBeInstanceOf(WalletError);
    await expect(readPhoenixWallet(WALLET, { fetchFn: down.fetchFn, now: NOW })).rejects.toMatchObject({ kind: "unavailable" });
  });
});

describe("summarize", () => {
  it("counts results after fees and funding", () => {
    const s = summarize([
      pos({ id: "w", netPnl: 30, realizedPnl: 31, fees: 1 }),
      pos({ id: "l", netPnl: -50, realizedPnl: -49, fees: 1, closeReason: "liquidated" }),
      pos({ id: "e", netPnl: -0.5, realizedPnl: 0.2, fees: 0.7 }),
      pos({ id: "o", status: "open", closedAt: null, netPnl: 100 }),
    ]);
    expect(s).toMatchObject({ closed: 3, open: 1, wins: 1, losses: 2, liquidated: 1 });
    expect(s.winShare).toBeCloseTo(1 / 3, 9);
    expect(s.net).toBeCloseTo(-20.5, 9);
    expect(s.fees).toBeCloseTo(2.7, 9);
    expect(s.worst?.id).toBe("l");
    expect(s.best?.id).toBe("w");
  });

  it("has no worst trade without a loss, and no share without a closed trade", () => {
    expect(summarize([pos({ netPnl: 5 })]).worst).toBeNull();
    expect(summarize([]).winShare).toBeNull();
  });
});

describe("matchCard", () => {
  const card = (over: Partial<CardFields>): CardFields => ({ ...EMPTY_CARD, platform: "Phoenix", symbol: "BTC", side: "short", ...over });

  it("finds the position by its market, side and rounded prices, and gives its times", () => {
    const positions = [pos({ id: "other", entryPrice: 50000 }), pos()];
    const r = matchCard(card({ entryPrice: "51,150.05", exitPrice: "51,277.00", positionStatus: "closed" }), positions, NOW);
    expect(r.market).toBe("BTC");
    expect(r.inMarket).toBe(2);
    expect(r.matches).toHaveLength(1);
    expect(r.matches[0]).toMatchObject({ strength: "exact", side: "agrees", entry: "agrees", exit: "agrees", date: "not_on_card" });
    const chosen = chosenMatch(r);
    expect(chosen?.position.id).toBe("2-477434918-18-3");
    expect(matchTimes(chosen, r.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: Date.UTC(2026, 11, 4, 16, 11, 58) });
  });

  it("keeps an entry match whose exit is not the average (one of several closing fills), but takes only its opening", () => {
    const r = matchCard(card({ entryPrice: "51150.05", exitPrice: "51300.00" }), [pos()], NOW);
    expect(r.matches[0]).toMatchObject({ strength: "entry", exit: "differs" });
    const chosen = chosenMatch(r);
    expect(chosen?.position.id).toBe("2-477434918-18-3");
    expect(matchTimes(chosen, r.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: null });
  });

  it("never takes a closing time for a live card, even when the position has closed since", () => {
    // The card's mark price happens to equal the average exit: still not an exit.
    const r = matchCard(card({ entryPrice: "51150.05", exitPrice: "51277.00", exitPriceLabel: "mark", positionStatus: "open" }), [pos()], NOW);
    expect(r.live).toBe(true);
    expect(r.matches[0]).toMatchObject({ strength: "entry", exit: "open" });
    expect(matchTimes(chosenMatch(r), r.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: null });
  });

  it("counts every position that fits, not only those listed", () => {
    const many = Array.from({ length: 7 }, (_, i) => pos({ id: `p${i}`, openedAt: NOW - i * HOUR }));
    const r = matchCard(card({ entryPrice: "51150.05", exitPrice: "51277.00" }), many, NOW);
    expect(r.fits).toBe(7);
    expect(r.matches).toHaveLength(5);
    expect(chosenMatch(r)).toBeNull();
  });

  it("matches a card with no entry (Phoenix's trade-history card) on its exit, and takes both times", () => {
    const r = matchCard(card({ exitPrice: "51,277.00", datetimeText: "2026-12-04" }), [pos()], NOW);
    expect(r.matches[0]).toMatchObject({ strength: "exit", entry: "not_on_card", date: "agrees" });
    expect(matchTimes(chosenMatch(r), r.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: Date.UTC(2026, 11, 4, 16, 11, 58) });
  });

  it("does not take a position that was never reduced for a card that shows a close", () => {
    const open = pos({ status: "open", closedAt: null, exitPrice: null });
    expect(matchCard(card({ entryPrice: "51150.05", exitPrice: "50000.00", positionStatus: "closed" }), [open], NOW).fits).toBe(0);
    // A partly reduced one can be: the card may show that reduction. Only its opening is taken.
    const partly = pos({ status: "open", closedAt: null, exitPrice: 50000 });
    const r = matchCard(card({ entryPrice: "51150.05", exitPrice: "50000.00", positionStatus: "closed" }), [partly], NOW);
    expect(r.matches[0]).toMatchObject({ strength: "exact" });
    expect(matchTimes(chosenMatch(r), r.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: null });
  });

  it("does not take times from a match whose date disagrees, or from several exact matches", () => {
    const wrongDay = matchCard(card({ entryPrice: "51150.05", exitPrice: "51277.00", datetimeText: "2026-11-20" }), [pos()], NOW);
    expect(wrongDay.matches[0]?.date).toBe("differs");
    expect(chosenMatch(wrongDay)).toBeNull();
    const twice = matchCard(card({ entryPrice: "51150.05", exitPrice: "51277.00" }), [pos({ id: "x" }), pos({ id: "y" })], NOW);
    expect(twice.matches).toHaveLength(2);
    expect(chosenMatch(twice)).toBeNull();
  });

  it("needs the side to agree, and treats a live card's mark price as no exit", () => {
    expect(matchCard(card({ side: "long", entryPrice: "51150.05" }), [pos()], NOW).matches).toHaveLength(0);
    const live = matchCard(card({ entryPrice: "51150.05", exitPrice: "52000", exitPriceLabel: "mark", positionStatus: "open" }), [pos({ status: "open", closedAt: null, exitPrice: null })], NOW);
    expect(live.matches[0]).toMatchObject({ strength: "entry", exit: "open" });
    // An open position gives its opening time only.
    expect(matchTimes(chosenMatch(live), live.live)).toEqual({ entry: Date.UTC(2026, 11, 4, 16, 6, 38), exit: null });
  });

  it("says why a card cannot be looked for", () => {
    expect(matchCard(card({ platform: "Bybit", symbol: "BTCUSDT", entryPrice: "1" }), [pos()], NOW).unusable).toMatch(/from Bybit/);
    expect(matchCard(card({ symbol: null, entryPrice: "1" }), [pos()], NOW).unusable).toMatch(/no pair/);
    expect(matchCard(card({}), [pos()], NOW).unusable).toMatch(/entry or an exit/);
  });

  it("maps a 1000x card symbol to Phoenix's k market", () => {
    const r = matchCard(card({ symbol: "kBONK", side: "long", entryPrice: "0.012340" }), [pos({ market: "kBONK", side: "long", entryPrice: 0.01234 })], NOW);
    expect(r.market).toBe("kBONK");
    expect(r.matches).toHaveLength(1);
  });
});
