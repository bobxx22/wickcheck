/** Reading the date and time printed on a card, and turning them into UTC hypotheses. */

export interface DateParts {
  year: number | null;
  month: number;
  day: number;
  hour: number | null;
  minute: number | null;
  second: number | null;
}

export interface ParsedCardTime {
  /** More than one when the order of day and month is ambiguous (11-04 can be Nov 4 or Apr 11). */
  candidates: DateParts[];
  precision: "day" | "minute" | "second";
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MONTH_RE = "(JAN|FEB|MAR|APR|MAY|JUN|JUL|AUG|SEP|OCT|NOV|DEC)[A-Z]*\\.?";

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

export function parseCardDatetime(text: string | null | undefined): ParsedCardTime | null {
  if (!text) return null;
  let s = text
    .toUpperCase()
    .replace(/[   ]/g, " ")
    .replace(/[−‐‒–—]/g, "-")
    .replace(/(\d)T(\d)/, "$1 $2")
    // A zone such as "(UTC+08:00)" is not the time of day: drop it before looking for the clock.
    .replace(/\(?\s*(?:UTC|GMT)\s*(?:[+-]\s*\d{1,2}(?::?\d{2})?)?\s*\)?/g, " ")
    .trim();

  let hour: number | null = null;
  let minute: number | null = null;
  let second: number | null = null;
  const tm = /(\d{1,2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?\s*(AM|PM)?/.exec(s);
  if (tm) {
    hour = Number(tm[1]);
    minute = Number(tm[2]);
    second = tm[3] ? Number(tm[3]) : null;
    if (tm[4]) {
      if (hour < 1 || hour > 12) return null;
      hour = (hour % 12) + (tm[4] === "PM" ? 12 : 0);
    }
    if (hour > 23 || minute > 59 || (second ?? 0) > 59) return null;
    s = `${s.slice(0, tm.index)} ${s.slice(tm.index + tm[0].length)}`;
  }

  const dates: { y: number | null; m: number; d: number }[] = [];
  const push = (y: number | null, m: number, d: number) => {
    if (validDate(y ?? 2024, m, d) && !dates.some((x) => x.y === y && x.m === m && x.d === d)) dates.push({ y, m, d });
  };
  let m: RegExpExecArray | null;
  if ((m = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})/.exec(s))) {
    push(Number(m[1]), Number(m[2]), Number(m[3]));
  } else if ((m = /(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(s))) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    const y = m[4]!.length === 2 ? 2000 + Number(m[4]) : Number(m[4]);
    if (m[2] === ".") {
      push(y, b, a); // European day.month.year
      if (b > 12) push(y, a, b);
    } else {
      push(y, b, a);
      push(y, a, b);
    }
  } else if ((m = new RegExp(`(\\d{1,2})\\s*${MONTH_RE},?\\s*(\\d{4})?`).exec(s))) {
    push(m[3] ? Number(m[3]) : null, MONTHS.indexOf(m[2]!) + 1, Number(m[1]));
  } else if ((m = new RegExp(`${MONTH_RE}\\s*(\\d{1,2})(?:ST|ND|RD|TH)?,?\\s*(\\d{4})?`).exec(s))) {
    push(m[3] ? Number(m[3]) : null, MONTHS.indexOf(m[1]!) + 1, Number(m[2]));
  } else if ((m = /(\d{1,2})([-/.])(\d{1,2})(?![-/.]?\d)/.exec(s))) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    if (m[2] === ".") {
      push(null, b, a);
      push(null, a, b);
    } else {
      // month-day first (the common app format, e.g. 11-04 20:57), then day-month
      push(null, a, b);
      push(null, b, a);
    }
  }
  if (dates.length === 0) return null;
  const precision = second != null ? "second" : hour != null ? "minute" : "day";
  return {
    candidates: dates.map((d) => ({ year: d.y, month: d.m, day: d.d, hour, minute, second })),
    precision,
  };
}

const DASHES = /[−‐‒–—]/g;

/** "UTC+8", "GMT+03:00", "(UTC+08:00)", "UTC" -> offset in minutes. Bare "+8" only when allowBare. */
export function parseTimezone(text: string | null | undefined, allowBare = true): number | null {
  if (!text) return null;
  const s = text.toUpperCase().replace(DASHES, "-").replace(/\s/g, "");
  const re = allowBare ? /(?:UTC|GMT)?([+-])(\d{1,2})(?::?(\d{2}))?/ : /(?:UTC|GMT)([+-])(\d{1,2})(?::?(\d{2}))?/;
  const m = re.exec(s);
  if (m) {
    const h = Number(m[2]);
    const mm = Number(m[3] ?? 0);
    if (h > 14 || mm > 59) return null;
    return (m[1] === "-" ? -1 : 1) * (h * 60 + mm);
  }
  if (/(?:^|[^A-Z])(UTC|GMT)(?:[^A-Z]|$)/.test(s)) return 0;
  return null;
}

/** Every offset in use: 27 whole hours from UTC-12 to UTC+14 and the 12 fractional ones. */
export const ALL_OFFSETS: number[] = [
  ...Array.from({ length: 27 }, (_, i) => (i - 12) * 60),
  -570, -210, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825,
].sort((a, b) => a - b);

export function tzLabel(offsetMinutes: number): string {
  if (offsetMinutes === 0) return "UTC";
  const sign = offsetMinutes < 0 ? "-" : "+";
  const abs = Math.abs(offsetMinutes);
  const h = Math.floor(abs / 60);
  const m = abs % 60;
  return `UTC${sign}${h}${m ? `:${String(m).padStart(2, "0")}` : ""}`;
}

export interface TimeHypothesis {
  offsetMinutes: number;
  label: string;
  /** The printed instant (or day) in UTC: [start, end). */
  start: number;
  end: number;
  parts: DateParts;
}

const SPAN = { day: 86_400_000, minute: 60_000, second: 1_000 } as const;

/**
 * The readings of a card's printed date, the same way for fetching data and for checking it.
 * `fromUser` means the reference is the user's rough "when I saw the post", which gets a day of slack.
 */
export function cardTimeHypotheses(
  datetimeText: string | null,
  timezoneText: string | null,
  reference: number,
  fromUser: boolean,
): { parsed: ParsedCardTime; tz: number | null; hyps: TimeHypothesis[] } | null {
  const parsed = parseCardDatetime(datetimeText);
  if (!parsed) return null;
  const tz = parseTimezone(timezoneText) ?? parseTimezone(datetimeText, false);
  const hyps = buildHypotheses(parsed, tz, reference, { futureSlackMs: fromUser ? 86_400_000 : 5 * 60_000 });
  return { parsed, tz, hyps };
}

export interface HypothesisOptions {
  /** How far after the reference a reading may still fall (the user's "when I saw it" is rough). */
  futureSlackMs?: number;
  /** For a date without a year: how many years before the latest fitting one are also tried. */
  yearsBack?: number;
}

/**
 * All readings of the printed time: each date candidate in each time zone (or the printed one).
 * A missing year is read as the latest year that does not put the card after the reference time,
 * and as the years before it: an old screenshot is a common repost.
 */
export function buildHypotheses(parsed: ParsedCardTime, tzOffset: number | null, reference: number, opts: HypothesisOptions = {}): TimeHypothesis[] {
  const slack = opts.futureSlackMs ?? 60_000;
  const yearsBack = opts.yearsBack ?? 2;
  const offsets = tzOffset != null ? [tzOffset] : ALL_OFFSETS;
  const refYear = new Date(reference).getUTCFullYear();
  const out: TimeHypothesis[] = [];
  for (const parts of parsed.candidates) {
    for (const off of offsets) {
      const years = parts.year != null ? [parts.year] : Array.from({ length: yearsBack + 3 }, (_, i) => refYear + 1 - i);
      let taken = 0;
      for (const y of years) {
        if (!validDate(y, parts.month, parts.day)) continue;
        const local = Date.UTC(y, parts.month - 1, parts.day, parts.hour ?? 0, parts.minute ?? 0, parts.second ?? 0);
        const start = local - off * 60_000;
        if (start > reference + slack) continue;
        out.push({ offsetMinutes: off, label: tzLabel(off), start, end: start + SPAN[parsed.precision], parts: { ...parts, year: y } });
        taken++;
        if (parts.year != null || taken > yearsBack) break;
      }
    }
  }
  return out;
}
