/**
 * Fetches the candles one card needs, in three rounds: which coin (and the venue's recent hours),
 * CoinGecko's last 90 days, then only what the card calls for (older history, the venue's whole
 * daily history, minute candles at the end of the latest episode, candles around a printed date).
 * The whole gathering has a time budget; a source that is too slow is left out with a note.
 */
import { DAY, HOUR, latestAcross, MINUTE, type Band } from "../check/market";
import { parseCard, type ParsedCard, type Printed } from "../check/parse";
import { priceContext } from "../check/run";
import { cardTimeHypotheses } from "../check/time";
import { EMPTY_MARKET, type CardFields, type CoinChoice, type MarketData, type Series } from "../check/types";
import type { CoinGeckoClient, CoinRow } from "./coingecko";
import { VENUE_NAME, venueContract, venueFromPlatform, type CandlePair, type VenueClient, type VenueContract, type VenueId } from "./venues";

export interface GatherDeps {
  coingecko: CoinGeckoClient | null;
  venues: VenueClient | null;
  now: number;
  /** Wall-clock budget for the whole gathering, in ms (the route itself has 20 s). */
  budgetMs?: number;
}

export interface GatherOptions {
  /** A coin the user picked when the ticker is shared. */
  coinId?: string | null;
  postSeenAt?: number | null;
  /** A trade's known opening and closing times (from a wallet): candles over the whole trade. */
  known?: { from: number; to: number } | null;
}

/** How far back a venue's hourly candles are fetched by default (one call on every venue). */
const VENUE_RECENT = 41 * DAY;
const DEFAULT_BUDGET_MS = 12_000;

const band = (x: Printed): Band => ({ lo: x.value - x.halfStep, hi: x.value + x.halfStep });

/**
 * The card's prices fit the coin's all-time range (generously: a perp can wick past it). A coin with
 * no price data cannot be ruled out, so it counts as plausible: it keeps another coin from being
 * picked "by price" alone.
 */
export function plausibleFor(r: CoinRow, cardPrices: number[]): boolean {
  if (!cardPrices.length) return true;
  if (r.ath != null && r.atl != null && r.ath > 0) return cardPrices.every((x) => x >= r.atl! * 0.5 && x <= r.ath! * 1.5);
  if (r.current_price != null && r.current_price > 0) return cardPrices.every((x) => x / r.current_price! < 20 && r.current_price! / x < 20);
  return true;
}

/**
 * Pick the coin for a ticker. A coin is plausible when the card's prices lie inside its all-time
 * range; the price, not the size, settles shared tickers (BTW: Bitway at 2.2 vs a token at 0.00003).
 */
export function chooseCoin(rows: CoinRow[], cardPrices: number[]): CoinChoice | null {
  if (!rows.length) return null;
  // Coins with data first: a token with no price, market cap or volume can make the choice
  // ambiguous, but is never the one picked when another coin has data.
  const hasData = (r: CoinRow) => [r.current_price, r.market_cap, r.total_volume].some((x) => x != null && x > 0);
  const sorted = [...rows].sort((a, b) => Number(hasData(b)) - Number(hasData(a)) || (b.market_cap ?? 0) - (a.market_cap ?? 0));
  const alternatives = sorted.slice(0, 8).map((r) => ({ id: r.id, name: r.name, price: r.current_price, marketCap: r.market_cap, plausible: plausibleFor(r, cardPrices) }));
  const pick = (r: CoinRow, confidence: CoinChoice["confidence"]): CoinChoice => ({
    id: r.id,
    name: r.name,
    symbol: r.symbol.toUpperCase(),
    confidence,
    alternatives,
  });
  const fits = sorted.filter((r) => plausibleFor(r, cardPrices));
  if (sorted.length === 1) return pick(sorted[0]!, fits.length && hasData(sorted[0]!) ? "only" : "ambiguous");
  // "By price" needs a price: a single fit with no data at all settles nothing.
  if (fits.length === 1) return pick(fits[0]!, hasData(fits[0]!) ? "price" : "ambiguous");
  if (fits.length === 0) return pick(sorted[0]!, "ambiguous");
  const [a] = fits as [CoinRow];
  if (!fits.slice(1).every((b) => dominates(a, b))) return pick(a, "ambiguous");
  // The large coin wins only if the card's prices are within its own range: a smaller coin whose
  // range does hold them (ABC Game at 2.6 against ABC Protocol, never above 2.0) means "ask".
  const inRange = (r: CoinRow) => r.ath != null && r.atl != null && cardPrices.every((x) => x >= r.atl! * 0.94 && x <= r.ath! * 1.06);
  if (!inRange(a) && fits.slice(1).some(inRange)) return pick(a, "ambiguous");
  // Nor when only a smaller coin trades near the card's prices today while the large one is far.
  const nearNow = (r: CoinRow, k: number) => r.current_price != null && r.current_price > 0 && cardPrices.every((x) => x / r.current_price! < k && r.current_price! / x < k);
  if (cardPrices.length && !nearNow(a, 3) && fits.slice(1).some((b) => nearNow(b, 1.5))) return pick(a, "ambiguous");
  return pick(a, "market_cap");
}

/**
 * A coin is safely the one meant when it is ten times larger than the other by market cap, or by
 * trading volume when the other has no market cap. A missing number is not a small one: new coins
 * often show a market cap of 0.
 */
function dominates(a: CoinRow, b: CoinRow): boolean {
  const known = (x: number | null | undefined): x is number => x != null && x > 0;
  // A token with no price, market cap or volume at all cannot be checked against anyway.
  if (!known(b.market_cap) && !known(b.total_volume) && !known(b.current_price)) return known(a.market_cap) || known(a.total_volume);
  if (known(b.market_cap)) return known(a.market_cap) && a.market_cap >= 10 * b.market_cap;
  if (b.total_volume === 0) return known(a.total_volume) || known(a.market_cap);
  if (known(b.total_volume)) return known(a.total_volume) && a.total_volume >= 10 * b.total_volume;
  return false;
}

/** A coin chosen by id (the user's pick, the venue's own id) is checked at the printed multiplier, then x1000 and x1e6. */
function multiplierFor(r: CoinRow, prices: number[], printed: number): number | null {
  for (const m of [printed, printed * 1e3, printed * 1e6]) if (plausibleFor(r, prices.map((x) => x / m))) return m;
  return null;
}

async function resolveCoin(
  p: ParsedCard,
  venueId: VenueId | null,
  contract: VenueContract | null,
  opts: GatherOptions,
  deps: GatherDeps,
): Promise<{ coin: CoinChoice | null; multiplier: number }> {
  const cg = deps.coingecko!;
  const symbol = p.symbol!;
  const raw = [p.entry, p.exit].filter((x): x is Printed => x != null).map((x) => x.value);
  const byId = (r: CoinRow, confidence: "user" | "venue", alternatives: CoinChoice["alternatives"]) => {
    const m = multiplierFor(r, raw, symbol.multiplier);
    return {
      coin: { id: r.id, name: r.name, symbol: r.symbol.toUpperCase(), confidence: m == null ? ("ambiguous" as const) : confidence, alternatives },
      multiplier: m ?? symbol.multiplier,
    };
  };
  if (opts.coinId) {
    // The other coins with this ticker stay on offer, so a pick can be changed.
    const [[r], rows] = await Promise.all([cg.coinsById([opts.coinId]), cg.coinsBySymbol(symbol.base).catch((): CoinRow[] => [])]);
    const alternatives = chooseCoin(rows, raw.map((x) => x / symbol.multiplier))?.alternatives ?? [];
    return r ? byId(r, "user", alternatives) : { coin: null, multiplier: symbol.multiplier };
  }
  let multiplier = symbol.multiplier;
  let rows = await cg.coinsBySymbol(symbol.base);
  if (!rows.length && multiplier !== 1) {
    // Some coins really are called 1000-something.
    rows = await cg.coinsBySymbol(symbol.printedBase);
    multiplier = 1;
  }
  if (!rows.length && symbol.altBase) {
    // BTCBUSD: not a coin called BTCB quoted in USD, but BTC quoted in BUSD.
    rows = await cg.coinsBySymbol(symbol.altBase);
  }
  if (venueId === "phoenix" && deps.venues && contract) {
    const id = await deps.venues.phoenixCoinGeckoId(contract.symbol);
    if (id) {
      const r = rows.find((x) => x.id === id) ?? (await cg.coinsById([id]).catch(() => []))[0];
      if (r) return byId(r, "venue", chooseCoin(rows, raw.map((x) => x / multiplier))?.alternatives ?? []);
    }
  }
  return { coin: chooseCoin(rows, raw.map((x) => x / multiplier)), multiplier };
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
  const started = performance.now();
  const budget = deps.budgetMs ?? DEFAULT_BUDGET_MS;
  /** Run one load within what is left of the budget; a failure or a timeout leaves a note and null. */
  const safe = async <T>(what: string, fn: () => Promise<T>): Promise<T | null> => {
    const left = budget - (performance.now() - started);
    if (left <= 0) {
      notes.push(`${what} was skipped: the time for one check ran out.`);
      return null;
    }
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        fn(),
        new Promise<null>((resolve) => {
          timer = setTimeout(() => {
            notes.push(`${what} did not answer in time.`);
            resolve(null);
          }, left);
        }),
      ]);
    } catch (err) {
      notes.push(`${what} did not answer (${err instanceof Error ? err.message : "error"}).`);
      return null;
    } finally {
      clearTimeout(timer);
    }
  };
  // Request bounds on whole minutes and hours, so repeated checks hit the cache.
  const nowMin = Math.ceil(now / MINUTE) * MINUTE;
  const floorHour = (t: number) => Math.floor(t / HOUR) * HOUR;
  const floorMin = (t: number) => Math.floor(t / MINUTE) * MINUTE;
  const venueId = venueFromPlatform(card.platform);
  const contract = venueId ? venueContract(venueId, p.symbol) : null;
  const venueName = venueId ? VENUE_NAME[venueId] : "";
  if (venueId && !contract) notes.push(`${venueName}'s own candles are not used: the card does not say which ${venueName} contract it is.`);
  const venue = venueId && contract && deps.venues ? { id: venueId, contract, client: deps.venues } : null;
  const venueCandles = (interval: "1m" | "1h", from: number, to: number) =>
    venue ? safe(venueName, () => venue.client.candles({ venue: venue.id, symbol: venue.contract.symbol, category: venue.contract.category, interval, from, to })) : Promise.resolve(null);

  // Rounds 1 and 2: the coin, then CoinGecko's last 90 days and tether (to put USDT prices on
  // CoinGecko's USD scale); meanwhile, independently, the venue's recent hourly candles. A slow
  // venue does not hold CoinGecko back.
  const needsTether = p.symbol.quote !== "USD" && p.symbol.quote !== "USDC";
  const coinGeckoSide = (async () => {
    const resolved = deps.coingecko ? await safe("CoinGecko", () => resolveCoin(p, venueId, contract, opts, deps)) : null;
    const coin = resolved?.coin ?? null;
    const [hourly, tether] = await Promise.all([
      coin && deps.coingecko ? safe("CoinGecko", () => deps.coingecko!.hourly90(coin.id)) : Promise.resolve(null),
      coin && deps.coingecko && needsTether ? safe("CoinGecko", () => deps.coingecko!.hourly90("tether")) : Promise.resolve(null),
    ]);
    return { resolved, coin, hourly, tether };
  })();
  const [{ resolved, coin, hourly, tether }, recent] = await Promise.all([coinGeckoSide, venueCandles("1h", floorHour(now - VENUE_RECENT), nowMin)]);
  if (deps.coingecko && resolved && !coin) notes.push(`${p.symbol.base} was not found on CoinGecko.`);
  const aggregate: Series[] = hourly ? [hourly] : [];
  const venueSeries: Series[] = [recent?.last, recent?.mark].filter((s): s is Series => s != null);
  const data: MarketData = {
    coin,
    multiplier: resolved?.multiplier ?? p.symbol.multiplier,
    aggregate,
    usdtUsd: tether,
    venue: venue ? { id: venue.id, symbol: venue.contract.symbol, series: venueSeries } : null,
    notes,
  };
  if (venue && !venueSeries.length) notes.push(`${venueName} returned no candles for ${venue.contract.symbol}.`);
  const pc = priceContext(data, p.symbol.quote);
  const tasks: Promise<unknown>[] = [];
  const addVenue = (pair: CandlePair | null) => {
    for (const s of [pair?.last, pair?.mark]) if (s) venueSeries.push(s);
  };

  // Round 3a: when a price is not in the last 90 days, CoinGecko's whole history, the 5-minute
  // prices after the last full hour, and the card's own exchange's daily history since listing
  // (the only witness that can say a price never traded there).
  const exitEp = hourly && p.exit ? latestAcross([hourly], band(p.exit), pc, now) : null;
  const entryEp = hourly && p.entry ? latestAcross([hourly], band(p.entry), pc, exitEp?.end ?? now) : null;
  const missing = (p.exit != null && !exitEp) || (p.entry != null && !entryEp);
  const undatedYear = cardTimeHypotheses(card.datetimeText, card.timezoneText, now, opts.postSeenAt)?.parsed.candidates.some((d) => d.year == null) ?? false;
  if (coin && deps.coingecko && (missing || undatedYear)) {
    tasks.push(safe("CoinGecko", () => deps.coingecko!.allHistory(coin.id)).then((s) => s && aggregate.push(s)));
  }
  if (coin && deps.coingecko && missing) {
    tasks.push(safe("CoinGecko", () => deps.coingecko!.recent5m(coin.id)).then((s) => s && s.candles.length > 0 && aggregate.push(s)));
  }
  // The venue's whole daily history: for a price not found, and for a date printed without a year
  // (older years are ruled in or out on the exchange's own candles).
  if (venue && (missing || undatedYear)) {
    tasks.push(safe(venueName, () => venue.client.sinceListing(venue.id, venue.contract, now)).then(addVenue));
  }

  // Round 3b: the venue's minute candles at the end of the latest episode (now and before the post).
  if (venue && p.exit) {
    const exit = p.exit;
    const refs = [...new Set([now, opts.postSeenAt].filter((x): x is number => x != null))];
    for (const ref of refs) {
      tasks.push(
        (async () => {
          let ep = venueSeries.length ? latestAcross([...venueSeries], band(exit), pc, ref) : null;
          if (!ep && hourly) {
            const cgEp = latestAcross([hourly], band(exit), pc, ref);
            if (cgEp && cgEp.end < now - VENUE_RECENT + DAY) {
              const around = await venueCandles("1h", floorHour(cgEp.start - 3 * DAY), Math.min(nowMin, floorHour(cgEp.end + DAY)));
              addVenue(around);
              const fresh = [around?.last, around?.mark].filter((s): s is Series => s != null);
              ep = fresh.length ? latestAcross(fresh, band(exit), pc, ref) : null;
            }
          }
          if (ep && ep.resolutionMs > MINUTE && ep.resolutionMs <= HOUR) {
            addVenue(await venueCandles("1m", floorMin(ep.end - HOUR), Math.min(nowMin, ep.end)));
          }
        })(),
      );
    }
  }

  // Round 3c: candles around every reading of a printed date (every year it could be from).
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, now, opts.postSeenAt);
  if (readings && (p.exit || p.entry)) {
    const spans = new Map<string, { from: number; to: number }>();
    for (const h of readings.hyps) {
      const key = `${h.parts.year}-${h.parts.month}-${h.parts.day}`;
      const s = spans.get(key) ?? { from: Infinity, to: -Infinity };
      spans.set(key, { from: Math.min(s.from, h.start - 10 * MINUTE), to: Math.max(s.to, h.end + 10 * MINUTE) });
    }
    // At most 8 spans: the newest readings from now and the newest from the user's post time, taken
    // in turn, so the readings a post time adds are not the ones dropped. One CoinGecko range call
    // each; minute candles on BingX only within about a year (it keeps 368 days; older readings are
    // judged on its daily history). Bybit and Phoenix keep minutes for years.
    const all = [...spans.values()].sort((x, y) => y.from - x.from);
    const fromPost = opts.postSeenAt != null ? all.filter((s) => s.from <= opts.postSeenAt! + DAY) : [];
    const ordered: { from: number; to: number }[] = [];
    for (let i = 0; ordered.length < 8 && (i < all.length || i < fromPost.length); i++) {
      for (const s of [all[i], fromPost[i]]) if (s && !ordered.includes(s) && ordered.length < 8) ordered.push(s);
    }
    if (spans.size > ordered.length) notes.push(`Only ${ordered.length} of ${spans.size} readings of the printed date were fetched.`);
    for (const raw of ordered) {
      const span = { from: floorMin(raw.from), to: Math.min(nowMin, floorMin(raw.to) + MINUTE) };
      if (coin && deps.coingecko && hourly?.coverage && span.from < hourly.coverage.from + HOUR) {
        tasks.push(safe("CoinGecko", () => deps.coingecko!.hourlyRange(coin.id, span.from - HOUR, span.to + HOUR)).then((s) => s && aggregate.push(s)));
      }
      if (venue && (venue.id !== "bingx" || span.from > now - 400 * DAY)) {
        tasks.push(venueCandles("1m", span.from, span.to).then(addVenue));
      }
    }
  }

  // Round 3d: a trade whose times are known: the path between them, by the minute when it is short
  // enough for one call, by the hour otherwise.
  if (opts.known && opts.known.to > opts.known.from) {
    const span = { from: floorMin(opts.known.from - 10 * MINUTE), to: Math.min(nowMin, floorMin(opts.known.to + 10 * MINUTE) + MINUTE) };
    if (venue) {
      const short = span.to - span.from <= 40 * HOUR && (venue.id !== "bingx" || span.from > now - 400 * DAY);
      tasks.push(venueCandles(short ? "1m" : "1h", short ? span.from : floorHour(span.from), short ? span.to : Math.min(nowMin, floorHour(span.to) + HOUR)).then(addVenue));
    }
    if (coin && deps.coingecko && hourly?.coverage && span.from < hourly.coverage.from + HOUR) {
      tasks.push(safe("CoinGecko", () => deps.coingecko!.hourlyRange(coin.id, span.from - HOUR, span.to + HOUR)).then((s) => s && aggregate.push(s)));
    }
  }

  await Promise.all(tasks);
  return data;
}
