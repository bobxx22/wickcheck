/**
 * Wallet histories for the server's routes. Phoenix limits callers by address and every visitor
 * shares this server's, so a wallet is read at most once a minute per instance, and requests for a
 * wallet already being read wait for that read.
 */
import { MemoryCache } from "../market-data/http";
import { readPhoenixWallet, type WalletHistory } from "../wallet/phoenix";

const TTL_MS = 60_000;
const cache = new MemoryCache(Date.now, 200);
const inflight = new Map<string, Promise<WalletHistory>>();

export type ReadWallet = (address: string) => Promise<WalletHistory>;

export async function walletHistory(address: string, read: ReadWallet = (a) => readPhoenixWallet(a)): Promise<WalletHistory> {
  const hit = await cache.get<WalletHistory>(address);
  if (hit) return hit;
  let pending = inflight.get(address);
  if (!pending) {
    pending = read(address)
      .then(async (history) => {
        await cache.set(address, history, TTL_MS);
        return history;
      })
      .finally(() => inflight.delete(address));
    inflight.set(address, pending);
  }
  return pending;
}
