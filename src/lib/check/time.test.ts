import { describe, expect, it } from "vitest";

import { ALL_OFFSETS, buildHypotheses, cardTimeHypotheses, parseCardDatetime, parseTimezone, tzLabel } from "./time";

const REF = Date.UTC(2026, 11, 4, 12, 0); // 2026-12-04 12:00 UTC

describe("parseCardDatetime", () => {
  it("reads month-day without a year and keeps both orders", () => {
    const t = parseCardDatetime("11-04 20:57")!;
    expect(t.precision).toBe("minute");
    expect(t.candidates.map((c) => [c.month, c.day])).toEqual([
      [11, 4],
      [4, 11],
    ]);
    expect(t.candidates[0]).toMatchObject({ year: null, hour: 20, minute: 57 });
  });

  it("reads ISO-like dates with seconds", () => {
    const t = parseCardDatetime("2026-11-23 15:41:08")!;
    expect(t.precision).toBe("second");
    expect(t.candidates).toEqual([{ year: 2026, month: 11, day: 23, hour: 15, minute: 41, second: 8 }]);
  });

  it("reads European day.month.year", () => {
    const t = parseCardDatetime("23.11.2026 15:41")!;
    expect(t.candidates).toEqual([{ year: 2026, month: 11, day: 23, hour: 15, minute: 41, second: null }]);
  });

  it("reads month names and 12-hour clocks", () => {
    const t = parseCardDatetime("Nov 23, 2026 3:41 PM")!;
    expect(t.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 23, hour: 15, minute: 41 });
    const u = parseCardDatetime("23 November 2026")!;
    expect(u.precision).toBe("day");
    expect(u.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 23, hour: null });
  });

  it("drops impossible readings", () => {
    const t = parseCardDatetime("13/11/2026 10:00")!;
    expect(t.candidates).toHaveLength(1);
    expect(t.candidates[0]).toMatchObject({ month: 11, day: 13 });
  });

  it("does not take a printed time zone for the clock", () => {
    const t = parseCardDatetime("(UTC+08:00) 2026-11-04 20:57")!;
    expect(t.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 4, hour: 20, minute: 57 });
    expect(parseTimezone("(UTC+08:00) 2026-11-04 20:57", false)).toBe(480);
    expect(parseCardDatetime("2026-11-04 20:57 GMT-3")!.candidates[0]).toMatchObject({ hour: 20, minute: 57 });
  });

  it("reads other date and clock forms", () => {
    expect(parseCardDatetime("(+08:00) 2026-11-04 20:57")!.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 4, hour: 20, minute: 57 });
    expect(parseCardDatetime("2026-11-04T20:57:00+08:00")!.candidates[0]).toMatchObject({ hour: 20, minute: 57 });
    expect(parseCardDatetime("25-11-24 20:57")!.candidates).toContainEqual(expect.objectContaining({ year: 2025, month: 11, day: 24 }));
    expect(parseCardDatetime("2024 Nov 4")!.candidates).toEqual([{ year: 2024, month: 11, day: 4, hour: null, minute: null, second: null }]);
    expect(parseCardDatetime("mar. 04/11 20:57")!.candidates.map((c) => [c.month, c.day])).toEqual([
      [4, 11],
      [11, 4],
    ]);
    expect(parseCardDatetime("4. marrask. 2024")).toBeNull();
    expect(parseCardDatetime("2026-11-04 8:57 P.M.")!.candidates[0]).toMatchObject({ hour: 20, minute: 57 });
    expect(parseCardDatetime("2026-11-04 下午8:57")!.candidates[0]).toMatchObject({ hour: 20, minute: 57 });
    expect(parseCardDatetime("2024-11-04 ~ 2024-11-05 09:12")).toBeNull();
  });

  it("reads local afternoon markers, and both halves of the day after a word it does not know", () => {
    expect(parseCardDatetime("03/12/2026 5:47:20 p. m.")!.candidates[0]).toMatchObject({ month: 12, day: 3, hour: 17, minute: 47 });
    expect(parseCardDatetime("12-03 05:47:20 CH")!.candidates[0]).toMatchObject({ hour: 17 });
    expect(parseCardDatetime("12-03 05:47:20 SA")!.candidates[0]).toMatchObject({ hour: 5 });
    expect(parseCardDatetime("03.12.2026 5:47 nachm.")!.candidates[0]).toMatchObject({ hour: 17 });
    expect(parseCardDatetime("12-03 5:47 ب.ظ")!.candidates[0]).toMatchObject({ hour: 17 });
    expect(parseCardDatetime("12-03 ‏05:47 ‏م")!.candidates[0]).toMatchObject({ hour: 17 });
    expect(parseCardDatetime("12-03 05:47 em")!.candidates.map((c) => c.hour)).toEqual([5, 5, 17, 17]);
    expect(parseCardDatetime("2026-11-04 08:30 Nov")!.candidates.map((c) => c.hour)).toEqual([8]);
    expect(parseCardDatetime("2026-11-04 20:57 VISA")!.candidates[0]).toMatchObject({ hour: 20, minute: 57 });
  });

  it("does not treat a bare clock as a date", () => {
    expect(parseCardDatetime("21:47")).toBeNull();
    expect(parseCardDatetime("")).toBeNull();
  });
});

describe("parseTimezone", () => {
  it.each([
    ["UTC+8", 480],
    ["(UTC+08:00)", 480],
    ["GMT-3:30", -210],
    ["UTC−5", -300],
    ["UTC", 0],
    ["+3", 180],
  ] as const)("%s", (text, minutes) => {
    expect(parseTimezone(text)).toBe(minutes);
  });

  it("needs a UTC or GMT prefix inside a date string", () => {
    expect(parseTimezone("2026-11-23 15:41", false)).toBeNull();
    expect(parseTimezone("2026-11-23 15:41 UTC+8", false)).toBe(480);
    expect(parseTimezone("UTC+8 2026-11-23 15:41", false)).toBe(480);
  });

  it.each([
    ["UTC+5.5", 330],
    ["GMT+9.5", 570],
    ["UTC+5h30", 330],
    ["UTC+5,5", 330],
    ["UTC-3.5", -210],
    ["UTC+5.75", 345],
    ["UTC+5.45", 345],
    ["UTC+10.5", 630],
    ["UTC+6.5", 390],
    ["+5.5", 330],
    ["UTC+0800", 480],
    ["UTC-0", 0],
  ] as const)("reads half-hour zones written as decimal hours: %s", (text, minutes) => {
    expect(parseTimezone(text)).toBe(minutes);
  });

  it("does not read a zone it cannot place as the whole hour", () => {
    expect(parseTimezone("UTC+5.7")).toBeNull();
    expect(parseTimezone("UTC+5:15")).toBeNull();
    expect(parseTimezone("UTC+15")).toBeNull();
    expect(parseTimezone("12-03 17:47:20 GMT+5.5", false)).toBe(330);
    expect(parseCardDatetime("12-03 17:47:20 GMT+5.5")!.candidates[0]).toMatchObject({ month: 12, day: 3, hour: 17, minute: 47 });
  });

  it("does not read the day of a date before the name as an offset", () => {
    expect(parseTimezone("2026-11-04 UTC", false)).toBe(0);
    expect(parseTimezone("2026-11-04 13:57 UTC", false)).toBe(0);
    // A clock right after the name may be a zone that lost its sign: not read rather than guessed.
    expect(parseTimezone("2026-11-04 UTC 13:57", false)).toBeNull();
    expect(parseTimezone("04-11-2026 UTC")).toBe(0);
  });

  it.each(["UTC/GMT+8", "GMT/UTC+08:00", "UTC (+8)", "UTC: +8", "+8 UTC", "+08:00 UTC", "Beijing +8 (UTC)"])("reads %s as UTC+8", (text) => {
    expect(parseTimezone(text)).toBe(480);
  });

  it("reads dates whose clock uses a dot", () => {
    expect(parseCardDatetime("4 Nov 2026 08.30")!.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 4 });
    expect(parseCardDatetime("Nov 4, 2026 8.30 PM")!.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 4 });
    expect(parseCardDatetime("4. nov. 2026 kl. 08.30")!.candidates[0]).toMatchObject({ year: 2026, month: 11, day: 4 });
  });

  it("reads fullwidth signs and dotted minutes, and gives up rather than guess UTC", () => {
    expect(parseTimezone("UTC＋8")).toBe(480);
    expect(parseTimezone("UTC‑3")).toBe(-180);
    expect(parseTimezone("UTC+5.30")).toBe(330);
    expect(parseTimezone("UTC+abc")).toBeNull();
    expect(parseTimezone("UTC)")).toBe(0);
  });
});

describe("cardTimeHypotheses", () => {
  it("takes a bare offset printed with the date as the zone", () => {
    const r = cardTimeHypotheses("(+08:00) 2026-11-04 20:57", null, REF)!;
    expect(r.tz).toBe(480);
    expect(new Date(r.hyps[0]!.start).toISOString()).toBe("2026-11-04T12:57:00.000Z");
  });

  it("does not let a rough post time drop the card's own reading", () => {
    // Shared at 2026-11-04 17:57Z; the user says they saw it two days earlier.
    const r = cardTimeHypotheses("11-04 20:57", null, REF, Date.UTC(2026, 10, 2, 18))!;
    expect(r.hyps.some((h) => h.label === "UTC+3" && new Date(h.start).toISOString() === "2026-11-04T17:57:00.000Z")).toBe(true);
  });

  it("adds the years before an old post time", () => {
    const r = cardTimeHypotheses("11-04 20:57", "UTC+3", REF, Date.UTC(2023, 11, 1))!;
    expect([...new Set(r.hyps.filter((h) => h.parts.month === 11).map((h) => h.parts.year))].sort()).toEqual([2021, 2022, 2023, 2024, 2025, 2026]);
  });
});

describe("buildHypotheses", () => {
  it("tries every zone, both date orders and three years when no year is printed", () => {
    const hyps = buildHypotheses(parseCardDatetime("11-04 20:57")!, null, REF);
    expect(hyps).toHaveLength(ALL_OFFSETS.length * 2 * 3);
    const utc3 = hyps.filter((h) => h.label === "UTC+3" && h.parts.month === 11);
    expect(utc3.map((h) => new Date(h.start).toISOString())).toEqual([
      "2026-11-04T17:57:00.000Z",
      "2025-11-04T17:57:00.000Z",
      "2024-11-04T17:57:00.000Z",
    ]);
    expect(utc3[0]!.end - utc3[0]!.start).toBe(60_000);
  });

  it("starts from the previous year when this year's date is still ahead", () => {
    const [h] = buildHypotheses(parseCardDatetime("12-31 23:00")!, 0, REF);
    expect(new Date(h!.start).toISOString()).toBe("2025-12-31T23:00:00.000Z");
  });

  it("keeps a reading a little after a rough reference time", () => {
    // The user says they saw the post 27 minutes before the card's own time.
    const share = Date.UTC(2026, 10, 4, 17, 57);
    const nov = (hs: ReturnType<typeof buildHypotheses>) => hs.filter((h) => h.parts.month === 11).map((h) => h.parts.year);
    expect(nov(buildHypotheses(parseCardDatetime("11-04 20:57")!, 180, share - 27 * 60_000))).toEqual([2025, 2024, 2023]);
    expect(nov(buildHypotheses(parseCardDatetime("11-04 20:57")!, 180, share - 27 * 60_000, { futureSlackMs: 86_400_000 }))).toEqual([2026, 2025, 2024]);
  });

  it("uses the printed zone only", () => {
    const hyps = buildHypotheses(parseCardDatetime("2026-11-23 15:41")!, 480, REF);
    expect(hyps).toHaveLength(1);
    expect(new Date(hyps[0]!.start).toISOString()).toBe("2026-11-23T07:41:00.000Z");
  });

  it("drops readings after the reference time", () => {
    expect(buildHypotheses(parseCardDatetime("2027-01-05 10:00")!, 0, REF)).toHaveLength(0);
  });

  it("labels zones", () => {
    expect(tzLabel(0)).toBe("UTC");
    expect(tzLabel(330)).toBe("UTC+5:30");
    expect(tzLabel(-210)).toBe("UTC-3:30");
  });
});
