import { describe, expect, it } from "vitest";

import { EMPTY_CARD, type CheckReport } from "../check/types";
import { SHARE_LIMIT, shareContent, wrapText } from "./share-card";

const NOW = Date.UTC(2026, 11, 5, 18, 20);
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

function report(over: Partial<CheckReport> = {}): CheckReport {
  return {
    verdict: "no_contradictions",
    verdictLabel: "No contradictions found",
    reasons: ["One.", "Two.", "Three."],
    lastSeen: {
      exit: { start: NOW - 10 * DAY - 3 * HOUR, end: NOW - 10 * DAY, source: "coingecko", seriesLabel: "CoinGecko 1-hour candles", resolutionMs: HOUR, distance: 0 },
      entryBefore: null,
      reference: NOW,
    },
    checks: [],
    chart: null,
    disclaimer: "x",
    sources: ["CoinGecko", "Bybit"],
    ...over,
  };
}

const fields = { ...EMPTY_CARD, platform: "Bybit", symbol: "SOLUSDT", side: "short" as const, leverage: "20x", marginMode: "isolated" as const, entryPrice: "71.80", exitPrice: "66.40", exitPriceLabel: "mark" as const, pnlPercent: "+150.42%", positionStatus: "open" as const };

describe("share card content", () => {
  it("shows the numbers as printed, the verdict, two reasons and the limit", () => {
    const c = shareContent(report(), { fields, seenAt: null, seenFrom: null }, NOW, "wickcheck.vercel.app");
    expect(c.headline).toBe("Bybit · SOLUSDT · Short · 20x · Isolated · Open");
    expect(c.numbers).toEqual([
      { label: "Entry", value: "71.80" },
      { label: "Mark", value: "66.40" },
      { label: "PnL", value: "+150.42%" },
    ]);
    expect(c.reasons).toEqual(["One.", "Two."]);
    expect(c.limit).toBe(SHARE_LIMIT);
    expect(c.footer).toBe("Checked Dec 5, 2026, 18:20 UTC · Prices: CoinGecko, Bybit");
    expect(c.lastSeen).toEqual({ title: "Market last at these prices", when: "Nov 25, 15:20–18:20 UTC", gap: "10 days before this check" });
  });

  it("calls a closed trade's price the exit", () => {
    const c = shareContent(report(), { fields: { ...fields, positionStatus: "closed" }, seenAt: null, seenFrom: null }, NOW, "x");
    expect(c.numbers[1]).toEqual({ label: "Exit", value: "66.40" });
  });

  it("says how much older than the post the prices are, a day being a window", () => {
    const exact = shareContent(report(), { fields, seenAt: NOW, seenFrom: null }, NOW, "x");
    expect(exact.lastSeen?.title).toBe("Last at these prices before the post was seen");
    expect(exact.lastSeen?.gap).toBe("at least 10 days before the post was seen");
    const fresh = shareContent(report({ lastSeen: { ...report().lastSeen!, exit: { ...report().lastSeen!.exit!, end: NOW - 2 * HOUR } } }), { fields, seenAt: NOW, seenFrom: null }, NOW, "x");
    expect(fresh.lastSeen?.gap).toBe("within 24 h before the post was seen");
    const r = report({ lastSeen: { ...report().lastSeen!, exit: { ...report().lastSeen!.exit!, end: NOW - 30 * HOUR } } });
    const window = shareContent(r, { fields, seenAt: NOW, seenFrom: NOW - 24 * HOUR }, NOW, "x");
    expect(window.lastSeen?.gap).toBe("6 h to 30 h before the post was seen");
  });

  it("has no time line when the price was not found in the market", () => {
    expect(shareContent(report({ lastSeen: null }), { fields, seenAt: null, seenFrom: null }, NOW, "x").lastSeen).toBeNull();
  });
});

describe("wrapText", () => {
  const measure = (s: string) => s.length * 10;

  it("fills lines up to the width", () => {
    expect(wrapText("hello world foo", 100, 3, measure)).toEqual(["hello", "world foo"]);
  });

  it("ends a cut text with an ellipsis on its last line", () => {
    expect(wrapText("hello world foo bar baz", 100, 2, measure)).toEqual(["hello", "world foo…"]);
    expect(wrapText("hello world", 100, 1, measure)).toEqual(["hello…"]);
  });

  it("cuts a word wider than the line", () => {
    expect(wrapText("abcdefghijklmnop", 100, 2, measure)).toEqual(["abcdefghi…"]);
  });

  it("gives nothing for no room or no text", () => {
    expect(wrapText("hello", 100, 0, measure)).toEqual([]);
    expect(wrapText("   ", 100, 2, measure)).toEqual([]);
  });
});
