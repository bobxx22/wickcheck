import { describe, expect, it } from "vitest";

import { EMPTY_CARD } from "../check/types";
import { decodeShared, encodeShared, type Shared } from "./share-link";

const card: Shared = {
  fields: { ...EMPTY_CARD, symbol: "SOLUSDT", side: "short", leverage: "20x", entryPrice: "71.80", exitPrice: "66.40", exitPriceLabel: "mark", pnlPercent: "+150.42%", positionStatus: "open" },
  seenAt: Date.UTC(2026, 11, 5, 18, 20),
  seenFrom: Date.UTC(2026, 11, 4, 22, 0),
  coinId: "solana",
};

describe("shared links", () => {
  it("carry the printed numbers, the post time and the coin, and read back the same", () => {
    const q = encodeShared(card);
    expect(q).toContain("pair=SOLUSDT");
    expect(q).toContain("pnl=%2B150.42%25");
    expect(q).toContain("seen=2026-12-05T18%3A20Z");
    expect(decodeShared(`?${q}`)).toEqual(card);
  });

  it("carry nothing that is not on the card", () => {
    const q = encodeShared({ fields: { ...EMPTY_CARD, symbol: "BTCUSDT", entryPrice: "  " }, seenAt: null, seenFrom: null, coinId: null });
    expect(q).toBe("pair=BTCUSDT");
  });

  it("are not a link to anything when they carry no numbers", () => {
    expect(decodeShared("")).toBeNull();
    expect(decodeShared("?utm_source=x&seen=2026-12-05T18:20Z")).toBeNull();
  });

  it("drop values that are not valid instead of trusting them", () => {
    const s = decodeShared("?pair=SOLUSDT&side=sideways&status=OPEN&exit_label=mark&seen=1999-01-01T00:00Z&coin=Not%20a%20coin&entry=" + "9".repeat(80));
    expect(s?.fields.side).toBeNull();
    expect(s?.fields.positionStatus).toBe("open");
    expect(s?.fields.entryPrice).toHaveLength(64);
    expect(s?.seenAt).toBeNull();
    expect(s?.coinId).toBeNull();
  });

  it("keep a window start only when it is before the post time", () => {
    const s = decodeShared("?pair=SOLUSDT&seen=2026-12-05T10:00Z&seen_from=2026-12-06T10:00Z");
    expect(s?.seenAt).toBe(Date.UTC(2026, 11, 5, 10));
    expect(s?.seenFrom).toBeNull();
    expect(decodeShared("?pair=SOLUSDT&seen_from=2026-12-04T10:00Z")?.seenFrom).toBeNull();
  });
});
