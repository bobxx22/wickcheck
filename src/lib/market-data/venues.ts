/**
 * A venue's own candles for the contract printed on the card: last and mark prices, by the minute,
 * the hour or the day. All three venues answer HTTP 200 for most errors, so the body's status code
 * is checked, and an empty answer means "no data", never "no trades".
 */
import { DAY, HOUR, MINUTE } from "../check/market";
import type { ParsedSymbol } from "../check/parse";
import type { Candle, Series } from "../check/types";
import { cached, getJson, type Cache, type FetchLike } from "./http";

export type VenueId = "bybit" | "bingx" | "phoenix";
export type Interval = "1m" | "1h" | "1d";

export const VENUE_NAME: Record<VenueId, string> = { bybit: "Bybit", bingx: "BingX", phoenix: "Phoenix" };

export function venueFromPlatform(platform: string | null | undefined): VenueId | null {
  if (!platform) return null;
  if (/bybit/i.test(platform)) return "bybit";
  if (/bing\s*x/i.test(platform)) return "bingx";
  if (/phoenix/i.test(platform)) return "phoenix";
  return null;
}

export interface VenueContract {
  symbol: string;
  /** Bybit's API needs the contract family: USDT-margined (linear) or coin-margined (inverse). */
  category: "linear" | "inverse";
}

/**
 * The venue's own name for the printed contract, keeping its multiplier as printed (1000000MOG,
 * SHIB1000, kBONK). Null when the card does not say which of the venue's contracts it is (a
 * missing quote can be a USDC perp on Bybit), so no other contract's candles are used.
 */
export function venueContract(venue: VenueId, s: ParsedSymbol): VenueContract | null {
  if (venue === "phoenix") return { symbol: s.kilo ? `k${s.base}` : s.printedBase, category: "linear" };
  if (venue === "bybit") {
    if (s.quote === "USDT") return { symbol: `${s.printedBase}USDT`, category: "linear" };
    if (s.quote === "USD") return { symbol: `${s.printedBase}USD`, category: "inverse" };
    return null;
  }
  return s.quote === "USDT" ? { symbol: `${s.printedBase}-USDT`, category: "linear" } : null;
}

export interface VenueRequest {
  venue: VenueId;
  symbol: string;
  category?: "linear" | "inverse";
  interval: Interval;
  from: number;
  to: number;
}

const RES: Record<Interval, number> = { "1m": MINUTE, "1h": HOUR, "1d": DAY };
const SIZE: Record<Interval, string> = { "1m": "1-minute", "1h": "1-hour", "1d": "daily" };
/** Earliest date asked for when a venue's whole history is wanted. */
const HISTORY_START = Date.UTC(2017, 0, 1);

function label(venue: VenueId, symbol: string, interval: Interval, kind: "last" | "mark", from: number): string {
  return `${VENUE_NAME[venue]} ${symbol} ${SIZE[interval]} ${kind} price from ${new Date(from).toISOString().slice(0, 16).replace("T", " ")}`;
}

function build(req: VenueRequest, kind: "last" | "mark", candles: Candle[], now: number): Series | null {
  const res = RES[req.interval];
  const sorted = candles.filter((c) => Number.isFinite(c.h) && Number.isFinite(c.l) && c.t >= req.from - res && c.t <= req.to).sort((a, b) => a.t - b.t);
  const dedup = sorted.filter((c, i) => i === 0 || c.t !== sorted[i - 1]!.t);
  if (dedup.length === 0) return null;
  // If the first candle starts well after the requested start, history begins there (listing date
  // or the venue's retention), so coverage starts there too.
  const coverageFrom = dedup[0]!.t <= req.from + res ? req.from : dedup[0]!.t;
  return {
    source: req.venue,
    kind,
    resolutionMs: res,
    quote: req.venue === "phoenix" ? "USDC" : req.category === "inverse" ? "USD" : "USDT",
    candles: dedup,
    coverage: { from: coverageFrom, to: Math.min(req.to, now) },
    label: label(req.venue, req.symbol, req.interval, kind, req.from),
  };
}

type BybitResp = { retCode: number; retMsg: string; result?: { list?: string[][] } };
type BingxRow = { open: string; close: string; high: string; low: string; time?: number; openTime?: number };
type BingxResp = { code: number; msg?: string; data?: BingxRow[] };
type PhoenixRow = { time: number; low: number; high: number; open: number; close: number; markLow?: number; markHigh?: number; markOpen?: number; markClose?: number; tradeCount?: number | null };

/** Page backwards from `to` until `from`, since every venue returns the newest candles first. */
async function pageBackwards(
  req: VenueRequest,
  limit: number,
  fetchPage: (from: number, to: number) => Promise<Candle[] | null>,
): Promise<Candle[] | null> {
  const res = RES[req.interval];
  const out: Candle[] = [];
  let end = req.to;
  for (let page = 0; page < 6 && end > req.from; page++) {
    const rows = await fetchPage(req.from, end);
    if (rows == null) return page === 0 ? null : out;
    out.push(...rows);
    if (rows.length < limit || rows.length === 0) break;
    const oldest = Math.min(...rows.map((c) => c.t));
    end = oldest - res;
  }
  return out;
}

export interface CandlePair {
  last: Series | null;
  mark: Series | null;
}

export class VenueClient {
  private readonly fetchFn: FetchLike;

  constructor(private readonly opts: { fetch?: FetchLike; cache?: Cache; clock?: () => number } = {}) {
    this.fetchFn = opts.fetch ?? fetch;
  }

  private now(): number {
    return (this.opts.clock ?? Date.now)();
  }

  private ttl(req: VenueRequest): number {
    // Closed history never changes; the recent end does.
    return req.to < this.now() - 2 * HOUR ? 12 * HOUR : 2 * MINUTE;
  }

  /** Last-price and mark-price series for the request (null when the venue has no data). */
  async candles(req: VenueRequest): Promise<CandlePair> {
    const key = `venue:${req.venue}:${req.category ?? "linear"}:${req.symbol}:${req.interval}:${req.from}:${req.to}`;
    return cached(
      this.opts.cache,
      key,
      this.ttl(req),
      async () => {
        if (req.venue === "phoenix") return this.phoenix(req);
        const [last, mark] = await Promise.all([this.one(req, "last"), this.one(req, "mark")]);
        return { last, mark };
      },
      // An empty or failed answer is not kept: the next check asks again.
      (v) => v.last != null || v.mark != null,
    );
  }

  /** The contract's daily candles since the venue listed it: every wick that venue printed. */
  async sinceListing(venue: VenueId, contract: VenueContract, now: number): Promise<CandlePair> {
    const to = Math.ceil(now / DAY) * DAY;
    const pair = await this.candles({ venue, symbol: contract.symbol, category: contract.category, interval: "1d", from: HISTORY_START, to });
    const mark = (s: Series | null): Series | null => (s ? { ...s, sinceListing: true, label: `${VENUE_NAME[venue]} ${contract.symbol} daily ${s.kind} price since listing` } : null);
    return { last: mark(pair.last), mark: mark(pair.mark) };
  }

  private async one(req: VenueRequest, kind: "last" | "mark"): Promise<Series | null> {
    const candles = req.venue === "bybit" ? await this.bybit(req, kind) : await this.bingx(req, kind);
    return candles ? build(req, kind, candles, this.now()) : null;
  }

  private bybit(req: VenueRequest, kind: "last" | "mark"): Promise<Candle[] | null> {
    const path = kind === "mark" ? "/v5/market/mark-price-kline" : "/v5/market/kline";
    const interval = req.interval === "1m" ? "1" : req.interval === "1h" ? "60" : "D";
    return pageBackwards(req, 1000, async (from, to) => {
      const qs = new URLSearchParams({ category: req.category ?? "linear", symbol: req.symbol, interval, start: String(from), end: String(to), limit: "1000" });
      const body = await getJson<BybitResp>(this.fetchFn, `https://api.bybit.com${path}?${qs}`, { timeoutMs: 5000, retries: 1 });
      if (body.retCode !== 0 || !body.result?.list) return null;
      return body.result.list.map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }));
    });
  }

  private bingx(req: VenueRequest, kind: "last" | "mark"): Promise<Candle[] | null> {
    const path = kind === "mark" ? "/openApi/swap/v1/market/markPriceKlines" : "/openApi/swap/v3/quote/klines";
    const limit = req.interval === "1m" ? 1440 : 1000;
    return pageBackwards(req, limit, async (from, to) => {
      const qs = new URLSearchParams({ symbol: req.symbol, interval: req.interval, startTime: String(from), endTime: String(to), limit: String(limit) });
      const body = await getJson<BingxResp>(this.fetchFn, `https://open-api.bingx.com${path}?${qs}`, { timeoutMs: 5000, retries: 1 });
      if (body.code !== 0 || !Array.isArray(body.data)) return null;
      return body.data.map((r) => ({ t: Number(r.time ?? r.openTime), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close) }));
    });
  }

  private async phoenix(req: VenueRequest): Promise<CandlePair> {
    const res = RES[req.interval];
    const limit = 2500;
    const from = Math.max(req.from, req.to - (limit - 1) * res);
    const qs = new URLSearchParams({ timeframe: req.interval, startTime: String(from), endTime: String(req.to), limit: String(limit) });
    let rows: PhoenixRow[];
    try {
      rows = await getJson<PhoenixRow[]>(this.fetchFn, `https://perp-api.phoenix.trade/v1/candles/${encodeURIComponent(req.symbol)}?${qs}`, { timeoutMs: 5000, retries: 1 });
    } catch {
      return { last: null, mark: null };
    }
    if (!Array.isArray(rows)) return { last: null, mark: null };
    const sub = { ...req, from };
    // Zero-trade candles are padding: they carry no traded price (and the daily series is padded
    // back to 2020, before most markets existed).
    const traded = rows.filter((r) => (r.tradeCount ?? 0) > 0);
    const last = traded.map((r) => ({ t: r.time, o: r.open, h: r.high, l: r.low, c: r.close }));
    const markRows = req.interval === "1d" ? traded : rows;
    const mark = markRows.filter((r) => r.markHigh != null && r.markLow != null).map((r) => ({ t: r.time, o: r.markOpen, h: r.markHigh!, l: r.markLow!, c: r.markClose }));
    const now = this.now();
    const lastSeries = build(sub, "last", last, now);
    // Trade candles have gaps where nothing traded; coverage still spans the request.
    if (lastSeries && rows.length && req.interval !== "1d") {
      lastSeries.coverage = { from: Math.max(sub.from, Math.min(...rows.map((r) => r.time))), to: Math.min(req.to, now) };
    }
    return { last: lastSeries, mark: build(sub, "mark", mark, now) };
  }

  /** The CoinGecko id Phoenix itself assigns to a market. */
  async phoenixCoinGeckoId(symbol: string): Promise<string | null> {
    return cached(
      this.opts.cache,
      `phoenix:market:${symbol}`,
      24 * HOUR,
      async () => {
        try {
          const m = await getJson<{ metadata?: { coinGeckoId?: string | null } }>(
            this.fetchFn,
            `https://perp-api.phoenix.trade/v1/view/exchange/market/${encodeURIComponent(symbol)}`,
            { timeoutMs: 5000, retries: 1 },
          );
          return m.metadata?.coinGeckoId ?? null;
        } catch {
          return null;
        }
      },
      (v) => v != null,
    );
  }
}
