import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "../check/fixtures";
import { MemoryCache } from "../market-data/http";
import { VenueClient } from "../market-data/venues";
import { checkCard, CheckRequestSchema } from "./check-card";

const NOW = Date.UTC(2026, 11, 4, 12);

describe("CheckRequestSchema", () => {
  it("accepts a sample card", () => {
    expect(CheckRequestSchema.safeParse({ fields: SAMPLE_CARDS[0]!.fields, postSeenAt: NOW }).success).toBe(true);
  });

  it("rejects long text, unknown choices and odd coin ids", () => {
    const fields = SAMPLE_CARDS[0]!.fields;
    expect(CheckRequestSchema.safeParse({ fields: { ...fields, symbol: "X".repeat(65) } }).success).toBe(false);
    expect(CheckRequestSchema.safeParse({ fields: { ...fields, side: "up" } }).success).toBe(false);
    expect(CheckRequestSchema.safeParse({ fields, coinId: "../../etc" }).success).toBe(false);
  });
});

describe("checkCard", () => {
  it("still answers without a market data key, with the math checked", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const res = await checkCard({ fields: SAMPLE_CARDS[0]!.fields }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline });
    expect(res.report.verdict).toBe("not_enough_data");
    expect(res.report.checks.find((c) => c.id === "math")!.status).toBe("pass");
  });
});
