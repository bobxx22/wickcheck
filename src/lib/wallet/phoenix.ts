/**
 * A wallet's history on Phoenix perpetuals, read from Phoenix's public API without signing
 * anything: the positions of the wallet's default trader account (the cross-margin account and its
 * isolated subaccounts), newest first, and the account's running totals. Other wallets of the same
 * trader cannot be seen from here.
 */
import { getJson, HttpError, type FetchLike } from "../market-data/http";

import { SOLANA_ADDRESS } from "./address";

export { SOLANA_ADDRESS };
export const PHOENIX_API = "https://perp-api.phoenix.trade";
/** Phoenix gives at most 50 positions a page. */
const PAGE_SIZE = 50;
export const MAX_PAGES = 6;
const BUDGET_MS = 9_000;
const DAY = 86_400_000;

export interface WalletPosition {
  id: string;
  /** Phoenix's market symbol: "SOL", "BTC", "kBONK". */
  market: string;
  side: "long" | "short";
  status: "open" | "closed";
  /** 0 is the cross-margin account; 1 and up are isolated subaccounts. */
  subaccount: number;
  openedAt: number;
  closedAt: number | null;
  /** Average entry price, USD. */
  entryPrice: number;
  /** Average exit price, USD; null until the position is reduced. */
  exitPrice: number | null;
  /** The largest size held, in coins. */
  peakSize: number;
  /** Before fees and funding, USD. */
  realizedPnl: number;
  /** Received (+) or paid (−), USD. */
  funding: number;
  /** Paid, USD (negative: a net rebate). */
  fees: number;
  /** realizedPnl + funding − fees. */
  netPnl: number;
  /** How the last trade ended it: closed, liquidated, adl, reversed, takeProfit, stopLoss… */
  closeReason: string | null;
}

/** Phoenix's running totals for the account, USD. */
export interface WalletTotals {
  realizedPnl: number;
  funding: number;
  fees: number;
  /** realizedPnl + funding − fees: what the account made or lost by trading. */
  net: number;
  /** The first day of the series: the account's first day. */
  since: number;
}

export interface WalletHistory {
  address: string;
  /** Newest first. */
  positions: WalletPosition[];
  /** Older positions exist that were not read. */
  truncated: boolean;
  /** Null when Phoenix had none, or the account is older than the year its series covers. */
  totals: WalletTotals | null;
  readAt: number;
}

export class WalletError extends Error {
  constructor(
    /** invalid: not a wallet. unavailable: Phoenix did not answer in time. limited: too many lookups. */
    readonly kind: "invalid" | "unavailable" | "limited",
    message: string,
  ) {
    super(message);
    this.name = "WalletError";
  }
}

interface RawPosition {
  positionId?: string;
  marketSymbol?: string;
  side?: string;
  status?: string;
  subaccountIndex?: number;
  openedAt?: string;
  closedAt?: string | null;
  avgEntryPrice?: string | number | null;
  avgExitPrice?: string | number | null;
  peakSize?: string | number;
  realizedPnl?: string | number;
  fundingPayment?: string | number;
  fees?: string | number;
  netPnl?: string | number | null;
  closeReason?: string | null;
}

interface PositionsPage {
  data?: RawPosition[];
  hasMore?: boolean;
  nextCursor?: string | null;
}

interface RawPnlPoint {
  startTime?: number;
  endTime?: number;
  cumulativePnl?: number | string;
  cumulativeFundingPayment?: number | string;
  cumulativeTakerFee?: number | string;
  cumulativeMakerFee?: number | string;
}

const num = (v: unknown): number => {
  const n = typeof v === "number" ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
};
const price = (v: unknown): number | null => {
  if (v == null || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** One position in plain numbers, or null when Phoenix sent something unusable. */
export function toPosition(r: RawPosition): WalletPosition | null {
  const openedAt = Date.parse(r.openedAt ?? "");
  const entryPrice = price(r.avgEntryPrice);
  if (!Number.isFinite(openedAt) || entryPrice == null || (r.side !== "long" && r.side !== "short") || !r.marketSymbol) return null;
  const status = r.status === "closed" ? "closed" : "open";
  const closedAt = r.closedAt ? Date.parse(r.closedAt) : NaN;
  const realizedPnl = num(r.realizedPnl);
  const funding = num(r.fundingPayment);
  const fees = num(r.fees);
  const net = Number(r.netPnl);
  return {
    id: String(r.positionId ?? `${r.marketSymbol}-${openedAt}`),
    market: r.marketSymbol,
    side: r.side,
    status,
    subaccount: num(r.subaccountIndex),
    openedAt,
    closedAt: status === "closed" && Number.isFinite(closedAt) ? closedAt : null,
    entryPrice,
    exitPrice: price(r.avgExitPrice),
    peakSize: num(r.peakSize),
    realizedPnl,
    funding,
    fees,
    netPnl: r.netPnl != null && r.netPnl !== "" && Number.isFinite(net) ? net : realizedPnl + funding - fees,
    closeReason: r.closeReason ?? null,
  };
}

/**
 * The account's totals from its daily series. The series reaches back a year at most, so an
 * account that started earlier gets none rather than a part presented as the whole.
 */
export function toTotals(points: unknown, yearAgo: number): WalletTotals | null {
  if (!Array.isArray(points) || points.length === 0) return null;
  const rows = points as RawPnlPoint[];
  const first = rows.reduce((a, b) => (num(b.startTime) < num(a.startTime) ? b : a));
  const last = rows.reduce((a, b) => (num(b.endTime) > num(a.endTime) ? b : a));
  const since = num(first.startTime) * 1000;
  if (!(since > yearAgo + 2 * DAY)) return null;
  const realizedPnl = num(last.cumulativePnl);
  const funding = num(last.cumulativeFundingPayment);
  const fees = num(last.cumulativeTakerFee) + num(last.cumulativeMakerFee);
  return { realizedPnl, funding, fees, net: realizedPnl + funding - fees, since };
}

export interface ReadOptions {
  fetchFn?: FetchLike;
  now?: number;
  maxPages?: number;
  /** The whole read ends within this, whatever Phoenix does. */
  budgetMs?: number;
  /** The account's running totals too (one more call); a card match does not need them. */
  totals?: boolean;
}

/** The promise's value, or null once ms have passed. */
export function within<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

/** Reads the wallet's positions (newest first, up to maxPages pages) and its totals. */
export async function readPhoenixWallet(address: string, opts: ReadOptions = {}): Promise<WalletHistory> {
  if (!SOLANA_ADDRESS.test(address)) throw new WalletError("invalid", "That is not a Solana wallet address.");
  const fetchFn = opts.fetchFn ?? fetch;
  const now = opts.now ?? Date.now();
  const maxPages = opts.maxPages ?? MAX_PAGES;
  const deadline = performance.now() + (opts.budgetMs ?? BUDGET_MS);
  const left = () => deadline - performance.now();
  const base = `${PHOENIX_API}/v1/users/${address}`;
  // Every call ends by the deadline. The first try gets half the time left when that is enough for
  // a second; the second (after anything but a refused address) gets the rest. Whole milliseconds:
  // AbortSignal.timeout refuses fractions.
  const get = async <T>(url: string): Promise<T> => {
    for (let attempt = 0; ; attempt++) {
      const time = left();
      const timeoutMs = Math.floor(Math.max(300, Math.min(6_000, attempt === 0 && time > 2_000 ? time / 2 : time)));
      try {
        return await getJson<T>(fetchFn, url, { timeoutMs, retries: 0 });
      } catch (err) {
        if (attempt > 0 || (err instanceof HttpError && err.status === 400) || left() < 800) throw err;
        // After a refusal Phoenix asks to wait about 2 s: wait what the time allows.
        if (err instanceof HttpError && err.status === 429) await new Promise((resolve) => setTimeout(resolve, Math.floor(Math.min(1_500, left() - 800))));
      }
    }
  };

  const yearAgo = now - 365 * DAY;
  const totals =
    opts.totals === false
      ? Promise.resolve(null)
      : get<unknown>(`${base}/pnl?${new URLSearchParams({ resolution: "1d", startTime: String(yearAgo), endTime: String(now), limit: "400" })}`).then(
          (points) => toTotals(points, yearAgo),
          () => null,
        );
  const positions: WalletPosition[] = [];
  let truncated = false;
  let cursor: string | null = null;
  for (let page = 0; ; page++) {
    const qs = new URLSearchParams({ traderPdaIndex: "0", limit: String(PAGE_SIZE) });
    if (cursor) qs.set("cursor", cursor);
    let body: PositionsPage;
    try {
      body = await get<PositionsPage>(`${base}/positions?${qs}`);
    } catch (err) {
      if (err instanceof HttpError && err.status === 400) throw new WalletError("invalid", "Phoenix does not know this as a wallet address.");
      if (page === 0) throw new WalletError("unavailable", "Phoenix did not answer. Try again in a minute.");
      // Keep what was read; the rest is said to be missing.
      truncated = true;
      break;
    }
    for (const r of body.data ?? []) {
      const p = toPosition(r);
      if (p) positions.push(p);
    }
    if (!body.hasMore || !body.nextCursor) break;
    // A page takes up to a second: none is started without time for it.
    if (page + 1 >= maxPages || left() < 1_500) {
      truncated = true;
      break;
    }
    cursor = body.nextCursor;
  }
  // The totals are extra: they are not waited for past the deadline.
  return { address, positions, truncated, totals: await within(totals, Math.max(0, left())), readAt: now };
}
