/**
 * Wallet histories for the server's routes. Phoenix limits callers by address, and every visitor
 * shares this server's. So a wallet is read at most once a minute per instance; a request for a
 * wallet being read waits for that read; a wallet Phoenix did not answer for is not asked again for
 * a few seconds; reads that reach Phoenix count against a limit per client network, from both the
 * wallet page and the card check; and only a few run at once.
 */
import { MemoryCache } from "../market-data/http";
import { readPhoenixWallet, WalletError, type ReadOptions, type WalletHistory } from "../wallet/phoenix";
import { RateLimiter } from "./limits";

const TTL_MS = 60_000;
const FAILURE_TTL_MS = 15_000;

export type ReadWallet = (address: string, opts: ReadOptions) => Promise<WalletHistory>;

export interface WalletRequest {
  /** The client's network (clientKey), for the per-network limit. */
  client: string;
  /** With the account's totals, for the wallet page; a card match needs only the positions. */
  full: boolean;
  /** The read ends within this. */
  budgetMs?: number;
}

export class WalletStore {
  private readonly cache = new MemoryCache(Date.now, 200);
  private readonly failed = new MemoryCache(Date.now, 200);
  private readonly inflight = new Map<string, Promise<WalletHistory>>();
  private readonly perClient: RateLimiter;

  constructor(
    private readonly read: ReadWallet = (address, opts) => readPhoenixWallet(address, opts),
    perHour = 60,
    private readonly maxReading = 3,
  ) {
    this.perClient = new RateLimiter(perHour, 3_600_000);
  }

  async get(address: string, req: WalletRequest): Promise<WalletHistory> {
    // A full read serves both kinds; a positions-only read serves only a card match.
    const full = await this.cache.get<WalletHistory>(`full:${address}`);
    if (full) return full;
    if (!req.full) {
      const light = await this.cache.get<WalletHistory>(`light:${address}`);
      if (light) return light;
    }
    const key = `${req.full ? "full" : "light"}:${address}`;
    // A failed full read stops both kinds for a while; a failed quick read (a short budget) stops
    // only quick reads, so the wallet page still tries with its longer one.
    const failure = (await this.failed.get<WalletError>(`full:${address}`)) ?? (req.full ? undefined : await this.failed.get<WalletError>(key));
    if (failure) throw failure;
    const pending = this.inflight.get(key) ?? (req.full ? undefined : this.inflight.get(`full:${address}`));
    if (pending) return pending;
    if (this.inflight.size >= this.maxReading) throw new WalletError("unavailable", "Many wallets are being read right now. Try again in a minute.");
    if (!this.perClient.take(req.client, Date.now())) throw new WalletError("limited", "Too many wallet lookups from your network in the last hour. Try again later.");
    const reading = this.read(address, { totals: req.full, budgetMs: req.budgetMs })
      .then(
        async (history) => {
          await this.cache.set(key, history, TTL_MS);
          return history;
        },
        async (err: unknown) => {
          if (err instanceof WalletError && err.kind === "unavailable") await this.failed.set(key, err, FAILURE_TTL_MS);
          throw err;
        },
      )
      .finally(() => this.inflight.delete(key));
    this.inflight.set(key, reading);
    return reading;
  }
}

const shared = new WalletStore();

export function walletHistory(address: string, req: WalletRequest): Promise<WalletHistory> {
  return shared.get(address, req);
}
