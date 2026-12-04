import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "./fixtures";
import { alternateReading, inferDecimalSeparator, parseCard, parseLeverage, parsePrinted, parseSymbol } from "./parse";

describe("parsePrinted", () => {
  it.each([
    ["+346.80%", 346.8, 2],
    ["59,631.5", 59631.5, 1],
    ["0.002925", 0.002925, 6],
    ["-12.5 USDT", -12.5, 1],
    ["−28.4610", -28.461, 4],
    ["25X", 25, 0],
    ["x75", 75, 0],
    ["$1,234", 1234, 0],
    ["+5.4265 USDT", 5.4265, 4],
  ])("%s", (text, value, decimals) => {
    const p = parsePrinted(text)!;
    expect(p.value).toBeCloseTo(value, 10);
    expect(p.decimals).toBe(decimals);
    expect(p.halfStep).toBeCloseTo(0.5 * 10 ** -decimals, 12);
  });

  it("reads comma decimals when told to", () => {
    expect(parsePrinted("0,2292", ",")!.value).toBeCloseTo(0.2292, 10);
    expect(parsePrinted("1.234,56", ",")!.value).toBeCloseTo(1234.56, 10);
  });

  it("expands compact amounts and keeps their precision", () => {
    const p = parsePrinted("+1.2K")!;
    expect(p.value).toBe(1200);
    expect(p.halfStep).toBe(50);
    expect(parsePrinted("12.5K USDT")!.value).toBe(12500);
    expect(parsePrinted("5M PEPE")!.value).toBe(5e6);
    expect(parsePrinted("0.5 BTC")!.value).toBe(0.5);
    expect(parsePrinted("25X")!.value).toBe(25);
  });

  it("expands subscript zeros", () => {
    expect(parsePrinted("0.0₄5123")!.value).toBeCloseTo(0.00005123, 12);
  });

  it("returns null without digits", () => {
    expect(parsePrinted("--")).toBeNull();
    expect(parsePrinted(null)).toBeNull();
  });
});

describe("inferDecimalSeparator", () => {
  it.each([
    [["59,631.5"], "."],
    [["+346,80%"], ","],
    [["0,2292"], ","],
    [["1.234.567"], ","],
    [["1,234,567"], "."],
    [["10.961", "7,081"], "."],
    [[null, "0.41"], "."],
  ] as const)("%j -> %s", (texts, sep) => {
    expect(inferDecimalSeparator([...texts])).toBe(sep);
  });
});

describe("parseLeverage", () => {
  it.each([
    ["25x", 25],
    ["x75", 75],
    ["25.0X", 25],
    ["2,5x", 2.5],
    ["1,000x", 1000],
    ["Cross 10x", 10],
  ] as const)("%s", (text, value) => {
    expect(parseLeverage(text)).toBe(value);
  });

  it("rejects nonsense", () => {
    expect(parseLeverage("x")).toBeNull();
    expect(parseLeverage("5000x")).toBeNull();
  });
});

describe("alternateReading", () => {
  it("offers the other reading of one separator before three digits", () => {
    expect(alternateReading(parsePrinted("7,081", ".")!, ".")!.value).toBeCloseTo(7.081, 10);
    expect(alternateReading(parsePrinted("7.081", ",")!, ",")!.value).toBeCloseTo(7.081, 10);
    expect(alternateReading(parsePrinted("10.961", ".")!, ".")!.value).toBe(10961);
  });

  it("has none when the number is unambiguous", () => {
    expect(alternateReading(parsePrinted("0.250", ".")!, ".")).toBeNull();
    expect(alternateReading(parsePrinted("2,522.25", ".")!, ".")).toBeNull();
    expect(alternateReading(parsePrinted("0.2292", ".")!, ".")).toBeNull();
  });
});

describe("parseSymbol", () => {
  it.each([
    ["BTCUSDT", "BTC", "USDT", 1],
    ["BTC/USDT", "BTC", "USDT", 1],
    ["BTC-USDT", "BTC", "USDT", 1],
    ["BTCUSDT Perp", "BTC", "USDT", 1],
    ["XRPUSDT.P", "XRP", "USDT", 1],
    ["SOL-PERP", "SOL", null, 1],
    ["1000PEPEUSDT", "PEPE", "USDT", 1000],
    ["SHIB1000USDT", "SHIB", "USDT", 1000],
    ["1MBABYDOGEUSDT", "BABYDOGE", "USDT", 1e6],
    ["1INCHUSDT", "1INCH", "USDT", 1],
    ["BTCUSD", "BTC", "USD", 1],
    ["JUP", "JUP", null, 1],
    ["PUMPFUNUSDT", "PUMPFUN", "USDT", 1],
  ] as const)("%s", (raw, base, quote, multiplier) => {
    const s = parseSymbol(raw)!;
    expect(s.base).toBe(base);
    expect(s.quote).toBe(quote);
    expect(s.multiplier).toBe(multiplier);
  });
});

describe("parseCard", () => {
  it("reads every sample card", () => {
    for (const { fields } of SAMPLE_CARDS) {
      const p = parseCard(fields);
      expect(p.entry && p.exit && p.pct && p.leverage && p.side).toBeTruthy();
      expect(p.isOpen).toBe(true);
    }
  });

  it("treats a close price as a closed trade", () => {
    const p = parseCard({ ...SAMPLE_CARDS[0]!.fields, positionStatus: null, exitPriceLabel: "close" });
    expect(p.isOpen).toBe(false);
    expect(p.isClosed).toBe(true);
  });
});
