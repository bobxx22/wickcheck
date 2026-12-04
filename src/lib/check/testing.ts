/** Builders for synthetic market data in tests. */
import { EMPTY_CARD, type CardFields, type Candle, type Series, type SourceId } from "./types";

export function card(fields: Partial<CardFields>): CardFields {
  return { ...EMPTY_CARD, ...fields };
}

/** Candles from consecutive [low, high] pairs starting at `start`. */
export function series(opts: {
  bars: [number, number][];
  start: number;
  res: number;
  source?: SourceId;
  kind?: Series["kind"];
  quote?: Series["quote"];
  label?: string;
  coverage?: { from: number; to: number } | null;
}): Series {
  const candles: Candle[] = opts.bars.map(([l, h], i) => ({ t: opts.start + i * opts.res, l, h, o: (l + h) / 2, c: (l + h) / 2 }));
  const end = opts.start + opts.bars.length * opts.res;
  const source = opts.source ?? "coingecko";
  return {
    source,
    kind: opts.kind ?? (source === "coingecko" ? "aggregate" : "last"),
    resolutionMs: opts.res,
    quote: opts.quote ?? (source === "coingecko" ? "USD" : "USDT"),
    candles,
    coverage: opts.coverage === undefined ? { from: opts.start, to: end } : opts.coverage,
    label: opts.label ?? `${source} ${opts.kind ?? ""} ${opts.res / 60_000}m`.replace(/\s+/g, " "),
  };
}

/** Candles around a mid price path: each bar is mid ± halfWidth (fraction). */
export function path(mids: number[], halfWidth = 0.003): [number, number][] {
  return mids.map((m) => [m * (1 - halfWidth), m * (1 + halfWidth)]);
}

export function repeat(value: number, n: number): number[] {
  return Array.from({ length: n }, () => value);
}
