import type { CheckStatus, Episode, Verdict } from "../check/types";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const MINUTE = 60_000;
const HOUR = 3_600_000;
const DAY = 86_400_000;

const pad = (n: number) => String(n).padStart(2, "0");

/** "Dec 4" (with the year when it is not this year's). */
export function fmtDay(t: number, now = Date.now()): string {
  const d = new Date(t);
  const year = d.getUTCFullYear() !== new Date(now).getUTCFullYear() ? `, ${d.getUTCFullYear()}` : "";
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}${year}`;
}

export function fmtClock(t: number): string {
  const d = new Date(t);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "Dec 4, 13:00 UTC". */
export function fmtUtc(t: number, now = Date.now()): string {
  return `${fmtDay(t, now)}, ${fmtClock(t)} UTC`;
}

/** "Dec 5, 2026, 18:20 UTC": always with the year, for something kept or passed on. */
export function fmtUtcFull(t: number): string {
  const d = new Date(t);
  return `${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}, ${fmtClock(t)} UTC`;
}

/** "Dec 4, 05:00–13:00 UTC", "Oct 21, 19:00 – Oct 22, 03:00 UTC", "Oct 2 – Oct 5". */
export function fmtSpan(e: Pick<Episode, "start" | "end" | "resolutionMs">, now = Date.now()): string {
  if (e.resolutionMs >= DAY) return `${fmtDay(e.start, now)} – ${fmtDay(e.end - 1, now)}`;
  if (e.end - e.start <= MINUTE) return fmtUtc(e.start, now);
  const sameDay = new Date(e.start).toISOString().slice(0, 10) === new Date(e.end - 1).toISOString().slice(0, 10);
  return sameDay ? `${fmtDay(e.start, now)}, ${fmtClock(e.start)}–${fmtClock(e.end)} UTC` : `${fmtUtc(e.start, now).replace(" UTC", "")} – ${fmtUtc(e.end, now)}`;
}

/** "5 min", "7 h", "43 days". */
export function fmtAgo(ms: number): string {
  if (ms < HOUR) return `${Math.max(1, Math.round(ms / MINUTE))} min`;
  if (ms < 2 * DAY) return `${Math.round(ms / HOUR)} h`;
  return `${Math.round(ms / DAY)} days`;
}

/** "+$1,234.56", "−$12.30", "$0.00"; unsigned: "$1,234.56". */
export function fmtUsd(n: number, signed = true): string {
  const abs = Math.abs(n);
  const text = `$${abs.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  if (!signed || abs < 0.005) return text;
  return `${n > 0 ? "+" : "−"}${text}`;
}

/** A chart price: enough digits to tell neighbouring candles apart. */
export function fmtPrice(n: number): string {
  if (!Number.isFinite(n)) return "–";
  const abs = Math.abs(n);
  if (abs >= 10_000) return n.toLocaleString("en-US", { maximumFractionDigits: 0 });
  if (abs >= 1000) return n.toLocaleString("en-US", { maximumFractionDigits: 1 });
  if (abs >= 1) return n.toFixed(abs >= 100 ? 2 : 3);
  if (abs === 0) return "0";
  return n.toPrecision(4);
}

export const VERDICT_STYLE: Record<Verdict, { color: string; tint: string; line: string; tag: string }> = {
  mismatch: { color: "text-bad", tint: "bg-bad/6", line: "bg-bad", tag: "Contradiction found" },
  no_contradictions: { color: "text-good", tint: "bg-good/6", line: "bg-good", tag: "Consistent" },
  not_enough_data: { color: "text-warn", tint: "bg-warn/7", line: "bg-warn", tag: "Cannot decide" },
};

/**
 * The verdict in plain words, under the verdict itself. A pass is the best a picture can get and
 * never a confirmation; a contradiction may be a misread digit; "not enough data" counts neither way.
 */
export const VERDICT_MEANING: Record<Verdict, string> = {
  mismatch: "These numbers cannot all be true. First check that the fields match the card: one misread digit is enough to cause this.",
  no_contradictions:
    "The market was at the card's prices, and nothing that could be checked contradicts the card. That is the best result a screenshot can get, and still not a confirmation: a picture cannot show that the trade was made.",
  not_enough_data: "The check cannot tell either way, for the reasons below. That counts neither for nor against the card.",
};

export const STATUS_STYLE: Record<CheckStatus, { label: string; className: string }> = {
  pass: { label: "Consistent", className: "text-good bg-good/8 border-good/25" },
  fail: { label: "Contradiction", className: "text-bad bg-bad/8 border-bad/25" },
  inconclusive: { label: "Can't tell", className: "text-warn bg-warn/9 border-warn/25" },
  warn: { label: "Note", className: "text-warn bg-warn/9 border-warn/25" },
  info: { label: "Info", className: "text-ink-2 bg-subtle border-line" },
  skipped: { label: "Not checked", className: "text-muted bg-subtle border-line" },
};
