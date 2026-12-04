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

  it("reads a number by its own separator when it shows one, whatever the card uses", () => {
    expect(parsePrinted("0,4221", ".")!.value).toBeCloseTo(0.4221, 10);
    expect(parsePrinted("15,08", ".")!.value).toBeCloseTo(15.08, 10);
    expect(parsePrinted("+73,78%", ".")!.value).toBeCloseTo(73.78, 10);
    expect(parsePrinted("0.4221", ",")!.value).toBeCloseTo(0.4221, 10);
    expect(parsePrinted(".4221")!.value).toBeCloseTo(0.4221, 10);
    expect(parsePrinted("+.85%")!.value).toBeCloseTo(0.85, 10);
    // Only one separator before exactly three digits follows the card.
    expect(parsePrinted("7,081", ".")!.value).toBe(7081);
    expect(parsePrinted("7,081", ",")!.value).toBeCloseTo(7.081, 10);
  });

  it("reads every minus sign, and knows when no sign was printed", () => {
    for (const text of ["－50.00%", "﹣50.00%", "‑50.00%", "−50.00%", "▼50.00%", "-50.00%"]) {
      const p = parsePrinted(text)!;
      expect(p.value, text).toBe(-50);
      expect(p.signed, text).toBe(true);
    }
    expect(parsePrinted("50.00%")!.signed).toBe(false);
    expect(parsePrinted("+50.00%")!.signed).toBe(true);
  });

  it("does not take brackets for a minus: cards print +5.4265(+217.06%)", () => {
    expect(parsePrinted("(+217.06%)")).toMatchObject({ value: 217.06, signed: true });
    expect(parsePrinted("(50.00%)")).toMatchObject({ value: 50, signed: false });
  });

  it("does not take a label's period for a decimal point", () => {
    expect(parsePrinted("Liq. 3.726")!.value).toBeCloseTo(3.726, 10);
    expect(parsePrinted("Avg. 0.2292")!.value).toBeCloseTo(0.2292, 10);
    expect(inferDecimalSeparator(["Liq. 3.726", "+28.21%"])).toBe(".");
  });

  it("reads scale words and exponents", () => {
    expect(parsePrinted("+1.23万")!.value).toBeCloseTo(12300, 6);
    expect(parsePrinted("+12.3 K")!.value).toBeCloseTo(12300, 6);
    expect(parsePrinted("+12,3 тыс.")!.value).toBeCloseTo(12300, 6);
    expect(parsePrinted("1.23e-5")!.value).toBeCloseTo(0.0000123, 12);
  });

  it("flags amounts in a unit other than dollars", () => {
    expect(parsePrinted("0.0123 BTC")!.foreignUnit).toBe(true);
    expect(parsePrinted("+28.4610 USDT")!.foreignUnit).toBe(false);
    expect(parsePrinted("$1,234")!.foreignUnit).toBe(false);
    expect(parsePrinted("25X")!.foreignUnit).toBe(false);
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

describe("a currency before the number", () => {
  it.each(["₹42,500.00", "€455.12", "¥3,600.00", "R$2,750.00", "₩725,000", "NT$900", "≈€455"])("%s is a foreign unit", (raw) => {
    expect(parsePrinted(raw)!.foreignUnit).toBe(true);
  });

  it.each(["$500", "US$500", "+$1,234.56", "-500.00 USDT", "≈$12.5", "₮100", "(USD 50)"])("%s is in dollars", (raw) => {
    expect(parsePrinted(raw)!.foreignUnit).toBe(false);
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
    ["1:25", 25],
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
    ["DOTUSD", "DOT", "USD", 1],
    ["BNBUSD Perpetual", "BNB", "USD", 1],
    ["BNBUSD_PERP", "BNB", "USD", 1],
    ["XBTUSD", "BTC", "USD", 1],
    ["APTUSD", "APT", "USD", 1],
    ["BTC-PERPETUAL", "BTC", "USD", 1],
    ["BTCUSD_250627", "BTC", "USD", 1],
    ["BTCUSD-27JUN25", "BTC", "USD", 1],
    ["BTCUSDZ25", "BTC", "USD", 1],
    ["BTCUSD Quarterly 0627", "BTC", "USD", 1],
    ["BTCFDUSD", "BTC", "USDC", 1],
    ["BNB/BUSD", "BNB", "USDC", 1],
    ["kPEPE", "PEPE", null, 1000],
    ["KAVAUSDT", "KAVA", "USDT", 1],
  ] as const)("%s", (raw, base, quote, multiplier) => {
    const s = parseSymbol(raw)!;
    expect(s.base).toBe(base);
    expect(s.quote).toBe(quote);
    expect(s.multiplier).toBe(multiplier);
  });

  it.each([
    ["BNBUSD 永续", "BNB", "USD"],
    ["BTCUSDT 永续", "BTC", "USDT"],
    ["BTC / USDT", "BTC", "USDT"],
    ["1000PEPE USDT", "PEPE", "USDT"],
    ["XBTUSDM", "BTC", "USD"],
    ["XBTUSDTM", "BTC", "USDT"],
    ["BTC-27JUN25", "BTC", "USD"],
    ["BTCUSD_DMCBL", "BTC", "USD"],
  ] as const)("reads %s", (raw, base, quote) => {
    expect(parseSymbol(raw)).toMatchObject({ base, quote });
  });

  it.each([
    ["$SOL USDT", "SOL", "USDT"],
    ["#BTC/USDT", "BTC", "USDT"],
    ["永续 BTCUSDT", "BTC", "USDT"],
    ["• ETHUSDT", "ETH", "USDT"],
    ["​BTCUSDT", "BTC", "USDT"],
    ["BTCUSDT​ 永续", "BTC", "USDT"],
  ] as const)("reads the contract out of %j", (raw, base, quote) => {
    expect(parseSymbol(raw)).toMatchObject({ base, quote });
  });

  it.each([
    ["BTC Quarterly", true],
    ["BTC_CQ", true],
    ["XBTZ25", true],
    ["ETHUSD", true],
    ["BTCUSDT", false],
    ["SOL-PERP", false],
    ["SHIB1000", false],
    ["1000PEPEUSDT", false],
  ] as const)("knows whether %s may be coin-margined", (raw, inverse) => {
    expect(parseSymbol(raw)?.maybeInverse).toBe(inverse);
  });

  it("keeps the other split of a run-together BUSD name", () => {
    expect(parseSymbol("BTCBUSD")).toMatchObject({ base: "BTCB", altBase: "BTC" });
  });

  it("keeps the multiplier as printed for the exchange's own name", () => {
    expect(parseSymbol("1000000MOGUSDT")).toMatchObject({ base: "MOG", multiplier: 1e6, printedBase: "1000000MOG" });
    expect(parseSymbol("kBONK")).toMatchObject({ base: "BONK", kilo: true, printedBase: "BONK" });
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
