import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "./fixtures";
import { checkMath, checkPnlAmount, checkSizeMargin, roiRange } from "./math";
import { parseCard, parsePrinted } from "./parse";
import { card } from "./testing";
import type { CardFields } from "./types";

const sample = (i: number) => SAMPLE_CARDS[i]!.fields;
const run = (fields: CardFields) => {
  const p = parseCard(fields);
  return { math: checkMath(p, fields.platform), amount: checkPnlAmount(p, fields.platform), size: checkSizeMargin(p) };
};

describe("the nine genuine cards", () => {
  it.each(SAMPLE_CARDS.map((c) => [c.name, c.fields] as const))("%s adds up", (_name, fields) => {
    const r = run(fields);
    expect(r.math.status).toBe("pass");
    expect(["pass", "skipped"]).toContain(r.amount.status);
    expect(["pass", "skipped"]).toContain(r.size.status);
  });
});

describe("edited cards", () => {
  it("catches an edited percent", () => {
    expect(run({ ...sample(0), pnlPercent: "+82.21%" }).math.status).toBe("fail");
    expect(run({ ...sample(3), pnlPercent: "+846.80%" }).math.status).toBe("fail");
  });

  it("catches an edited exit price", () => {
    const r = run({ ...sample(7), exitPrice: "2.1383" });
    expect(r.math.status).toBe("fail");
    expect(r.math.summary).toContain("+94.09%");
  });

  it("catches an inflated amount", () => {
    expect(run({ ...sample(2), pnlAmount: "+542.65" }).amount.status).toBe("fail");
  });

  it("only warns when leverage and percent were edited together", () => {
    const r = run({ ...sample(0), leverage: "50x", pnlPercent: "+56.42%" });
    expect(r.math.status).toBe("pass");
    expect(r.amount.status).toBe("warn");
    expect(r.size.status).toBe("warn");
  });

  it("fails on a profit printed for a losing move", () => {
    expect(run({ ...sample(0), exitPrice: "6.923" }).math.status).toBe("fail");
  });
});

describe("closed trades and contract types", () => {
  const closed = card({ platform: "Bybit", symbol: "SOLUSDT", side: "long", leverage: "20x", entryPrice: "100.00", exitPrice: "110.00", exitPriceLabel: "close", positionStatus: "closed" });

  it("allows fees, does not count what funding could explain, and fails a far higher percent", () => {
    expect(run({ ...closed, pnlPercent: "+193.40%" }).math.status).toBe("pass");
    // 2.5% of the position's value below gross: a month of bull-market funding.
    expect(run({ ...closed, pnlPercent: "+150.00%" }).math.status).toBe("inconclusive");
    // Funding paid over a long hold has no limit, so a lower result is never counted.
    expect(run({ ...closed, pnlPercent: "+100.00%" }).math.status).toBe("inconclusive");
    // Funding received on a crowded coin can add a few percent of the position's value.
    expect(run({ ...closed, pnlPercent: "+260.00%" }).math.status).toBe("inconclusive");
    expect(run({ ...closed, pnlPercent: "+400.00%" }).math.status).toBe("fail");
  });

  it("does not count a live DEX position's borrow fees, which only pull the percent down", () => {
    const jup = card({ platform: "Jupiter", symbol: "SOL-PERP", side: "long", leverage: "10.00x", entryPrice: "150.00", exitPrice: "165.00", exitPriceLabel: "mark", positionStatus: "open" });
    expect(run({ ...jup, pnlPercent: "+92.90%" }).math.status).toBe("inconclusive");
    expect(run({ ...jup, pnlPercent: "+75.28%" }).math.status).toBe("inconclusive");
    expect(run({ ...jup, pnlPercent: "+120.00%" }).math.status).toBe("fail");
    expect(run({ ...jup, pnlPercent: "+130.00%" }).math.status).toBe("fail");
  });

  it("compares either sign when the card prints none", () => {
    const loss = card({ platform: "Bybit", symbol: "SOLUSDT", side: "long", leverage: "10x", entryPrice: "10.00", exitPrice: "9.50", positionStatus: "open" });
    expect(run({ ...loss, pnlPercent: "50.00%" }).math.status).toBe("pass");
    expect(run({ ...loss, pnlPercent: "−50.00%" }).math.status).toBe("pass");
    expect(run({ ...loss, pnlPercent: "+50.00%" }).math.status).toBe("fail");
  });

  it("does not count a smaller percent on a card with no exchange (account-margin ROI)", () => {
    const cropped = card({ symbol: "SOL-PERP", side: "long", leverage: "10x", entryPrice: "140.00", exitPrice: "147.00", pnlPercent: "+25.00%", positionStatus: "open" });
    expect(run(cropped).math.status).toBe("inconclusive");
    expect(run({ ...cropped, pnlPercent: "+95.00%" }).math.status).toBe("fail");
    // A loss shown only in red carries no sign: it is a smaller loss, not a wrong sign.
    const loss = card({ symbol: "SOL-PERP", side: "long", leverage: "10x", entryPrice: "10.00", exitPrice: "9.50", pnlPercent: "30.00%", positionStatus: "open" });
    expect(run(loss).math.status).toBe("inconclusive");
  });

  it("uses the coin-margined formula for every inverse contract name", () => {
    for (const symbol of ["DOTUSD", "BNBUSD Perpetual", "XBTUSD", "BTC-PERPETUAL", "BTCUSD_250627", "BTCUSD-27JUN25", "BTCUSDZ25", "BTCUSD Quarterly 0627", "BTC Quarterly", "XBTZ25", "BTC_CQ"]) {
      const inv = card({ platform: "Bybit", symbol, side: "short", leverage: "20x", entryPrice: "600.00", exitPrice: "570.00", pnlPercent: "+105.26%", positionStatus: "open" });
      const r = run(inv).math;
      expect(r.status, symbol).toBe("pass");
      // The pass quotes the formula that matched.
      expect(r.summary, symbol).toContain("+105.26%");
      expect(JSON.stringify(r.evidence), symbol).toContain("coin-margined");
    }
  });

  it("uses the coin-margined formula when the PnL is printed in coins", () => {
    // "BTC-PERP" alone says nothing about the margin; a PnL printed in BTC does.
    const inv = card({ platform: "Bybit", symbol: "BTC-PERP", side: "short", leverage: "20x", entryPrice: "600.00", exitPrice: "570.00", pnlPercent: "+105.26%", pnlCurrency: "BTC", positionStatus: "open" });
    expect(run(inv).math.status).toBe("pass");
    expect(run({ ...inv, pnlCurrency: "USDT" }).math.status).toBe("fail");
  });

  it("allows the fees a perp DEX takes from a live position, but not a higher percent", () => {
    const dex = card({ symbol: "SOL-PERP", side: "long", leverage: "100x", entryPrice: "100.00", exitPrice: "101.00", exitPriceLabel: "mark", positionStatus: "open" });
    expect(run({ ...dex, pnlPercent: "+88.00%" }).math.status).toBe("pass");
    expect(run({ ...dex, pnlPercent: "+120.00%" }).math.status).toBe("fail");
  });

  it("checks losses too", () => {
    const short = card({ symbol: "SOLUSDT", side: "short", leverage: "10x", entryPrice: "100.0", exitPrice: "105.0", pnlPercent: "-50.00%", positionStatus: "open" });
    expect(run(short).math.status).toBe("pass");
  });

  it("accepts the inverse formula for coin-margined contracts only", () => {
    const inv = card({ platform: "Bybit", side: "long", leverage: "10x", entryPrice: "50,000", exitPrice: "55,000", pnlPercent: "+90.91%", positionStatus: "open" });
    expect(run({ ...inv, symbol: "BTCUSD" }).math.status).toBe("pass");
    expect(run({ ...inv, symbol: "BTCUSDT" }).math.status).not.toBe("pass");
    expect(run({ ...inv, symbol: "BTCUSDT", pnlPercent: "+120.00%" }).math.status).toBe("fail");
  });

  it("skips Phoenix cards, whose percent is on account margin", () => {
    const r = run({ ...closed, platform: "Phoenix", pnlPercent: "+12.00%" });
    expect(r.math.status).toBe("skipped");
    expect(r.math.summary).toContain("Phoenix");
  });

  it("skips when something is missing", () => {
    expect(run({ ...sample(0), leverage: null }).math.status).toBe("skipped");
  });
});

describe("the amount check does not accuse what fees or units explain", () => {
  const tiny = card({ symbol: "SOLUSDT", side: "long", leverage: "10x", entryPrice: "100.00", exitPrice: "100.05", positionStatus: "closed" });

  it("only warns when an amount from the position size has the other sign", () => {
    // A 0.05% move on 10,000: fees turn +5 into -6.
    expect(run({ ...tiny, positionSize: "10,000", pnlAmount: "-6.00" }).amount.status).toBe("warn");
  });

  it("only warns when the size may be in contracts", () => {
    // 100 contracts of 0.01 coin: the amount is 100x what 100 coins would give.
    expect(run({ ...tiny, positionSize: "100", pnlAmount: "+0.05" }).amount.status).toBe("pass");
    expect(run({ ...tiny, positionSize: "1", pnlAmount: "+5.00" }).amount.status).toBe("warn");
  });

  it("only warns on opposite signs that are within the fees, and fails beyond them", () => {
    expect(run({ ...tiny, margin: "100.00", pnlPercent: "+0.05%", pnlAmount: "-0.03" }).amount.status).toBe("warn");
    expect(run({ ...sample(0), pnlAmount: "-28.4610" }).amount.status).toBe("fail");
  });

  it("only warns when margin was topped up on an isolated position", () => {
    // ROE on the 300 initial margin, Margin column 1,800 after a top-up: size x price / margin is 16.8, not 100.
    const topped = card({ platform: "Binance", symbol: "BTCUSDT Perp", side: "long", leverage: "100x", marginMode: "isolated", entryPrice: "60,000.0", exitPrice: "60,600.0", exitPriceLabel: "mark", pnlPercent: "+100.00%", pnlAmount: "+300.00", margin: "1,800.00", positionSize: "0.500", positionStatus: "open" });
    expect(run(topped).amount.status).toBe("warn");
  });

  it("only warns on amounts in coins, in USD value of a coin margin, or in unknown units", () => {
    expect(run({ ...sample(0), pnlAmount: "+28.4610 BTC" }).amount.status).not.toBe("fail");
    expect(run({ ...sample(0), pnlAmount: "+28.4610", pnlCurrency: "SOL" }).amount.status).not.toBe("fail");
    expect(run({ ...sample(3), symbol: "BTCUSD", margin: "0.0050", pnlPercent: "+24.69%", pnlAmount: "+74.07", pnlCurrency: "USD" }).amount.status).not.toBe("fail");
    // A thousand times off looks like a unit, not an edit.
    expect(run({ ...sample(0), pnlAmount: "+28461.0" }).amount.status).toBe("warn");
  });

  it("still fails an inflated dollar amount", () => {
    expect(run({ ...sample(1), pnlAmount: "+642.990" }).amount.status).toBe("fail");
  });

  it("compares signs only when both are printed, never taking one from the price move", () => {
    // A losing long with the ROI printed only in red: "20.00%", and the amount "-40.00".
    const loss = card({ platform: "Bybit", symbol: "SOLUSDT", side: "long", leverage: "10x", marginMode: "cross", entryPrice: "150.00", exitPrice: "147.00", positionSize: "2,000.00", margin: "200.00", pnlPercent: "20.00%", pnlAmount: "-40.00", pnlCurrency: "USDT", positionStatus: "open" });
    expect(run(loss).math.status).toBe("pass");
    expect(run(loss).amount.status).toBe("pass");
    // A misread side would flip the sign the move implies: with no printed sign, sizes only.
    expect(run({ ...loss, pnlAmount: "+40.00" }).amount.status).toBe("pass");
    expect(run({ ...loss, pnlPercent: "-20.00%", pnlAmount: "+40.00" }).amount.status).toBe("fail");
  });

  it("does not count a gap within the fees on a small result, whichever way it goes", () => {
    // 20x on 10,000: round-trip fees are about 10; the percent is gross and the amount net, or the reverse.
    const small = card({ platform: "Bitget", symbol: "BTCUSDT", side: "long", leverage: "20x", marginMode: "isolated", entryPrice: "60,000.0", exitPrice: "60,072.0", exitPriceLabel: "close", margin: "500.00", positionSize: "10,000.00", pnlPercent: "+2.40%", pnlAmount: "+2.00", pnlCurrency: "USDT", positionStatus: "closed" });
    expect(run(small).amount.status).toBe("warn");
    expect(run({ ...small, pnlAmount: "+0.50" }).amount.status).toBe("warn");
    expect(run({ ...small, pnlPercent: "+0.40%", pnlAmount: "+12.00" }).amount.status).not.toBe("fail");
    // Beyond the fees and the funding a closed trade can have received, an inflated amount still fails.
    expect(run({ ...small, pnlAmount: "+120.00" }).amount.status).toBe("inconclusive");
    expect(run({ ...small, pnlAmount: "+1,200.00" }).amount.status).toBe("fail");
  });

  it("does not count funding on a closed trade that one figure includes and the other does not", () => {
    // 10x short on 10,000: +2% gross (+200), and 450 of funding paid over a month.
    const held = card({ platform: "OKX", symbol: "ETHUSDT", side: "short", leverage: "10x", marginMode: "isolated", entryPrice: "3,000.00", exitPrice: "2,940.00", exitPriceLabel: "close", margin: "1,000.00", positionSize: "10,000.00", pnlCurrency: "USDT", positionStatus: "closed" });
    const grossPctNetAmount = run({ ...held, pnlPercent: "+20.00%", pnlAmount: "-260.00" }).amount;
    expect(grossPctNetAmount.status).toBe("inconclusive");
    expect(grossPctNetAmount.summary).toMatch(/closed trade/);
    expect(run({ ...held, pnlPercent: "-26.00%", pnlAmount: "+200.00" }).amount.status).toBe("warn");
    expect(run({ ...held, pnlPercent: "+20.00%", pnlAmount: "+2,000.00" }).amount.status).toBe("fail");
  });

  it("does not count an amount that may be the realized PnL of a live position", () => {
    // Bybit shows Unrealized P&L +60.00 (+20.00%) and Realized P&L -18.00 (fees and funding).
    const live = card({ platform: "Bybit", symbol: "ETHUSDT", side: "long", leverage: "10x", marginMode: "isolated", entryPrice: "3,000.00", exitPrice: "3,060.00", exitPriceLabel: "mark", positionSize: "1.00", margin: "300.00", liquidationPrice: "2,715.00", pnlPercent: "+20.00%", pnlCurrency: "USDT", positionStatus: "open" });
    expect(run({ ...live, pnlAmount: "+60.00" }).amount.status).toBe("pass");
    expect(run({ ...live, pnlAmount: "-18.00" }).amount.status).toBe("warn");
    expect(run({ ...live, pnlAmount: "+5.00" }).amount.status).toBe("warn");
    expect(run({ ...live, pnlAmount: "+600.00" }).amount.status).toBe("fail");
    expect(run({ ...live, pnlAmount: "-60.00" }).amount.status).toBe("fail");
  });

  it("leaves the percent to the arithmetic check when the amount matches the price move", () => {
    // No exchange printed: +5.00% of a 10,000 account margin, +500.00 on a 1,000 position margin.
    const account = card({ symbol: "BTCUSDT", side: "long", leverage: "10x", entryPrice: "60,000.0", exitPrice: "63,000.0", exitPriceLabel: "mark", positionSize: "10,000.00", margin: "1,000.00", pnlPercent: "+5.00%", pnlAmount: "+500.00", pnlCurrency: "USDT", positionStatus: "open" });
    const r = run(account);
    expect(r.math.status).toBe("inconclusive");
    expect(r.amount.status).toBe("warn");
    expect(r.amount.summary).toMatch(/price move/);
  });

  it("only warns on an amount in another currency written before the number", () => {
    const binance = card({ platform: "Binance", symbol: "BTCUSDT Perp", side: "long", leverage: "20x", entryPrice: "60,000.0", exitPrice: "63,000.0", positionSize: "10,000.00", margin: "500.00", pnlPercent: "+100.00%", positionStatus: "open" });
    for (const pnlAmount of ["₹42,500.00", "¥3,600.00", "R$2,750.00", "₩725,000"]) {
      expect(run({ ...binance, pnlAmount }).amount.status, pnlAmount).toBe("warn");
    }
    expect(run({ ...binance, pnlAmount: "$5,000.00" }).amount.status).toBe("fail");
  });

  it("does not fail an amount when the card shows no size to prove the margin is the initial one", () => {
    const topped = card({ platform: "Binance", symbol: "BTCUSDT Perp", side: "long", leverage: "100x", marginMode: "isolated", entryPrice: "60,000.0", exitPrice: "60,600.0", exitPriceLabel: "mark", pnlPercent: "+100.00%", pnlAmount: "+300.00", margin: "1,800.00", positionStatus: "open" });
    expect(run(topped).amount.status).toBe("warn");
  });
});

describe("fields typed in another number format", () => {
  it("does not accuse a price corrected with a decimal comma on a dot card", () => {
    const r = run({ ...sample(0), entryPrice: "7,002" });
    expect(r.math.status).toBe("inconclusive");
    expect(r.math.summary).toMatch(/other decimal separator/);
  });

  it("still fails an edited price that reads the same in every format", () => {
    expect(run({ ...sample(0), entryPrice: "7.10" }).math.status).toBe("fail");
  });
});

describe("coin-margined names in other languages", () => {
  it.each(["BNBUSD 永续", "BNBUSD Perp.", "BNBUSD·Perp", "BNBUSD (Coin-M)", "BNB-27JUN25", "BNBUSD_DMCBL"])("%s", (symbol) => {
    const inv = card({ platform: "Binance", symbol, side: "short", leverage: "20x", entryPrice: "600.00", exitPrice: "570.00", pnlPercent: "+105.26%", positionStatus: "open" });
    expect(run(inv).math.status).toBe("pass");
  });
});

describe("roiRange", () => {
  it("covers the rounding of a coarse print", () => {
    // "0.41" stands for 0.405..0.415: the card's 73.78% is inside a wide range.
    const [lo, hi] = roiRange("long", 25, parsePrinted("0.41")!, parsePrinted("0.4221")!);
    expect(lo).toBeLessThan(43);
    expect(hi).toBeGreaterThan(105);
  });
});
