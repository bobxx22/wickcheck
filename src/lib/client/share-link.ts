import { EMPTY_CARD, type CardFields } from "../check/types";

/**
 * What a shared link carries: the card's numbers as printed, when the post was seen and the coin
 * that was picked. Never an image or a name. Whoever opens the link gets the check run again on
 * these numbers: the verdict is computed anew, never taken from the link.
 */
export interface Shared {
  fields: CardFields;
  seenAt: number | null;
  seenFrom: number | null;
  coinId: string | null;
}

/** Readable names, so a link says what it carries. */
const KEYS: Record<keyof CardFields, string> = {
  platform: "venue",
  symbol: "pair",
  side: "side",
  leverage: "lev",
  marginMode: "margin_mode",
  entryPrice: "entry",
  exitPrice: "exit",
  exitPriceLabel: "exit_label",
  pnlPercent: "pnl",
  pnlAmount: "pnl_amount",
  pnlCurrency: "pnl_currency",
  positionSize: "size",
  margin: "margin",
  liquidationPrice: "liq",
  positionStatus: "status",
  datetimeText: "time",
  timezoneText: "tz",
};

const CHOICES: Partial<Record<keyof CardFields, readonly string[]>> = {
  side: ["long", "short"],
  marginMode: ["cross", "isolated"],
  exitPriceLabel: ["mark", "last", "current", "close", "index", "other"],
  positionStatus: ["open", "closed"],
};

const EARLIEST = Date.UTC(2017, 0, 1);
const LATEST = Date.UTC(2100, 0, 1);
const COIN_ID = /^[a-z0-9-]{1,100}$/;

/** A time to the minute, in UTC: "2026-12-05T18:20Z". */
function timeParam(t: number): string {
  return `${new Date(t).toISOString().slice(0, 16)}Z`;
}

function readTime(v: string | null): number | null {
  if (!v) return null;
  const t = Date.parse(v);
  return Number.isFinite(t) && t >= EARLIEST && t <= LATEST ? t : null;
}

/** The query string of a link to these numbers, without the "?". */
export function encodeShared(s: Shared): string {
  const q = new URLSearchParams();
  for (const [field, key] of Object.entries(KEYS) as [keyof CardFields, string][]) {
    const v = s.fields[field];
    if (typeof v === "string" && v.trim() !== "") q.set(key, v.trim().slice(0, 64));
  }
  if (s.seenAt != null) {
    q.set("seen", timeParam(s.seenAt));
    if (s.seenFrom != null && s.seenFrom <= s.seenAt) q.set("seen_from", timeParam(s.seenFrom));
  }
  if (s.coinId && COIN_ID.test(s.coinId)) q.set("coin", s.coinId);
  return q.toString();
}

/**
 * The numbers a link carries, or null when it carries none (an ordinary visit). Anything that is
 * not a valid value is dropped, so the check sees the field as not printed.
 */
export function decodeShared(search: string): Shared | null {
  const q = new URLSearchParams(search);
  const fields: Record<string, string | null> = { ...EMPTY_CARD };
  let any = false;
  for (const [field, key] of Object.entries(KEYS) as [keyof CardFields, string][]) {
    const raw = q.get(key);
    if (raw == null) continue;
    const v = raw.trim().slice(0, 64);
    const choices = CHOICES[field];
    const value = v === "" ? null : choices ? (choices.includes(v.toLowerCase()) ? v.toLowerCase() : null) : v;
    if (value != null) {
      fields[field] = value;
      any = true;
    }
  }
  if (!any) return null;
  const seenAt = readTime(q.get("seen"));
  const from = seenAt != null ? readTime(q.get("seen_from")) : null;
  const coin = q.get("coin");
  return {
    fields: fields as unknown as CardFields,
    seenAt,
    seenFrom: from != null && seenAt != null && from <= seenAt ? from : null,
    coinId: coin && COIN_ID.test(coin) ? coin : null,
  };
}
