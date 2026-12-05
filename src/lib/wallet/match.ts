/**
 * Finding a card's trade among a wallet's Phoenix positions: the same market and side, and the
 * card's rounded entry (or exit) price around the position's average. A position found this way
 * gives the trade's real opening (and, for a closed trade, closing) time. Not finding one says
 * nothing about the card: the trade can be in another wallet, older than what was read, or on
 * another exchange.
 */
import { interval, parseCard, type Printed } from "../check/parse";
import { cardTimeHypotheses } from "../check/time";
import type { CardFields } from "../check/types";
import { VENUE_NAME, venueContract, venueFromPlatform } from "../market-data/venues";
import type { WalletPosition } from "./phoenix";

/** not_on_card: the card does not print it. open: a live position's mark price, which no fill has to equal. */
export type Agreement = "agrees" | "differs" | "not_on_card" | "open";

export interface PositionMatch {
  position: WalletPosition;
  /** exact: entry and exit both agree. entry: the entry agrees. exit: the card prints no entry and the exit agrees. */
  strength: "exact" | "entry" | "exit";
  side: Agreement;
  entry: Agreement;
  exit: Agreement;
  date: Agreement;
}

export interface MatchResult {
  /** The Phoenix market the card names. */
  market: string | null;
  /** Why the card cannot be looked for, if it cannot. */
  unusable: string | null;
  /** The card shows a live position: its price is a mark price from the moment of the screenshot. */
  live: boolean;
  /** The card prints no entry price (Phoenix's trade-history card shows one closing fill). */
  noEntry: boolean;
  /** How many of the positions read are in that market. */
  inMarket: number;
  /** How many positions fit, before the list below was cut. */
  fits: number;
  /** Best first; at most five. */
  matches: PositionMatch[];
}

const RANK = { exact: 0, entry: 1, exit: 2 } as const;
const MINUTE = 60_000;
export const MATCHES_SHOWN = 5;

/** The position's average is inside the card's rounding of it. */
function near(printed: Printed, value: number | null): boolean {
  if (value == null) return false;
  const [lo, hi] = interval(printed);
  const slack = Math.abs(printed.value) * 1e-9;
  return value >= lo - slack && value <= hi + slack;
}

export function matchCard(card: CardFields, positions: WalletPosition[], now: number): MatchResult {
  const p = parseCard(card);
  const live = p.isOpen && !p.isClosed;
  const none = (unusable: string, market: string | null = null): MatchResult => ({ market, unusable, live, noEntry: !p.entry, inMarket: 0, fits: 0, matches: [] });
  const venue = venueFromPlatform(card.platform);
  if (venue && venue !== "phoenix") return none(`The card is from ${VENUE_NAME[venue]}; a Phoenix wallet holds only Phoenix trades.`);
  if (!p.symbol) return none("The card has no pair to look for.");
  const market = venueContract("phoenix", p.symbol)?.symbol ?? null;
  if (!market) return none("The card's pair is not one Phoenix lists.");
  if (!p.entry && !p.exit) return none("The card needs an entry or an exit price to be looked for.", market);
  const inMarket = positions.filter((x) => x.market.toUpperCase() === market.toUpperCase());
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, now);
  /** Some reading of the card's printed time falls within [from, to]. */
  const printedWithin = (from: number, to: number) => readings!.hyps.some((h) => h.start - MINUTE < to && h.end + MINUTE > from);

  const matches: PositionMatch[] = [];
  for (const pos of inMarket) {
    const side: Agreement = p.side ? (p.side === pos.side ? "agrees" : "differs") : "not_on_card";
    if (side === "differs") continue;
    // A card with an exit that is not live shows a close: a position never reduced cannot be it.
    if (!live && p.exit && pos.exitPrice == null) continue;
    const entry: Agreement = p.entry ? (near(p.entry, pos.entryPrice) ? "agrees" : "differs") : "not_on_card";
    // A live card's price is the mark price when the screenshot was taken: no fill and no average
    // exit has to equal it, even after the position closed.
    const exit: Agreement = !p.exit ? "not_on_card" : live ? "open" : near(p.exit, pos.exitPrice) ? "agrees" : "differs";
    const strength = entry === "agrees" ? (exit === "agrees" ? "exact" : "entry") : entry === "not_on_card" && exit === "agrees" ? "exit" : null;
    if (!strength) continue;
    let date: Agreement = "not_on_card";
    if (readings?.hyps.length) {
      // An exact match of a closed trade: the card's date is the closing. Otherwise the card was
      // made while the position was open (a live card, or one fill of several).
      const closing = strength === "exact" && pos.closedAt != null;
      date = (closing ? printedWithin(pos.closedAt!, pos.closedAt!) : printedWithin(pos.openedAt, pos.closedAt ?? now)) ? "agrees" : "differs";
    }
    matches.push({ position: pos, strength, side, entry, exit, date });
  }
  matches.sort(
    (a, b) =>
      RANK[a.strength] - RANK[b.strength] ||
      Number(b.date === "agrees") - Number(a.date === "agrees") ||
      Number(a.date === "differs") - Number(b.date === "differs") ||
      b.position.openedAt - a.position.openedAt,
  );
  return { market, unusable: null, live, noEntry: !p.entry, inMarket: inMarket.length, fits: matches.length, matches: matches.slice(0, MATCHES_SHOWN) };
}

/** The one position the check can take times from: the only exact match, or the only match at all. */
export function chosenMatch(result: MatchResult): PositionMatch | null {
  const exact = result.matches.filter((m) => m.strength === "exact" && m.date !== "differs");
  if (exact.length === 1) return exact[0]!;
  const only = result.fits === 1 ? result.matches[0] : undefined;
  return only && only.date !== "differs" ? only : null;
}

/**
 * The times a match gives the check. The opening is the position's. The closing only when the card
 * shows a close and its exit agrees with the closed position's average exit (one closing fill): a
 * live card was made before the position closed, and a card showing one fill of several ended
 * earlier.
 */
export function matchTimes(m: PositionMatch | null, live: boolean): { entry: number | null; exit: number | null } {
  if (!m) return { entry: null, exit: null };
  const closed = !live && m.exit === "agrees" && m.position.status === "closed" ? m.position.closedAt : null;
  return { entry: m.position.openedAt, exit: closed };
}
