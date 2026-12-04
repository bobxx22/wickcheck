export type Side = "long" | "short";
export type MarginMode = "cross" | "isolated";
export type PriceLabel = "mark" | "last" | "current" | "close" | "index" | "other";
export type PositionStatus = "open" | "closed";

/**
 * The fields of a PnL card exactly as printed (after the user's corrections).
 * Numbers stay strings so the number of printed decimals is known; null = not on the card.
 */
export interface CardFields {
  platform: string | null;
  symbol: string | null;
  side: Side | null;
  leverage: string | null;
  marginMode: MarginMode | null;
  entryPrice: string | null;
  exitPrice: string | null;
  exitPriceLabel: PriceLabel | null;
  pnlPercent: string | null;
  pnlAmount: string | null;
  pnlCurrency: string | null;
  positionSize: string | null;
  margin: string | null;
  liquidationPrice: string | null;
  positionStatus: PositionStatus | null;
  datetimeText: string | null;
  timezoneText: string | null;
}

export const EMPTY_CARD: CardFields = {
  platform: null,
  symbol: null,
  side: null,
  leverage: null,
  marginMode: null,
  entryPrice: null,
  exitPrice: null,
  exitPriceLabel: null,
  pnlPercent: null,
  pnlAmount: null,
  pnlCurrency: null,
  positionSize: null,
  margin: null,
  liquidationPrice: null,
  positionStatus: null,
  datetimeText: null,
  timezoneText: null,
};

export type CheckId =
  | "math"
  | "pnl_amount"
  | "size_margin"
  | "liq_open"
  | "coin"
  | "exit_history"
  | "entry_before_exit"
  | "printed_time"
  | "liq_path"
  | "freshness";

/**
 * pass: consistent. fail: a clear contradiction. inconclusive: inside the grey zone of the data.
 * warn: worth a look but explainable. info: context only. skipped: inputs missing.
 */
export type CheckStatus = "pass" | "fail" | "inconclusive" | "warn" | "info" | "skipped";

export type Evidence =
  | { kind: "formula"; text: string }
  | {
      kind: "range";
      source: string;
      from: number;
      to: number;
      low: number;
      high: number;
      price: number;
      note?: string;
    }
  | { kind: "note"; text: string };

export interface CheckResult {
  id: CheckId;
  status: CheckStatus;
  title: string;
  summary: string;
  evidence: Evidence[];
}

export type Verdict = "mismatch" | "no_contradictions" | "not_enough_data";

export const VERDICT_LABEL: Record<Verdict, string> = {
  mismatch: "Doesn't match the market",
  no_contradictions: "No contradictions found",
  not_enough_data: "Not enough data",
};

/** One candle; t is the open time in ms UTC. */
export interface Candle {
  t: number;
  h: number;
  l: number;
  o?: number;
  c?: number;
}

export type SourceId = "coingecko" | "bybit" | "bingx" | "phoenix";

export interface Series {
  source: SourceId;
  /** aggregate = CoinGecko's cross-venue price; last / mark = one venue's contract. */
  kind: "aggregate" | "last" | "mark";
  resolutionMs: number;
  quote: "USD" | "USDT" | "USDC";
  /** Ascending by t. Gaps are allowed (no trades). */
  candles: Candle[];
  /** The span the source answered for. Outside it, "no candle" means "no data", never "no trade". */
  coverage: { from: number; to: number } | null;
  /** Human-readable name, e.g. "CoinGecko 1-hour candles". */
  label: string;
  /** Price samples without a high or low (CoinGecko's 5-minute points): they say "when", not "never". */
  points?: boolean;
  /** Starts at the coin's first price on the source: the whole history the source has. */
  sinceListing?: boolean;
}

export interface CoinAlternative {
  id: string;
  name: string;
  price: number | null;
  marketCap: number | null;
  plausible: boolean;
}

export interface CoinChoice {
  id: string;
  name: string;
  symbol: string;
  /**
   * only: the single coin with this ticker. price: the only one whose price range fits the card.
   * market_cap: several fit, this one is far larger. venue: the venue maps its contract to it.
   * user: picked by the user. ambiguous: several fit and none clearly wins.
   */
  confidence: "only" | "price" | "market_cap" | "venue" | "user" | "ambiguous";
  alternatives: CoinAlternative[];
}

export interface VenueData {
  id: Exclude<SourceId, "coingecko">;
  symbol: string;
  series: Series[];
}

export interface MarketData {
  coin: CoinChoice | null;
  /** Contract units per coin, e.g. 1000 for 1000PEPEUSDT. Card prices are divided by it for CoinGecko. */
  multiplier: number;
  /** CoinGecko series, any resolutions. */
  aggregate: Series[];
  /** USD per USDT (tether), to put USDT card prices on CoinGecko's USD scale. */
  usdtUsd: Series | null;
  venue: VenueData | null;
  notes: string[];
}

export const EMPTY_MARKET: MarketData = {
  coin: null,
  multiplier: 1,
  aggregate: [],
  usdtUsd: null,
  venue: null,
  notes: [],
};

export interface CheckOptions {
  /** Current time, ms UTC. Passed in so results are reproducible. */
  now: number;
  /** When the user saw the post, ms UTC: the latest moment it can have been. */
  postSeenAt?: number | null;
  /**
   * The earliest moment, when the user named a day rather than a minute ("yesterday"). Claims that
   * the screenshot is older than the post are measured from it, claims that it is fresh from postSeenAt.
   */
  postSeenFrom?: number | null;
  /** Known from elsewhere (for example a wallet's fills). */
  entryTime?: number | null;
  exitTime?: number | null;
}

export interface Episode {
  start: number;
  end: number;
  source: SourceId;
  seriesLabel: string;
  resolutionMs: number;
  /** Relative distance between the printed price and the closest candle in the episode (0 = inside). */
  distance: number;
}

/** One set of candles the chart can show: intervals are built from it in the browser. */
export interface ChartView {
  source: string;
  resolutionMs: number;
  candles: Candle[];
  /** A card price times this is the same price on this view's scale (USDT to USD, per coin). */
  factor: number;
}

export interface ChartData {
  source: string;
  resolutionMs: number;
  /** Candles around the moment the market was last at the card's price (the first view's scale). */
  candles: Candle[];
  /** price: on the first view's scale; value: the card's own number. */
  markers: { label: string; price: number; value: number; t: number | null }[];
  /** The first is the one the candles above come from; the others are finer or coarser. */
  views: ChartView[];
}

export interface CheckReport {
  verdict: Verdict;
  verdictLabel: string;
  reasons: string[];
  /** The main answer: when the market was last at the card's prices. */
  lastSeen: { exit: Episode | null; entryBefore: Episode | null; reference: number } | null;
  checks: CheckResult[];
  chart: ChartData | null;
  disclaimer: string;
  sources: string[];
}
