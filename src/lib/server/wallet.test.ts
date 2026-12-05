import { describe, expect, it } from "vitest";

import { WalletError, type ReadOptions, type WalletHistory } from "../wallet/phoenix";
import { WalletStore } from "./wallet";

const A = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const B = "So11111111111111111111111111111111111111112";

function history(address: string, totals = false): WalletHistory {
  return { address, positions: [], truncated: false, totals: totals ? { realizedPnl: 1, funding: 0, fees: 0, net: 1, since: 0 } : null, readAt: 0 };
}

/** A Phoenix that records what was asked and answers at once. */
function phoenix() {
  const calls: { address: string; opts: ReadOptions }[] = [];
  const read = async (address: string, opts: ReadOptions) => {
    calls.push({ address, opts });
    return history(address, opts.totals !== false);
  };
  return { calls, read };
}

describe("WalletStore", () => {
  it("counts only the reads that reach Phoenix against a network's limit", async () => {
    const { calls, read } = phoenix();
    const store = new WalletStore(read, 1);
    await store.get(A, { client: "net", full: true });
    // The same wallet again comes from the cache and costs nothing.
    await store.get(A, { client: "net", full: true });
    expect(calls).toHaveLength(1);
    await expect(store.get(B, { client: "net", full: true })).rejects.toMatchObject({ kind: "limited" });
    // Another network has its own limit.
    await store.get(B, { client: "other", full: true });
    expect(calls).toHaveLength(2);
  });

  it("serves a card match from a full read, and asks for totals only for the wallet page", async () => {
    const { calls, read } = phoenix();
    const store = new WalletStore(read);
    await store.get(A, { client: "n", full: true });
    await store.get(A, { client: "n", full: false });
    expect(calls).toHaveLength(1);
    await store.get(B, { client: "n", full: false, budgetMs: 4_500 });
    expect(calls[1]).toEqual({ address: B, opts: { totals: false, budgetMs: 4_500 } });
    // A positions-only read has no totals, so the wallet page reads again.
    await store.get(B, { client: "n", full: true });
    expect(calls).toHaveLength(3);
  });

  it("does not ask Phoenix again at once about a wallet it did not answer for", async () => {
    let count = 0;
    const store = new WalletStore(async () => {
      count++;
      throw new WalletError("unavailable", "Phoenix did not answer. Try again in a minute.");
    });
    await expect(store.get(A, { client: "n", full: true })).rejects.toBeInstanceOf(WalletError);
    await expect(store.get(A, { client: "n", full: true })).rejects.toMatchObject({ kind: "unavailable" });
    expect(count).toBe(1);
  });

  it("lets the wallet page try after a quick read failed, but stops both after a full read failed", async () => {
    let count = 0;
    const store = new WalletStore(async (address, opts) => {
      count++;
      if (opts.totals === false) throw new WalletError("unavailable", "Phoenix did not answer. Try again in a minute.");
      return history(address, true);
    });
    await expect(store.get(A, { client: "n", full: false, budgetMs: 4_500 })).rejects.toMatchObject({ kind: "unavailable" });
    await expect(store.get(A, { client: "n", full: false, budgetMs: 4_500 })).rejects.toMatchObject({ kind: "unavailable" });
    expect(count).toBe(1);
    expect((await store.get(A, { client: "n", full: true })).totals).not.toBeNull();
    expect(count).toBe(2);
    const down = new WalletStore(async () => {
      throw new WalletError("unavailable", "Phoenix did not answer. Try again in a minute.");
    });
    await expect(down.get(B, { client: "n", full: true })).rejects.toBeInstanceOf(WalletError);
    await expect(down.get(B, { client: "n", full: false })).rejects.toMatchObject({ kind: "unavailable" });
  });

  it("shares one read among requests for the same wallet, and runs only a few at once", async () => {
    let release: () => void = () => {};
    let count = 0;
    const store = new WalletStore(
      (address) => {
        count++;
        return new Promise<WalletHistory>((resolve) => {
          release = () => resolve(history(address));
        });
      },
      60,
      1,
    );
    const first = store.get(A, { client: "n", full: true });
    const again = store.get(A, { client: "n", full: true });
    await expect(store.get(B, { client: "n", full: true })).rejects.toMatchObject({ kind: "unavailable" });
    release();
    expect((await first).address).toBe(A);
    expect((await again).address).toBe(A);
    expect(count).toBe(1);
  });
});
