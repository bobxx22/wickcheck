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
  /** More than one when the reading is ambiguous (11-04 can be Nov 4 or Apr 11). */
  candidates: DateParts[];
  precision: "day" | "minute" | "second";
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
/** English month names, full or abbreviated, and nothing longer ("MARRASK" is not March). */
const MONTH_RE =
  "(JAN(?:UARY)?|FEB(?:RUARY)?|MAR(?:CH)?|APR(?:IL)?|MAY|JUNE?|JULY?|AUG(?:UST)?|SEP(?:T(?:EMBER)?)?|OCT(?:OBER)?|NOV(?:EMBER)?|DEC(?:EMBER)?)\\.?(?![A-Z])";
const monthIndex = (name: string) => MONTHS.indexOf(name.slice(0, 3)) + 1;

const DASHES = /[‐‑‒–—−➖﹘]/g;
/** Afternoon markers, compared without spaces: English, CJK, Vietnamese, Malay, Turkish, German, Arabic, Persian. */
const PM = new Set(["PM", "P.M.", "P.M", "PM.", "下午", "午後", "오후", "CH", "PTG", "ÖS", "NACHM.", "NACHM", "م", "ب.ظ"]);
/** Used with the "u" flag. Markers written in letters must be whole words ("VISA 20:57" has none). */
const MERIDIEM =
  "((?<!\\p{L})(?:A\\.?\\s?M\\.?|P\\.?\\s?M\\.?|SA|CH|PG|PTG|ÖÖ|ÖS|VORM\\.?|NACHM\\.?|ص|م|ق\\.ظ|ب\\.ظ)(?!\\p{L})|上午|下午|午前|午後|오전|오후)";

function prep(text: string): string {
  // Format characters (right-to-left marks around Arabic times, zero-width spaces) carry no text.
  return text.normalize("NFKC").replace(/\p{Cf}/gu, "").toUpperCase().replace(/[   ]/g, " ").replace(DASHES, "-");
}

function validDate(y: number, m: number, d: number): boolean {
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
}

/** A bare offset such as "+08:00" at the start or end of the text, or in brackets. */
const BARE_OFFSET = /(?:^|[\s(])([+-]\d{2}:?\d{2})(?=$|[\s)])|(?<=\d)([+-]\d{2}:\d{2})$/;

export function parseCardDatetime(text: string | null | undefined): ParsedCardTime | null {
  if (!text) return null;
  let s = prep(text)
    .replace(/(\d)T(\d)/, "$1 $2")
    // A zone is not the time of day: drop "(UTC+08:00)", "GMT-3", "GMT+5.5" and bare "+08:00" before looking for the clock.
    .replace(/\(?\s*(?:UTC|GMT)\s*(?:[+-]\s*\d{1,2}(?:[:.,H]\d{1,2}|\d{2})?)?\s*\)?/g, " ")
    .replace(BARE_OFFSET, " ")
    .trim();
  // Two full dates (a range) cannot be told apart.
  if ((s.match(/\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}/g) ?? []).length > 1) return null;

  let hour: number | null = null;
  let minute: number | null = null;
  let second: number | null = null;
  /** The afternoon reading of a 12-hour clock followed by a word this reader does not know. */
  let otherHour: number | null = null;
  const tm = new RegExp(`(?:${MERIDIEM}\\s*)?(\\d{1,2}):(\\d{2})(?::(\\d{2}))?(?:\\.\\d+)?\\s*(?:${MERIDIEM})?`, "u").exec(s);
  if (tm) {
    hour = Number(tm[2]);
    minute = Number(tm[3]);
    second = tm[4] ? Number(tm[4]) : null;
    const marker = tm[1] ?? tm[5];
    if (marker) {
      if (hour > 12) return null;
      hour = (hour % 12) + (PM.has(marker.replace(/\s/g, "")) ? 12 : 0);
    } else if (hour >= 1 && hour <= 12) {
      // A word right after the clock may be a meridiem not known here (Swedish "5:47 em"): the
      // afternoon is read as well, so an unknown marker never rules a card out.
      const word = /^\s*(\p{L}[\p{L}.]{0,6})(?!\p{L})/u.exec(s.slice(tm.index + tm[0].length));
      if (word && !new RegExp(`^${MONTH_RE}`).test(word[1]!)) otherHour = hour === 12 ? 0 : hour + 12;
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
  } else if ((m = /(?<!\d)(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(s))) {
    const a = Number(m[1]);
    const b = Number(m[3]);
    const c = Number(m[4]);
    const y = m[4]!.length === 2 ? 2000 + c : c;
    if (m[2] === ".") {
      push(y, b, a); // European day.month.year
      if (b > 12) push(y, a, b);
    } else {
      push(y, b, a);
      push(y, a, b);
    }
    // A two-digit year can also come first: 25-11-24 is 2025-11-24 in East Asian short dates.
    if (m[4]!.length === 2) push(2000 + a, b, c);
  } else if ((m = new RegExp(`(\\d{4})\\s+${MONTH_RE}\\s+(\\d{1,2})(?!\\d)`).exec(s))) {
    push(Number(m[1]), monthIndex(m[2]!), Number(m[3])); // 2024 Nov 4
  } else if ((m = new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s*${MONTH_RE},?\\s*(\\d{4})(?!\\d)`).exec(s))) {
    push(Number(m[3]), monthIndex(m[2]!), Number(m[1])); // 4 Nov 2026, 4. nov. 2026
  } else if ((m = new RegExp(`${MONTH_RE}\\s*(\\d{1,2})(?!\\d)(?:ST|ND|RD|TH)?,?\\s*(\\d{4})(?!\\d)`).exec(s))) {
    push(Number(m[3]), monthIndex(m[1]!), Number(m[2])); // Nov 4, 2026
  } else if ((m = /(?<!\d)(\d{1,2})([-/.])(\d{1,2})(?![-/.]?\d)/.exec(s))) {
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
  } else if ((m = new RegExp(`(?<!\\d)(\\d{1,2})\\.?\\s*${MONTH_RE}`).exec(s))) {
    push(null, monthIndex(m[2]!), Number(m[1])); // 4 Nov
  } else if ((m = new RegExp(`${MONTH_RE}\\s*(\\d{1,2})(?!\\d)`).exec(s))) {
    push(null, monthIndex(m[1]!), Number(m[2])); // Nov 4
  }
  if (dates.length === 0) return null;
  const precision = second != null ? "second" : hour != null ? "minute" : "day";
  const hours = otherHour != null ? [hour, otherHour] : [hour];
  return {
    candidates: hours.flatMap((h) => dates.map((d) => ({ year: d.y, month: d.m, day: d.d, hour: h, minute, second }))),
    precision,
  };
}

/**
 * The hours and minutes after a sign: "8", "08:00", "0800", "5:30", "5.30", "5h30", and hours with a
 * decimal fraction, "5.5" or "9,5". Minutes and a fraction are both tried and only a real offset is
 * kept; a reading that is not one, or two that disagree, give null.
 */
const OFFSET = "([+-])(\\d{1,2})(?:([:.,H])(\\d{1,2})|(\\d{2}))?(?!\\d|[:.,H]\\d)";

function readOffset(m: RegExpExecArray | null): number | null {
  if (!m) return null;
  const [, sign, hours, sep, sepDigits, plainDigits] = m;
  const h = Number(hours);
  const digits = sepDigits ?? plainDigits;
  const readings = new Set<number>();
  if (digits == null) readings.add(h * 60);
  else {
    if (digits.length === 2) readings.add(h * 60 + Number(digits));
    if (sep === "." || sep === ",") readings.add(h * 60 + Math.round(Number(`0.${digits}`) * 60));
  }
  const real = [...readings].map((v) => (sign === "-" && v !== 0 ? -v : v)).filter((v) => ALL_OFFSETS.includes(v));
  return real.length === 1 ? real[0]! : null;
}

/**
 * "UTC+8", "GMT+03:00", "(UTC+08:00)", "UTC+5.30", "UTC+5.5", "UTC" -> offset in minutes. Bare "+8"
 * only when allowBare. A zone that is printed but cannot be read gives null (every zone is tried),
 * never 0 and never the whole hour of a "+5.7".
 */
export function parseTimezone(text: string | null | undefined, allowBare = true): number | null {
  if (!text) return null;
  const s = prep(text);
  const named = /(UTC|GMT)\s*(.*)$/.exec(s);
  if (named) {
    // The offset may follow the name after punctuation ("UTC/GMT+8", "UTC (+8)", "UTC: +8") or come
    // before it ("+8 UTC", "Beijing +8 (UTC)").
    const rest = named[2]!.replace(/^[\s:/(\[,;]*(?:(?:UTC|GMT)\s*)?/, "").replace(/^([+-])\s+/, "$1");
    if (/^[+-]\d/.test(rest)) return readOffset(new RegExp(`^${OFFSET}`).exec(rest));
    // The sign must start a word and touch its digits: "+8 UTC", not the "-04" of "2026-11-04 UTC".
    const before = new RegExp(`(?:^|[\\s(\\[])${OFFSET}\\s*[(\\[]?\\s*$`).exec(s.slice(0, named.index));
    if (before) return readOffset(before);
    // "UTC", "(UTC)", "UTC, 2026-11-23", "UTC 2026-11-23": plain UTC. Anything else after the name
    // ("UTC+abc", "UTC8") cannot be read, and an unread zone is not UTC.
    if (rest === "" || /^[)\]]/.test(rest) || /^\d{4}/.test(rest)) return 0;
    return null;
  }
  if (!allowBare) return null;
  const bare = /([+-])\s*(\d)/.exec(s);
  if (!bare) return null;
  return readOffset(new RegExp(`^${OFFSET}`).exec(s.slice(bare.index).replace(/^([+-])\s+/, "$1")));
}

/** The zone of a bare offset written in the date text ("+08:00 2026-11-04 20:57"). */
function bareOffset(text: string | null): number | null {
  if (!text) return null;
  const m = BARE_OFFSET.exec(prep(text));
  const raw = m?.[1] ?? m?.[2];
  return raw ? parseTimezone(raw) : null;
}

/** Every offset in use: 27 whole hours from UTC-12 to UTC+14 and the 13 fractional ones. */
export const ALL_OFFSETS: number[] = [
  ...Array.from({ length: 27 }, (_, i) => (i - 12) * 60),
  -570, -210, -150, 210, 270, 330, 345, 390, 525, 570, 630, 765, 825,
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
const NOW_SLACK = 5 * 60_000;
const USER_SLACK = 86_400_000;

/**
 * The readings of a card's printed date, the same way for fetching data and for checking it.
 * Readings come from now (a card cannot be from the future) and, when the user said when they saw
 * the post, also from that time: an older post time must not hide an older year. The user's time
 * never removes a reading.
 */
export function cardTimeHypotheses(
  datetimeText: string | null,
  timezoneText: string | null,
  now: number,
  postSeenAt?: number | null,
): { parsed: ParsedCardTime; tz: number | null; hyps: TimeHypothesis[] } | null {
  const parsed = parseCardDatetime(datetimeText);
  if (!parsed) return null;
  const tz = parseTimezone(timezoneText) ?? parseTimezone(datetimeText, false) ?? bareOffset(datetimeText);
  const hyps = buildHypotheses(parsed, tz, now, { futureSlackMs: NOW_SLACK });
  if (postSeenAt != null && postSeenAt < now) {
    const seen = new Set(hyps.map((h) => `${h.offsetMinutes}|${h.start}`));
    for (const h of buildHypotheses(parsed, tz, postSeenAt, { futureSlackMs: USER_SLACK })) {
      const key = `${h.offsetMinutes}|${h.start}`;
      if (h.start <= now + NOW_SLACK && !seen.has(key)) {
        seen.add(key);
        hyps.push(h);
      }
    }
  }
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
