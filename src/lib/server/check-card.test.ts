import { describe, expect, it } from "vitest";

import { SAMPLE_CARDS } from "../check/fixtures";
import { EMPTY_CARD } from "../check/types";
import { MemoryCache } from "../market-data/http";
import { VenueClient } from "../market-data/venues";
import { WalletError, type WalletHistory, type WalletPosition } from "../wallet/phoenix";
import { checkCard, CheckRequestSchema } from "./check-card";

const WALLET = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const noWallet = async (): Promise<WalletHistory> => {
  throw new Error("no wallet in this test");
};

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
    const res = await checkCard({ fields: SAMPLE_CARDS[0]!.fields }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: noWallet });
    expect(res.report.verdict).toBe("not_enough_data");
    expect(res.report.checks.find((c) => c.id === "math")!.status).toBe("pass");
    expect(res.wallet).toBeNull();
  });

  const position: WalletPosition = {
    id: "1-100-1-1",
    market: "SOL",
    side: "short",
    status: "closed",
    subaccount: 1,
    openedAt: NOW - 5 * 3_600_000,
    closedAt: NOW - 3_600_000,
    entryPrice: 71.80321,
    exitPrice: 66.4,
    peakSize: 10,
    realizedPnl: 54,
    funding: 0.1,
    fees: 0.3,
    netPnl: 53.8,
    closeReason: "closed",
  };
  const card = { ...EMPTY_CARD, platform: "Phoenix", symbol: "SOL", side: "short" as const, leverage: "20x", entryPrice: "71.80", exitPrice: "66.40", pnlPercent: "+150.42%", positionStatus: "closed" as const };

  it("takes the trade's real times from the one position in the wallet that matches", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const clients: string[] = [];
    const read = async (address: string, client: string): Promise<WalletHistory> => {
      clients.push(client);
      return { address, positions: [position], truncated: false, totals: null, readAt: NOW };
    };
    const res = await checkCard({ fields: card, wallet: WALLET }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: read }, "net-1");
    expect(clients).toEqual(["net-1"]);
    expect(res.wallet).toMatchObject({ address: WALLET, error: null, read: 1, used: "1-100-1-1", cross: false, times: { entry: position.openedAt, exit: position.closedAt } });
    expect(res.wallet?.result?.matches[0]).toMatchObject({ strength: "exact", entry: "agrees", exit: "agrees", side: "agrees" });
    // With the times known, the path check no longer asks for them (here it lacks candles instead).
    expect(res.report.checks.find((c) => c.id === "liq_path")!.summary).toBe("No candles between entry and exit.");
  });

  it("does not place a liquidation from the card's leverage for a position in the cross-margin account", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const read = async (address: string): Promise<WalletHistory> => ({ address, positions: [{ ...position, subaccount: 0 }], truncated: false, totals: null, readAt: NOW });
    const res = await checkCard({ fields: card, wallet: WALLET }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: read });
    expect(res.wallet?.cross).toBe(true);
    expect(res.report.checks.find((c) => c.id === "liq_path")!.summary).toMatch(/^Cross margin/);
  });

  it("takes the wallet's cross margin over a card that says isolated", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const read = async (address: string): Promise<WalletHistory> => ({ address, positions: [{ ...position, subaccount: 0 }], truncated: false, totals: null, readAt: NOW });
    const res = await checkCard({ fields: { ...card, marginMode: "isolated" }, wallet: WALLET }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: read });
    expect(res.report.checks.find((c) => c.id === "liq_path")!.summary).toMatch(/^Cross margin/);
  });

  it("checks the card without the wallet when the wallet takes too long", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const never = () => new Promise<WalletHistory>(() => {});
    const started = performance.now();
    const res = await checkCard({ fields: card, wallet: WALLET }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: never, walletStepMs: 100 });
    expect(performance.now() - started).toBeLessThan(2_000);
    expect(res.wallet).toMatchObject({ error: "Phoenix did not answer in time. The card was checked without the wallet.", used: null });
    expect(res.report.verdict).toBe("not_enough_data");
  });

  it("reports a wallet that cannot be read and still checks the card", async () => {
    const offline = new VenueClient({ fetch: async () => new Response("offline", { status: 503 }), clock: () => NOW });
    const read = async (): Promise<WalletHistory> => {
      throw new WalletError("unavailable", "Phoenix did not answer. Try again in a minute.");
    };
    const res = await checkCard({ fields: card, wallet: WALLET }, NOW, { cache: new MemoryCache(), coingecko: null, venues: offline, wallet: read });
    expect(res.wallet).toMatchObject({ error: "Phoenix did not answer. Try again in a minute.", used: null });
    expect(res.report.verdict).toBe("not_enough_data");
    expect(res.report.checks.find((c) => c.id === "liq_path")!.summary).toMatch(/Needs the time of the exit/);
  });

  it("accepts only a Solana address as the wallet", () => {
    expect(CheckRequestSchema.safeParse({ fields: card, wallet: WALLET }).success).toBe(true);
    expect(CheckRequestSchema.safeParse({ fields: card, wallet: "0xabc" }).success).toBe(false);
  });
});
