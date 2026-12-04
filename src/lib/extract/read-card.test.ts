import type Anthropic from "@anthropic-ai/sdk";
import { describe, expect, it } from "vitest";

import { readCard } from "./read-card";

const IMAGE = { base64: "AAAA", mediaType: "image/png" as const };
const usage = { input_tokens: 2000, output_tokens: 300, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 };
const ANSWER = {
  is_pnl_card: true,
  platform: "",
  symbol: "SOLUSDT",
  side: "short",
  leverage: "20x",
  margin_mode: "isolated",
  entry_price: "71.80",
  exit_price: "66.40",
  exit_price_label: "mark",
  pnl_percent: "+150.42%",
  pnl_amount: "",
  pnl_currency: "",
  position_size: "",
  margin: "",
  liquidation_price: "",
  position_status: "open",
  datetime_text: "",
  timezone_text: "",
};

/** A client whose single call answers with this text and stop reason. */
function client(text: string, stop_reason = "end_turn"): Anthropic {
  return { messages: { create: async () => ({ content: [{ type: "text", text }], stop_reason, usage }) } } as unknown as Anthropic;
}

describe("readCard", () => {
  it("reads the fields and counts the cost", async () => {
    const r = await readCard(client(JSON.stringify(ANSWER)), IMAGE);
    expect(r).toMatchObject({ ok: true, isPnlCard: true, fields: { symbol: "SOLUSDT", platform: null, entryPrice: "71.80" } });
    expect(r.costUsd).toBeGreaterThan(0);
  });

  it("charges what a cut-off, refused or garbled answer cost, and says so", async () => {
    const cut = await readCard(client(JSON.stringify(ANSWER).slice(0, 40), "max_tokens"), IMAGE);
    expect(cut).toMatchObject({ ok: false, reason: "truncated" });
    const refused = await readCard(client("I can't help with that.", "refusal"), IMAGE);
    expect(refused).toMatchObject({ ok: false, reason: "refused" });
    const garbled = await readCard(client("{not json"), IMAGE);
    expect(garbled).toMatchObject({ ok: false, reason: "unreadable" });
    const offSchema = await readCard(client(JSON.stringify({ ...ANSWER, side: "sideways" })), IMAGE);
    expect(offSchema).toMatchObject({ ok: false, reason: "unreadable" });
    for (const r of [cut, refused, garbled, offSchema]) expect(r.costUsd).toBeGreaterThan(0);
  });
});
