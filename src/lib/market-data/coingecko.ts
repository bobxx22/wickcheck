/**
 * CoinGecko Pro API. Prices always with precision=full: the default rounding (2 decimals above $1,
 * whole dollars for BTC) moves genuine prices outside their candle. Responses are cached for at
 * most 24 hours, as the API terms require.
 */
import { HOUR } from "../check/market";
import type { Candle, Series } from "../check/types";
import { cached, getJson, type Cache, type FetchLike } from "./http";

export const COINGECKO_BASE = "https://pro-api.coingecko.com/api/v3";

export interface CoinRow {
  id: string;
  symbol: string;
  name: string;
  current_price: number | null;
  market_cap: number | null;
  total_volume?: number | null;
  ath: number | null;
  atl: number | null;
}

type OhlcRow = [number, number, number, number, number];
type ChartResponse = { prices?: [number, number][] };

export class CoinGeckoClient {
  private readonly fetchFn: FetchLike;

  constructor(
    private readonly opts: { apiKey: string; fetch?: FetchLike; cache?: Cache; clock?: () => number; baseUrl?: string },
  ) {
    this.fetchFn = opts.fetch ?? fetch;
  }

  private now(): number {
    return (this.opts.clock ?? Date.now)();
  }

  private get<T>(path: string, params: Record<string, string | number>, ttlMs: number): Promise<T> {
    const qs = new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)]));
    const url = `${this.opts.baseUrl ?? COINGECKO_BASE}${path}?${qs}`;
    return cached(this.opts.cache, `cg:${path}?${qs}`, ttlMs, () =>
      getJson<T>(this.fetchFn, url, { headers: { "x-cg-pro-api-key": this.opts.apiKey } }),
    );
  }

  /** Every coin that uses this ticker, largest first. */
  async coinsBySymbol(symbol: string): Promise<CoinRow[]> {
    const rows = await this.get<CoinRow[]>(
      "/coins/markets",
      { vs_currency: "usd", symbols: symbol.toLowerCase(), include_tokens: "all", per_page: 50, precision: "full" },
      HOUR,
    );
    return [...rows].sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
  }

  async coinsById(ids: string[]): Promise<CoinRow[]> {
    return this.get<CoinRow[]>("/coins/markets", { vs_currency: "usd", ids: ids.join(","), precision: "full" }, HOUR);
  }

  /** 1-hour candles for the last 90 days (one call). */
  async hourly90(id: string): Promise<Series> {
    const rows = await this.get<OhlcRow[]>(`/coins/${encodeURIComponent(id)}/ohlc`, { vs_currency: "usd", days: 90, interval: "hourly", precision: "full" }, 10 * 60_000);
    return toSeries(rows, "CoinGecko 1-hour candles", this.now());
  }

  /** The whole history since listing, in 4-day candles (one call). */
  async allHistory(id: string): Promise<Series> {
    const rows = await this.get<OhlcRow[]>(`/coins/${encodeURIComponent(id)}/ohlc`, { vs_currency: "usd", days: "max", precision: "full" }, 12 * HOUR);
    return { ...toSeries(rows, "CoinGecko candles since listing", this.now()), sinceListing: true };
  }

  /**
   * Prices every 5 minutes over the last 24 hours, the newest a minute or two old: they close the
   * gap after the last full hourly candle. Samples, not candles.
   */
  async recent5m(id: string): Promise<Series> {
    const body = await this.get<ChartResponse>(`/coins/${encodeURIComponent(id)}/market_chart`, { vs_currency: "usd", days: 1, precision: "full" }, 2 * 60_000);
    return pointsToSeries(body.prices ?? [], "CoinGecko 5-minute prices", this.now());
  }

  /** 1-hour candles for any window up to 31 days. */
  async hourlyRange(id: string, from: number, to: number): Promise<Series> {
    const rows = await this.get<OhlcRow[]>(
      `/coins/${encodeURIComponent(id)}/ohlc/range`,
      { vs_currency: "usd", from: Math.floor(from / 1000), to: Math.ceil(to / 1000), interval: "hourly", precision: "full" },
      12 * HOUR,
    );
    return toSeries(rows, `CoinGecko 1-hour candles from ${new Date(from).toISOString().slice(0, 13)}h`, this.now());
  }
}

/** Price samples [time, price] as a series of zero-width candles. */
export function pointsToSeries(points: [number, number][], label: string, now: number): Series {
  const sorted = [...points].filter((p) => Array.isArray(p) && Number.isFinite(p[1])).sort((a, b) => a[0] - b[0]);
  const gaps = sorted.slice(1).map((r, i) => r[0] - sorted[i]![0]);
  const res = gaps.length ? median(gaps) : 5 * 60_000;
  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  return {
    source: "coingecko",
    kind: "aggregate",
    resolutionMs: res,
    quote: "USD",
    candles: sorted.map(([t, price]) => ({ t, h: price, l: price, o: price, c: price })),
    coverage: first && last ? { from: first[0], to: Math.min(last[0], now) } : null,
    label,
    points: true,
  };
}

function median(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)] ?? 0;
}

/**
 * CoinGecko OHLC rows are [close time, open, high, low, close]. The spacing is measured, not taken
 * from the request: before 2018 an "hourly" range comes back daily.
 */
export function toSeries(rows: OhlcRow[], label: string, now: number): Series {
  const sorted = [...rows].filter((r) => Array.isArray(r) && r.length >= 5).sort((a, b) => a[0] - b[0]);
  const gaps = sorted.slice(1).map((r, i) => r[0] - sorted[i]![0]);
  const res = gaps.length ? median(gaps) : HOUR;
  const candles: Candle[] = sorted.map(([close, o, h, l, c]) => ({ t: close - res, o, h, l, c }));
  const first = candles[0];
  const last = sorted[sorted.length - 1];
  const resLabel = res >= 86_400_000 ? `${Math.round(res / 86_400_000)}-day` : res >= HOUR ? `${Math.round(res / HOUR)}-hour` : `${Math.round(res / 60_000)}-minute`;
  return {
    source: "coingecko",
    kind: "aggregate",
    resolutionMs: res,
    quote: "USD",
    candles,
    coverage: first && last ? { from: first.t, to: Math.min(last[0], now) } : null,
    label: label.includes("since listing") ? `CoinGecko ${resLabel} candles since listing` : label,
  };
}
