import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "./fixtures";
import { checkMath, checkPnlAmount, checkSizeMargin, roiRange } from "./math";
import { parseCard, parsePrinted } from "./parse";
import { card } from "./testing";
import type { CardFields } from "./types";

const sample = (i: number) => SAMPLE_CARDS[i]!.fields;
const run = (fields: CardFields) => {
  const p = parseCard(fields);
  return { math: checkMath(p, fields.platform), amount: checkPnlAmount(p), size: checkSizeMargin(p) };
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
  const closed = card({ symbol: "SOLUSDT", side: "long", leverage: "20x", entryPrice: "100.00", exitPrice: "110.00", exitPriceLabel: "close", positionStatus: "closed" });

  it("allows fees and funding on a closed trade", () => {
    expect(run({ ...closed, pnlPercent: "+193.40%" }).math.status).toBe("pass");
    expect(run({ ...closed, pnlPercent: "+150.00%" }).math.status).toBe("fail");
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
    const inv = card({ side: "long", leverage: "10x", entryPrice: "50,000", exitPrice: "55,000", pnlPercent: "+90.91%", positionStatus: "open" });
    expect(run({ ...inv, symbol: "BTCUSD" }).math.status).toBe("pass");
    expect(run({ ...inv, symbol: "BTCUSDT" }).math.status).toBe("fail");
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

describe("roiRange", () => {
  it("covers the rounding of a coarse print", () => {
    // "0.41" stands for 0.405..0.415: the card's 73.78% is inside a wide range.
    const [lo, hi] = roiRange("long", 25, parsePrinted("0.41")!, parsePrinted("0.4221")!);
    expect(lo).toBeLessThan(43);
    expect(hi).toBeGreaterThan(105);
  });
});
