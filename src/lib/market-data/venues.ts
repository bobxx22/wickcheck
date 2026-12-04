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

interface Paged {
  candles: Candle[];
  /** Every page answered and the paging reached the start of the request or of the history. */
  complete: boolean;
}

/** Page backwards from `to` until `from`, since every venue returns the newest candles first. */
async function pageBackwards(req: VenueRequest, limit: number, fetchPage: (from: number, to: number) => Promise<Candle[] | null>): Promise<Paged | null> {
  const res = RES[req.interval];
  const out: Candle[] = [];
  let end = req.to;
  for (let page = 0; page < 6; page++) {
    if (end <= req.from) return { candles: out, complete: true };
    const rows = await fetchPage(req.from, end);
    if (rows == null) return page === 0 ? null : { candles: out, complete: false };
    out.push(...rows);
    if (rows.length < limit || rows.length === 0) return { candles: out, complete: true };
    const oldest = Math.min(...rows.map((c) => c.t));
    end = oldest - res;
  }
  // Six full pages and still not at the start: the history is longer than what was read.
  return { candles: out, complete: end <= req.from };
}

export interface CandlePair {
  last: Series | null;
  mark: Series | null;
  /** Both series were read to the start of the request or of the venue's history. */
  complete?: boolean;
  /** One of the two requests failed (an error, or an error code inside an answer). */
  failed?: boolean;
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
        return { last: last?.series ?? null, mark: mark?.series ?? null, complete: !!last?.complete && !!mark?.complete, failed: last == null || mark == null };
      },
      // A failed half is not kept: it would hide its wicks, or the mark price, for hours.
      (v) => (req.venue === "phoenix" ? v.last != null || v.mark != null : v.last != null && !v.failed),
    );
  }

  /**
   * The contract's daily candles since the venue listed it: every wick that venue printed. Flagged
   * "since listing" only when every page answered, so a cut-short history is never taken as whole.
   */
  async sinceListing(venue: VenueId, contract: VenueContract, now: number): Promise<CandlePair> {
    const to = Math.ceil(now / DAY) * DAY;
    const pair = await this.candles({ venue, symbol: contract.symbol, category: contract.category, interval: "1d", from: HISTORY_START, to });
    const whole = pair.complete === true;
    const mark = (s: Series | null): Series | null =>
      s ? { ...s, sinceListing: whole, label: `${VENUE_NAME[venue]} ${contract.symbol} daily ${s.kind} price ${whole ? "since listing" : `from ${new Date(s.candles[0]!.t).toISOString().slice(0, 10)}`}` } : null;
    return { last: mark(pair.last), mark: mark(pair.mark), complete: whole };
  }

  private async one(req: VenueRequest, kind: "last" | "mark"): Promise<{ series: Series | null; complete: boolean } | null> {
    const paged = req.venue === "bybit" ? await this.bybit(req, kind) : await this.bingx(req, kind);
    return paged ? { series: build(req, kind, paged.candles, this.now()), complete: paged.complete } : null;
  }

  private bybit(req: VenueRequest, kind: "last" | "mark"): Promise<Paged | null> {
    const path = kind === "mark" ? "/v5/market/mark-price-kline" : "/v5/market/kline";
    const interval = req.interval === "1m" ? "1" : req.interval === "1h" ? "60" : "D";
    return pageBackwards(req, 1000, async (from, to) => {
      const qs = new URLSearchParams({ category: req.category ?? "linear", symbol: req.symbol, interval, start: String(from), end: String(to), limit: "1000" });
      const body = await getJson<BybitResp>(this.fetchFn, `https://api.bybit.com${path}?${qs}`, { timeoutMs: 5000, retries: 1 });
      if (body.retCode !== 0 || !body.result?.list) return null;
      return body.result.list.map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }));
    });
  }

  private bingx(req: VenueRequest, kind: "last" | "mark"): Promise<Paged | null> {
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
    // One call: complete when it reached the requested start, returned less than a full page, or
    // the first trade comes well after the start of the padded answer.
    const complete = from <= req.from || rows.length < limit || (traded.length > 0 && traded[0]!.time > from + res);
    return { last: lastSeries, mark: build(sub, "mark", mark, now), complete };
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
