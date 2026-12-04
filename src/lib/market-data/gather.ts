/**
 * Fetches the candles one card needs, in three rounds: which coin (and the venue's recent hours),
 * CoinGecko's last 90 days, then only what the card calls for (older history, minute candles at
 * the end of the latest episode, candles around a printed date).
 */
import { DAY, HOUR, latestAcross, MINUTE, type Band } from "../check/market";
import { parseCard, type ParsedCard, type Printed } from "../check/parse";
import { priceContext } from "../check/run";
import { cardTimeHypotheses } from "../check/time";
import { EMPTY_MARKET, type CardFields, type CoinChoice, type MarketData, type Series } from "../check/types";
import type { CoinGeckoClient, CoinRow } from "./coingecko";
import { VENUE_NAME, venueFromPlatform, venueSymbol, type VenueClient, type VenueId } from "./venues";

export interface GatherDeps {
  coingecko: CoinGeckoClient | null;
  venues: VenueClient | null;
  now: number;
}

export interface GatherOptions {
  /** A coin the user picked when the ticker is shared. */
  coinId?: string | null;
  postSeenAt?: number | null;
}

/** How far back a venue's hourly candles are fetched by default (one call on every venue). */
const VENUE_RECENT = 41 * DAY;

async function safe<T>(notes: string[], what: string, fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (err) {
    notes.push(`${what} did not answer (${err instanceof Error ? err.message : "error"}).`);
    return null;
  }
}

const band = (x: Printed): Band => ({ lo: x.value - x.halfStep, hi: x.value + x.halfStep });

/**
 * Pick the coin for a ticker. A coin is plausible when the card's prices lie inside its all-time
 * range; the price, not the size, settles shared tickers (BTW: Bitway at 2.2 vs a token at 0.00003).
 */
export function chooseCoin(rows: CoinRow[], cardPrices: number[]): CoinChoice | null {
  if (!rows.length) return null;
  const plausible = (r: CoinRow) => {
    if (!cardPrices.length) return true;
    if (r.ath != null && r.atl != null && r.ath > 0) return cardPrices.every((x) => x >= r.atl! * 0.5 && x <= r.ath! * 1.5);
    if (r.current_price != null && r.current_price > 0) return cardPrices.every((x) => x / r.current_price! < 20 && r.current_price! / x < 20);
    return false;
  };
  const sorted = [...rows].sort((a, b) => (b.market_cap ?? 0) - (a.market_cap ?? 0));
  const alternatives = sorted.slice(0, 8).map((r) => ({ id: r.id, name: r.name, price: r.current_price, marketCap: r.market_cap, plausible: plausible(r) }));
  const pick = (r: CoinRow, confidence: CoinChoice["confidence"]): CoinChoice => ({
    id: r.id,
    name: r.name,
    symbol: r.symbol.toUpperCase(),
    confidence,
    alternatives,
  });
  const fits = sorted.filter(plausible);
  if (sorted.length === 1) return pick(sorted[0]!, fits.length ? "only" : "ambiguous");
  if (fits.length === 1) return pick(fits[0]!, "price");
  if (fits.length === 0) return pick(sorted[0]!, "ambiguous");
  const [a] = fits as [CoinRow];
  return pick(a, fits.slice(1).every((b) => dominates(a, b)) ? "market_cap" : "ambiguous");
}

/**
 * A coin is safely the one meant when it is ten times larger than the other by market cap, or by
 * trading volume when the other has no market cap. A missing number is not a small one: new coins
 * often show a market cap of 0.
 */
function dominates(a: CoinRow, b: CoinRow): boolean {
  const known = (x: number | null | undefined): x is number => x != null && x > 0;
  if (known(b.market_cap)) return known(a.market_cap) && a.market_cap >= 10 * b.market_cap;
  if (b.total_volume === 0) return known(a.total_volume) || known(a.market_cap);
  if (known(b.total_volume)) return known(a.total_volume) && a.total_volume >= 10 * b.total_volume;
  return false;
}

async function resolveCoin(
  p: ParsedCard,
  venueId: VenueId | null,
  vSymbol: string | null,
  opts: GatherOptions,
  deps: GatherDeps,
): Promise<{ coin: CoinChoice | null; multiplier: number }> {
  const cg = deps.coingecko!;
  const symbol = p.symbol!;
  const prices = (m: number) => [p.entry, p.exit].filter((x): x is Printed => x != null).map((x) => x.value / m);
  if (opts.coinId) {
    const [r] = await cg.coinsById([opts.coinId]);
    return {
      coin: r ? { id: r.id, name: r.name, symbol: r.symbol.toUpperCase(), confidence: "user", alternatives: [] } : null,
      multiplier: symbol.multiplier,
    };
  }
  let multiplier = symbol.multiplier;
  let rows = await cg.coinsBySymbol(symbol.base);
  if (!rows.length && multiplier !== 1) {
    // Some coins really are called 1000-something.
    rows = await cg.coinsBySymbol(`${multiplier === 1e6 ? "1M" : multiplier}${symbol.base}`);
    multiplier = 1;
  }
  if (venueId === "phoenix" && deps.venues && vSymbol) {
    const id = await deps.venues.phoenixCoinGeckoId(vSymbol);
    if (id) {
      const r = rows.find((x) => x.id === id) ?? (await cg.coinsById([id]))[0];
      const base = chooseCoin(rows.length ? rows : r ? [r] : [], prices(multiplier));
      if (r) return { coin: { id: r.id, name: r.name, symbol: r.symbol.toUpperCase(), confidence: "venue", alternatives: base?.alternatives ?? [] }, multiplier };
    }
  }
  return { coin: chooseCoin(rows, prices(multiplier)), multiplier };
}

export async function gatherMarketData(card: CardFields, opts: GatherOptions, deps: GatherDeps): Promise<MarketData> {
  const p = parseCard(card);
  const notes: string[] = [];
  if (!p.symbol || (!p.entry && !p.exit)) return { ...EMPTY_MARKET, notes: ["No ticker or prices to look up."] };
  if (p.symbol.quote === "OTHER") {
    return { ...EMPTY_MARKET, notes: [`${p.symbol.raw} is not quoted in dollars; only USD, USDT and USDC contracts are checked.`] };
  }
  if (!deps.coingecko && !deps.venues) return { ...EMPTY_MARKET, notes: ["No market data source is configured."] };
  const now = deps.now;
  // Request bounds on whole minutes and hours, so repeated checks hit the cache.
  const nowMin = Math.ceil(now / MINUTE) * MINUTE;
  const floorHour = (t: number) => Math.floor(t / HOUR) * HOUR;
  const floorMin = (t: number) => Math.floor(t / MINUTE) * MINUTE;
  const venueId = venueFromPlatform(card.platform);
  const vSymbol = venueId ? venueSymbol(venueId, p.symbol) : null;
  const venueName = venueId ? VENUE_NAME[venueId] : "";

  // Round 1: the coin, and the venue's recent hourly candles.
  const [resolved, recent] = await Promise.all([
    deps.coingecko ? safe(notes, "CoinGecko", () => resolveCoin(p, venueId, vSymbol, opts, deps)) : Promise.resolve(null),
    venueId && deps.venues
      ? safe(notes, venueName, () => deps.venues!.candles({ venue: venueId, symbol: vSymbol!, interval: "1h", from: floorHour(now - VENUE_RECENT), to: nowMin }))
      : Promise.resolve(null),
  ]);
  const coin = resolved?.coin ?? null;
  if (deps.coingecko && resolved && !coin) notes.push(`${p.symbol.base} was not found on CoinGecko.`);

  // Round 2: CoinGecko's last 90 days, and tether to put USDT prices on CoinGecko's USD scale.
  const needsTether = p.symbol.quote !== "USD" && p.symbol.quote !== "USDC";
  const [hourly, tether] = await Promise.all([
    coin && deps.coingecko ? safe(notes, "CoinGecko", () => deps.coingecko!.hourly90(coin.id)) : Promise.resolve(null),
    coin && deps.coingecko && needsTether ? safe(notes, "CoinGecko", () => deps.coingecko!.hourly90("tether")) : Promise.resolve(null),
  ]);
  const aggregate: Series[] = hourly ? [hourly] : [];
  const venueSeries: Series[] = [recent?.last, recent?.mark].filter((s): s is Series => s != null);
  const data: MarketData = {
    coin,
    multiplier: resolved?.multiplier ?? p.symbol.multiplier,
    aggregate,
    usdtUsd: tether,
    venue: venueId ? { id: venueId, symbol: vSymbol!, series: venueSeries } : null,
    notes,
  };
  if (venueId && !venueSeries.length) notes.push(`${venueName} returned no candles for ${vSymbol}.`);
  const pc = priceContext(data, p.symbol.quote);
  const tasks: Promise<unknown>[] = [];
  const addVenue = (pair: { last: Series | null; mark: Series | null } | null) => {
    for (const s of [pair?.last, pair?.mark]) if (s) venueSeries.push(s);
  };

  // Round 3a: the whole history when a price is not in the last 90 days, and the 5-minute prices
  // after the last full hour when the exit is not in the candles (it may be from the last minutes).
  if (hourly && coin && deps.coingecko) {
    const exitEp = p.exit ? latestAcross([hourly], band(p.exit), pc, now) : null;
    const entryEp = p.entry ? latestAcross([hourly], band(p.entry), pc, exitEp?.end ?? now) : null;
    if ((p.exit && !exitEp) || (p.entry && !entryEp)) {
      tasks.push(safe(notes, "CoinGecko", () => deps.coingecko!.allHistory(coin.id)).then((s) => s && aggregate.push(s)));
    }
    if (p.exit && !exitEp) {
      tasks.push(safe(notes, "CoinGecko", () => deps.coingecko!.recent5m(coin.id)).then((s) => s && s.candles.length > 0 && aggregate.push(s)));
    }
  }

  // Round 3b: the venue's minute candles at the end of the latest episode (now and before the post).
  if (venueId && deps.venues && p.exit) {
    const venues = deps.venues;
    const exit = p.exit;
    const refs = [...new Set([now, opts.postSeenAt].filter((x): x is number => x != null))];
    for (const ref of refs) {
      tasks.push(
        (async () => {
          let ep = venueSeries.length ? latestAcross([...venueSeries], band(exit), pc, ref) : null;
          if (!ep && hourly) {
            const cgEp = latestAcross([hourly], band(exit), pc, ref);
            if (cgEp && cgEp.end < now - VENUE_RECENT + DAY) {
              const around = await safe(notes, venueName, () =>
                venues.candles({ venue: venueId, symbol: vSymbol!, interval: "1h", from: floorHour(cgEp.start - 3 * DAY), to: Math.min(nowMin, floorHour(cgEp.end + DAY)) }),
              );
              addVenue(around);
              const fresh = [around?.last, around?.mark].filter((s): s is Series => s != null);
              ep = fresh.length ? latestAcross(fresh, band(exit), pc, ref) : null;
            }
          }
          if (ep && ep.resolutionMs > MINUTE) {
            addVenue(await safe(notes, venueName, () => venues.candles({ venue: venueId, symbol: vSymbol!, interval: "1m", from: floorMin(ep.end - HOUR), to: Math.min(nowMin, ep.end) })));
          }
        })(),
      );
    }
  }

  // Round 3c: candles around every reading of a printed date (every year it could be from).
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, opts.postSeenAt ?? now, opts.postSeenAt != null);
  if (readings && (p.exit || p.entry)) {
    const hyps = readings.hyps;
    const spans = new Map<string, { from: number; to: number }>();
    for (const h of hyps) {
      const key = `${h.parts.year}-${h.parts.month}-${h.parts.day}`;
      const s = spans.get(key) ?? { from: Infinity, to: -Infinity };
      spans.set(key, { from: Math.min(s.from, h.start - 10 * MINUTE), to: Math.max(s.to, h.end + 10 * MINUTE) });
    }
    for (const raw of spans.values()) {
      const span = { from: floorMin(raw.from), to: Math.min(nowMin, floorMin(raw.to) + MINUTE) };
      const to = span.to;
      if (coin && deps.coingecko && hourly?.coverage && span.from < hourly.coverage.from + HOUR) {
        tasks.push(safe(notes, "CoinGecko", () => deps.coingecko!.hourlyRange(coin.id, span.from - HOUR, to + HOUR)).then((s) => s && aggregate.push(s)));
      }
      // Venues keep minute history for about a year (BingX: 368 days); older spans would come back empty.
      if (venueId && deps.venues && span.from > now - 400 * DAY) {
        tasks.push(safe(notes, venueName, () => deps.venues!.candles({ venue: venueId, symbol: vSymbol!, interval: "1m", from: span.from, to })).then(addVenue));
      }
    }
  }

  await Promise.all(tasks);
  return data;
}
