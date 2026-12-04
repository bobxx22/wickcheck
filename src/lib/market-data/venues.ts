/**
 * A venue's own candles for the contract printed on the card: 1-minute last and mark prices.
 * All three answer HTTP 200 for most errors, so the body's status code is checked, and an empty
 * answer means "no data", never "no trades".
 */
import { HOUR, MINUTE } from "../check/market";
import type { ParsedSymbol } from "../check/parse";
import type { Candle, Series } from "../check/types";
import { cached, getJson, type Cache, type FetchLike } from "./http";

export type VenueId = "bybit" | "bingx" | "phoenix";
export type Interval = "1m" | "1h";

export const VENUE_NAME: Record<VenueId, string> = { bybit: "Bybit", bingx: "BingX", phoenix: "Phoenix" };

export function venueFromPlatform(platform: string | null | undefined): VenueId | null {
  if (!platform) return null;
  if (/bybit/i.test(platform)) return "bybit";
  if (/bing\s*x/i.test(platform)) return "bingx";
  if (/phoenix/i.test(platform)) return "phoenix";
  return null;
}

/** The venue's own name for the contract: BTCUSDT on Bybit, BTC-USDT on BingX, BTC on Phoenix. */
export function venueSymbol(venue: VenueId, s: ParsedSymbol): string {
  const prefix = s.multiplier === 1 ? "" : s.multiplier === 1e6 ? "1M" : String(s.multiplier);
  const raw = s.raw.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const shibStyle = s.multiplier === 1000 && raw.startsWith(`${s.base}1000`);
  const coin = shibStyle ? `${s.base}1000` : `${prefix}${s.base}`;
  const quote = s.quote && s.quote !== "OTHER" ? s.quote : "USDT";
  if (venue === "bybit") return `${coin}${quote}`;
  if (venue === "bingx") return `${coin}-${quote}`;
  return s.base;
}

export interface VenueRequest {
  venue: VenueId;
  symbol: string;
  interval: Interval;
  from: number;
  to: number;
}

const RES: Record<Interval, number> = { "1m": MINUTE, "1h": HOUR };

function label(venue: VenueId, symbol: string, interval: Interval, kind: "last" | "mark", from: number): string {
  const size = interval === "1m" ? "1-minute" : "1-hour";
  return `${VENUE_NAME[venue]} ${symbol} ${size} ${kind} price from ${new Date(from).toISOString().slice(0, 16).replace("T", " ")}`;
}

function build(req: VenueRequest, kind: "last" | "mark", candles: Candle[], now: number): Series | null {
  const res = RES[req.interval];
  const sorted = candles.filter((c) => c.t >= req.from - res && c.t <= req.to).sort((a, b) => a.t - b.t);
  const dedup = sorted.filter((c, i) => i === 0 || c.t !== sorted[i - 1]!.t);
  if (dedup.length === 0) return null;
  // If the first candle starts well after the requested start, history begins there (listing date
  // or the venue's retention), so coverage starts there too.
  const coverageFrom = dedup[0]!.t <= req.from + res ? req.from : dedup[0]!.t;
  return {
    source: req.venue,
    kind,
    resolutionMs: res,
    quote: req.venue === "phoenix" ? "USDC" : "USDT",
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
    if (rows.length < limit) break;
    const oldest = Math.min(...rows.map((c) => c.t));
    end = oldest - res;
  }
  return out;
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
  async candles(req: VenueRequest): Promise<{ last: Series | null; mark: Series | null }> {
    const key = `venue:${req.venue}:${req.symbol}:${req.interval}:${req.from}:${req.to}`;
    return cached(this.opts.cache, key, this.ttl(req), async () => {
      if (req.venue === "phoenix") return this.phoenix(req);
      const [last, mark] = await Promise.all([this.one(req, "last"), this.one(req, "mark")]);
      return { last, mark };
    });
  }

  private async one(req: VenueRequest, kind: "last" | "mark"): Promise<Series | null> {
    const candles = req.venue === "bybit" ? await this.bybit(req, kind) : await this.bingx(req, kind);
    return candles ? build(req, kind, candles, this.now()) : null;
  }

  private bybit(req: VenueRequest, kind: "last" | "mark"): Promise<Candle[] | null> {
    const path = kind === "mark" ? "/v5/market/mark-price-kline" : "/v5/market/kline";
    return pageBackwards(req, 1000, async (from, to) => {
      const qs = new URLSearchParams({ category: "linear", symbol: req.symbol, interval: req.interval === "1m" ? "1" : "60", start: String(from), end: String(to), limit: "1000" });
      const body = await getJson<BybitResp>(this.fetchFn, `https://api.bybit.com${path}?${qs}`);
      if (body.retCode !== 0 || !body.result?.list) return null;
      return body.result.list.map((r) => ({ t: Number(r[0]), o: Number(r[1]), h: Number(r[2]), l: Number(r[3]), c: Number(r[4]) }));
    });
  }

  private bingx(req: VenueRequest, kind: "last" | "mark"): Promise<Candle[] | null> {
    const path = kind === "mark" ? "/openApi/swap/v1/market/markPriceKlines" : "/openApi/swap/v3/quote/klines";
    const limit = req.interval === "1m" ? 1440 : 1000;
    return pageBackwards(req, limit, async (from, to) => {
      const qs = new URLSearchParams({ symbol: req.symbol, interval: req.interval, startTime: String(from), endTime: String(to), limit: String(limit) });
      const body = await getJson<BingxResp>(this.fetchFn, `https://open-api.bingx.com${path}?${qs}`);
      if (body.code !== 0 || !Array.isArray(body.data)) return null;
      return body.data.map((r) => ({ t: Number(r.time ?? r.openTime), o: Number(r.open), h: Number(r.high), l: Number(r.low), c: Number(r.close) }));
    });
  }

  private async phoenix(req: VenueRequest): Promise<{ last: Series | null; mark: Series | null }> {
    const res = RES[req.interval];
    const limit = 2500;
    const from = Math.max(req.from, req.to - (limit - 1) * res);
    const qs = new URLSearchParams({ timeframe: req.interval, startTime: String(from), endTime: String(req.to), limit: String(limit) });
    let rows: PhoenixRow[];
    try {
      rows = await getJson<PhoenixRow[]>(this.fetchFn, `https://perp-api.phoenix.trade/v1/candles/${encodeURIComponent(req.symbol)}?${qs}`, { retries: 1 });
    } catch {
      return { last: null, mark: null };
    }
    if (!Array.isArray(rows)) return { last: null, mark: null };
    const sub = { ...req, from };
    // Zero-trade candles are padding: they carry no traded price.
    const last = rows.filter((r) => (r.tradeCount ?? 0) > 0).map((r) => ({ t: r.time, o: r.open, h: r.high, l: r.low, c: r.close }));
    const mark = rows.filter((r) => r.markHigh != null && r.markLow != null).map((r) => ({ t: r.time, o: r.markOpen, h: r.markHigh!, l: r.markLow!, c: r.markClose }));
    const now = this.now();
    const lastSeries = build(sub, "last", last, now);
    // Trade candles have gaps where nothing traded; coverage still spans the request.
    if (lastSeries && rows.length) lastSeries.coverage = { from: Math.max(sub.from, Math.min(...rows.map((r) => r.time))), to: Math.min(req.to, now) };
    return { last: lastSeries, mark: build(sub, "mark", mark, now) };
  }

  /** The CoinGecko id Phoenix itself assigns to a market. */
  async phoenixCoinGeckoId(symbol: string): Promise<string | null> {
    return cached(this.opts.cache, `phoenix:market:${symbol}`, 24 * HOUR, async () => {
      try {
        const m = await getJson<{ metadata?: { coinGeckoId?: string | null } }>(
          this.fetchFn,
          `https://perp-api.phoenix.trade/v1/view/exchange/market/${encodeURIComponent(symbol)}`,
          { retries: 1 },
        );
        return m.metadata?.coinGeckoId ?? null;
      } catch {
        return null;
      }
    });
  }
}
