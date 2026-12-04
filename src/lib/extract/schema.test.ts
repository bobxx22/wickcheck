import { describe, expect, it } from "vitest";

import { costOf, READER_MODEL } from "./read-card";
import { Extraction, toCardFields, type ExtractionOutput } from "./schema";

const blank: ExtractionOutput = {
  is_pnl_card: true,
  platform: "",
  symbol: "",
  side: "not_shown",
  leverage: "",
  margin_mode: "not_shown",
  entry_price: "",
  exit_price: "",
  exit_price_label: "not_shown",
  pnl_percent: "",
  pnl_amount: "",
  pnl_currency: "",
  position_size: "",
  margin: "",
  liquidation_price: "",
  position_status: "not_shown",
  datetime_text: "",
  timezone_text: "",
};

describe("toCardFields", () => {
  it("turns empty strings and not_shown into null", () => {
    const { isPnlCard, fields } = toCardFields(blank);
    expect(isPnlCard).toBe(true);
    expect(Object.values(fields).every((v) => v === null)).toBe(true);
  });

  it("keeps printed values as they are, trimmed", () => {
    const { fields } = toCardFields({ ...blank, symbol: " BTCUSDT ", side: "short", entry_price: "59,631.5", pnl_percent: "+346.80%" });
    expect(fields).toMatchObject({ symbol: "BTCUSDT", side: "short", entryPrice: "59,631.5", pnlPercent: "+346.80%" });
  });
});

describe("the schema", () => {
  it("has no nullable or union fields", () => {
    const shape = Extraction.shape as Record<string, { type?: string; def?: { type?: string } }>;
    for (const field of Object.values(shape)) {
      expect(["nullable", "optional", "union"]).not.toContain(field.def?.type);
    }
  });
});

describe("costOf", () => {
  it("prices a typical reading", () => {
    const cost = costOf(READER_MODEL, { inputTokens: 1300, outputTokens: 180, cacheWriteTokens: 0, cacheReadTokens: 1750 });
    expect(cost).toBeGreaterThan(0.0002);
    expect(cost).toBeLessThan(0.0005);
  });
});
