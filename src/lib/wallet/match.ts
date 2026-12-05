/**
 * Finding a card's trade among a wallet's Phoenix positions: the same market and side, and the
 * card's rounded entry (or exit) price around the position's average. A position found this way
 * gives the trade's real opening and closing times. Not finding one says nothing about the card:
 * the trade can be in another wallet, older than what was read, or on another exchange.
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
  /** How many of the positions read are in that market. */
  inMarket: number;
  /** Best first; at most five. */
  matches: PositionMatch[];
}

const RANK = { exact: 0, entry: 1, exit: 2 } as const;

/** The position's average is inside the card's rounding of it. */
function near(printed: Printed, value: number | null): boolean {
  if (value == null) return false;
  const [lo, hi] = interval(printed);
  const slack = Math.abs(printed.value) * 1e-9;
  return value >= lo - slack && value <= hi + slack;
}

export function matchCard(card: CardFields, positions: WalletPosition[], now: number): MatchResult {
  const p = parseCard(card);
  const none = (unusable: string, market: string | null = null): MatchResult => ({ market, unusable, inMarket: 0, matches: [] });
  const venue = venueFromPlatform(card.platform);
  if (venue && venue !== "phoenix") return none(`The card is from ${VENUE_NAME[venue]}; a Phoenix wallet holds only Phoenix trades.`);
  if (!p.symbol) return none("The card has no pair to look for.");
  const market = venueContract("phoenix", p.symbol)?.symbol ?? null;
  if (!market) return none("The card's pair is not one Phoenix lists.");
  if (!p.entry && !p.exit) return none("The card needs an entry or an exit price to be looked for.", market);
  const inMarket = positions.filter((x) => x.market.toUpperCase() === market.toUpperCase());
  const readings = cardTimeHypotheses(card.datetimeText, card.timezoneText, now);

  const matches: PositionMatch[] = [];
  for (const pos of inMarket) {
    const side: Agreement = p.side ? (p.side === pos.side ? "agrees" : "differs") : "not_on_card";
    if (side === "differs") continue;
    const entry: Agreement = p.entry ? (near(p.entry, pos.entryPrice) ? "agrees" : "differs") : "not_on_card";
    const exit: Agreement = !p.exit ? "not_on_card" : p.isOpen && !p.isClosed && pos.status === "open" ? "open" : near(p.exit, pos.exitPrice) ? "agrees" : "differs";
    const strength = entry === "agrees" ? (exit === "agrees" ? "exact" : "entry") : entry === "not_on_card" && exit === "agrees" ? "exit" : null;
    if (!strength) continue;
    // The card's date (a day, or a minute) against when the position closed, or opened while open.
    let date: Agreement = "not_on_card";
    if (readings?.hyps.length) {
      const t = pos.closedAt ?? pos.openedAt;
      date = readings.hyps.some((h) => t >= h.start - 60_000 && t < h.end + 60_000) ? "agrees" : "differs";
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
  return { market, unusable: null, inMarket: inMarket.length, matches: matches.slice(0, 5) };
}

/**
 * The one position the check can take its times from: the only exact match, or the only match of
 * any strength. Its times are used only for a closed position.
 */
export function chosenMatch(result: MatchResult): PositionMatch | null {
  const exact = result.matches.filter((m) => m.strength === "exact" && m.date !== "differs");
  const pick = exact.length === 1 ? exact[0]! : result.matches.length === 1 && result.matches[0]!.date !== "differs" ? result.matches[0]! : null;
  return pick && pick.position.status === "closed" && pick.position.closedAt != null ? pick : null;
}
